"use client";

import { useEffect, useRef, useState } from "react";
import {
  Button,
  Card,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  MessageBar,
  MessageBarBody,
  Spinner,
} from "@fluentui/react-components";
import type { DocumentApi } from "@servinexa/api-client";
import type {
  WhatsAppReviewConfirmation,
  WhatsAppReviewDiagnostic,
  WhatsAppReviewOutcome,
  WhatsAppReviewResult,
  WhatsAppReviewStatus,
} from "@servinexa/contracts";
import { useLocale } from "../../web/lib/i18n";
import styles from "./whatsapp-review.module.css";

const operatorRoot = "/operator/whatsapp-review";
const rejectionMessages: Record<
  WhatsAppReviewDiagnostic["code"],
  [string, string]
> = {
  10: [
    "Meta reported a permission problem.",
    "Meta a signalé un problème d’autorisation.",
  ],
  190: [
    "Meta reported an access-token authentication problem; this code alone does not establish the cause.",
    "Meta a signalé un problème d’authentification du jeton d’accès ; ce code seul ne permet pas d’en établir la cause.",
  ],
  200: [
    "Meta reported a permission problem.",
    "Meta a signalé un problème d’autorisation.",
  ],
  131030: [
    "Meta reported that the recipient is not in the allowed list.",
    "Meta a signalé que le destinataire ne figure pas dans la liste autorisée.",
  ],
  132000: [
    "Meta reported a template parameter-count mismatch.",
    "Meta a signalé un nombre de paramètres incompatible avec le modèle.",
  ],
  132001: [
    "Meta reported that the template is unavailable for the requested language.",
    "Meta a signalé que le modèle n’est pas disponible dans la langue demandée.",
  ],
};
export default function WhatsAppReviewScreen({
  api,
  root = operatorRoot,
  context = "operator",
}: {
  api: Pick<DocumentApi, "request">;
  root?: string;
  context?: "operator" | "meta-review";
}) {
  const { language } = useLocale();
  const text = (en: string, fr: string) => (language === "fr" ? fr : en);
  const [status, setStatus] = useState<WhatsAppReviewStatus | null>(null);
  const [diagnostic, setDiagnostic] = useState<WhatsAppReviewDiagnostic | null>(
    null,
  );
  const [confirmation, setConfirmation] =
    useState<WhatsAppReviewConfirmation | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<"load" | "prepare" | null>(null);
  const active = useRef(true),
    working = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const sendButton = useRef<HTMLButtonElement>(null),
    refreshButton = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  useEffect(() => {
    active.current = true;
    heading.current?.focus();
    void load();
    return () => {
      active.current = false;
    };
    // The parent unmounts this screen when the operator session changes.
  }, [api, root]);
  async function load() {
    if (working.current) return;
    setDiagnostic(null);
    working.current = true;
    setBusy(true);
    setError(null);
    try {
      const result = await api.request<WhatsAppReviewStatus>(root);
      if (active.current) setStatus(result);
    } catch {
      if (active.current) setError("load");
    } finally {
      working.current = false;
      if (active.current) setBusy(false);
    }
  }
  async function prepare() {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setError(null);
    try {
      const result = await api.request<WhatsAppReviewConfirmation>(
        root + "/confirmations",
        {},
      );
      if (active.current) setConfirmation(result);
    } catch {
      if (active.current) setError("prepare");
    } finally {
      working.current = false;
      if (active.current) setBusy(false);
    }
  }
  async function send() {
    if (!confirmation || working.current) return;
    const challenge = confirmation.challenge;
    working.current = true;
    setBusy(true);
    setError(null);
    setConfirmation(null);
    setDiagnostic(null);
    let outcome: WhatsAppReviewOutcome = "unknown";
    try {
      const result = await api.request<WhatsAppReviewResult>(root + "/send", {
        challenge,
        confirmed: true,
      });
      outcome = result.outcome;
      if (active.current && result.outcome === "rejected" && result.diagnostic)
        setDiagnostic(result.diagnostic);
    } catch {
      /* A lost response must not invite another send. */
    } finally {
      working.current = false;
      if (active.current) {
        setBusy(false);
        setStatus((previous) =>
          previous?.configured ? { ...previous, outcome } : previous,
        );
      }
    }
  }
  const unknown = status?.configured && status.outcome === "unknown";
  const outcome = status?.configured ? status.outcome : null;
  const diagnosticMessage =
    diagnostic && Object.hasOwn(rejectionMessages, diagnostic.code)
      ? rejectionMessages[diagnostic.code]
      : undefined;
  useEffect(() => {
    if (confirmation) restoreFocus.current = true;
    else if (restoreFocus.current && !busy) {
      restoreFocus.current = false;
      (unknown ? refreshButton : sendButton).current?.focus();
    }
  }, [confirmation, busy, unknown]);
  return (
    <section className={styles.screen} aria-labelledby="whatsapp-review-title">
      <h1 id="whatsapp-review-title" ref={heading} tabIndex={-1}>
        {text("WhatsApp App Review test", "Test WhatsApp pour l’examen Meta")}
      </h1>
      <p>
        {context === "meta-review"
          ? text(
              "Dedicated reviewer-only synthetic sandbox. No customer workspace or general Operator access. Only the fixed server-configured template and verified test recipient can be used; this does not activate customer WhatsApp. The shared last outcome may originate from an Operator test.",
              "Bac à sable synthétique réservé à l’examinateur. Aucun espace client ni accès Opérateur général. Seuls le modèle et le destinataire de test vérifié configurés sur le serveur sont utilisés ; ceci n’active pas WhatsApp pour les clients. Le dernier résultat partagé peut provenir d’un test Opérateur.",
            )
          : text(
              "Restricted to allowlisted Servinexa Google operators. Customer Developer accounts cannot send. This optional tool uses only the configured Meta test sender and verified test recipient; it does not activate customer WhatsApp.",
              "Réservé aux opérateurs Google Servinexa autorisés. Les comptes Développeur clients ne peuvent pas envoyer. Cet outil facultatif utilise uniquement l’expéditeur de test Meta et le destinataire de test vérifié configurés ; il n’active pas WhatsApp pour les clients.",
            )}
      </p>
      <p>
        {text(
          "Meta acceptance is not delivery. Check the recipient’s WhatsApp separately.",
          "L’acceptation par Meta n’est pas une livraison. Vérifiez séparément WhatsApp du destinataire.",
        )}
      </p>
      {busy && (
        <Spinner size="small" label={text("Processing…", "Traitement…")} />
      )}
      {error && (
        <MessageBar intent="error">
          <MessageBarBody>
            {error === "load"
              ? context === "meta-review"
                ? text(
                    "Unable to load. Check your reviewer session and server configuration.",
                    "Chargement impossible. Vérifiez votre session d’examinateur et la configuration serveur.",
                  )
                : text(
                    "Unable to load. Check your operator session and server configuration.",
                    "Chargement impossible. Vérifiez votre session opérateur et la configuration serveur.",
                  )
              : text(
                  "Confirmation unavailable. No message was sent by this action. Check the status below; confirmations expire after two minutes. Limits: one send per minute, ten per UTC day. Unknown outcomes require independent reconciliation.",
                  "Confirmation indisponible. Cette action n’a envoyé aucun message. Vérifiez l’état ci-dessous ; les confirmations expirent après deux minutes. Limites : un envoi par minute, dix par jour UTC. Les résultats inconnus nécessitent un rapprochement indépendant.",
                )}
          </MessageBarBody>
        </MessageBar>
      )}
      {status && !status.configured && (
        <MessageBar>
          <MessageBarBody>
            {text(
              "Disabled. Protected server configuration and separate operational approval are required.",
              "Désactivé. Une configuration serveur protégée et une autorisation opérationnelle distincte sont nécessaires.",
            )}
          </MessageBarBody>
        </MessageBar>
      )}
      {status?.configured && (
        <Card>
          <dl className={styles.metadata}>
            <div>
              <dt>{text("Template", "Modèle")}</dt>
              <dd>{status.template}</dd>
            </div>
            <div>
              <dt>{text("Language", "Langue")}</dt>
              <dd>{status.language}</dd>
            </div>
            <div>
              <dt>{text("Test recipient", "Destinataire de test")}</dt>
              <dd>{status.masked_recipient}</dd>
            </div>
          </dl>
          <p role="status">
            {outcome === "accepted"
              ? text(
                  "Meta accepted the request. Delivery is not confirmed.",
                  "Meta a accepté la demande. La livraison n’est pas confirmée.",
                )
              : outcome === "rejected"
                ? text(
                    "Meta rejected the request. Ask the operator responsible for protected configuration to investigate.",
                    "Meta a refusé la demande. Demandez à l’opérateur responsable de la configuration protégée d’examiner le problème.",
                  )
                : unknown
                  ? text(
                      "Unknown outcome: the message may have been accepted. Do not send again. Refresh status only; if still unknown, independent reconciliation is required. Sending remains blocked.",
                      "Résultat inconnu : le message a peut-être été accepté. Ne renvoyez pas le message. Actualisez uniquement l’état ; s’il reste inconnu, un rapprochement indépendant est nécessaire. L’envoi reste bloqué.",
                    )
                  : text("No recorded request.", "Aucune demande enregistrée.")}
          </p>
          {outcome === "rejected" && diagnostic && diagnosticMessage && (
            <MessageBar intent="warning">
              <MessageBarBody>
                {text("Meta error code", "Code d’erreur Meta")}{" "}
                {diagnostic.code}. {text(...diagnosticMessage)}{" "}
                {text(
                  "This diagnostic is shown only for this response and is not saved. Refresh shows only the recorded outcome.",
                  "Ce diagnostic est affiché uniquement pour cette réponse et n’est pas enregistré. L’actualisation affiche uniquement le résultat enregistré.",
                )}
              </MessageBarBody>
            </MessageBar>
          )}
          <Button
            ref={sendButton}
            appearance="primary"
            disabled={busy || !!unknown}
            onClick={() => void prepare()}
          >
            {text("Send test message", "Envoyer un message de test")}
          </Button>
        </Card>
      )}
      <Button ref={refreshButton} disabled={busy} onClick={() => void load()}>
        {text(
          "Refresh status (does not send)",
          "Actualiser l’état (sans envoi)",
        )}
      </Button>
      <Dialog
        open={!!confirmation}
        onOpenChange={(_, data) => {
          if (!data.open && !busy) setConfirmation(null);
        }}
      >
        <DialogSurface>
          <DialogBody>
            <DialogTitle>
              {text(
                "Confirm this real WhatsApp request",
                "Confirmer cette demande WhatsApp réelle",
              )}
            </DialogTitle>
            <DialogContent>
              <p>
                {text(
                  "Send one real request using the Meta test sender to",
                  "Envoyer une seule demande réelle avec l’expéditeur de test Meta à",
                )}{" "}
                {status?.configured ? status.masked_recipient : ""}?
              </p>
              <p>
                {status?.configured
                  ? `${status.template} · ${status.language}`
                  : ""}
              </p>
              <p>
                {text(
                  "Confirm only if this is your verified test recipient. Acceptance is not delivery. An uncertain outcome blocks further sends; never retry an ambiguous request.",
                  "Confirmez uniquement s’il s’agit de votre destinataire de test vérifié. L’acceptation n’est pas une livraison. Un résultat incertain bloque les envois suivants ; ne relancez jamais une demande ambiguë.",
                )}
              </p>
            </DialogContent>
            <DialogActions>
              <Button onClick={() => setConfirmation(null)}>
                {text("Cancel", "Annuler")}
              </Button>
              <Button
                appearance="primary"
                disabled={busy}
                onClick={() => void send()}
              >
                {text("Confirm and send once", "Confirmer et envoyer une fois")}
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
    </section>
  );
}
