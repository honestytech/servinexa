"use client";

import type { ReactNode } from "react";
import { PackageCheck, RefreshCw } from "lucide-react";
import type { Api } from "../lib/api";
import { unavailable } from "../lib/control-workspace";
import { useLocale } from "../lib/i18n";
import type { Delivery } from "../lib/menu";
import HistoryCell from "./history-cell";
import HistoryTable from "./history-table";
import { Badge, Button, Card, MessageBar, StatusBadge, TableRow } from "./ui";

export default function DeliveryOutbox({
  canonical,
  api,
  outbox,
  total,
  busy,
  loading,
  admin,
  dataState,
  onRetry,
}: {
  canonical: boolean;
  api: Api;
  outbox: Delivery[] | null;
  total: number | undefined;
  busy: boolean;
  loading: boolean;
  admin: boolean;
  dataState: ReactNode;
  onRetry: (id: Delivery["id"]) => void;
}) {
  const { t: ui, number: uiNumber, date: uiDate } = useLocale();
  return (
    <Card as="section" className="card delivery-records">
      {canonical && (
        <MessageBar className="alert warning">{ui(unavailable)}</MessageBar>
      )}
      <div className="card-heading">
        <h2>
          <PackageCheck size={20} /> {ui(" Completion delivery outbox")}
        </h2>
        <Badge className="pill">
          {total ?? outbox?.length ?? "—"} {ui(" records")}
        </Badge>
      </div>
      <p className="muted">
        {ui(
          "Configured actions queued after a USSD session ends, not SMS messages or menu history. Refresh to retrieve their current status.",
        )}
      </p>
      <p className="muted small">
        {ui(
          "Failed deliveries retry automatically. After five failed attempts, they are marked dead. An explicit retry requires this workspace’s developer account.",
        )}
      </p>
      {dataState}
      {!!outbox?.length && (
        <HistoryTable
          api={api}
          endpoint="outbox"
          label={ui("Completion delivery records")}
          caption={ui("Completion deliveries")}
          initialItems={outbox}
          initialTotal={total}
          defaultSort="next_attempt_at"
          blocked={busy || loading}
          columns={[
            { label: "Delivery", key: "id" },
            { label: "Status", key: "status" },
            { label: "Attempts", key: "attempts" },
            { label: "Next attempt", key: "next_attempt_at" },
            { label: "Last error", key: "last_error" },
            { label: "Action" },
          ]}
          renderRow={(item) => (
            <TableRow key={item.id} role="row">
              <HistoryCell label={ui("Delivery")}>
                <code>{item.id}</code>
              </HistoryCell>
              <HistoryCell label={ui("Status")}>
                <StatusBadge status={item.status} />
              </HistoryCell>
              <HistoryCell label={ui("Attempts")}>
                {uiNumber(item.attempts)}
              </HistoryCell>
              <HistoryCell label={ui("Next attempt")}>
                {item.status !== "pending" || item.next_attempt_at === null
                  ? "—"
                  : uiDate(item.next_attempt_at)}
              </HistoryCell>
              <HistoryCell label={ui("Last error")}>
                {item.last_error ?? "—"}
              </HistoryCell>
              <HistoryCell label={ui("Action")}>
                <Button
                  iconOnly
                  className="small-button"
                  aria-label={ui("Request retry: delivery {0}", {
                    0: item.id,
                  })}
                  disabled={!admin || busy}
                  onClick={() => onRetry(item.id)}
                >
                  <RefreshCw size={14} /> {ui(" Request retry")}
                </Button>
              </HistoryCell>
            </TableRow>
          )}
        />
      )}
    </Card>
  );
}
