import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { JsonApi, ControlClient } from "@servinexa/api-client";
import type {
  ScopedProductionGrant,
  StudioVersion,
  ProductionStatus,
} from "@servinexa/contracts";
import ScopedProductionGrants from "../components/scoped-production-grants";
import NativeWhatsAppCandidate from "../components/native-whatsapp-candidate";
import CanonicalUssdPanel from "../components/canonical-ussd";
import GlobalProductionPolicy, {
  type ApprovedMarketProfile,
} from "../../admin-web/components/global-production-policy";
import ScopedProduction from "../../admin-web/components/scoped-production";
import CustomerReview from "../../admin-web/components/customer-review";
import LanguageSwitcher from "../components/language-switcher";
import {
  OperatorApi,
  type OperatorCase,
} from "../../admin-web/lib/operator-api";
import type { DocumentApi } from "../lib/api";
import { emptyProfile } from "../lib/onboarding";
import { render } from "./render";

const market = {
  country: "CD",
  sector: "synthetic",
  channel: "whatsapp",
  provider: "meta_cloud",
  runtime_placement: "managed_gcp" as const,
  processing_region: "synthetic-region",
};
const grant: ScopedProductionGrant = {
  tenant_id: "owned-workspace",
  application_id: "owned-app",
  binding_id: "owned-binding",
  publication_id: "owned-publication",
  revision: 3,
  state: "denied",
  fingerprint: "a".repeat(64),
  market,
  market_profile_id: "owned-profile",
  verification_revision: 1,
  verification_digest: "b".repeat(64),
  eligibility_digest: "c".repeat(64),
  authorization: "operator",
  rule_revision: null,
  global_rule_revision: null,
  authorized_by: "owned-operator",
  updated_at: 1700000000,
  expires_at: 4102444800,
  reason: "Synthetic only",
};
const candidate = {
  binding: grant.binding_id,
  publication: grant.publication_id,
  name: "Synthetic publication",
};
const activationExpiry = new Date(Date.now() + 86400000)
  .toISOString()
  .slice(0, 16);
const profile: ApprovedMarketProfile = {
  id: "owned-profile",
  approval_ref: "synthetic-approval",
  approved_at: 1700000000,
  expires_at: 4102444800,
  scopes: [market],
};
const policyDenialMessages = [
  [
    "PRIVACY_POLICY_LIMIT_EXCEEDED",
    "Activation denied: this menu exceeds the channel's privacy-policy capacity. Refresh the channel status before another decision; do not assume the current menu remains active.",
    "Activation refusée : ce menu dépasse la capacité de protection des données du canal. Actualisez le statut du canal avant toute autre décision ; ne présumez pas que le menu actuel reste actif.",
  ],
  [
    "STANDING_RULE_REQUIRED",
    "An approved global standing rule must cover this market scope and requested expiry. Ask a Servinexa Operator to review the policy.",
    "Une règle globale permanente approuvée doit couvrir ce périmètre de marché et l’expiration demandée. Demandez à un opérateur Servinexa de vérifier la politique.",
  ],
  [
    "EXACT_OPERATOR_APPROVAL_REQUIRED",
    "This publication requires explicit approval by a Servinexa Operator. A standing rule alone cannot activate it.",
    "Cette publication nécessite l’approbation explicite d’un opérateur Servinexa. Une règle permanente seule ne peut pas l’activer.",
  ],
  [
    "WORKSPACE_RULE_RESTRICTED",
    "A workspace standing rule blocks this activation request. Ask a Servinexa Operator to review its scope, status and expiry.",
    "Une règle permanente de l’espace de travail bloque cette demande d’activation. Demandez à un opérateur Servinexa de vérifier son périmètre, son état et son expiration.",
  ],
] as const;
afterEach(() => vi.unstubAllGlobals());

describe("independent publication decisions", () => {
  it.each(["ussd", "whatsapp"] as const)(
    "disables retained %s activation forms until complete history contains their publication",
    async (channel) => {
      const saved = {
        id: grant.binding_id,
        name: "Owned channel",
        channel,
        execution_mode: "production",
        version_id: grant.publication_id,
        service_key: "779",
        account_id: "owned-provider",
      };
      const versions = [
        { id: grant.publication_id, version: 1 },
      ] as StudioVersion[];
      const request = vi.fn(async (path: string, _body?: unknown) => {
        if (path.endsWith("/commerce"))
          throw new Error("Synthetic commerce unconfigured");
        if (path.endsWith("/providers"))
          return {
            items: [
              {
                id: "owned-provider",
                provider: "meta_cloud",
                environment: "production",
                assets: {},
              },
            ],
          };
        if (path.endsWith("/menu-selections"))
          return {
            items: [
              {
                channel,
                binding_id: saved.id,
                publication_id: grant.publication_id,
                service_key: "779",
                provider_connection_id: "owned-provider",
              },
            ],
          };
        return { grant: null, admission: "absent" };
      });
      const client = {
        request,
        bindings: vi.fn().mockResolvedValue({ items: [saved] }),
      } as unknown as ControlClient;
      const panel = (historyAvailable: boolean, publications = versions) =>
        channel === "ussd" ? (
          <CanonicalUssdPanel
            client={client}
            appId={grant.application_id}
            tenant={grant.tenant_id}
            versions={publications}
            publisher
            editable
            native
            scopedProduction
            historyAvailable={historyAvailable}
          />
        ) : (
          <NativeWhatsAppCandidate
            client={client}
            appId={grant.application_id}
            tenant={grant.tenant_id}
            versions={publications}
            publisher
            providerKind="meta_cloud"
            scopedProduction
            historyAvailable={historyAvailable}
          />
        );
      const { rerender } = render(panel(true));
      const reason = await screen.findByRole("textbox", { name: "Reason" });
      fireEvent.change(reason, {
        target: { value: "Pending legitimate activation" },
      });
      fireEvent.change(
        screen.getByLabelText("Activation expiry", { selector: "input" }),
        {
          target: { value: activationExpiry },
        },
      );
      const activate = screen.getByRole("button", {
        name: /Request activation for/,
      });
      expect(activate).toBeEnabled();
      rerender(panel(false));
      expect(
        screen.queryByRole("button", { name: /Request activation for/ }),
      ).toBeNull();
      expect(
        screen.getByText(
          "Candidate actions require complete publication history containing this version.",
        ),
      ).toBeVisible();
      rerender(panel(true, []));
      expect(
        screen.queryByRole("button", { name: /Request activation for/ }),
      ).toBeNull();
      expect(request.mock.calls.every(([, body]) => body === undefined)).toBe(
        true,
      );
      rerender(panel(true));
      expect(
        screen.getByRole("button", { name: /Request activation for/ }),
      ).toBeEnabled();
    },
  );
  it("distinguishes an eligible grant from the publication selected for the channel", async () => {
    const request = vi.fn(async () => ({
      grant: { ...grant, state: "active" },
      admission: "allowed",
    }));
    render(
      <ScopedProductionGrants
        api={{ request } as JsonApi}
        tenant={grant.tenant_id}
        app={grant.application_id}
        candidate={candidate}
        selectionRequired
        selected={false}
      />,
    );
    expect(await screen.findByText("Scoped grant eligible")).toBeVisible();
    expect(
      screen.getByText("This publication is not selected for the channel"),
    ).toBeVisible();
    expect(screen.queryByText("Scoped grant active")).not.toBeInTheDocument();
  });
  it.each([
    [
      "standing_rule",
      "Recorded authorization method: standing rule",
      "Mode d’autorisation enregistré : règle permanente",
    ],
    [
      "operator",
      "Recorded authorization method: exact Operator decision",
      "Mode d’autorisation enregistré : décision précise de l’opérateur",
    ],
    [
      "channel_owner",
      "Recorded authorization method: verified channel owner",
      "Mode d’autorisation enregistré : propriétaire vérifié du canal",
    ],
  ] as const)(
    "does not imply approval for a denied %s decision in English or French",
    async (authorization, english, french) => {
      const request = vi.fn(async () => ({
        grant: { ...grant, authorization },
        admission: "denied",
      }));
      render(
        <>
          <LanguageSwitcher />
          <ScopedProductionGrants
            api={{ request } as JsonApi}
            tenant={grant.tenant_id}
            app={grant.application_id}
            candidate={candidate}
          />
        </>,
      );
      await screen.findByText("Scoped grant denied");
      expect(screen.getByText(english)).toBeInTheDocument();
      expect(screen.queryByText(/^Authorized by /)).toBeNull();
      fireEvent.click(
        screen.getByRole("button", {
          name: "Français — Passer l’interface en français",
        }),
      );
      expect(
        screen.getByText("Autorisation ciblée refusée"),
      ).toBeInTheDocument();
      expect(screen.getByText(french)).toBeInTheDocument();
      expect(screen.queryByText(/^Autorisé par /)).toBeNull();
      expect(request).toHaveBeenCalledTimes(1);
    },
  );

  it("retains each policy denial after status refresh and presents the customer next steps in English and French", async () => {
    let submitted = false;
    const request = vi.fn(async (_path: string, body?: unknown) => {
      if (body) {
        submitted = true;
        return {
          outcome: "denied",
          grant,
          blockers: [
            ...policyDenialMessages.map(([code]) => code),
            "UNRECOGNIZED_INTERNAL_BLOCKER",
          ],
        };
      }
      return {
        grant: submitted ? grant : null,
        admission: submitted ? "denied" : "absent",
      };
    });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(
      <>
        <LanguageSwitcher />
        <ScopedProductionGrants
          api={{ request } as JsonApi}
          tenant={grant.tenant_id}
          app={grant.application_id}
          candidate={candidate}
          developer
        />
      </>,
    );
    await screen.findByText("No scoped grant");
    fireEvent.change(screen.getByLabelText("Activation expiry"), {
      target: { value: activationExpiry },
    });
    fireEvent.change(screen.getByLabelText("Reason"), {
      target: { value: "Synthetic policy-denied request" },
    });
    fireEvent.click(
      screen.getByRole("button", {
        name: "Request activation for Synthetic publication",
      }),
    );
    await screen.findByText("Scoped grant denied");
    for (const [code, english] of policyDenialMessages) {
      expect(screen.getByText(english)).toBeInTheDocument();
      expect(screen.queryByText(code)).toBeNull();
    }
    expect(screen.queryByText("UNRECOGNIZED_INTERNAL_BLOCKER")).toBeNull();
    fireEvent.click(
      screen.getByRole("button", {
        name: "Français — Passer l’interface en français",
      }),
    );
    for (const [, english, french] of policyDenialMessages) {
      expect(screen.queryByText(english)).toBeNull();
      expect(screen.getByText(french)).toBeInTheDocument();
    }
    expect(request.mock.calls.filter(([, body]) => !!body)).toHaveLength(1);
    expect(screen.queryByText("Scoped grant active")).toBeNull();
  });

  it("never reports revoke success or automatically retries after bounded database contention", async () => {
    const request = vi.fn(async (_path: string, body?: unknown) => {
      if (body) throw new Error("SCOPED_PRODUCTION_RETRY_REQUIRED");
      return {
        grants: [{ ...grant, state: "active" }],
        next_cursor: null,
        state_basis: "recorded",
      };
    });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(
      <ScopedProductionGrants
        api={{ request } as JsonApi}
        tenant={grant.tenant_id}
        app={grant.application_id}
        operator
      />,
    );
    const revoke = await screen.findByRole("button", {
      name: "Revoke activation for Publication record 1",
    });
    fireEvent.change(screen.getByLabelText("Reason"), {
      target: { value: "Synthetic contended revoke" },
    });
    fireEvent.click(revoke);
    await screen.findByText(
      "The change was not confirmed. Retry after the current operation finishes.",
    );
    expect(
      screen.queryByText("This publication grant was revoked."),
    ).toBeNull();
    expect(revoke).toBeDisabled();
    expect(request.mock.calls.filter(([, body]) => !!body)).toHaveLength(1);
  });

  it("keeps Operator revocation visible after a denied attempt and localizes the durable blocker", async () => {
    const request = vi.fn(async () => ({
      grant: { ...grant, state: "denied", operator_revoked: true },
      admission: "denied",
    }));
    render(
      <>
        <LanguageSwitcher />
        <ScopedProductionGrants
          api={{ request } as JsonApi}
          tenant={grant.tenant_id}
          app={grant.application_id}
          candidate={candidate}
          developer
        />
      </>,
    );
    await screen.findByText(
      "Revoked by a Servinexa Operator; explicit Operator approval is required.",
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: "Français — Passer l’interface en français",
      }),
    );
    expect(
      screen.getByText(
        "Révoqué par un opérateur Servinexa ; une approbation explicite de l’opérateur est requise.",
      ),
    ).toBeInTheDocument();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("treats a recorded active grant with denied current admission as blocked", async () => {
    const request = vi.fn(async () => ({
      grant: { ...grant, state: "active" },
      admission: "denied",
    }));
    render(
      <ScopedProductionGrants
        api={{ request } as JsonApi}
        tenant={grant.tenant_id}
        app={grant.application_id}
        candidate={candidate}
      />,
    );
    await screen.findByText("Scoped grant blocked");
    expect(screen.queryByText("Scoped grant active")).toBeNull();
    expect(
      screen.getByText(
        /A recorded approval does not override changed eligibility/,
      ),
    ).toBeInTheDocument();
  });

  it.each([
    [
      "SCOPED_PRODUCTION_RETRY_REQUIRED",
      "The change was not confirmed. Retry after the current operation finishes.",
    ],
    [
      "OPERATOR_REVOKED",
      "Revoked by a Servinexa Operator; explicit Operator approval is required.",
    ],
    [
      "MARKET_QUALIFICATION_REQUIRED",
      "An Operator must qualify this workspace against an approved market profile and current verification before Production activation.",
    ],
    [
      "PRODUCTION_ELIGIBILITY_WINDOW_EXCEEDED",
      "Choose an expiry within 30 days and no later than the current policy, workspace qualification and provider approval. No activation was granted.",
    ],
    ...policyDenialMessages.map(([code, message]): [string, string] => [
      code,
      message,
    ]),
  ])(
    "explains %s without assuming or retrying activation",
    async (code, message) => {
      const request = vi.fn(async (_path: string, body?: unknown) => {
        if (body) throw new Error(code);
        return { grant, admission: "denied" };
      });
      vi.spyOn(window, "confirm").mockReturnValue(true);
      render(
        <>
          <LanguageSwitcher />
          <ScopedProductionGrants
            api={{ request } as JsonApi}
            tenant={grant.tenant_id}
            app={grant.application_id}
            candidate={candidate}
            developer
          />
        </>,
      );
      await screen.findByText("Scoped grant denied");
      fireEvent.change(screen.getByLabelText("Activation expiry"), {
        target: { value: activationExpiry },
      });
      fireEvent.change(screen.getByLabelText("Reason"), {
        target: { value: "Synthetic rejected request" },
      });
      fireEvent.click(
        screen.getByRole("button", {
          name: "Request activation for Synthetic publication",
        }),
      );
      await screen.findByText(message);
      fireEvent.click(
        screen.getByRole("button", {
          name: "Français — Passer l’interface en français",
        }),
      );
      expect(screen.queryByText(message)).toBeNull();
      expect(
        screen.getByRole("button", {
          name: "Demander l’activation de Synthetic publication",
        }),
      ).toBeDisabled();
      expect(request.mock.calls.filter(([, body]) => !!body)).toHaveLength(1);
    },
  );

  it("reads exact status and requests only the existing immutable candidate with CAS after confirmation", async () => {
    let active = false;
    const request = vi.fn(async (_path: string, body?: unknown) =>
      body
        ? ((active = true),
          { outcome: "active", grant: { ...grant, state: "active" } })
        : {
            grant: { ...grant, state: active ? "active" : "denied" },
            admission: active ? "allowed" : "denied",
          },
    );
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(
      <ScopedProductionGrants
        api={{ request } as JsonApi}
        tenant={grant.tenant_id}
        app={grant.application_id}
        candidate={candidate}
        developer
      />,
    );
    const action = await screen.findByRole("button", {
      name: "Request activation for Synthetic publication",
    });
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0][0]).toBe(
      "/workspaces/owned-workspace/apps/owned-app/production-grants/bindings/owned-binding/publications/owned-publication",
    );
    fireEvent.change(screen.getByLabelText("Activation expiry"), {
      target: { value: activationExpiry },
    });
    fireEvent.change(screen.getByLabelText("Reason"), {
      target: { value: "Explicit synthetic request" },
    });
    fireEvent.click(action);
    await screen.findByText("Scoped grant active");
    expect(request.mock.calls.find(([, body]) => !!body)).toEqual([
      "/workspaces/owned-workspace/apps/owned-app/production-grants/bindings/owned-binding/publications/owned-publication/request",
      expect.objectContaining({
        expected_revision: 3,
        reason: "Explicit synthetic request",
        request_id: expect.stringMatching(/^[a-f0-9]{32}$/),
      }),
    ]);
  });

  it("keeps tombstone status and technical IDs readable without customer write controls", async () => {
    const request = vi.fn(async () => ({
      grant: { ...grant, state: "revoked" },
    }));
    render(
      <ScopedProductionGrants
        api={{ request } as JsonApi}
        tenant={grant.tenant_id}
        app={grant.application_id}
        candidate={candidate}
      />,
    );
    await screen.findByText("Scoped grant revoked");
    expect(
      screen.queryByRole("button", { name: /Request activation for/ }),
    ).toBeNull();
    expect(screen.getAllByText("Technical details")).toHaveLength(3);
    expect(
      screen.getByRole("button", {
        name: "Copy Publication ID for Synthetic publication",
      }),
    ).toBeInTheDocument();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("paginates Operator grants and revokes only the record selected, leaving unrelated grants untouched", async () => {
    const next = {
      ...grant,
      binding_id: "other-binding",
      publication_id: "other-publication",
      revision: 9,
      state: "active",
    };
    const request = vi.fn(async (path: string, body?: unknown) =>
      body
        ? { outcome: "revoked", grant: { ...next, state: "revoked" } }
        : {
            grants: path.includes("after_binding") ? [next] : [grant],
            next_cursor: path.includes("after_binding")
              ? null
              : {
                  binding_id: grant.binding_id,
                  publication_id: grant.publication_id,
                },
          },
    );
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(
      <ScopedProductionGrants
        api={{ request } as JsonApi}
        tenant={grant.tenant_id}
        app={grant.application_id}
        operator
      />,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Load more scoped grants" }),
    );
    const first = within(
      screen.getByRole("heading", { name: "Publication record 1" })
        .parentElement!,
    );
    fireEvent.change(first.getByLabelText("Reason"), {
      target: { value: "Preserved unrelated review" },
    });
    const heading = await screen.findByRole("heading", {
      name: "Publication record 2",
    });
    const record = within(heading.parentElement!);
    fireEvent.change(record.getByLabelText("Reason"), {
      target: { value: "Synthetic record-specific revoke" },
    });
    fireEvent.click(
      record.getByRole("button", {
        name: "Revoke activation for Publication record 2",
      }),
    );
    await waitFor(() =>
      expect(request.mock.calls.filter(([, body]) => !!body)).toHaveLength(1),
    );
    expect(request.mock.calls.find(([, body]) => !!body)).toEqual([
      "/workspaces/owned-workspace/apps/owned-app/production-grants/bindings/other-binding/publications/other-publication/revoke",
      expect.objectContaining({ expected_revision: 9 }),
    ]);
    expect(
      request.mock.calls.some(([path]) =>
        path.includes(
          "after_binding=owned-binding&after_publication=owned-publication",
        ),
      ),
    ).toBe(true);
    expect(first.getByLabelText("Reason")).toHaveValue(
      "Preserved unrelated review",
    );
  });

  it("never adds activation or onboarding to the feature-off candidate save", async () => {
    const bindChannel = vi.fn(async () => ({
      id: grant.binding_id,
      version_id: grant.publication_id,
      account_id: "owned-provider",
      channel: "whatsapp",
      execution_mode: "production",
    }));
    const request = vi.fn(async () => ({
      items: [
        {
          id: "owned-provider",
          name: "Synthetic Meta",
          provider: "meta_cloud",
          environment: "production",
        },
      ],
    }));
    const client = {
      request,
      bindChannel,
      bindings: vi.fn(async () => ({ items: [] })),
    } as unknown as ControlClient;
    render(
      <NativeWhatsAppCandidate
        client={client}
        appId="owned-app"
        providerKind="meta_cloud"
        publisher
        versions={[{ id: grant.publication_id, version: 1 }] as StudioVersion[]}
      />,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Save WhatsApp candidate" }),
    );
    await screen.findByRole("button", { name: "WhatsApp candidate saved" });
    expect(bindChannel).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledTimes(2);
    expect(request).toHaveBeenNthCalledWith(
      2,
      "/connect/apps/owned-app/providers/owned-provider/commerce",
    );
    expect(screen.queryByText("Scoped Production activation")).toBeNull();
    expect(screen.queryByText("Connect Meta with Embedded Signup")).toBeNull();
  });

  it.each([false, true])(
    "lets a read-only customer inspect retained publications without mutations when selection inspection is unavailable (%s)",
    async (unavailable) => {
      const request = vi.fn(async (path: string, body?: unknown) => {
        if (body) throw new Error("Read-only fixture forbids writes");
        if (path.endsWith("/menu-selections")) {
          if (unavailable)
            throw new Error("Synthetic selection inspection unavailable");
          return { items: [] };
        }
        if (path === "/connect/apps/owned-app/providers")
          return {
            items: [
              {
                id: "unbound-provider",
                name: "Unbound Meta connection",
                provider: "meta_cloud",
                environment: "production",
              },
              {
                id: "owned-provider",
                name: "Bound Meta connection",
                provider: "meta_cloud",
                environment: "production",
              },
            ],
          };
        if (
          ["unbound-provider", "owned-provider"].some(
            (id) => path === `/connect/apps/owned-app/providers/${id}/commerce`,
          )
        )
          return {
            configured: false,
            has_requests: false,
            catalog_id: null,
            accepts_order_requests: false,
          };
        if (
          path ===
          "/workspaces/owned-workspace/apps/owned-app/production-grants/bindings/owned-binding/publications/owned-publication"
        )
          return { grant, admission: "denied" };
        throw new Error("Unexpected read-only fixture path");
      });
      const bindChannel = vi.fn();
      const client = {
        request,
        bindChannel,
        bindings: vi.fn(async () => ({
          items: [
            {
              id: grant.binding_id,
              version_id: grant.publication_id,
              account_id: "owned-provider",
              channel: "whatsapp",
              execution_mode: "production",
            },
          ],
        })),
      } as unknown as ControlClient;
      const props = {
        client,
        appId: grant.application_id,
        tenant: grant.tenant_id,
        providerKind: "meta_cloud" as const,
        publisher: false,
        versions: [
          { id: "unbound-latest-publication", version: 2 },
          { id: grant.publication_id, version: 1 },
        ] as StudioVersion[],
      };
      const { rerender } = render(
        <NativeWhatsAppCandidate {...props} scopedProduction />,
      );
      await screen.findByRole("option", { name: "Bound Meta connection" });
      const provider = screen.getByRole("combobox", {
        name: "Meta provider connection",
      });
      const version = screen.getByRole("combobox", {
        name: "WhatsApp published version",
      });
      expect(provider).toBeEnabled();
      expect(version).toBeEnabled();
      expect(version).toHaveValue("unbound-latest-publication");
      fireEvent.change(provider, { target: { value: "owned-provider" } });
      expect(screen.queryByText("Scoped Production activation")).toBeNull();
      expect(
        request.mock.calls.filter(([path]) => !path.endsWith("/commerce")),
      ).toHaveLength(2);
      fireEvent.change(version, {
        target: { value: grant.publication_id },
      });
      await screen.findByText("Scoped grant denied");
      for (const [label, id] of [
        ["Binding ID", grant.binding_id],
        ["Publication ID", grant.publication_id],
      ]) {
        fireEvent.click(
          screen.getByLabelText(`Technical details for ${label}: Version 1`),
        );
        const field = screen.getByRole("textbox", { name: label });
        expect(field).toHaveValue(id);
        expect(field).toHaveAttribute("readonly");
        expect(
          screen.getByRole("button", { name: `Copy ${label} for Version 1` }),
        ).toBeEnabled();
      }
      expect(
        screen.queryByRole("button", { name: /Request activation for/ }),
      ).toBeNull();
      expect(
        screen.queryByRole("button", { name: /Revoke activation for/ }),
      ).toBeNull();
      expect(
        screen.queryByRole("button", { name: /Approve activation for/ }),
      ).toBeNull();
      expect(
        screen.getByText(
          "Only a Developer can request activation. Read-only status remains available.",
        ),
      ).toBeInTheDocument();
      const save = screen.getByRole("button", {
        name: "WhatsApp candidate saved",
      });
      expect(save).toBeDisabled();
      fireEvent.click(save);
      expect(bindChannel).not.toHaveBeenCalled();
      expect(
        request.mock.calls.filter(([path]) => !path.endsWith("/commerce")),
      ).toHaveLength(3);
      expect(request.mock.calls.every(([, body]) => body === undefined)).toBe(
        true,
      );

      rerender(<NativeWhatsAppCandidate {...props} scopedProduction={false} />);
      expect(provider).toBeEnabled();
      expect(version).toBeDisabled();
      expect(screen.queryByText("Scoped Production activation")).toBeNull();
      expect(bindChannel).not.toHaveBeenCalled();
      expect(
        request.mock.calls.filter(([path]) => !path.endsWith("/commerce")),
      ).toHaveLength(4);
    },
  );

  it("never silently retries an unconfirmed decision and preserves form edits when switching language", async () => {
    const request = vi.fn(async (_path: string, body?: unknown) => {
      if (body) throw new Error("Synthetic unknown outcome");
      return { grant };
    });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(
      <>
        <LanguageSwitcher />
        <ScopedProductionGrants
          api={{ request } as JsonApi}
          tenant={grant.tenant_id}
          app={grant.application_id}
          candidate={candidate}
          developer
        />
      </>,
    );
    await screen.findByText("Scoped grant denied");
    fireEvent.change(screen.getByLabelText("Activation expiry"), {
      target: { value: activationExpiry },
    });
    fireEvent.change(screen.getByLabelText("Reason"), {
      target: { value: "Keep authored reason" },
    });
    fireEvent.click(
      screen.getByRole("button", {
        name: "Français — Passer l’interface en français",
      }),
    );
    expect(screen.getByLabelText("Motif")).toHaveValue("Keep authored reason");
    fireEvent.click(
      screen.getByRole("button", {
        name: "Demander l’activation de Synthetic publication",
      }),
    );
    await screen.findByText(/Le résultat n’est pas confirmé/);
    expect(
      screen.getByRole("button", {
        name: "Demander l’activation de Synthetic publication",
      }),
    ).toBeDisabled();
    expect(request.mock.calls.filter(([, body]) => !!body)).toHaveLength(1);
  });
});

describe("global policy and workspace boundaries", () => {
  it.each([
    { state: "inactive", revision: 0, scoped: true },
    { state: "active", revision: 4, scoped: true },
    { state: "inactive", revision: 0, scoped: false },
  ] as const)(
    "preserves explicit Web Chat activation/renewal from $state with scoped feature $scoped without changing Meta grants",
    async ({ state, revision, scoped }) => {
      const webChatGrant = {
        binding_id: "owned-web-chat-binding",
        version_id: "owned-web-chat-publication",
        fingerprint: "d".repeat(64),
      };
      let production: ProductionStatus = {
        approval_mode: "external",
        workspace_approval_current: true,
        workspace_approval: {
          revision: 2,
          state: "approved",
          reference: "owned-workspace-review",
          approved_by: "owned-operator",
          approved_at: 1700000000,
          expires_at: 4102444800,
          changed_by: "owned-operator",
          changed_at: 1700000000,
          reason: "Synthetic approved workspace",
        },
        configured: true,
        state,
        revision,
        production_allowed: false,
        expires_at: state === "active" ? 1700000000 : null,
        blockers: state === "active" ? ["ACTIVATION_EXPIRED"] : [],
        grants: state === "active" ? [webChatGrant] : [],
        candidates: [{ ...webChatGrant, name: "Owned member Web Chat" }],
      };
      const selected: OperatorCase = {
        customer_id: grant.tenant_id,
        profile: { ...emptyProfile, name: "Owned workspace" },
        status: "approved",
        revision: 7,
        production_allowed: false,
        review_due_at: null,
        requirements: [],
        documents: [],
        members: [],
        workspace_approval: production.workspace_approval,
        workspace_approval_current: true,
      };
      const request = vi.fn(async (path: string, body?: unknown) => {
        if (path === `/customers/${grant.tenant_id}/production`) {
          if (body) {
            production = {
              ...production,
              ...(body as Partial<ProductionStatus>),
              revision: revision + 1,
              production_allowed: true,
            };
          }
          return production;
        }
        if (path === "/commercial/config" || path === "/billing/config")
          return { configured: false, collection_enabled: false };
        if (path === "/operator/production-market-profiles")
          return { items: [profile] };
        if (path.includes("production-market-qualification"))
          return { qualification: null };
        if (path.includes("production-suspension")) return { suspension: null };
        if (path.includes("production-grants"))
          return {
            grants: [{ ...grant, state: "active" }],
            next_cursor: null,
            state_basis: "recorded",
          };
        throw new Error("Unexpected synthetic request: " + path);
      });
      const confirmation = vi.spyOn(window, "confirm").mockReturnValue(false);
      const refresh = vi.fn(async () => undefined);
      const adopt = vi.fn();
      render(
        <>
          <LanguageSwitcher />
          <CustomerReview
            api={{ request } as unknown as DocumentApi}
            selected={selected}
            canonical
            scopedProduction={scoped}
            busy={false}
            run={async (work) => work()}
            adopt={adopt}
            refresh={refresh}
            setNotice={vi.fn()}
            setInvite={vi.fn()}
          />
        </>,
      );
      if (scoped) {
        await screen.findByRole("heading", {
          name: "Independent Production decisions",
        });
        fireEvent.change(screen.getByLabelText("Existing app ID"), {
          target: { value: grant.application_id },
        });
        fireEvent.click(
          screen.getByRole("button", {
            name: "Load app publication grants",
          }),
        );
        await screen.findByText(
          "Recorded grant active · current admission unverified",
        );
      }
      const heading = await screen.findByRole("heading", {
        name: scoped ? "Legacy Production activation" : "Production activation",
      });
      const release = within(heading.closest("section")!);
      await release.findByText("Production " + state);
      expect(
        release.getByRole("combobox", {
          name: "Published production Web Chat",
        }),
      ).toHaveValue(webChatGrant.binding_id);
      expect(request.mock.calls.filter(([, body]) => body)).toHaveLength(0);
      const reason =
        state === "active" ? "Renew expired Web Chat" : "Release Web Chat";
      fireEvent.change(release.getByLabelText("Release review reference"), {
        target: { value: "owned-web-chat-review" },
      });
      fireEvent.change(release.getByLabelText("Activation expiry"), {
        target: { value: activationExpiry },
      });
      fireEvent.change(release.getByLabelText("Reason"), {
        target: { value: reason },
      });
      const activate = release.getByRole("button", {
        name: "Activate selected publication",
      });
      expect(activate).toBeEnabled();
      fireEvent.click(activate);
      await waitFor(() => expect(confirmation).toHaveBeenCalledOnce());
      expect(request.mock.calls.filter(([, body]) => body)).toHaveLength(0);
      confirmation.mockReturnValue(true);
      fireEvent.click(activate);
      await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
      expect(request.mock.calls.filter(([, body]) => body)).toEqual([
        [
          `/customers/${grant.tenant_id}/production`,
          {
            revision,
            state: "active",
            reason,
            evidence_ref: "owned-web-chat-review",
            expires_at: new Date(activationExpiry).getTime() / 1000,
            grants: [
              {
                binding_id: webChatGrant.binding_id,
                version_id: webChatGrant.version_id,
              },
            ],
          },
        ],
      ]);
      expect(adopt).toHaveBeenCalledWith({
        ...selected,
        production_allowed: true,
      });
      expect(release.getByText("Production active")).toBeInTheDocument();
      expect(release.getByLabelText("Release review reference")).toHaveValue(
        "",
      );
      if (scoped) {
        expect(
          screen.getByText(
            "Recorded grant active · current admission unverified",
          ),
        ).toBeInTheDocument();
        expect(
          release.getByText(
            "Activating replaces only the workspace's legacy publication grants, not its scoped Meta grants.",
          ),
        ).toBeInTheDocument();
        fireEvent.click(
          screen.getByRole("button", {
            name: "Français — Passer l’interface en français",
          }),
        );
        expect(
          release.getByRole("heading", {
            name: "Activation de production historique",
          }),
        ).toBeInTheDocument();
        expect(
          release.getByText(
            "L’activation remplace uniquement les autorisations de publication historiques de l’espace de travail, et non ses autorisations Meta ciblées.",
          ),
        ).toBeInTheDocument();
      } else {
        expect(
          screen.queryByRole("heading", {
            name: "Independent Production decisions",
          }),
        ).toBeNull();
        expect(
          request.mock.calls.some(([path]) =>
            path.includes("production-grants"),
          ),
        ).toBe(false);
      }
    },
  );

  it("uses the reusable global endpoint, exact canonical market and independently approved profile", async () => {
    const request = vi.fn(async (_path: string, body?: unknown) =>
      body ? { ...body, revision: 1 } : { rule: null },
    );
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(
      <GlobalProductionPolicy
        api={{ request } as JsonApi}
        profiles={[profile]}
      />,
    );
    expect(request).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Approved market profile"), {
      target: { value: profile.id },
    });
    await screen.findByText("No global standing rule approved");
    expect(request.mock.calls[0][0]).toContain(
      "/operator/production-standing-rule?market_profile_id=owned-profile&country=CD&sector=synthetic",
    );
    fireEvent.change(screen.getByLabelText("Rule expiry"), {
      target: { value: "2099-01-01T10:00" },
    });
    fireEvent.change(
      screen.getByLabelText("Maximum grant duration (seconds)"),
      { target: { value: "3600" } },
    );
    fireEvent.change(screen.getByLabelText("Reason"), {
      target: { value: "Independent reusable approval" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Approve reusable global rule" }),
    );
    await waitFor(() =>
      expect(request.mock.calls.some(([, body]) => !!body)).toBe(true),
    );
    expect(request.mock.calls.find(([, body]) => !!body)).toEqual([
      "/operator/production-standing-rule",
      expect.objectContaining({
        market_profile_id: profile.id,
        market,
        state: "approved",
        expected_revision: 0,
        max_grant_seconds: 3600,
      }),
      "PUT",
    ]);
  });

  it("loads workspace qualification separately and suspends the workspace without mutating grants", async () => {
    const request = vi.fn(async (path: string, body?: unknown) => {
      if (path === "/operator/production-market-profiles")
        return { items: [profile] };
      if (path.includes("production-market-qualification"))
        return { qualification: null };
      if (body) return { state: "suspended", revision: 1 };
      return { suspension: null };
    });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(
      <ScopedProduction
        api={{ request } as JsonApi}
        tenant="owned-workspace"
      />,
    );
    await screen.findByText("Workspace not qualified");
    const action = await screen.findByRole("button", {
      name: "Suspend workspace Production",
    });
    fireEvent.change(screen.getByLabelText("Suspension reason"), {
      target: { value: "Synthetic safety review" },
    });
    fireEvent.click(action);
    await waitFor(() =>
      expect(request.mock.calls.some(([, body]) => !!body)).toBe(true),
    );
    expect(request.mock.calls.find(([, body]) => !!body)).toEqual([
      "/operator/workspaces/owned-workspace/production-suspension",
      {
        expected_revision: 0,
        state: "suspended",
        reason: "Synthetic safety review",
      },
      "PUT",
    ]);
    expect(
      request.mock.calls.some(([path]) => path.includes("production-grants")),
    ).toBe(false);
  });

  it("forwards Operator scoped routes only after independent identity verification and without the legacy platform prefix", async () => {
    const fetcher = vi.fn(
      async (url: string) =>
        new Response(
          JSON.stringify(
            url.endsWith("/platform/me")
              ? { role: "operator" }
              : { grants: [], next_cursor: null },
          ),
        ),
    );
    vi.stubGlobal("fetch", fetcher);
    const api = new OperatorApi("synthetic-token", "/owned-fixture");
    const path =
      "/workspaces/owned-workspace/apps/owned-app/production-grants?limit=20";
    await expect(api.request(path)).rejects.toMatchObject({ status: 403 });
    expect(fetcher).not.toHaveBeenCalled();
    await api.request("/operator/me");
    await api.request(path);
    expect(fetcher.mock.calls[1][0]).toBe(
      "/owned-fixture/api/v1/control" + path,
    );
    const commerce =
      "/operator/workspaces/owned-workspace/apps/owned-app/providers/owned-provider/commerce/binding";
    for (const read of [
      commerce,
      commerce + "/history?limit=10&offset=0&sort=revision&order=desc",
    ]) {
      await api.request(read);
      expect(fetcher.mock.calls.at(-1)?.[0]).toBe(
        "/owned-fixture/api/v1/control" + read,
      );
      const count = fetcher.mock.calls.length;
      await expect(api.request(read, {}, "PUT")).rejects.toMatchObject({
        status: 501,
      });
      await expect(api.request(read, {}, "POST")).rejects.toMatchObject({
        status: 501,
      });
      expect(fetcher).toHaveBeenCalledTimes(count);
    }
    api.invalidate();
    await expect(api.request(path)).rejects.toMatchObject({ status: 401 });
    await expect(api.request(commerce)).rejects.toMatchObject({ status: 401 });
  });
});
