"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  ManagedMetaCommerceClient,
  controlMessage,
  type JsonApi,
} from "@servinexa/api-client";
import type {
  ManagedMetaCommerceBindingView,
  ManagedMetaCommerceCatalogDiscovery,
  ManagedMetaCommerceConfiguration,
} from "@servinexa/contracts";
import { useLocale } from "../lib/i18n";
import { Button, Input, Label, MessageBar, Select } from "./ui";
import {
  MetaCommerceBindingHistory,
  MetaCommerceProposalDetails,
} from "./meta-commerce-binding-details";
import MetaCommerceGuide, {
  type MetaCommerceGuideStep,
} from "./meta-commerce-guide";
import TechnicalDetails from "./technical-details";

const setupFeedbackCodes = new Set([
  "INVALID_MANAGED_META_COMMERCE_BINDING",
  "MANAGED_META_COMMERCE_DISABLED",
  "MANAGED_META_COMMERCE_SCHEMA_NOT_APPROVED",
  "MANAGED_META_COMMERCE_READ_ONLY",
  "MANAGED_META_COMMERCE_CONTEXT_CHANGED",
  "MANAGED_META_COMMERCE_REVISION_CONFLICT",
]);
/** Saved-credential failures need connection repair, not another lookup. */
const connectionRepairMessages: Record<string, string> = {
  PROVIDER_RUNTIME_SCOPE_DENIED:
    "This saved Meta connection can no longer be used. Reconnect with Meta, or ask a Servinexa Operator to review the connection.",
  PROVIDER_CREDENTIAL_UNAVAILABLE:
    "The saved Meta authorization for this connection is unavailable. Reconnect with Meta, or ask a Servinexa Operator to review the connection.",
};
const contextFields = [
  "provider_revision",
  "app_id",
  "waba_id",
  "phone_number_id",
  "graph_version",
] as const;
const sameContext = (
  left: ManagedMetaCommerceCatalogDiscovery["context"] | undefined,
  right: ManagedMetaCommerceCatalogDiscovery["context"] | undefined,
) =>
  !!left && !!right && contextFields.every((key) => left[key] === right[key]);
const discoveryFeedbackCodes = new Set([
  "MANAGED_META_COMMERCE_DISABLED",
  "MANAGED_META_COMMERCE_READ_ONLY",
  "MANAGED_META_COMMERCE_NOT_READY",
  "MANAGED_META_COMMERCE_CONTEXT_CHANGED",
  "META_COMMERCE_CONFIRMATION_REQUIRED",
  "META_CATALOG_NOT_LINKED",
  "META_CATALOG_MULTIPLE_LINKED",
  "META_CATALOG_PERMISSION_DENIED",
  "META_CATALOG_PROVIDER_REJECTED",
]);

export default function MetaCommerceBinding({
  api,
  application,
  connection,
  initial,
  target,
  editable,
  onSaved,
  onUncertain,
  onDirtyChange,
  onActivityChange,
}: {
  api: JsonApi;
  application: string;
  connection: string;
  initial: ManagedMetaCommerceBindingView;
  target?: { binding_id: string; publication_id: string };
  editable: boolean;
  onSaved?: () => void;
  onUncertain?: () => void;
  onDirtyChange?: (dirty: boolean) => void;
  onActivityChange?: (pending: boolean) => void;
}) {
  const { t } = useLocale();
  const id = useId();
  const client = useMemo(() => new ManagedMetaCommerceClient(api), [api]);
  const [view, setView] = useState(initial);
  const [catalog, setCatalog] = useState(
    initial.proposal?.configuration?.catalog_id ?? "",
  );
  const [accept, setAccept] = useState(
    initial.proposal?.configuration?.accept_order_requests ?? false,
  );
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [message, setMessage] = useState("");
  const [found, setFound] =
    useState<ManagedMetaCommerceCatalogDiscovery | null>(null);
  const [discoveryError, setDiscoveryError] = useState("");
  const generation = useRef(0);
  const active = useRef(false);
  const connectionScope = JSON.stringify([
    application,
    connection,
    initial.context?.provider_revision,
    initial.context?.app_id,
    initial.context?.waba_id,
    initial.context?.phone_number_id,
    initial.context?.graph_version,
  ]);
  const draftScope = useRef({ api, scope: connectionScope });
  useEffect(() => {
    generation.current++;
    active.current = false;
    setView(initial);
    setCatalog(initial.proposal?.configuration?.catalog_id ?? "");
    setAccept(initial.proposal?.configuration?.accept_order_requests ?? false);
    setBusy(false);
    setUncertain(false);
    setMessage("");
    setFound(null);
    setDiscoveryError("");
    return () => {
      generation.current++;
    };
  }, [api, connectionScope]);
  useEffect(() => {
    const sameScope =
      draftScope.current.api === api &&
      draftScope.current.scope === connectionScope;
    draftScope.current = { api, scope: connectionScope };
    if (!sameScope || active.current || uncertain) return;
    setCatalog(view.proposal?.configuration?.catalog_id ?? "");
    setAccept(view.proposal?.configuration?.accept_order_requests ?? false);
    setMessage("");
  }, [api, connectionScope, target?.binding_id, target?.publication_id]);

  const dirty =
    catalog !== (view.proposal?.configuration?.catalog_id ?? "") ||
    accept !== (view.proposal?.configuration?.accept_order_requests ?? false);
  const canSave = initial.configured && initial.can_save && view.can_save;
  const writable = editable && canSave && !!view.context && !!target;
  const staleProposal =
    !!view.proposal &&
    !!view.context &&
    !!target &&
    (view.proposal.context.binding_id !== target.binding_id ||
      view.proposal.context.publication_id !== target.publication_id ||
      view.proposal.context.provider_revision !==
        view.context.provider_revision ||
      view.proposal.context.app_id !== view.context.app_id ||
      view.proposal.context.waba_id !== view.context.waba_id ||
      view.proposal.context.phone_number_id !== view.context.phone_number_id ||
      view.proposal.context.graph_version !== view.context.graph_version);
  const blocked = busy || uncertain || !writable;
  // Only confirmed server facts complete a step; activation is never marked
  // done here because a retained projection is not current execution authority.
  const savedSetup =
    !!target &&
    !!view.proposal?.configuration &&
    !staleProposal &&
    !dirty &&
    !uncertain;
  const verifiedCatalog =
    !!found &&
    found.catalog.id === catalog &&
    sameContext(found.context, view.context);
  const guideDone: MetaCommerceGuideStep[] = [];
  const guideWaiting: MetaCommerceGuideStep[] = [];
  if (view.context) guideDone.push("connected");
  if (view.connection_ready) guideDone.push("reviewed");
  else if (view.context && view.connection_ready === false)
    guideWaiting.push("reviewed");
  if (target) guideDone.push("workflow");
  if (verifiedCatalog) guideDone.push("catalog");
  if (savedSetup) {
    // Only a confirmed saved choice counts, whichever option was saved.
    guideDone.push("cart");
    guideDone.push("saved");
    guideWaiting.push("activated");
  }
  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);
  useEffect(() => {
    onActivityChange?.(busy);
  }, [busy, onActivityChange]);
  useEffect(
    () => () => {
      onDirtyChange?.(false);
      onActivityChange?.(false);
    },
    [onDirtyChange, onActivityChange],
  );

  async function save(configuration: ManagedMetaCommerceConfiguration | null) {
    if (active.current || uncertain || !writable || !view.context || !target)
      return;
    if (
      !window.confirm(
        t(
          "Save this commerce setup? Any existing routing for this connection will pause until a separate activation decision. No Meta calls or messages will be sent.",
        ),
      )
    )
      return;
    active.current = true;
    const attempt = generation.current;
    setBusy(true);
    setMessage("");
    try {
      const saved = await client.save(application, connection, {
        expected_revision: view.proposal?.revision ?? 0,
        context: { ...view.context, ...target },
        configuration,
        acknowledge_pause: true,
      });
      if (attempt !== generation.current) return;
      setView(saved);
      setCatalog(saved.proposal?.configuration?.catalog_id ?? "");
      setAccept(saved.proposal?.configuration?.accept_order_requests ?? false);
      setMessage(
        "Commerce setup saved, not activated. Request a separate activation decision.",
      );
      onSaved?.();
    } catch (error) {
      if (attempt === generation.current) {
        setUncertain(true);
        setMessage(
          error instanceof Error && setupFeedbackCodes.has(error.message)
            ? controlMessage(error.message)
            : "The saved outcome is unconfirmed. Reload the saved commerce setup before another change.",
        );
        onUncertain?.();
      }
    } finally {
      if (attempt === generation.current) {
        active.current = false;
        setBusy(false);
      }
    }
  }

  async function discover() {
    if (active.current || uncertain || !writable) return;
    if (
      !window.confirm(
        t(
          "Ask Meta which catalog is connected to this WhatsApp account? Servinexa makes one read-only Meta request with this connection. Nothing is saved, published or activated.",
        ),
      )
    )
      return;
    active.current = true;
    const attempt = generation.current;
    setBusy(true);
    setDiscoveryError("");
    setFound(null);
    try {
      const result = await client.discoverCatalog(application, connection);
      if (attempt !== generation.current) return;
      if (!sameContext(result.context, view.context)) {
        setDiscoveryError(
          controlMessage("MANAGED_META_COMMERCE_CONTEXT_CHANGED"),
        );
        return;
      }
      setFound(result);
      setCatalog(result.catalog.id);
    } catch (error) {
      if (attempt === generation.current)
        setDiscoveryError(
          error instanceof Error && discoveryFeedbackCodes.has(error.message)
            ? controlMessage(error.message)
            : error instanceof Error &&
                Object.hasOwn(connectionRepairMessages, error.message)
              ? connectionRepairMessages[error.message]!
              : "The connected catalog could not be found. Nothing was saved or changed.",
        );
    } finally {
      if (attempt === generation.current) {
        active.current = false;
        setBusy(false);
      }
    }
  }

  async function reload() {
    if (active.current) return;
    if (
      dirty &&
      !window.confirm(
        t("Reload the saved commerce setup and discard unsaved setup edits?"),
      )
    )
      return;
    active.current = true;
    const attempt = generation.current;
    setBusy(true);
    try {
      const saved = await client.get(application, connection);
      if (attempt !== generation.current) return;
      setView(saved);
      setCatalog(saved.proposal?.configuration?.catalog_id ?? "");
      setAccept(saved.proposal?.configuration?.accept_order_requests ?? false);
      setUncertain(false);
      setMessage("");
      onSaved?.();
    } catch {
      if (attempt === generation.current) {
        setUncertain(true);
        setMessage(
          "Commerce setup could not be loaded. No activation is assumed.",
        );
      }
    } finally {
      if (attempt === generation.current) {
        active.current = false;
        setBusy(false);
      }
    }
  }

  if (!view.configured && !view.proposal) return null;
  return (
    <section aria-label={t("Managed WhatsApp commerce setup")} aria-busy={busy}>
      <h4>{t("Managed WhatsApp commerce setup")}</h4>
      <p>
        {t(
          "Use an existing Meta catalog. This setup records submitted carts as requests, not accepted or paid orders.",
        )}
      </p>
      <p>
        {t(
          "Saving never calls Meta or activates a workflow. It pauses any existing routing for this connection until a separate activation decision.",
        )}
      </p>
      <MetaCommerceGuide done={guideDone} waiting={guideWaiting} />
      {view.proposal && (
        <MetaCommerceProposalDetails proposal={view.proposal} />
      )}
      {!writable && (
        <p>
          {t(
            !editable
              ? "Only the workspace Developer can save this commerce setup."
              : !canSave
                ? "This connection is not ready for commerce setup. Check its current provider and route approval."
                : "Save a WhatsApp candidate for a published workflow first.",
          )}
        </p>
      )}
      {view.configured && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (!catalog) {
              setMessage("Find your connected catalog before saving.");
              return;
            }
            void save({ catalog_id: catalog, accept_order_requests: accept });
          }}
        >
          <fieldset disabled={blocked}>
            <p>
              {t(
                "Your products, prices and images stay in your Meta catalog. Servinexa only asks Meta which catalog is connected to this WhatsApp account.",
              )}
            </p>
            <Button type="button" onClick={() => void discover()}>
              {t("Find my connected catalog")}
            </Button>
            {verifiedCatalog ? (
              <p role="status">
                {t("Meta reports this connected catalog:")}{" "}
                <strong>
                  {found!.catalog.name ?? t("Unnamed Meta catalog")}
                </strong>
              </p>
            ) : (
              catalog && (
                <p>
                  {t(
                    catalog === (view.proposal?.configuration?.catalog_id ?? "")
                      ? "A catalog is selected in the saved setup."
                      : "A catalog is selected for this setup.",
                  )}
                </p>
              )
            )}
            {catalog && (
              <TechnicalDetails
                id={catalog}
                label={t("Catalog ID")}
                name={
                  (verifiedCatalog && found?.catalog.name) ||
                  t("Managed WhatsApp commerce setup")
                }
              />
            )}
            <details className="technical-details">
              <summary>{t("Enter a catalog ID instead (advanced)")}</summary>
              <Label htmlFor={id + "-catalog"}>
                {t("Existing Meta catalog ID")}
              </Label>
              <Input
                id={id + "-catalog"}
                inputMode="numeric"
                pattern="[1-9][0-9]{0,31}"
                maxLength={32}
                value={catalog}
                onChange={(event) => {
                  setCatalog(event.target.value);
                  setFound(null);
                }}
              />
            </details>
            <Label htmlFor={id + "-requests"}>
              {t("Collect submitted-cart requests")}
            </Label>
            <Select
              id={id + "-requests"}
              value={String(accept)}
              onChange={(event) => setAccept(event.target.value === "true")}
            >
              <option value="false">{t("Disabled")}</option>
              <option value="true">{t("Enabled")}</option>
            </Select>
            <Button type="submit">{t("Save commerce setup")}</Button>
            {view.proposal &&
              (view.proposal.configuration || staleProposal) && (
                <Button type="button" onClick={() => void save(null)}>
                  {t("Remove saved commerce setup")}
                </Button>
              )}
          </fieldset>
        </form>
      )}
      <Button type="button" disabled={busy} onClick={() => void reload()}>
        {t("Reload saved commerce setup")}
      </Button>
      {discoveryError && (
        <MessageBar role="alert" intent="error">
          {t(discoveryError)}
        </MessageBar>
      )}
      {message && (
        <MessageBar intent={uncertain ? "warning" : "info"}>
          {t(message)}
        </MessageBar>
      )}
      <MetaCommerceBindingHistory
        api={api}
        application={application}
        connection={connection}
        revision={view.proposal?.revision ?? 0}
      />
    </section>
  );
}
