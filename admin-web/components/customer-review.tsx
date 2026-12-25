"use client";

import { useLocale } from "../../web/lib/i18n";
import { useEffect, useState } from "react";
import {
  Button,
  Card,
  Input,
  Label,
  Select,
  Textarea,
  Download,
  ClipboardCheck,
  UserPlus,
} from "../../web/components/ui";
import type { DocumentApi } from "../../web/lib/api";
import {
  profileFields,
  type VerificationStatus,
} from "../../web/lib/onboarding";
import type { OperatorCase } from "../lib/operator-api";
import ProductionActivation from "./production-activation";
import CommercialSetup from "./commercial-setup";
import BillingUsageView from "../../web/components/billing-usage";
import WorkspaceApproval from "./workspace-approval";
import ScopedProduction from "./scoped-production";

export default function CustomerReview({
  api,
  selected,
  busy,
  run,
  adopt,
  refresh,
  setNotice,
  setInvite,
  canonical = false,
  scopedProduction = false,
}: {
  api: DocumentApi;
  selected: OperatorCase;
  canonical?: boolean;
  scopedProduction?: boolean;
  busy: boolean;
  run: (operation: () => Promise<void>) => Promise<void>;
  adopt: (record: OperatorCase) => void;
  refresh: () => Promise<void>;
  setNotice: (message: string) => void;
  setInvite: (invite: {
    email: string;
    role: string;
    token: string | null;
  }) => void;
}) {
  const { t: ui, date: uiDate } = useLocale();
  const [decision, setDecision] = useState<VerificationStatus>("under_review"),
    [reason, setReason] = useState("");
  const [due, setDue] = useState(
    new Date(Date.now() + 365 * 86400000).toISOString().slice(0, 10),
  );
  const [email, setEmail] = useState(""),
    [role, setRole] = useState("viewer");
  useEffect(() => {
    setReason("");
    setEmail("");
    setDecision(
      selected.status === "submitted"
        ? "under_review"
        : selected.status === "under_review"
          ? "approved"
          : "needs_information",
    );
  }, [selected]);
  const allowed: VerificationStatus[] =
    selected?.status === "submitted"
      ? ["under_review", "needs_information"]
      : selected?.status === "under_review"
        ? ["approved", "needs_information", "rejected"]
        : selected?.status === "approved" && !selected.legacy
          ? ["needs_information", "suspended"]
          : [];
  const invitationAllowed = canonical
    ? selected.status === "approved" &&
      selected.review_due_at !== null &&
      selected.review_due_at > Date.now() / 1000
    : selected.production_allowed;
  if (canonical)
    return (
      <div className="onboarding-grid">
        <WorkspaceApproval
          key={"approval-" + selected.customer_id}
          api={api}
          tenant={selected.customer_id}
          busy={busy}
          run={run}
          refresh={async () => {
            adopt(await api.request(`/customers/${selected.customer_id}`));
            await refresh();
          }}
        />
        <CommercialSetup
          key={"commercial-" + selected.customer_id}
          api={api}
          tenant={selected.customer_id}
          role="operator"
        />
        <BillingUsageView
          key={"billing-" + selected.customer_id}
          id="operator-billing"
          api={api}
          tenant={selected.customer_id}
        />
        {scopedProduction && (
          <ScopedProduction
            key={"scoped." + selected.customer_id}
            api={api}
            tenant={selected.customer_id}
          />
        )}
        <ProductionActivation
          key={`release-${selected.customer_id}-${selected.workspace_approval?.revision ?? 0}`}
          api={api}
          tenant={selected.customer_id}
          revision={selected.revision}
          scopedProduction={scopedProduction}
          busy={busy}
          run={run}
          refresh={refresh}
          onStatus={(status) =>
            adopt({
              ...selected,
              production_allowed: status.production_allowed,
            })
          }
        />
        <Card as="section" className="card">
          <details>
            <summary>{ui("Historical verification details")}</summary>
            <p>
              {ui(
                "Historical profiles and documents are retained. They do not constitute external approval and are not Production prerequisites.",
              )}
            </p>
            {profileFields.map((field) => (
              <p key={field.key}>
                <strong>{ui(field.label)}:</strong>{" "}
                {selected.profile[field.key] || ui("Not supplied")}
              </p>
            ))}
            {selected.documents.map((doc, index) => (
              <p key={doc.id ?? index}>
                {doc.category} · {doc.id} · {uiDate(doc.expires_at)}
                <Button
                  disabled={busy || !doc.id || !selected.documents_configured}
                  onClick={() =>
                    void run(() =>
                      api.download(
                        `/customers/${selected.customer_id}/documents/${doc.id}`,
                        doc.id!,
                      ),
                    )
                  }
                >
                  {ui("Download verification document")}
                </Button>
              </p>
            ))}
          </details>
          <h3>{ui("Customer members")}</h3>
          {selected.members.map((member) => (
            <p key={member.id}>
              {member.email} ·{" "}
              {ui(member.role === "admin" ? "Developer" : member.role)}
            </p>
          ))}
          {!selected.members.length && (
            <p className="muted">{ui("No customer members recorded.")}</p>
          )}
        </Card>
      </div>
    );
  return (
    <div className="onboarding-grid">
      {canonical && (
        <CommercialSetup
          key={selected.customer_id}
          api={api}
          tenant={selected.customer_id}
          role="operator"
        />
      )}
      {canonical && (
        <BillingUsageView
          key={selected.customer_id}
          api={api}
          tenant={selected.customer_id}
        />
      )}
      {canonical && (
        <ProductionActivation
          key={selected.customer_id}
          api={api}
          tenant={selected.customer_id}
          revision={selected.revision}
          busy={busy}
          run={run}
          refresh={refresh}
          onStatus={(status) =>
            adopt({
              ...selected,
              production_allowed: status.production_allowed,
            })
          }
        />
      )}
      <Card as="section" className="card">
        <h2>{ui("Submitted business details")}</h2>
        {profileFields.map((field) => (
          <p key={field.key}>
            <strong>{ui(field.label)}:</strong>{" "}
            {selected.profile[field.key] || ui("Not supplied")}
          </p>
        ))}
        <h3>{ui("Verification documents")}</h3>
        {canonical && selected.documents_configured !== true && (
          <p>
            {ui(
              "Only document metadata is available. Production document upload and download are unavailable in the canonical API.",
            )}
          </p>
        )}
        {!selected.documents.length && (
          <p className="empty-state">
            {ui("No verification documents uploaded.")}
          </p>
        )}
        {selected.documents.map((doc, index) => (
          <article
            className="document-row"
            key={doc.id ?? `${doc.category}-${index}`}
          >
            <strong>
              {ui(
                selected.requirements.find((item) => item.id === doc.category)
                  ?.label || doc.category,
              )}
            </strong>
            <p>
              {ui("Expiry: ")}
              {uiDate(doc.expires_at, true)}
            </p>
            <Button
              icon={<Download />}
              className="secondary"
              aria-label={ui("Download verification document: {0} ({1})", {
                0: ui(
                  selected.requirements.find((item) => item.id === doc.category)
                    ?.label || doc.category,
                ),
                1: doc.id ?? doc.category,
              })}
              disabled={
                busy ||
                !doc.id ||
                (canonical && selected.documents_configured !== true)
              }
              onClick={() =>
                void run(async () =>
                  api.download(
                    `/customers/${selected.customer_id}/documents/${doc.id}`,
                    `${doc.id}.${doc.content_type === "application/pdf" ? "pdf" : doc.content_type === "image/png" ? "png" : "jpg"}`,
                  ),
                )
              }
            >
              {ui("Download verification document")}
            </Button>
          </article>
        ))}
      </Card>
      <Card as="section" className="card">
        <h2>{ui("Operator decision")}</h2>
        {selected.legacy ? (
          <p>
            {ui(
              "Existing deployment-managed access is preserved. New customers require the full approval workflow.",
            )}
          </p>
        ) : allowed.length ? (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (
                !window.confirm(
                  ui(
                    canonical
                      ? "Confirm {0} for this customer? Verification does not activate production; changing verification invalidates existing production approval."
                      : "Confirm {0} for this customer? Production permissions will change immediately.",
                    { 0: ui(decision.replace(/_/g, " ")) },
                  ),
                )
              )
                return;
              void run(async () => {
                adopt(
                  await api.request(
                    `/customers/${selected.customer_id}/review`,
                    {
                      revision: selected.revision,
                      status: decision,
                      reason,
                      ...(decision === "approved"
                        ? {
                            review_due_at:
                              new Date(due + "T23:59:59Z").getTime() / 1000,
                          }
                        : {}),
                    },
                  ),
                );
                await refresh();
                setNotice(
                  canonical
                    ? "Decision recorded. Production activation is managed separately."
                    : "Decision recorded and production gate updated.",
                );
              });
            }}
          >
            <fieldset disabled={busy}>
              <Label>
                {ui("Decision")}
                <Select
                  value={allowed.includes(decision) ? decision : allowed[0]}
                  onChange={(event) =>
                    setDecision(event.target.value as VerificationStatus)
                  }
                >
                  {allowed.map((status) => (
                    <option key={status} value={status}>
                      {ui(status.replace(/_/g, " "))}
                    </option>
                  ))}
                </Select>
              </Label>
              <Label>
                {ui("Decision reason")}
                <Textarea
                  value={reason}
                  maxLength={2000}
                  required
                  onChange={(event) => setReason(event.target.value)}
                />
              </Label>
              {decision === "approved" && (
                <Label>
                  {ui("Next verification review")}
                  <Input
                    type="date"
                    required
                    value={due}
                    onChange={(event) => setDue(event.target.value)}
                  />
                </Label>
              )}
              <Button
                icon={<ClipboardCheck />}
                className="primary"
                disabled={!reason.trim()}
              >
                {ui("Record decision")}
              </Button>
            </fieldset>
          </form>
        ) : (
          <p>
            {ui(
              "Waiting for the customer to submit or correct their application.",
            )}
          </p>
        )}
        {canonical && (
          <>
            <h3>{ui("Customer members")}</h3>
            {selected.members.map((member) => (
              <p key={member.id}>
                {member.email} · {ui(member.role)}
              </p>
            ))}
            {!selected.members.length && (
              <p>{ui("No customer members recorded.")}</p>
            )}
            <p>
              {ui(
                "Changing or removing customer member roles is unavailable to canonical operators.",
              )}
            </p>
          </>
        )}
        <h3>{ui("Invite a customer user")}</h3>
        {canonical && (
          <p>
            {ui(
              "Membership can be recorded after verification approval. No email or customer credential is issued; production requires separate activation.",
            )}
          </p>
        )}
        {!invitationAllowed && (
          <p className="muted small">
            {ui(
              canonical
                ? "Membership recording requires current verification approval."
                : "User invitations become available after production approval.",
            )}
          </p>
        )}
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              const result = await api.request<{
                email: string;
                role: string;
                token: string | null;
              }>(`/customers/${selected.customer_id}/members`, { email, role });
              const updated = await api.request<OperatorCase>(
                `/customers/${selected.customer_id}`,
              );
              adopt(updated);
              setInvite(result);
            });
          }}
        >
          <fieldset disabled={busy || !invitationAllowed}>
            <Label>
              {ui("User email")}
              <Input
                type="email"
                value={email}
                required
                onChange={(event) => setEmail(event.target.value)}
              />
            </Label>
            <Label>
              {ui("User role")}
              <Select
                value={role}
                onChange={(event) => setRole(event.target.value)}
              >
                <option value="viewer">{ui("Viewer")}</option>
                <option value="editor">{ui("Editor")}</option>
                <option value="admin">{ui("Admin")}</option>
              </Select>
            </Label>
            <Button icon={<UserPlus />} className="secondary">
              {ui("Record user invitation")}
            </Button>
          </fieldset>
        </form>
      </Card>
    </div>
  );
}
