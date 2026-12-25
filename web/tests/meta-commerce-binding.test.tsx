import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ControlClient, JsonApi } from "@servinexa/api-client";
import type {
  ManagedMetaCommerceBindingView,
  ManagedMetaCommerceProposal,
  ScopedProductionGrant,
} from "@servinexa/contracts";
import MetaCommerceBinding from "../components/meta-commerce-binding";
import MetaCommerce from "../components/meta-commerce";
import NativeWhatsAppCandidate from "../components/native-whatsapp-candidate";
import { GrantAction } from "../components/scoped-production-grants";
import LanguageSwitcher from "../components/language-switcher";
import { languagePreference } from "../lib/locale";
import { render } from "./render";

vi.mock("../components/meta-embedded-signup", () => ({
  default: ({ onConnected }: { onConnected: () => void }) => (
    <button onClick={onConnected}>Refresh synthetic connections</button>
  ),
}));

const application = "a".repeat(32);
const connection = "b".repeat(32);
const target = { binding_id: "c".repeat(32), publication_id: "d".repeat(32) };
const context = {
  provider_revision: 3,
  app_id: "123",
  waba_id: "456",
  phone_number_id: "789",
  graph_version: "v27.0",
};
const root = `/connect/apps/${application}/providers/${connection}/commerce`;
const initial: ManagedMetaCommerceBindingView = {
  configured: true,
  can_save: true,
  context,
  proposal: null,
  has_active_binding: true,
};
const proposal: ManagedMetaCommerceProposal = {
  revision: 4,
  context: { ...context, ...target },
  configuration: { catalog_id: "987654", accept_order_requests: true },
  digest: "e".repeat(64),
  changed_at: 1700000000.25,
  changed_by: "owned-developer",
};
const saved = { ...initial, proposal, has_active_binding: false };
const asApi = (request: ReturnType<typeof vi.fn>) =>
  ({ request }) as unknown as JsonApi;
const panel = (api: JsonApi, view = initial, onSaved?: () => void) => (
  <MetaCommerceBinding
    api={api}
    application={application}
    connection={connection}
    initial={view}
    target={target}
    editable
    onSaved={onSaved}
  />
);
const grant: ScopedProductionGrant = {
  tenant_id: "owned-workspace",
  application_id: application,
  ...target,
  revision: 2,
  state: "active",
  fingerprint: "a".repeat(64),
  market: {
    country: "CD",
    sector: "synthetic",
    channel: "whatsapp",
    provider: "meta_cloud",
    runtime_placement: "managed_gcp",
    processing_region: "synthetic-region",
  },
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

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("local managed commerce proposals", () => {
  it.each(["en", "fr"])(
    "requires an explicit local save and pause acknowledgement in %s",
    async (language) => {
      localStorage.setItem(languagePreference, language);
      const request = vi.fn(async () => saved);
      const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
      render(panel(asApi(request)));
      const catalog = screen.getByLabelText(
        language === "fr"
          ? "Identifiant du catalogue Meta existant"
          : "Existing Meta catalog ID",
      );
      fireEvent.change(catalog, { target: { value: "987654" } });
      fireEvent.change(
        screen.getByLabelText(
          language === "fr"
            ? "Recueillir les demandes de panier"
            : "Collect submitted-cart requests",
        ),
        { target: { value: "true" } },
      );
      expect(request).not.toHaveBeenCalled();
      const save = screen.getByRole("button", {
        name:
          language === "fr"
            ? "Enregistrer la configuration commerciale"
            : "Save commerce setup",
      });
      fireEvent.click(save);
      expect(request).not.toHaveBeenCalled();
      expect(catalog).toHaveValue("987654");
      confirm.mockReturnValue(true);
      fireEvent.click(save);
      await waitFor(() => expect(request).toHaveBeenCalledOnce());
      expect(request).toHaveBeenCalledWith(
        root + "/binding",
        {
          expected_revision: 0,
          context: { ...context, ...target },
          configuration: { catalog_id: "987654", accept_order_requests: true },
          acknowledge_pause: true,
        },
        "PUT",
      );
      await screen.findByText(
        language === "fr"
          ? "Configuration commerciale enregistrée, mais non activée. Demandez une décision d’activation distincte."
          : "Commerce setup saved, not activated. Request a separate activation decision.",
      );
      expect(request).toHaveBeenCalledOnce();
    },
  );

  it("displays managed setup before commerce is configured without making provider calls", async () => {
    const request = vi.fn(async () => ({
      configured: false,
      has_requests: false,
      catalog_id: null,
      accepts_order_requests: false,
      binding: initial,
    }));
    render(
      <MetaCommerce
        client={asApi(request) as ControlClient}
        application={application}
        connection={connection}
        editable
        binding={target}
      />,
    );
    await screen.findByRole("heading", {
      name: "Managed WhatsApp commerce setup",
    });
    expect(request).toHaveBeenCalledExactlyOnceWith(root);
  });

  it("retains edits across language changes and only removes configuration through an explicit tombstone", async () => {
    const request = vi.fn(async () => ({
      ...saved,
      proposal: { ...proposal, revision: 5, configuration: null },
    }));
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(
      <>
        <LanguageSwitcher />
        {panel(asApi(request), saved)}
      </>,
    );
    fireEvent.change(screen.getByLabelText("Existing Meta catalog ID"), {
      target: { value: "333" },
    });
    fireEvent.click(
      screen.getByRole("button", {
        name: "Français — Passer l’interface en français",
      }),
    );
    expect(
      screen.getByLabelText("Identifiant du catalogue Meta existant"),
    ).toHaveValue("333");
    expect(request).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("button", {
        name: "Retirer la configuration commerciale",
      }),
    );
    await waitFor(() => expect(request).toHaveBeenCalledOnce());
    expect(request.mock.calls[0]).toEqual([
      root + "/binding",
      {
        expected_revision: 4,
        context: { ...context, ...target },
        configuration: null,
        acknowledge_pause: true,
      },
      "PUT",
    ]);
    await screen.findByText(
      "Configuration commerciale retirée. Les enregistrements précédents sont conservés.",
    );
  });

  it.each(["response lost", "MANAGED_META_COMMERCE_REVISION_CONFLICT"])(
    "resynchronizes activation after %s without retrying the write",
    async (failure) => {
      const onSaved = vi.fn();
      const request = vi.fn(
        async (_path: string, _body?: unknown, method?: string) => {
          if (method === "PUT") throw new Error(failure);
          return saved;
        },
      );
      const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
      render(panel(asApi(request), initial, onSaved));
      fireEvent.change(screen.getByLabelText("Existing Meta catalog ID"), {
        target: { value: "987654" },
      });
      const save = screen.getByRole("button", { name: "Save commerce setup" });
      fireEvent.click(save);
      await screen.findByText(
        failure === "response lost"
          ? "The saved outcome is unconfirmed. Reload the saved commerce setup before another change."
          : "Another commerce setup was saved. Reload the current setup before making another change.",
      );
      expect(save).toBeDisabled();
      expect(onSaved).not.toHaveBeenCalled();
      fireEvent.click(save);
      expect(request).toHaveBeenCalledOnce();
      confirm.mockReturnValue(false);
      fireEvent.click(
        screen.getByRole("button", { name: "Reload saved commerce setup" }),
      );
      expect(request).toHaveBeenCalledOnce();
      confirm.mockReturnValue(true);
      fireEvent.click(
        screen.getByRole("button", { name: "Reload saved commerce setup" }),
      );
      await waitFor(() => expect(save).toBeEnabled());
      expect(onSaved).toHaveBeenCalledOnce();
      expect(request.mock.calls).toEqual([
        [root + "/binding", expect.any(Object), "PUT"],
        [root + "/binding"],
      ]);
    },
  );

  it.each(["en", "fr"])(
    "explains a stale setup in %s without retrying its save",
    async (language) => {
      localStorage.setItem(languagePreference, language);
      const request = vi.fn(async () => {
        throw new Error("MANAGED_META_COMMERCE_CONTEXT_CHANGED");
      });
      vi.spyOn(window, "confirm").mockReturnValue(true);
      render(panel(asApi(request)));
      fireEvent.change(
        screen.getByLabelText(
          language === "fr"
            ? "Identifiant du catalogue Meta existant"
            : "Existing Meta catalog ID",
        ),
        {
          target: { value: "987654" },
        },
      );
      const save = screen.getByRole("button", {
        name:
          language === "fr"
            ? "Enregistrer la configuration commerciale"
            : "Save commerce setup",
      });
      fireEvent.click(save);
      await screen.findByText(
        language === "fr"
          ? "La connexion ou le parcours publié a changé. Rechargez la configuration commerciale enregistrée avant toute autre modification."
          : "The connection or published workflow changed. Reload the saved commerce setup before another change.",
      );
      expect(save).toBeDisabled();
      expect(request).toHaveBeenCalledOnce();
    },
  );

  it("preserves unsaved setup edits when local status refreshes for the same scope", () => {
    const request = vi.fn();
    const api = asApi(request);
    const { rerender } = render(panel(api));
    fireEvent.change(screen.getByLabelText("Existing Meta catalog ID"), {
      target: { value: "987654" },
    });
    rerender(panel(api, { ...initial, context: { ...context } }));
    expect(screen.getByLabelText("Existing Meta catalog ID")).toHaveValue(
      "987654",
    );
    expect(request).not.toHaveBeenCalled();
  });

  it("keeps an uncertain connection save fenced when switching workflows away and back", async () => {
    const request = vi.fn(async () => {
      throw new Error("response lost");
    });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const api = asApi(request);
    const { rerender } = render(panel(api));
    fireEvent.change(screen.getByLabelText("Existing Meta catalog ID"), {
      target: { value: "987654" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Save commerce setup" }),
    );
    await screen.findByText(
      "The saved outcome is unconfirmed. Reload the saved commerce setup before another change.",
    );
    rerender(
      <MetaCommerceBinding
        api={api}
        application={application}
        connection={connection}
        initial={initial}
        target={{ ...target, publication_id: "f".repeat(32) }}
        editable
      />,
    );
    rerender(panel(api));
    expect(
      screen.getByRole("button", { name: "Save commerce setup" }),
    ).toBeDisabled();
    expect(screen.getByLabelText("Existing Meta catalog ID")).toHaveValue(
      "987654",
    );
    expect(request).toHaveBeenCalledOnce();
  });

  it.each(["publication", "provider"] as const)(
    "can update a removed setup after its %s context changes",
    async (changed) => {
      const currentTarget =
        changed === "publication"
          ? { ...target, publication_id: "f".repeat(32) }
          : target;
      const currentContext =
        changed === "provider"
          ? { ...context, provider_revision: 4, phone_number_id: "999" }
          : context;
      const removed = {
        ...saved,
        context: currentContext,
        proposal: { ...proposal, configuration: null },
      };
      const request = vi.fn(async () => ({
        ...removed,
        proposal: {
          ...removed.proposal,
          revision: 5,
          context: { ...currentContext, ...currentTarget },
        },
      }));
      vi.spyOn(window, "confirm").mockReturnValue(true);
      render(
        <MetaCommerceBinding
          api={asApi(request)}
          application={application}
          connection={connection}
          initial={removed}
          target={currentTarget}
          editable
        />,
      );
      fireEvent.click(
        screen.getByRole("button", { name: "Remove saved commerce setup" }),
      );
      await waitFor(() => expect(request).toHaveBeenCalledOnce());
      expect(request.mock.calls[0]).toEqual([
        root + "/binding",
        {
          expected_revision: 4,
          context: { ...currentContext, ...currentTarget },
          configuration: null,
          acknowledge_pause: true,
        },
        "PUT",
      ]);
    },
  );

  it("refreshes status in place while preserving saved feedback and keyboard focus", async () => {
    let view = initial;
    const request = vi.fn(
      async (path: string, _body?: unknown, method?: string) => {
        if (method === "PUT") {
          view = saved;
          return view;
        }
        return {
          configured: false,
          has_requests: false,
          catalog_id: null,
          accepts_order_requests: false,
          binding: view,
        };
      },
    );
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(
      <MetaCommerce
        client={asApi(request) as ControlClient}
        application={application}
        connection={connection}
        editable
        binding={target}
      />,
    );
    const setup = await screen.findByRole("region", {
      name: "Managed WhatsApp commerce setup",
    });
    const catalog = screen.getByLabelText("Existing Meta catalog ID");
    fireEvent.change(catalog, { target: { value: "987654" } });
    catalog.focus();
    fireEvent.submit(
      screen
        .getByRole("button", { name: "Save commerce setup" })
        .closest("form")!,
    );
    await screen.findByText(
      "Commerce setup saved, not activated. Request a separate activation decision.",
    );
    await waitFor(() =>
      expect(request.mock.calls.filter(([path]) => path === root)).toHaveLength(
        2,
      ),
    );
    expect(
      screen.getByRole("region", { name: "Managed WhatsApp commerce setup" }),
    ).toBe(setup);
    expect(catalog).toHaveFocus();
  });

  it.each([
    ["unsaved", false],
    ["uncertain", false],
    ["unsaved", true],
    ["uncertain", true],
  ] as const)(
    "keeps explicit selections and %s setup across onboarding/history refreshes (initially empty: %s)",
    async (mode, initiallyEmpty) => {
      let providerStage = initiallyEmpty ? 0 : 1;
      const provider = {
        id: connection,
        name: "Original merchant",
        provider: "meta_cloud",
        environment: "production",
        revision: 3,
        assets: context,
      };
      const request = vi.fn(
        async (path: string, _body?: unknown, method?: string) => {
          if (method === "PUT") throw new Error("response lost");
          if (path.endsWith("/providers"))
            return {
              items:
                providerStage === 0
                  ? []
                  : providerStage === 2
                    ? [
                        {
                          ...provider,
                          id: "0".repeat(32),
                          name: "New merchant",
                        },
                        provider,
                      ]
                    : [provider],
            };
          return {
            configured: false,
            has_requests: false,
            catalog_id: null,
            accepts_order_requests: false,
            binding: initial,
          };
        },
      );
      const client = {
        request,
        bindings: vi.fn(async () => ({
          items: [
            {
              id: target.binding_id,
              account_id: connection,
              version_id: target.publication_id,
              channel: "whatsapp",
              execution_mode: "production",
            },
          ],
        })),
      } as unknown as ControlClient;
      vi.spyOn(window, "confirm").mockReturnValue(true);
      const versions = [{ id: target.publication_id, version: 1 }];
      const candidate = (publications = versions) => (
        <NativeWhatsAppCandidate
          client={client}
          appId={application}
          versions={publications}
          publisher
          providerKind="meta_cloud"
          tenant="owned-workspace"
          actor="owned-developer"
          metaOnboarding
        />
      );
      const { rerender } = render(candidate());
      if (initiallyEmpty) {
        await waitFor(() => expect(client.bindings).toHaveBeenCalledOnce());
        providerStage = 1;
        fireEvent.click(
          screen.getByRole("button", { name: "Refresh synthetic connections" }),
        );
      }
      const catalog = await screen.findByLabelText("Existing Meta catalog ID");
      // The field renders before the binding loads; typing into the disabled
      // fieldset (or before its reset) loses the edit on slow runners.
      await waitFor(() => expect(catalog).toBeEnabled(), { timeout: 5000 });
      fireEvent.change(catalog, { target: { value: "987654" } });
      if (mode === "uncertain") {
        fireEvent.click(
          screen.getByRole("button", { name: "Save commerce setup" }),
        );
        await screen.findByText(
          "The saved outcome is unconfirmed. Reload the saved commerce setup before another change.",
          {},
          { timeout: 5000 },
        );
      }
      providerStage = 2;
      fireEvent.click(
        screen.getByRole("button", { name: "Refresh synthetic connections" }),
      );
      await screen.findByRole("option", { name: "New merchant" });
      expect(
        screen.getByRole("combobox", { name: "Meta provider connection" }),
      ).toHaveValue(connection);
      rerender(candidate([{ id: "e".repeat(32), version: 2 }, ...versions]));
      expect(
        screen.getByRole("combobox", { name: "WhatsApp published version" }),
      ).toHaveValue(target.publication_id);
      expect(screen.getByLabelText("Existing Meta catalog ID")).toHaveValue(
        "987654",
      );
      if (mode === "uncertain")
        expect(
          screen.getByRole("button", { name: "Save commerce setup" }),
        ).toBeDisabled();
    },
  );

  it("does not clear an unconfirmed save through an unrelated status refresh", async () => {
    const request = vi.fn(async () => {
      throw new Error("response lost");
    });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const api = asApi(request);
    const { rerender } = render(panel(api));
    fireEvent.change(screen.getByLabelText("Existing Meta catalog ID"), {
      target: { value: "987654" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Save commerce setup" }),
    );
    await screen.findByText(
      "The saved outcome is unconfirmed. Reload the saved commerce setup before another change.",
    );
    rerender(panel(api, { ...initial, context: { ...context } }));
    expect(
      screen.getByRole("button", { name: "Save commerce setup" }),
    ).toBeDisabled();
    expect(request).toHaveBeenCalledOnce();
  });

  it("prevents duplicate saves and ignores a pending result after changing connection", async () => {
    let finish!: (value: ManagedMetaCommerceBindingView) => void;
    const request = vi.fn(
      () =>
        new Promise<ManagedMetaCommerceBindingView>((resolve) => {
          finish = resolve;
        }),
    );
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const api = asApi(request);
    const { rerender } = render(panel(api));
    fireEvent.change(screen.getByLabelText("Existing Meta catalog ID"), {
      target: { value: "987654" },
    });
    const form = screen
      .getByRole("button", { name: "Save commerce setup" })
      .closest("form")!;
    fireEvent.submit(form);
    fireEvent.submit(form);
    expect(request).toHaveBeenCalledOnce();
    rerender(
      <MetaCommerceBinding
        api={api}
        application={application}
        connection={"f".repeat(32)}
        initial={{
          ...initial,
          context: { ...context, provider_revision: 1, phone_number_id: "999" },
        }}
        target={target}
        editable
      />,
    );
    await act(async () => {
      finish(saved);
    });
    expect(screen.getByLabelText("Existing Meta catalog ID")).toHaveValue("");
    expect(
      screen.queryByText(
        "Commerce setup saved, not activated. Request a separate activation decision.",
      ),
    ).toBeNull();
    expect(
      screen.getByRole("button", { name: "Save commerce setup" }),
    ).toBeEnabled();
  });

  it("allows read-only full history inspection without granting save or provider authority", async () => {
    const request = vi.fn(async (_path: string, _body?: unknown) => ({
      items: [proposal],
      total: 1,
    }));
    render(
      <MetaCommerceBinding
        api={asApi(request)}
        application={application}
        connection={connection}
        initial={{ ...saved, can_save: false }}
        target={target}
        editable={false}
      />,
    );
    expect(
      screen.getByRole("button", { name: "Save commerce setup" }),
    ).toBeDisabled();
    expect(request).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("Commerce setup history"));
    await screen.findByRole("table", { name: "Commerce setup history" });
    expect(request).toHaveBeenCalledExactlyOnceWith(
      root + "/binding/history?limit=10&offset=0&sort=revision&order=desc",
    );
    expect(
      screen.getAllByRole("button", { name: /Copy Publication ID/ }),
    ).toHaveLength(2);
    expect(request.mock.calls.every(([, body]) => body === undefined)).toBe(
      true,
    );
  });
});

describe("Operator commerce review", () => {
  it.each(["en", "fr"])(
    "explains an unavailable receipt schema in %s without retrying approval",
    async (language) => {
      localStorage.setItem(languagePreference, language);
      const request = vi.fn(async (path: string, body?: unknown) => {
        if (body) throw new Error("META_COMMERCE_SCHEMA_NOT_APPROVED");
        if (path.endsWith("/commerce/binding")) return saved;
        return {
          grant,
          admission: "denied",
          approval_context: {
            eligibility_digest: "f".repeat(64),
            provider_connection_id: connection,
            configuration_revision: 4,
          },
        };
      });
      vi.spyOn(window, "confirm").mockReturnValue(true);
      render(
        <GrantAction
          api={asApi(request)}
          target={grant}
          grant={grant}
          name="Owned publication"
          operator
          changed={vi.fn(async () => {})}
        />,
      );
      fireEvent.click(
        screen.getByText(
          language === "fr"
            ? "Vérifier les détails de l’activation de Owned publication"
            : "Review activation details for Owned publication",
        ),
      );
      fireEvent.click(await screen.findByRole("checkbox"));
      fireEvent.change(
        screen.getByLabelText(
          language === "fr"
            ? "Expiration de l’activation"
            : "Activation expiry",
        ),
        {
          target: {
            value: new Date(Date.now() + 86400000).toISOString().slice(0, 16),
          },
        },
      );
      fireEvent.change(
        screen.getByLabelText(language === "fr" ? "Motif" : "Reason"),
        { target: { value: "Review synthetic storage prerequisites" } },
      );
      const approve = screen.getByRole("button", {
        name:
          language === "fr"
            ? "Approuver l’activation de Owned publication"
            : "Approve activation for Owned publication",
      });
      fireEvent.click(approve);
      await screen.findByText(
        language === "fr"
          ? "Le stockage du commerce WhatsApp est indisponible. Un opérateur Servinexa doit terminer la configuration du schéma approuvée séparément."
          : "WhatsApp commerce storage is unavailable. A Servinexa Operator must complete the separately approved schema setup.",
      );
      expect(approve).toBeDisabled();
      expect(request.mock.calls.filter(([, body]) => !!body)).toHaveLength(1);
    },
  );

  it.each(["en", "fr"])(
    "approves only the setup actually reviewed, retaining its exact digest in %s",
    async (language) => {
      localStorage.setItem(languagePreference, language);
      const digest = "f".repeat(64);
      const request = vi.fn(async (path: string, body?: unknown) => {
        if (body)
          return {
            outcome: "active",
            grant: { ...grant, revision: 3 },
            blockers: [],
          };
        if (path.endsWith("/commerce/binding")) return saved;
        return {
          grant,
          admission: "denied",
          approval_context: {
            eligibility_digest: digest,
            provider_connection_id: connection,
            configuration_revision: 4,
          },
        };
      });
      vi.spyOn(window, "confirm").mockReturnValue(true);
      render(
        <GrantAction
          api={asApi(request)}
          target={grant}
          grant={grant}
          name="Owned publication"
          operator
          changed={vi.fn(async () => {})}
        />,
      );
      const approve = screen.getByRole("button", {
        name:
          language === "fr"
            ? "Approuver l’activation de Owned publication"
            : "Approve activation for Owned publication",
      });
      expect(approve).toBeDisabled();
      expect(request).not.toHaveBeenCalled();
      fireEvent.click(
        screen.getByText(
          language === "fr"
            ? "Vérifier les détails de l’activation de Owned publication"
            : "Review activation details for Owned publication",
        ),
      );
      const reviewed = await screen.findByRole("checkbox", {
        name:
          language === "fr"
            ? "J’ai vérifié cette configuration commerciale et son parcours exact."
            : "I reviewed this commerce setup and its exact workflow.",
      });
      fireEvent.change(
        screen.getByLabelText(
          language === "fr"
            ? "Expiration de l’activation"
            : "Activation expiry",
        ),
        {
          target: {
            value: new Date(Date.now() + 86400000).toISOString().slice(0, 16),
          },
        },
      );
      fireEvent.change(
        screen.getByLabelText(language === "fr" ? "Motif" : "Reason"),
        { target: { value: "Reviewed synthetic setup" } },
      );
      expect(approve).toBeDisabled();
      fireEvent.click(reviewed);
      expect(approve).toBeEnabled();
      fireEvent.click(approve);
      await waitFor(() =>
        expect(request.mock.calls.filter(([, body]) => !!body)).toHaveLength(1),
      );
      expect(request.mock.calls.find(([, body]) => !!body)?.[1]).toMatchObject({
        expected_revision: 2,
        expected_eligibility_digest: digest,
      });
    },
  );

  it("blocks approval of a changed proposal while preserving historical revocation", async () => {
    const request = vi.fn(async (path: string, body?: unknown) => {
      if (body)
        return {
          outcome: "revoked",
          grant: { ...grant, state: "revoked" },
          blockers: [],
        };
      if (path.endsWith("/commerce/binding"))
        return { ...saved, proposal: { ...proposal, revision: 5 } };
      return {
        grant,
        admission: "denied",
        approval_context: {
          eligibility_digest: "f".repeat(64),
          provider_connection_id: connection,
          configuration_revision: 4,
        },
      };
    });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(
      <GrantAction
        api={asApi(request)}
        target={grant}
        grant={grant}
        name="Owned publication"
        operator
        changed={vi.fn(async () => {})}
      />,
    );
    fireEvent.click(
      screen.getByText("Review activation details for Owned publication"),
    );
    await screen.findByText(
      "Current approval details could not be verified. Reload them before approving. Revocation remains available.",
    );
    expect(
      screen.getByRole("button", {
        name: "Approve activation for Owned publication",
      }),
    ).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Reason"), {
      target: { value: "Revoke retained grant" },
    });
    fireEvent.click(
      screen.getByRole("button", {
        name: "Revoke activation for Owned publication",
      }),
    );
    await waitFor(() =>
      expect(request.mock.calls.filter(([, body]) => !!body)).toHaveLength(1),
    );
    expect(request.mock.calls.find(([, body]) => !!body)?.[0]).toMatch(
      /\/revoke$/,
    );
  });
});
