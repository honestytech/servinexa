"use client";

import type { ReactNode } from "react";
import { ArrowDownToLine, Save, Trash2 } from "lucide-react";
import type { Api } from "../lib/api";
import { useLocale } from "../lib/i18n";
import type { Draft } from "../lib/menu";
import HistoryCell from "./history-cell";
import HistoryTable from "./history-table";
import { Badge, Button, Card, DialogButton, StatusBadge, TableRow } from "./ui";

export default function SavedDraftHistory({
  api,
  drafts,
  total,
  busy,
  loading,
  editable,
  dataState,
  onLoad,
  onDelete,
}: {
  api: Api;
  drafts: Draft[] | null;
  total: number | undefined;
  busy: boolean;
  loading: boolean;
  editable: boolean;
  dataState: ReactNode;
  onLoad: (draft: Draft) => void;
  onDelete: (draft: Draft) => void;
}) {
  const { t: ui, language, date: uiDate } = useLocale();
  return (
    <Card as="section" className="card" aria-labelledby="history-drafts-title">
      <div className="card-heading">
        <h2 id="history-drafts-title">
          <Save size={18} /> {ui(" Saved drafts")}
        </h2>
        <Badge className="pill">
          {total ?? drafts?.length ?? "—"} {ui(" records")}
        </Badge>
      </div>
      <p className="muted small">
        {ui(
          "Load a saved configuration locally to inspect or edit it. Published menus remain unchanged.",
        )}
      </p>
      {dataState}
      {!!drafts?.length && (
        <HistoryTable
          api={api}
          endpoint="drafts"
          label={ui("Saved draft records")}
          caption={ui("Saved drafts")}
          initialItems={drafts}
          initialTotal={total}
          defaultSort="created_at"
          blocked={busy || loading}
          columns={[
            { label: "Title", key: "title" },
            { label: "Base version", key: "base_version" },
            { label: "Created by", key: "created_by" },
            { label: "Created", key: "created_at" },
            { label: "Status", key: "status" },
            { label: "Action" },
          ]}
          renderRow={(draft) => (
            <TableRow key={draft.id} role="row">
              <HistoryCell label={ui("Title")}>
                <strong>{draft.title}</strong>
              </HistoryCell>
              <HistoryCell label={ui("Base version")}>
                v{draft.base_version}
              </HistoryCell>
              <HistoryCell label={ui("Created by")}>
                {draft.created_by}
              </HistoryCell>
              <HistoryCell label={ui("Created")}>
                {uiDate(draft.created_at)}
              </HistoryCell>
              <HistoryCell label={ui("Status")}>
                <StatusBadge status={draft.status} />
              </HistoryCell>
              <HistoryCell label={ui("Action")}>
                <div className="draft-record-actions">
                  <Button
                    iconOnly
                    className="small-button"
                    aria-label={ui("Load locally: {0}", {
                      0: draft.title,
                    })}
                    disabled={busy}
                    onClick={() => onLoad(draft)}
                  >
                    <ArrowDownToLine size={14} /> {ui(" Load locally")}
                  </Button>
                  {draft.status === "draft" && (
                    <DialogButton
                      iconOnly
                      lang={language}
                      className="small-button danger"
                      aria-label={`${ui("Delete draft")}: ${draft.title}`}
                      disabled={!editable || busy}
                      onClick={() => onDelete(draft)}
                    >
                      <Trash2 size={14} />
                      {ui("Delete draft")}
                    </DialogButton>
                  )}
                </div>
              </HistoryCell>
            </TableRow>
          )}
        />
      )}
    </Card>
  );
}
