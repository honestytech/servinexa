"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ArrowRight, LoaderCircle, Rocket, ShieldCheck, X } from "lucide-react";
import type { ApplicationPromotion, StudioAudit } from "@servinexa/contracts";
import {
  ApiError,
  controlMessage,
  errorMessage,
  type ControlClient,
} from "@servinexa/api-client";
import { useLocale } from "../lib/i18n";
import { Button, DialogButton, Label, MessageBar, Modal, Textarea } from "./ui";
import TechnicalDetails from "./technical-details";

const promotionErrors: Record<string, string> = {
  PRODUCTION_VERIFICATION_REQUIRED:
    "Complete workspace business verification before promoting to production.",
  PRODUCTION_DOCUMENTS_UNAVAILABLE:
    "Business documents are unavailable. Production promotion is blocked; sandbox testing remains available.",
  ENVIRONMENT_MISMATCH:
    "Only an immutable sandbox version can be promoted to its production counterpart.",
  INVALID_PROMOTION:
    "The selected version cannot be promoted. Refresh Versions / Audit and try again.",
};

export default function PromoteVersion({
  client,
  applicationId,
  version,
  admin,
  disabled,
  onBusy,
  onPromoted,
  onVerification,
}: {
  client: Pick<ControlClient, "promote">;
  applicationId: string;
  version: { id: string; version: number };
  admin: boolean;
  disabled: boolean;
  onBusy: (busy: boolean) => void;
  onPromoted: (result: ApplicationPromotion) => void;
  onVerification: () => void;
}) {
  const { t, number } = useLocale();
  const titleId = useId();
  const descriptionId = useId();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);

  async function promote(event: React.FormEvent) {
    event.preventDefault();
    if (!admin || disabled || busy || !reason.trim()) return;
    setBusy(true);
    onBusy(true);
    setError("");
    try {
      const result = await client.promote(applicationId, {
        version_id: version.id,
        reason: reason.trim(),
      });
      if (!active.current) return;
      setOpen(false);
      setReason("");
      onPromoted(result);
    } catch (failure) {
      if (active.current)
        setError(
          failure instanceof ApiError ? failure.message : errorMessage(failure),
        );
    } finally {
      if (active.current) {
        setBusy(false);
        onBusy(false);
      }
    }
  }
  return (
    <>
      <DialogButton
        icon={<Rocket />}
        className="small-button"
        disabled={!admin || disabled || busy}
        title={
          !admin
            ? t(
                "Production promotion requires this workspace’s developer account.",
              )
            : undefined
        }
        aria-label={t("Promote to production: version {0}", {
          0: number(version.version),
        })}
        onClick={() => {
          setError("");
          setOpen(true);
        }}
      >
        {t("Promote to production")}
      </DialogButton>
      {open && (
        <Modal
          busy={busy}
          onClose={() => setOpen(false)}
          aria-labelledby={titleId}
          aria-describedby={descriptionId}
          className="publish-dialog"
        >
          <form onSubmit={promote}>
            <h2 id={titleId}>{t("Promote to production")}</h2>
            <p className="promote-path">
              <span className="promote-chip sandbox">
                {t("Sandbox v{0}", { 0: number(version.version) })}
              </span>
              <ArrowRight size={14} aria-hidden="true" />
              <span className="sr-only"> {t("to")} </span>
              <span className="promote-chip production">
                {t("Production draft")}
              </span>
            </p>
            <p>
              {t(
                "Nothing is published or activated. Current business verification, separate Servinexa approval and production channel permissions remain required. Your current canvas stays unchanged.",
              )}
            </p>
            <details className="promote-details">
              <summary>{t("What is copied")}</summary>
              <p id={descriptionId}>
                {t(
                  "Copies only this immutable version’s definition, capability contracts and canvas into a production draft. Bindings, integrations, credentials, sessions, customer data and approvals are not copied.",
                )}
              </p>
              <p>
                {t(
                  "Workspace verification is reused, not repeated for each promotion. Complete provider onboarding directly with your channel provider.",
                )}
              </p>
            </details>
            <Label>
              {t("Promotion reason")}
              <Textarea
                required
                rows={3}
                maxLength={1000}
                value={reason}
                disabled={busy}
                onChange={(event) => setReason(event.target.value)}
              />
            </Label>
            {error && (
              <MessageBar intent="error" role="alert">
                {t(
                  Object.hasOwn(promotionErrors, error)
                    ? promotionErrors[error]!
                    : controlMessage(error),
                )}
                {error === "PRODUCTION_VERIFICATION_REQUIRED" && (
                  <Button
                    icon={<ShieldCheck />}
                    disabled={busy}
                    onClick={() => {
                      setOpen(false);
                      onVerification();
                    }}
                  >
                    {t("Production access")}
                  </Button>
                )}
              </MessageBar>
            )}
            <div className="dialog-actions">
              <Button
                icon={<X />}
                type="button"
                disabled={busy}
                onClick={() => setOpen(false)}
              >
                {t("Cancel")}
              </Button>
              <Button
                icon={busy ? <LoaderCircle /> : <Rocket />}
                type="submit"
                className="primary"
                disabled={!admin || disabled || busy || !reason.trim()}
              >
                {t(busy ? "Promoting…" : "Create production draft")}
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}

export function PromotionAuditDetails({
  promotion,
}: {
  promotion: NonNullable<StudioAudit["promotion"]>;
}) {
  const { t } = useLocale();
  return (
    <details>
      <summary>{t("Promotion details")}</summary>
      <p>{promotion.reason}</p>
      {(
        [
          ["Source application ID", promotion.application_id],
          ["Source version ID", promotion.version_id],
          ["Source fingerprint", promotion.fingerprint],
          ["Production draft ID", promotion.draft_id],
        ] as const
      ).map(([label, id]) => (
        <TechnicalDetails
          key={label}
          id={id}
          label={t(label)}
          name={t("Production promotion")}
        />
      ))}
    </details>
  );
}
