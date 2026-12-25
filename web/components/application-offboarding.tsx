"use client";

import { useEffect, useRef, useState } from "react";
import { ArchiveX } from "lucide-react";
import type { ControlClient } from "@servinexa/api-client";
import type { StudioApplication } from "@servinexa/contracts";
import type { Application } from "../lib/menu";
import { useLocale } from "../lib/i18n";
import { Button, Card, Input, Label, MessageBar, Textarea } from "./ui";

export default function ApplicationOffboarding({
  client,
  app,
  admin,
  onUpdated,
}: {
  client: ControlClient;
  app: Application;
  admin: boolean;
  onUpdated: (application: StudioApplication) => void;
}) {
  const { language } = useLocale();
  const copy =
    language === "fr"
      ? {
          title: "Clôturer cette application",
          warning:
            "Exportez les versions nécessaires avant de continuer. Cette action est irréversible : elle retire l’application du service et supprime ses identifiants stockés.",
          retained:
            "Les versions, audits, factures et opérations incertaines sont conservés. Les comptes externes ne sont pas supprimés et les requêtes déjà envoyées ne peuvent pas être rappelées. Un Runtime hors ligne nécessite une révocation signée distincte.",
          name: "Retapez le nom de l’application",
          reason: "Motif de clôture",
          consent:
            "J’autorise l’archivage définitif et la suppression des identifiants stockés de cette application.",
          submit: "Archiver et révoquer les identifiants",
          retry: "Terminer la révocation des identifiants",
          done: "Application archivée ; identifiants stockés révoqués.",
          pending:
            "Application archivée ; la révocation des identifiants reste à terminer.",
          failed:
            "La clôture n’a pas pu être terminée. L’application peut déjà être archivée. Rechargez ou réessayez.",
        }
      : {
          title: "Offboard this application",
          warning:
            "Export the versions you need before continuing. This is permanent: the application is withdrawn from service and its stored credentials are deleted.",
          retained:
            "Versions, audit, invoices and uncertain operations are retained. External accounts are not deleted, and previously dispatched requests cannot be recalled. An offline Runtime requires separate signed revocation.",
          name: "Retype the application name",
          reason: "Offboarding reason",
          consent:
            "I authorize permanent archival and deletion of this application's stored credentials.",
          submit: "Archive and revoke credentials",
          retry: "Finish credential revocation",
          done: "Application archived; stored credentials revoked.",
          pending:
            "Application archived; credential revocation remains pending.",
          failed:
            "Offboarding could not finish. The app may already be archived. Reload or retry.",
        };
  const scope = useRef(0);
  const [configured, setConfigured] = useState(false);
  const [name, setName] = useState("");
  const [reason, setReason] = useState("");
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState(false);
  useEffect(() => {
    const generation = ++scope.current;
    setConfigured(false);
    setName("");
    setReason("");
    setConsent(false);
    setBusy(false);
    setFailure(false);
    void client
      .request<{ configured: boolean }>("/studio/offboarding/config")
      .then(
        (value) => {
          if (scope.current === generation) setConfigured(value.configured);
        },
        () => {},
      );
    return () => {
      scope.current++;
    };
  }, [client, app.id]);
  if (!configured || !admin) return null;
  const complete = app.offboarding?.credentials_revoked_at != null;
  async function submit() {
    if (busy || !consent || name !== app.name || !reason.trim() || complete)
      return;
    const generation = scope.current;
    setBusy(true);
    setFailure(false);
    try {
      const updated = await client.request<StudioApplication>(
        `/studio/apps/${app.id}/offboarding`,
        {
          confirmation_name: name,
          reason,
          revoke_credentials: true,
        },
      );
      if (scope.current === generation) onUpdated(updated);
    } catch {
      if (scope.current !== generation) return;
      setFailure(true);
      try {
        const updated = await client.request<StudioApplication>(
          `/studio/apps/${app.id}`,
        );
        if (scope.current === generation && updated.offboarding)
          onUpdated(updated);
      } catch {
        // Keep the original failure visible if the read-only refresh also fails.
      }
    } finally {
      if (scope.current === generation) setBusy(false);
    }
  }
  return (
    <Card
      as="section"
      role="region"
      className="card danger-card"
      aria-label={copy.title}
    >
      <h2>{copy.title}</h2>
      <MessageBar className="alert warning">{copy.warning}</MessageBar>
      <p>{copy.retained}</p>
      {app.offboarding && (
        <p role="status">{complete ? copy.done : copy.pending}</p>
      )}
      {failure && (
        <MessageBar role="alert" className="alert error">
          {copy.failed}
        </MessageBar>
      )}
      {!complete && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <fieldset disabled={busy}>
            <Label>
              {copy.name}
              <Input
                value={name}
                onChange={(event) => setName(event.target.value)}
                required
                maxLength={120}
                autoComplete="off"
              />
            </Label>
            <Label>
              {copy.reason}
              <Textarea
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                required
                maxLength={500}
              />
            </Label>
            <Label className="checkbox-label">
              <input
                type="checkbox"
                checked={consent}
                onChange={(event) => setConsent(event.target.checked)}
              />
              {copy.consent}
            </Label>
            <Button
              icon={<ArchiveX size={16} />}
              type="submit"
              disabled={busy || name !== app.name || !reason.trim() || !consent}
            >
              {app.offboarding ? copy.retry : copy.submit}
            </Button>
          </fieldset>
        </form>
      )}
    </Card>
  );
}
