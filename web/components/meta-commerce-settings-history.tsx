"use client";

import type { ControlClient } from "@servinexa/api-client";
import type {
  MetaCommerceSettingsHistoryPage,
  MetaCommerceSettingsObservationHistoryPage,
} from "@servinexa/contracts";
import { useLocale } from "../lib/i18n";
import HistoryCell from "./history-cell";
import HistoryTable from "./history-table";
import TechnicalDetails from "./technical-details";
import { Badge, TableRow } from "./ui";

export default function MetaCommerceSettingsHistory({
  client,
  root,
  initial,
  observations,
}: {
  client: ControlClient;
  root: string;
  initial?: MetaCommerceSettingsHistoryPage;
  observations?: MetaCommerceSettingsObservationHistoryPage;
}) {
  const { t, date, number } = useLocale();
  return (
    <div className="history-stack">
      {initial && (
        <details>
          <summary>{t("Settings change history")}</summary>
          <p>
            {t(
              "Saved records only. Viewing history does not call Meta or authorize changes to an earlier phone.",
            )}
          </p>
          <HistoryTable
            api={client}
            endpoint={root.slice(1) + "/settings/history"}
            label={t("Settings change history")}
            caption={t("Settings change history")}
            initialItems={initial.items}
            initialTotal={initial.total}
            defaultSort="created_at"
            blocked={false}
            columns={[
              { label: "Created", key: "created_at" },
              { label: "Requested cart" },
              { label: "Requested catalog visibility" },
              { label: "Status" },
              { label: "Technical details" },
            ]}
            renderRow={(entry) => (
              <TableRow key={entry.operation_id} role="row">
                <HistoryCell label={t("Created")}>
                  {date(entry.created_at)}
                </HistoryCell>
                <HistoryCell label={t("Requested cart")}>
                  {t(
                    !entry.command
                      ? "Requested values unavailable for this older operation."
                      : entry.command.is_cart_enabled === undefined
                        ? "Unchanged"
                        : entry.command.is_cart_enabled
                          ? "Enabled"
                          : "Disabled",
                  )}
                </HistoryCell>
                <HistoryCell label={t("Requested catalog visibility")}>
                  {t(
                    !entry.command
                      ? "Requested values unavailable for this older operation."
                      : entry.command.is_catalog_visible === undefined
                        ? "Unchanged"
                        : entry.command.is_catalog_visible
                          ? "Visible"
                          : "Hidden",
                  )}
                </HistoryCell>
                <HistoryCell label={t("Status")}>
                  <Badge>
                    {t(
                      entry.state === "accepted"
                        ? "Accepted by Meta"
                        : entry.state === "not_sent"
                          ? "Not executed"
                          : "Outcome unknown",
                    )}
                  </Badge>
                </HistoryCell>
                <HistoryCell label={t("Technical details")}>
                  <TechnicalDetails
                    id={entry.operation_id}
                    label={t("Operation ID")}
                    name={entry.operation_id}
                    references={[
                      {
                        id: entry.phone_number_id,
                        label: t("Business phone number ID"),
                        name: entry.operation_id,
                      },
                      {
                        id: entry.actor_id,
                        label: t("Actor ID"),
                        name: entry.operation_id,
                      },
                    ]}
                  >
                    {entry.provider_revision !== null && (
                      <p>
                        {t("Provider revision")}:{" "}
                        {number(entry.provider_revision)}
                      </p>
                    )}
                    {entry.command && (
                      <p>
                        {t("Settings revision")}:{" "}
                        {number(entry.command.expected_revision)}
                      </p>
                    )}
                  </TechnicalDetails>
                </HistoryCell>
              </TableRow>
            )}
          />
        </details>
      )}
      {observations && (
        <SettingsObservations
          client={client}
          root={root}
          initial={observations}
        />
      )}
    </div>
  );
}

function SettingsObservations({
  client,
  root,
  initial,
}: {
  client: ControlClient;
  root: string;
  initial: MetaCommerceSettingsObservationHistoryPage;
}) {
  const { t, date, number } = useLocale();
  return (
    <details>
      <summary>{t("Saved phone observations")}</summary>
      <p>
        {t(
          "Saved records only. Viewing history does not call Meta or authorize changes to an earlier phone.",
        )}
      </p>
      <HistoryTable
        api={client}
        endpoint={root.slice(1) + "/settings/observations"}
        label={t("Saved phone observations")}
        caption={t("Saved phone observations")}
        initialItems={initial.items}
        initialTotal={initial.total}
        defaultSort="phone_number_id"
        blocked={false}
        columns={[
          { label: "Business phone", key: "phone_number_id" },
          { label: "Meta last checked" },
          { label: "Shopping cart" },
          { label: "Catalog visibility" },
          { label: "Status" },
        ]}
        renderRow={(entry) => (
          <TableRow key={entry.phone_number_id} role="row">
            <HistoryCell label={t("Business phone")}>
              <TechnicalDetails
                id={entry.phone_number_id}
                label={t("Business phone number ID")}
                name={entry.phone_number_id}
                references={
                  entry.update
                    ? [
                        {
                          id: entry.update.operation_id,
                          label: t("Operation ID"),
                          name: entry.phone_number_id,
                        },
                      ]
                    : []
                }
              >
                {entry.provider_revision !== null && (
                  <p>
                    {t("Provider revision")}: {number(entry.provider_revision)}
                  </p>
                )}
                <p>
                  {t("Settings revision")}: {number(entry.revision)}
                </p>
                {entry.observed_revision !== null && (
                  <p>
                    {t("Observation revision")}:{" "}
                    {number(entry.observed_revision)}
                  </p>
                )}
              </TechnicalDetails>
            </HistoryCell>
            <HistoryCell label={t("Meta last checked")}>
              {entry.observed_at === null
                ? t("Not checked with Meta.")
                : date(entry.observed_at)}
            </HistoryCell>
            <HistoryCell label={t("Shopping cart")}>
              {t(
                entry.observed === null
                  ? "Not checked with Meta."
                  : entry.observed.is_cart_enabled
                    ? "Enabled"
                    : "Disabled",
              )}
            </HistoryCell>
            <HistoryCell label={t("Catalog visibility")}>
              {t(
                entry.observed === null
                  ? "Not checked with Meta."
                  : entry.observed.is_catalog_visible
                    ? "Visible"
                    : "Hidden",
              )}
            </HistoryCell>
            <HistoryCell label={t("Status")}>
              <Badge>
                {t(
                  !entry.update
                    ? "Saved observation"
                    : entry.update.state === "unknown"
                      ? "Outcome unknown"
                      : entry.update.state === "accepted"
                        ? "Accepted by Meta"
                        : "Not executed",
                )}
              </Badge>
              {entry.update?.state === "unknown" ? (
                <p>
                  {t(
                    "This unresolved write blocks further changes; a read cannot resolve it.",
                  )}
                </p>
              ) : (
                entry.read_required && (
                  <p>{t("A fresh Meta read is required before changes.")}</p>
                )
              )}
            </HistoryCell>
          </TableRow>
        )}
      />
    </details>
  );
}
