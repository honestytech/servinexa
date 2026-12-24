"use client";

import { useEffect, useMemo, useState } from "react";
import {
  ManagedMetaCommerceClient,
  ScopedProductionClient,
  type JsonApi,
} from "@servinexa/api-client";
import type {
  ManagedMetaCommerceProposal,
  ScopedProductionTarget,
} from "@servinexa/contracts";
import { useLocale } from "../lib/i18n";
import { Button, Input, Label, MessageBar } from "./ui";
import {
  MetaCommerceBindingHistory,
  MetaCommerceProposalDetails,
} from "./meta-commerce-binding-details";

export default function OperatorCommerceReview({
  api,
  target,
  name,
  onReviewed,
}: {
  api: JsonApi;
  target: ScopedProductionTarget;
  name: string;
  onReviewed: (proof?: { eligibilityDigest?: string }) => void;
}) {
  const { t } = useLocale();
  const grants = useMemo(() => new ScopedProductionClient(api), [api]);
  const commerce = useMemo(() => new ManagedMetaCommerceClient(api), [api]);
  const [record, setRecord] = useState<{
    proposal: ManagedMetaCommerceProposal;
    connection: string;
    digest: string;
  }>();
  const [checked, setChecked] = useState(false);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [opened, setOpened] = useState(false);
  const [inspected, setInspected] = useState(false);
  useEffect(() => {
    let active = true;
    setRecord(undefined);
    setChecked(false);
    setError(false);
    setInspected(false);
    onReviewed(undefined);
    if (!opened) return;
    void (async () => {
      const inspection = await grants.get({
        tenant_id: target.tenant_id,
        application_id: target.application_id,
        binding_id: target.binding_id,
        publication_id: target.publication_id,
      });
      if (!active) return;
      if (!["absent", "allowed", "denied"].includes(inspection.admission))
        throw new Error("Invalid admission");
      const context = inspection.approval_context;
      if (!context) {
        setInspected(true);
        onReviewed({});
        return;
      }
      const view = await commerce.get(
        target.application_id,
        context.provider_connection_id,
        target.tenant_id,
      );
      if (!active) return;
      if (
        !view.proposal ||
        !view.context ||
        view.proposal.revision !== context.configuration_revision ||
        view.proposal.context.binding_id !== target.binding_id ||
        view.proposal.context.publication_id !== target.publication_id ||
        view.proposal.context.provider_revision !==
          view.context.provider_revision
      )
        throw new Error("Commerce review changed");
      setRecord({
        proposal: view.proposal,
        connection: context.provider_connection_id,
        digest: context.eligibility_digest,
      });
      setInspected(true);
    })().catch(() => {
      if (active) setError(true);
    });
    return () => {
      active = false;
    };
  }, [
    grants,
    commerce,
    target.tenant_id,
    target.application_id,
    target.binding_id,
    target.publication_id,
    retry,
    opened,
    onReviewed,
  ]);
  return (
    <>
      {!opened && (
        <p>
          {t(
            "Open activation details before approving. Revocation remains available.",
          )}
        </p>
      )}
      <details onToggle={(event) => setOpened(event.currentTarget.open)}>
        <summary>{t("Review activation details for {0}", { 0: name })}</summary>
        {opened && !inspected && !error && (
          <p>{t("Loading approval details...")}</p>
        )}
        {inspected && !record && (
          <p>{t("No managed commerce setup applies to this activation.")}</p>
        )}
        {error && (
          <MessageBar intent="warning">
            {t(
              "Current approval details could not be verified. Reload them before approving. Revocation remains available.",
            )}
            <Button
              type="button"
              onClick={() => setRetry((value) => value + 1)}
            >
              {t("Reload approval details")}
            </Button>
          </MessageBar>
        )}
        {record && (
          <section aria-label={t("Review exact commerce setup")}>
            <h5>{t("Review exact commerce setup")}</h5>
            <p>
              {t(
                "Approval applies only to this saved setup and immutable workflow. A newer save requires another review.",
              )}
            </p>
            <MetaCommerceProposalDetails proposal={record.proposal} />
            <Label>
              <Input
                type="checkbox"
                checked={checked}
                onChange={(event) => {
                  const next = event.target.checked;
                  setChecked(next);
                  onReviewed(
                    next ? { eligibilityDigest: record.digest } : undefined,
                  );
                }}
              />
              {t("I reviewed this commerce setup and its exact workflow.")}
            </Label>
            <MetaCommerceBindingHistory
              api={api}
              application={target.application_id}
              connection={record.connection}
              operatorTenant={target.tenant_id}
              revision={record.proposal.revision}
            />
          </section>
        )}
      </details>
    </>
  );
}
