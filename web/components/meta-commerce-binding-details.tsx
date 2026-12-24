"use client";

import { useEffect, useMemo, useState } from "react";
import {
  ManagedMetaCommerceClient,
  managedMetaCommerceBindingPath,
  type JsonApi,
} from "@servinexa/api-client";
import type {
  ManagedMetaCommerceHistoryPage,
  ManagedMetaCommerceProposal,
} from "@servinexa/contracts";
import { useLocale } from "../lib/i18n";
import { Button, MessageBar, TableRow } from "./ui";
import HistoryCell from "./history-cell";
import HistoryTable from "./history-table";
import TechnicalDetails from "./technical-details";

export function MetaCommerceProposalDetails({
  proposal,
}: {
  proposal: ManagedMetaCommerceProposal;
}) {
  const { t, date, number } = useLocale();
  const name = t("Commerce setup revision {0}", {
    0: number(proposal.revision),
  });
  return (
    <div>
      <p>
        {name} · {date(proposal.changed_at)}
      </p>
      <p>
        {t(
          proposal.configuration
            ? "Saved setup only. Separate Operator approval is required."
            : "Commerce setup removed. Previous records are retained.",
        )}
      </p>
      {proposal.configuration && (
        <p>
          {t("Collect submitted-cart requests")}:{" "}
          {t(
            proposal.configuration.accept_order_requests
              ? "Enabled"
              : "Disabled",
          )}
        </p>
      )}
      <TechnicalDetails
        id={proposal.digest}
        label={t("Configuration digest")}
        name={name}
        references={[
          ...(proposal.configuration
            ? [
                {
                  id: proposal.configuration.catalog_id,
                  label: t("Catalog ID"),
                  name,
                },
              ]
            : []),
          { id: proposal.context.binding_id, label: t("Binding ID"), name },
          {
            id: proposal.context.publication_id,
            label: t("Publication ID"),
            name,
          },
          { id: proposal.context.app_id, label: t("Meta app ID"), name },
          {
            id: proposal.context.waba_id,
            label: t("WhatsApp Business Account ID"),
            name,
          },
          {
            id: proposal.context.phone_number_id,
            label: t("Business phone number ID"),
            name,
          },
          { id: proposal.changed_by, label: t("Actor ID"), name },
        ]}
      >
        <p>
          {t("Provider revision")}: {number(proposal.context.provider_revision)}
        </p>
        <p>
          {t("Graph version")}: {proposal.context.graph_version}
        </p>
      </TechnicalDetails>
    </div>
  );
}

export function MetaCommerceBindingHistory({
  api,
  application,
  connection,
  revision,
  operatorTenant,
}: {
  api: JsonApi;
  application: string;
  connection: string;
  revision: number;
  operatorTenant?: string;
}) {
  const { t, date, number } = useLocale();
  const client = useMemo(() => new ManagedMetaCommerceClient(api), [api]);
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState<ManagedMetaCommerceHistoryPage>();
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    setPage(undefined);
    setError(false);
    if (open)
      void client.history(application, connection, operatorTenant).then(
        (value) => {
          if (active) setPage(value);
        },
        () => {
          if (active) setError(true);
        },
      );
    return () => {
      active = false;
    };
  }, [client, application, connection, operatorTenant, revision, open, retry]);
  return (
    <div className="history-stack">
      <details onToggle={(event) => setOpen(event.currentTarget.open)}>
        <summary>{t("Commerce setup history")}</summary>
        <p>
          {t(
            "Saved records only. Viewing this history never calls Meta or activates commerce.",
          )}
        </p>
        {error && (
          <MessageBar intent="error">
            {t("Commerce setup history could not be loaded.")}
          </MessageBar>
        )}
        {!page && (
          <Button onClick={() => setRetry((value) => value + 1)}>
            {t("Reload commerce setup history")}
          </Button>
        )}
        {page && (
          <HistoryTable
            api={api}
            endpoint={
              managedMetaCommerceBindingPath(
                application,
                connection,
                operatorTenant,
              ).slice(1) + "/history"
            }
            label={t("Commerce setup history")}
            caption={t("Commerce setup history")}
            initialItems={page.items}
            initialTotal={page.total}
            defaultSort="revision"
            blocked={false}
            columns={[
              { label: "Revision", key: "revision" },
              { label: "Changed" },
              { label: "Saved commerce setup" },
            ]}
            renderRow={(entry) => (
              <TableRow key={entry.revision}>
                <HistoryCell label={t("Revision")}>
                  {number(entry.revision)}
                </HistoryCell>
                <HistoryCell label={t("Changed")}>
                  {date(entry.changed_at)}
                </HistoryCell>
                <HistoryCell label={t("Saved commerce setup")}>
                  <MetaCommerceProposalDetails proposal={entry} />
                </HistoryCell>
              </TableRow>
            )}
          />
        )}
      </details>
    </div>
  );
}
