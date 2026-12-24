import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { ApiError, type ControlClient } from "@servinexa/api-client";
import type {
  ApplicationAvailability,
  AvailabilityRecord,
} from "@servinexa/contracts";
import ScopedAvailability, {
  AvailabilityAuditAction,
  AvailabilityAuditDetails,
} from "../components/scoped-availability";
import AppSettings from "../components/app-settings";
import LanguageSwitcher from "../components/language-switcher";
import type { Application, Identity } from "../lib/menu";
import type { JsonApi } from "../lib/api";
import { render } from "./render";

const app = {
  id: "synthetic-app",
  name: "Synthetic help",
  published_version: 3,
};
const active: AvailabilityRecord = {
  state: "active",
  revision: 4,
  changed_at: 1700000000,
  changed_by: "synthetic-admin",
  reason: "Exact authored reason — Cancel",
};
function result(
  availability: AvailabilityRecord = active,
  extra: Partial<ApplicationAvailability> = {},
): ApplicationAvailability {
  return {
    application_id: app.id,
    scope: "app",
    version_id: null,
    version: 3,
    availability,
    application_availability: availability,
    binding_count: 2,
    ...extra,
  };
}
function client(initial = result()) {
  return {
    request: vi.fn(async () => ({ configured: false })),
    availability: vi.fn(async () => initial),
    changeAvailability: vi.fn(
      async (
        _id: string,
        source: {
          state: AvailabilityRecord["state"];
          reason: string;
          revision: number;
          version_id?: string;
        },
      ) =>
        result(
          {
            ...initial.availability,
            ...source,
            revision: source.revision + 1,
          },
          source.version_id
            ? {
                scope: "version",
                version_id: source.version_id,
                application_availability: initial.application_availability,
              }
            : {},
        ),
    ),
  };
}
async function openAction(name: string) {
  const action = await screen.findByRole("button", { name });
  await waitFor(() => expect(action).toBeEnabled());
  action.focus();
  fireEvent.click(action);
  return within(screen.getByRole("dialog"));
}
const changeReason = (
  dialog: ReturnType<typeof within>,
  value = "Synthetic maintenance",
) =>
  fireEvent.change(
    dialog.getByRole("textbox", { name: /Reason for availability change/ }),
    {
      target: { value },
    },
  );

describe("scoped serving availability", () => {
  it("presents payment audit source codes as localized UAT outcomes without asserting production payment", () => {
    const cases = [
      [
        "payment.create.retry_requested",
        "UAT payment retry requested (previous request not sent)",
        "Nouvel essai de paiement UAT demandé (demande précédente non envoyée)",
      ],
      [
        "payment.create.fenced",
        "UAT payment request recorded",
        "Demande de paiement UAT enregistrée",
      ],
      [
        "payment.create.unknown",
        "UAT payment outcome uncertain — awaiting automatic confirmation",
        "Résultat du paiement UAT incertain — en attente de confirmation automatique",
      ],
      [
        "payment.create.not_sent",
        "UAT payment request not sent",
        "Demande de paiement UAT non envoyée",
      ],
      [
        "payment.create.pending",
        "UAT payment pending",
        "Paiement UAT en attente",
      ],
      [
        "payment.verify.requested",
        "UAT payment verification requested",
        "Vérification du paiement UAT demandée",
      ],
      [
        "payment.verify.automatic_requested",
        "Automatic UAT payment status check requested",
        "Contrôle automatique du statut du paiement UAT demandé",
      ],
      [
        "payment.verify.automatic_paused",
        "Automatic UAT payment checks paused or slowed — recovery follows the connection policy: scheduled merchant API checks or matching provider callbacks",
        "Contrôles automatiques du paiement UAT suspendus ou espacés — la reprise suit la politique de connexion : contrôles planifiés de l’API du marchand ou notifications correspondantes du prestataire",
      ],
      [
        "payment.callback.received",
        "UAT payment callback received — sender not authenticated",
        "Notification de paiement UAT reçue — origine non authentifiée",
      ],
      [
        "payment.callback.paid",
        "Unsigned UAT payment callback: paid (test only)",
        "Notification de paiement UAT non signée : payé (test uniquement)",
      ],
      [
        "payment.callback.failed",
        "Unsigned UAT payment callback: failed",
        "Notification de paiement UAT non signée : échec",
      ],
      [
        "payment.callback.conflict",
        "UAT payment callback conflict — recorded result preserved",
        "Conflit de notification de paiement UAT — résultat enregistré conservé",
      ],
      [
        "payment.receipt.uncertain",
        "Payment receipt delivery uncertain — reconciliation required",
        "Livraison du reçu de paiement incertaine — rapprochement nécessaire",
      ],
      [
        "payment.receipt.delivered",
        "Payment receipt recorded by recipient",
        "Reçu de paiement enregistré par le destinataire",
      ],
      [
        "payment.verify.paid",
        "UAT payment verification: paid (test only)",
        "Vérification du paiement UAT : payé (test uniquement)",
      ],
      [
        "payment.verify.pending",
        "UAT payment verification: pending",
        "Vérification du paiement UAT : en attente",
      ],
      [
        "payment.verify.failed",
        "UAT payment verification: failed",
        "Vérification du paiement UAT : échec",
      ],
      [
        "payment.verify.conflict",
        "UAT verification disagrees with the recorded payment",
        "La vérification UAT diffère du paiement enregistré",
      ],
      [
        "payment.verify.unavailable",
        "UAT payment verification unavailable — outcome unconfirmed",
        "Vérification du paiement UAT indisponible — résultat non confirmé",
      ],
    ];
    render(
      <>
        <LanguageSwitcher />
        {cases.map(([action]) => (
          <p key={action}>
            <AvailabilityAuditAction action={action} />
          </p>
        ))}
      </>,
    );
    for (const [action, english] of cases) {
      expect(screen.getByText(english)).toBeVisible();
      expect(screen.queryByText(action)).toBeNull();
    }
    fireEvent.click(
      screen.getByRole("button", {
        name: "Français — Passer l’interface en français",
      }),
    );
    for (const [, , french] of cases)
      expect(screen.getByText(french)).toBeVisible();
  });

  it("localizes lifecycle audit actions even without optional details and preserves unrelated action text", () => {
    render(
      <>
        <LanguageSwitcher />
        <p>
          <AvailabilityAuditAction action="app.availability.paused" />
        </p>
        <p>
          <AvailabilityAuditAction action="version.availability.unpublished" />
        </p>
        <p>
          <AvailabilityAuditAction action="version.availability.active" />
        </p>
        <p>
          <AvailabilityAuditAction action="Cancel" />
        </p>
      </>,
    );
    expect(screen.getByText("App availability paused")).toBeInTheDocument();
    expect(screen.getByText("Version unpublished")).toBeInTheDocument();
    expect(
      screen.getByText("Version availability restored"),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", {
        name: "Français — Passer l’interface en français",
      }),
    );
    expect(
      screen.getByText("Disponibilité de l’application suspendue"),
    ).toBeInTheDocument();
    expect(screen.getByText("Version dépubliée")).toBeInTheDocument();
    expect(
      screen.getByText("Disponibilité de la version rétablie"),
    ).toBeInTheDocument();
    expect(screen.getByText("Cancel")).toBeInTheDocument();
  });

  it("requires a reason and explicit confirmation, submits the loaded revision and restores focus on cancel", async () => {
    const api = client(),
      updated = vi.fn();
    render(
      <ScopedAvailability client={api} app={app} admin onUpdated={updated} />,
    );
    expect(await screen.findByText("Channel bindings: 2")).toBeInTheDocument();
    expect(screen.getByText(active.reason)).toBeInTheDocument();
    expect(
      screen.getByText(/Available does not mean production is activated/),
    ).toBeInTheDocument();
    let dialog = await openAction("Pause availability");
    expect(
      dialog.queryByText("Last availability change"),
    ).not.toBeInTheDocument();
    expect(dialog.queryByText("Last reason")).not.toBeInTheDocument();
    expect(
      dialog.queryByText("Latest publication: v3"),
    ).not.toBeInTheDocument();
    expect(screen.getByText(active.reason)).toBeInTheDocument();
    expect(screen.getByText("Latest publication: v3")).toBeInTheDocument();
    const confirm = dialog.getByRole("button", {
      name: "Confirm: Pause availability",
    });
    expect(confirm).toBeDisabled();
    changeReason(dialog, "   ");
    expect(confirm).toBeDisabled();
    expect(api.changeAvailability).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Pause availability" }),
      ).toHaveFocus(),
    );
    dialog = await openAction("Pause availability");
    expect(
      dialog.getByText(/Already admitted conversations may continue/),
    ).toBeInTheDocument();
    changeReason(dialog, " Synthetic maintenance ");
    fireEvent.click(
      dialog.getByRole("button", { name: "Confirm: Pause availability" }),
    );
    await screen.findByText(
      "Availability updated. Publications, bindings and production permissions were not changed.",
    );
    expect(api.changeAvailability).toHaveBeenCalledExactlyOnceWith(app.id, {
      state: "paused",
      revision: 4,
      reason: "Synthetic maintenance",
    });
    expect(updated).toHaveBeenLastCalledWith(
      expect.objectContaining({
        availability: expect.objectContaining({ state: "paused", revision: 5 }),
      }),
    );
    expect(api.availability).toHaveBeenCalledTimes(1);
  });

  it("explains destructive unpublishing and explicitly restores availability without publishing or approving production", async () => {
    const api = client();
    render(<ScopedAvailability client={api} app={app} admin />);
    let dialog = await openAction("Unpublish");
    expect(
      dialog.getByText(/Unpublishing retains published version data/),
    ).toBeInTheDocument();
    expect(
      dialog.getByText(/New and existing channel requests are blocked/),
    ).toBeInTheDocument();
    changeReason(dialog);
    fireEvent.click(dialog.getByRole("button", { name: "Confirm: Unpublish" }));
    await screen.findByRole("button", { name: "Restore availability" });
    expect(
      screen.queryByRole("button", { name: "Pause availability" }),
    ).not.toBeInTheDocument();
    dialog = await openAction("Restore availability");
    expect(
      dialog.getByText(/Only still-valid approvals remain applicable/),
    ).toBeInTheDocument();
    expect(
      dialog.getByText(
        /does not publish a version or grant production permission/,
      ),
    ).toBeInTheDocument();
    changeReason(dialog, "Approved maintenance complete");
    fireEvent.click(
      dialog.getByRole("button", { name: "Confirm: Restore availability" }),
    );
    await waitFor(() =>
      expect(api.changeAvailability).toHaveBeenCalledTimes(2),
    );
    expect(api.changeAvailability).toHaveBeenLastCalledWith(app.id, {
      state: "active",
      revision: 5,
      reason: "Approved maintenance complete",
    });
  });

  it("manages an unbound individual version while making the parent restriction unmistakable", async () => {
    const api = client(
      result(active, {
        scope: "version",
        version_id: "immutable-version-id",
        version: 2,
        binding_count: 0,
        application_availability: { ...active, state: "unpublished" },
      }),
    );
    const close = vi.fn();
    render(
      <ScopedAvailability
        client={api}
        app={app}
        admin
        version={{ id: "immutable-version-id", number: 2 }}
        onClose={close}
      />,
    );
    const dialog = within(
      screen.getByRole("dialog", { name: "Version 2 availability" }),
    );
    expect(await dialog.findByText("Channel bindings: 0")).toBeInTheDocument();
    expect(api.availability).toHaveBeenCalledWith(
      app.id,
      "immutable-version-id",
    );
    expect(
      dialog.getByText(/Parent app availability: Unpublished/),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(dialog.getByRole("button", { name: "Close" })).toHaveFocus(),
    );
    expect(
      dialog.getByText(/App-level restrictions override/),
    ).toBeInTheDocument();
    expect(dialog.getByText("Last reason")).toBeInTheDocument();
    expect(dialog.getByText(active.reason)).toBeInTheDocument();
    fireEvent.click(dialog.getByRole("button", { name: "Pause availability" }));
    await waitFor(() => expect(dialog.getByRole("textbox")).toHaveFocus());
    expect(
      dialog.queryByText("Last availability change"),
    ).not.toBeInTheDocument();
    expect(dialog.queryByText("Last reason")).not.toBeInTheDocument();
    expect(dialog.queryByText(active.reason)).not.toBeInTheDocument();
    changeReason(dialog);
    fireEvent.click(
      dialog.getByRole("button", { name: "Confirm: Pause availability" }),
    );
    await dialog.findByText(
      "Availability updated. Publications, bindings and production permissions were not changed.",
    );
    expect(api.changeAvailability).toHaveBeenCalledExactlyOnceWith(app.id, {
      version_id: "immutable-version-id",
      state: "paused",
      revision: 4,
      reason: "Synthetic maintenance",
    });
    expect(
      dialog.getByText(/Parent app availability: Unpublished/),
    ).toBeInTheDocument();
    expect(screen.queryByText("immutable-version-id")).not.toBeInTheDocument();
    await waitFor(() =>
      expect(dialog.getByRole("button", { name: "Close" })).toHaveFocus(),
    );
    fireEvent.click(dialog.getByRole("button", { name: "Close" }));
    expect(close).toHaveBeenCalledOnce();
  });

  it.each(["editor", "viewer"])(
    "keeps availability inspectable but read-only for a %s",
    async () => {
      const api = client();
      render(<ScopedAvailability client={api} app={app} admin={false} />);
      expect(
        await screen.findByRole("button", { name: "Pause availability" }),
      ).toBeDisabled();
      expect(screen.getByRole("button", { name: "Unpublish" })).toBeDisabled();
      expect(
        screen.getByText(
          /Changing availability requires this workspace’s developer account/,
        ),
      ).toBeInTheDocument();
      expect(screen.getByText(active.reason)).toBeInTheDocument();
      expect(api.changeAvailability).not.toHaveBeenCalled();
    },
  );

  it("disables changes before the first publication", async () => {
    const api = client();
    render(
      <ScopedAvailability
        client={api}
        app={{ ...app, published_version: 0 }}
        admin
      />,
    );
    expect(
      await screen.findByRole("button", { name: "Pause availability" }),
    ).toBeDisabled();
    expect(
      screen.getByText(/Publish a version before managing availability/),
    ).toBeInTheDocument();
    expect(api.changeAvailability).not.toHaveBeenCalled();
  });

  it("does not retry a stale write, reloads only availability, and requires review of the new revision", async () => {
    const api = client();
    api.changeAvailability.mockRejectedValueOnce(
      new ApiError(409, "AVAILABILITY_CONFLICT"),
    );
    api.availability
      .mockResolvedValueOnce(result())
      .mockResolvedValue(result({ ...active, revision: 9 }));
    render(<ScopedAvailability client={api} app={app} admin />);
    let dialog = await openAction("Pause availability");
    changeReason(dialog, "Keep this reason");
    fireEvent.click(
      dialog.getByRole("button", { name: "Confirm: Pause availability" }),
    );
    expect(await dialog.findByRole("alert")).toHaveTextContent(
      /Your working edits are preserved/,
    );
    expect(dialog.getByRole("textbox")).toHaveValue("Keep this reason");
    expect(
      dialog.queryByRole("button", { name: "Confirm: Pause availability" }),
    ).not.toBeInTheDocument();
    expect(api.changeAvailability).toHaveBeenCalledTimes(1);
    fireEvent.click(
      dialog.getByRole("button", { name: "Reload availability" }),
    );
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    dialog = await openAction("Pause availability");
    expect(dialog.getByRole("textbox")).toHaveValue("Keep this reason");
    fireEvent.click(
      dialog.getByRole("button", { name: "Confirm: Pause availability" }),
    );
    await waitFor(() =>
      expect(api.changeAvailability).toHaveBeenCalledTimes(2),
    );
    expect(api.changeAvailability).toHaveBeenLastCalledWith(app.id, {
      state: "paused",
      revision: 9,
      reason: "Keep this reason",
    });
    expect(api.availability).toHaveBeenCalledTimes(2);
  });

  it("holds the confirmation open while busy and prevents duplicate writes", async () => {
    const api = client(),
      onBusy = vi.fn();
    let resolve!: (value: ApplicationAvailability) => void;
    api.changeAvailability.mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      }),
    );
    render(<ScopedAvailability client={api} app={app} admin onBusy={onBusy} />);
    const dialog = await openAction("Pause availability");
    changeReason(dialog);
    fireEvent.click(
      dialog.getByRole("button", { name: "Confirm: Pause availability" }),
    );
    expect(
      dialog.getByRole("button", { name: "Updating availability…" }),
    ).toBeDisabled();
    expect(dialog.getByRole("button", { name: "Cancel" })).toBeDisabled();
    fireEvent.submit(dialog.getByRole("textbox").closest("form")!);
    fireEvent.keyDown(screen.getByRole("dialog"), {
      key: "Escape",
      code: "Escape",
    });
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(api.changeAvailability).toHaveBeenCalledTimes(1);
    resolve(result({ ...active, state: "paused", revision: 5 }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(onBusy.mock.calls).toEqual([[true], [false]]);
  });

  it("localizes controls while preserving authored reasons and pending confirmation text", async () => {
    const api = client();
    render(
      <>
        <LanguageSwitcher />
        <ScopedAvailability
          client={api}
          app={app}
          admin
          version={{ id: "version-two", number: 2 }}
        />
      </>,
    );
    const dialog = within(screen.getByRole("dialog"));
    expect(await dialog.findByText(active.reason)).toBeInTheDocument();
    fireEvent.click(
      await dialog.findByRole("button", { name: "Pause availability" }),
    );
    changeReason(dialog, "Do not translate this reason");
    fireEvent.click(
      screen.getByRole("button", {
        name: "Français — Passer l’interface en français",
      }),
    );
    expect(
      dialog.getByRole("textbox", {
        name: /Motif du changement de disponibilité/,
      }),
    ).toHaveValue("Do not translate this reason");
    expect(
      dialog.getByRole("button", {
        name: "Confirmer : Suspendre la disponibilité",
      }),
    ).toBeEnabled();
    expect(dialog.queryByText(active.reason)).not.toBeInTheDocument();
    expect(dialog.getByText("Synthetic help")).toBeInTheDocument();
    expect(api.availability).toHaveBeenCalledTimes(1);
    expect(api.changeAvailability).not.toHaveBeenCalled();
  });

  it("recovers from a read failure without making a mutation", async () => {
    const api = client();
    api.availability.mockRejectedValueOnce(
      new Error("Availability service unavailable"),
    );
    render(<ScopedAvailability client={api} app={app} admin />);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Availability service unavailable",
    );
    expect(
      screen.queryByRole("button", { name: "Pause availability" }),
    ).not.toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Reload availability" }),
    );
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Pause availability" }),
      ).toBeEnabled(),
    );
    expect(api.changeAvailability).not.toHaveBeenCalled();
  });

  it("enforces the reason length limit and preserves the form when a write fails", async () => {
    const api = client();
    api.changeAvailability.mockRejectedValueOnce(
      new Error("Synthetic write failure"),
    );
    render(<ScopedAvailability client={api} app={app} admin />);
    const dialog = await openAction("Pause availability");
    const confirm = dialog.getByRole("button", {
      name: "Confirm: Pause availability",
    });
    changeReason(dialog, "x".repeat(2001));
    expect(confirm).toBeDisabled();
    fireEvent.submit(dialog.getByRole("textbox").closest("form")!);
    expect(api.changeAvailability).not.toHaveBeenCalled();
    changeReason(dialog, "x".repeat(2000));
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);
    expect(await dialog.findByRole("alert")).toHaveTextContent(
      "Synthetic write failure",
    );
    expect(dialog.getByRole("textbox")).toHaveValue("x".repeat(2000));
    expect(confirm).toBeEnabled();
    expect(api.changeAvailability).toHaveBeenCalledTimes(1);
    expect(api.availability).toHaveBeenCalledTimes(1);
  });

  it("shows scoped audit transitions without translating or truncating authored reasons", () => {
    const reason = "Cancel — exact authored reason\n".repeat(10);
    render(
      <AvailabilityAuditDetails
        details={{
          scope: "version",
          version_id: "immutable-version-id",
          previous_state: "active",
          state: "paused",
          reason,
        }}
      />,
    );
    expect(screen.getByText("Available → Paused")).toBeInTheDocument();
    expect(screen.getByText("Published version")).toBeInTheDocument();
    const reasonValue = screen.getByText("Reason").nextElementSibling;
    expect(reasonValue?.textContent).toBe(reason);
    expect(screen.getByDisplayValue("immutable-version-id")).not.toBeVisible();
  });

  it("updates app status without replacing unsaved app metadata or reloading the working document", async () => {
    const control = client(),
      request = vi.fn(),
      dirty = vi.fn();
    const identity: Identity = {
      role: "admin",
      can_edit: true,
      can_publish: true,
      ai_configured: false,
      customer: { id: "synthetic-tenant", name: "Synthetic tenant" },
    };
    function Settings() {
      const [application, setApplication] = useState<Application>({
        ...app,
        customer_id: identity.customer.id,
        description: "Saved description",
        short_code: "",
        status: "active",
        created_at: 1,
        updated_at: 1,
      });
      return (
        <AppSettings
          canonical
          api={{ request } as JsonApi}
          availabilityClient={control as unknown as ControlClient}
          app={application}
          identity={identity}
          onUpdated={setApplication}
          onDirty={dirty}
          onBusy={() => {}}
        />
      );
    }
    render(<Settings />);
    fireEvent.change(screen.getByRole("textbox", { name: "App name" }), {
      target: { value: "Unsaved name" },
    });
    const dialog = await openAction("Pause availability");
    changeReason(dialog);
    fireEvent.click(
      dialog.getByRole("button", { name: "Confirm: Pause availability" }),
    );
    await screen.findByText(
      "Availability updated. Publications, bindings and production permissions were not changed.",
    );
    expect(screen.getByRole("textbox", { name: "App name" })).toHaveValue(
      "Unsaved name",
    );
    expect(screen.getByRole("textbox", { name: "Description" })).toHaveValue(
      "Saved description",
    );
    expect(dirty).toHaveBeenLastCalledWith(true);
    expect(request).not.toHaveBeenCalled();
  });
});
