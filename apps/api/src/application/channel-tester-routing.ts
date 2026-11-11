import {
  applicationEnvironment,
  keyedDigest,
  type ChannelBinding,
  type ControlIdentity,
  type SandboxTestRoutingChange,
  type SandboxTestRoutingSettings,
  type StudioVersion,
  type ChannelContext,
} from "@servinexa/contracts";
import type { ControlPlane } from "./control-plane.js";
import { ControlRejected, requireRole } from "./control-policy.js";
import { exactMockResponses } from "./channel-execution.js";

export interface SandboxChannelSelection {
  application_id: string;
  version: StudioVersion;
  responses: Record<string, string>;
  revision: number;
}

export class ChannelTesterRouting {
  constructor(private readonly control: ControlPlane) {}

  private user(channel: ChannelBinding["channel"], value: string) {
    if (typeof value !== "string")
      throw new ControlRejected(422, "INVALID_TEST_USER_ID");
    const user = value.trim().replace(channel === "ussd" ? /^\+/ : /^$/, "");
    if (
      !(channel === "ussd" ? /^[0-9]{8,15}$/ : /^[A-Za-z0-9_.:-]{1,128}$/).test(
        user,
      ) ||
      this.control.options.identity.isCredential(user)
    )
      throw new ControlRejected(422, "INVALID_TEST_USER_ID");
    return user;
  }

  private identify(
    tenant: string,
    app: string,
    binding: ChannelBinding,
    user: string,
  ) {
    return (
      "usr_" +
      keyedDigest(
        [
          "channel.user.v1",
          tenant,
          app,
          binding.id,
          binding.channel,
          binding.channel === "whatsapp"
            ? `${binding.account_id}:${user}`
            : user,
        ],
        this.control.options.validationKey,
      )
    );
  }
  context(
    tenant: string,
    app: string,
    binding: ChannelBinding,
    nativeUser: string,
    conversation: string,
  ): ChannelContext {
    return {
      channel: binding.channel,
      user_id: this.identify(
        tenant,
        app,
        binding,
        this.user(binding.channel, nativeUser),
      ),
      conversation_id: conversation,
    };
  }

  async settings(
    actor: ControlIdentity,
    appId: string,
  ): Promise<SandboxTestRoutingSettings> {
    const tenant = requireRole(actor);
    const source = await this.control.workspace(actor, appId, (workspace) => ({
      application_id:
        applicationEnvironment(workspace.app) === "production"
          ? (workspace.app.source_application_id ?? null)
          : null,
      bindings: workspace.bindings.filter(
        (item) => item.version_id && !item.website_chat,
      ),
    }));
    if (!source.application_id)
      return {
        available: source.bindings.some(
          (binding) => !!binding.sandbox_test_routing,
        ),
        ...source,
        versions: [],
      };
    const sandbox = await this.control.options.repository.application(
      tenant,
      source.application_id,
    );
    if (
      !sandbox ||
      sandbox.status !== "active" ||
      applicationEnvironment(sandbox) !== "sandbox"
    )
      return {
        available: source.bindings.some(
          (binding) => !!binding.sandbox_test_routing,
        ),
        ...source,
        versions: [],
      };
    const versions = await this.control.workspace(
      actor,
      sandbox.id,
      (workspace) =>
        workspace.versions.map(({ id, version }) => ({ id, version })),
    );
    return { available: true, ...source, versions };
  }

  async configure(
    actor: ControlIdentity,
    appId: string,
    bindingId: string,
    change: SandboxTestRoutingChange,
  ) {
    const tenant = requireRole(actor, true, true);
    if (
      !Number.isSafeInteger(change.revision) ||
      change.revision < 0 ||
      typeof change.enabled !== "boolean" ||
      !Number.isSafeInteger(change.expires_at) ||
      change.expires_at < 0 ||
      (change.enabled &&
        (change.expires_at <= this.control.options.clock() ||
          change.expires_at > this.control.options.clock() + 30 * 86400)) ||
      !Array.isArray(change.add_user_ids) ||
      change.add_user_ids.length > 100 ||
      !Array.isArray(change.remove_tester_ids) ||
      change.remove_tester_ids.length > 100 ||
      change.remove_tester_ids.some(
        (id) => typeof id !== "string" || !/^usr_[a-f0-9]{64}$/.test(id),
      )
    )
      throw new ControlRejected(422, "INVALID_TEST_ROUTING");
    const app = await this.control.options.repository.application(
      tenant,
      appId,
    );
    if (!app) throw new ControlRejected(404, "NOT_FOUND");
    if (
      applicationEnvironment(app) !== "production" ||
      (change.enabled && app.source_application_id !== change.application_id)
    )
      throw new ControlRejected(422, "INVALID_SANDBOX_TEST_TARGET");
    const selection = change.enabled
      ? await this.target(tenant, change.application_id, change.version_id)
      : undefined;
    if (change.enabled)
      await this.control.lifecycle.assertServing(
        tenant,
        change.application_id,
        change.version_id,
        false,
        "sandbox",
      );
    return this.control.workspace(
      actor,
      appId,
      (workspace) => {
        if (
          change.enabled &&
          workspace.app.source_application_id !== change.application_id
        )
          throw new ControlRejected(409, "TEST_ROUTING_CONFLICT");
        const binding = workspace.bindings.find(
          (item) => item.id === bindingId,
        );
        if (!binding?.version_id || binding.website_chat)
          throw new ControlRejected(404, "NOT_FOUND");
        if ((binding.sandbox_test_routing?.revision ?? 0) !== change.revision)
          throw new ControlRejected(409, "TEST_ROUTING_CONFLICT");
        if (
          !selection &&
          (!binding.sandbox_test_routing ||
            binding.sandbox_test_routing.application_id !==
              change.application_id ||
            binding.sandbox_test_routing.version_id !== change.version_id)
        )
          throw new ControlRejected(422, "INVALID_TEST_ROUTING");
        const testers = new Map(
          (binding.sandbox_test_routing?.testers ?? [])
            .filter((item) => !change.remove_tester_ids.includes(item.id))
            .map((item) => [item.id, item]),
        );
        for (const raw of change.add_user_ids) {
          const opaque =
            typeof raw === "string" && /^usr_[a-f0-9]{64}$/.test(raw);
          const user = opaque ? raw : this.user(binding.channel, raw);
          const id = opaque
            ? user
            : this.identify(tenant, appId, binding, user);
          testers.set(id, { id, label: "****" + user.slice(-4) });
        }
        if (testers.size > 100 || (change.enabled && !testers.size))
          throw new ControlRejected(422, "INVALID_TEST_ROUTING");
        const routing = {
          revision: change.revision + 1,
          enabled: change.enabled,
          application_id: change.application_id,
          version_id: selection?.version.id ?? change.version_id,
          fingerprint:
            selection?.version.fingerprint ??
            binding.sandbox_test_routing!.fingerprint,
          expires_at: change.expires_at,
          testers: [...testers.values()],
        };
        binding.sandbox_test_routing = routing;
        workspace.audit.unshift({
          ...this.control.audit(
            actor,
            "channel.sandbox-test-routing.changed",
            binding.id,
          ),
          tester_routing: {
            binding_id: binding.id,
            revision: routing.revision,
            enabled: routing.enabled,
            application_id: routing.application_id,
            version_id: routing.version_id,
            tester_count: routing.testers.length,
            expires_at: routing.expires_at,
          },
        });
        return binding;
      },
      true,
      true,
    );
  }

  private async target(
    tenant: string,
    appId: string,
    versionId: string,
  ): Promise<SandboxChannelSelection> {
    return this.control.options.repository.workspace(
      tenant,
      appId,
      (workspace) => {
        if (
          workspace.app.status !== "active" ||
          applicationEnvironment(workspace.app) !== "sandbox"
        )
          throw new ControlRejected(409, "SANDBOX_TEST_TARGET_UNAVAILABLE");
        const version = workspace.versions.find(
          (item) => item.id === versionId,
        );
        if (!version)
          throw new ControlRejected(409, "SANDBOX_TEST_TARGET_UNAVAILABLE");
        return {
          application_id: appId,
          version,
          revision: 0,
          responses: exactMockResponses(workspace, version.capabilities),
        };
      },
    );
  }

  async select(
    tenant: string,
    appId: string,
    binding: ChannelBinding,
    userId: string,
  ) {
    const routing = binding.sandbox_test_routing;
    if (!routing?.enabled || routing.expires_at <= this.control.options.clock())
      return undefined;
    const user = this.user(binding.channel, userId);
    const id = this.identify(tenant, appId, binding, user);
    if (!routing.testers.some((item) => item.id === id)) return undefined;
    const app = await this.control.options.repository.application(
      tenant,
      appId,
    );
    if (!app || app.source_application_id !== routing.application_id)
      throw new ControlRejected(409, "SANDBOX_TEST_TARGET_UNAVAILABLE");
    const selected = await this.target(
      tenant,
      routing.application_id,
      routing.version_id,
    );
    if (selected.version.fingerprint !== routing.fingerprint)
      throw new ControlRejected(409, "SANDBOX_TEST_TARGET_UNAVAILABLE");
    await this.control.lifecycle.assertServing(
      tenant,
      routing.application_id,
      selected.version.id,
      false,
      "sandbox",
    );
    return { ...selected, revision: routing.revision };
  }
}
