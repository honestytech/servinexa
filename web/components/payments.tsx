"use client";

import { useEffect, useId, useRef, useState } from "react";
import { makeStyles, tokens } from "@fluentui/react-components";
import { ApiError, type ControlClient } from "@servinexa/api-client";
import type {
  CreatePayment,
  PaymentAmount,
  PaymentConnectionView,
  PaymentPage,
  PaymentStatus,
  PaymentView,
  VerifyPayment,
} from "@servinexa/contracts";
import {
  Badge,
  Button,
  Input,
  Label,
  Link,
  MessageBar,
  Modal,
  Select,
} from "./ui";
import { useLocale } from "../lib/i18n";

const useStyles = makeStyles({
  panel: {
    display: "grid",
    gridTemplateColumns: "minmax(0, 1fr)",
    gap: tokens.spacingVerticalM,
    minWidth: 0,
    overflowWrap: "anywhere",
    "& button, & select, & input, & a": { minHeight: "44px" },
    "& button": { whiteSpace: "normal", height: "auto", maxWidth: "100%" },
    "& .action-tooltip-target, & .fui-Select, & .fui-Input": {
      minWidth: 0,
      maxWidth: "100%",
    },
    "& select": { minWidth: 0, maxWidth: "100%" },
    "& a": { display: "inline-flex", alignItems: "center", maxWidth: "100%" },
    "& summary": { minHeight: "44px", cursor: "pointer" },
  },
  fields: {
    display: "grid",
    gridTemplateColumns: "minmax(0, 1fr)",
    gap: tokens.spacingVerticalM,
    border: 0,
    padding: 0,
    minWidth: 0,
    "& label": { display: "grid", gap: tokens.spacingVerticalXS },
  },
  actions: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: tokens.spacingHorizontalS,
  },
  record: {
    borderTop: `1px solid ${tokens.colorNeutralStroke2}`,
    paddingTop: tokens.spacingVerticalM,
    paddingBottom: tokens.spacingVerticalM,
    display: "grid",
    gridTemplateColumns: "minmax(0, 1fr)",
    gap: tokens.spacingVerticalS,
    minWidth: 0,
  },
});

function operatorLabel(
  operator: string,
  mode: PaymentConnectionView["mode"],
  fr: boolean,
): string {
  if (mode !== "servinexa_makuta") return operator;
  const native: Record<string, readonly [string, string]> = {
    DRC_MPESA: ["M-Pesa", "M-Pesa"],
    DRC_AIRTEL_MONEY: ["Airtel Money", "Airtel Money"],
    DRC_ORANGE_MONEY: ["Orange Money", "Orange Money"],
    DRC_AFRIMONEY: ["AfriMoney", "AfriMoney"],
    DRC_RAKKACASH: ["RakkaCash", "RakkaCash"],
    DRC_FIRSTBANK: ["FirstBank", "FirstBank"],
    DRC_ECOBANKPAY: ["Ecobank Pay", "Ecobank Pay"],
    DRC_VISA_CP: ["Visa (card present)", "Visa (carte présente)"],
    DRC_VISA_CNP: ["Visa (card not present)", "Visa (paiement à distance)"],
    DRC_FINCA: ["FINCA", "FINCA"],
  };
  return native[operator]?.[fr ? 1 : 0] ?? operator;
}

function minorUnits(value: string, exponent: number): string | null {
  if (!Number.isInteger(exponent) || exponent < 0 || exponent > 6) return null;
  const match = /^(0|[1-9][0-9]*)(?:[.,]([0-9]+))?$/.exec(value);
  if (!match || (match[2]?.length ?? 0) > exponent) return null;
  const minor = (match[1] + (match[2] ?? "").padEnd(exponent, "0")).replace(
    /^0+/,
    "",
  );
  return minor.length > 0 && minor.length <= 18 ? minor : null;
}

function decimal(amount: PaymentAmount, fr: boolean): string {
  const digits = amount.amount_minor.padStart(
    amount.minor_unit_exponent + 1,
    "0",
  );
  return amount.minor_unit_exponent
    ? `${digits.slice(0, -amount.minor_unit_exponent)}${fr ? "," : "."}${digits.slice(-amount.minor_unit_exponent)}`
    : digits;
}

type Draft = {
  requestId: string;
  reference: string;
  amount: string;
  currency: string;
  operator: string;
  phone: string;
  reason: string;
  email: string;
  frozen?: CreatePayment;
};
type Confirmation =
  | { kind: "create"; body: CreatePayment }
  | { kind: "verify"; payment: PaymentView; body: VerifyPayment };

export default function Payments(props: {
  client: ControlClient;
  appId: string;
  admin: boolean;
  active: boolean;
}) {
  return <PaymentSession key={props.appId} {...props} />;
}

function PaymentSession({
  client,
  appId,
  admin,
  active,
}: {
  client: ControlClient;
  appId: string;
  admin: boolean;
  active: boolean;
}) {
  const styles = useStyles();
  const id = useId();
  const { language, date, number } = useLocale();
  const fr = language === "fr";
  const text = (en: string, french: string) => (fr ? french : en);
  const [status, setStatus] = useState<PaymentStatus>();
  const [selected, setSelected] = useState("");
  const [page, setPage] = useState<PaymentPage>();
  const [older, setOlder] = useState(false);
  const [statusError, setStatusError] = useState(false);
  const [historyError, setHistoryError] = useState(false);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<Draft>();
  const [confirmation, setConfirmation] = useState<Confirmation>();
  const [verifications, setVerifications] = useState<
    Record<string, VerifyPayment>
  >({});
  const [notice, setNotice] = useState<
    | "uncertain"
    | "recorded"
    | "invalid"
    | "copied"
    | "copy_failed"
    | "reference_exists"
    | "verification_unavailable"
    | "verification_in_progress"
  >();
  const [reload, setReload] = useState(0);
  const generation = useRef(0);
  const historyGeneration = useRef(0);
  const sending = useRef(false);
  const connection = status?.connections.find((item) => item.id === selected);
  const path = `/payments/apps/${encodeURIComponent(appId)}`;
  const paymentPath = connection
    ? `${path}/connections/${encodeURIComponent(connection.id)}/payments`
    : "";
  const expired = !!connection && connection.expires_at <= Date.now() / 1000;
  const canCall = admin && status?.enabled && !!connection && !expired;

  useEffect(() => {
    const current = ++generation.current;
    ++historyGeneration.current;
    sending.current = false;
    setStatus(undefined);
    setSelected("");
    setPage(undefined);
    setDraft(undefined);
    setConfirmation(undefined);
    setVerifications({});
    setNotice(undefined);
    setBusy(false);
    setStatusError(false);
    void client.request<PaymentStatus>(`${path}/status`).then(
      (next) => {
        if (generation.current !== current) return;
        setStatus(next);
        setSelected(next.enabled ? (next.connections[0]?.id ?? "") : "");
      },
      () => {
        if (generation.current === current) setStatusError(true);
      },
    );
    return () => {
      ++generation.current;
      ++historyGeneration.current;
    };
  }, [client, path, reload]);

  useEffect(() => {
    const current = ++historyGeneration.current;
    setPage(undefined);
    setOlder(false);
    setHistoryError(false);
    if (!paymentPath) {
      setLoading(false);
      return;
    }
    setLoading(true);
    void client
      .request<PaymentPage>(paymentPath)
      .then(
        (next) => {
          if (historyGeneration.current === current) setPage(next);
        },
        () => {
          if (historyGeneration.current === current) setHistoryError(true);
        },
      )
      .finally(() => {
        if (historyGeneration.current === current) setLoading(false);
      });
    return () => {
      ++historyGeneration.current;
    };
  }, [client, paymentPath]);

  useEffect(() => {
    if (draft && !draft.frozen)
      document.getElementById(`${id}-reference`)?.focus();
  }, [draft?.requestId, draft?.frozen]);

  async function history(cursor?: string) {
    if (loading || busy || !paymentPath) return;
    const current = ++historyGeneration.current;
    setLoading(true);
    setHistoryError(false);
    try {
      const next = await client.request<PaymentPage>(
        paymentPath + (cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""),
      );
      if (current !== historyGeneration.current) return;
      setPage(next);
      setOlder(!!cursor);
    } catch {
      if (current === historyGeneration.current) setHistoryError(true);
    } finally {
      if (current === historyGeneration.current) setLoading(false);
    }
  }

  async function copy(value: string) {
    const current = generation.current;
    try {
      await navigator.clipboard.writeText(value);
      if (current === generation.current) setNotice("copied");
    } catch {
      if (current === generation.current) setNotice("copy_failed");
    }
  }

  async function send() {
    if (
      !confirmation ||
      !canCall ||
      sending.current ||
      !active ||
      !connection ||
      connection.expires_at <= Date.now() / 1000
    )
      return;
    const command = confirmation;
    const alreadyUncertain = !!draft?.frozen;
    const current = generation.current;
    sending.current = true;
    setBusy(true);
    setNotice(undefined);
    if (command.kind === "create")
      setDraft((previous) => previous && { ...previous, frozen: command.body });
    else
      setVerifications((previous) => ({
        ...previous,
        [command.payment.id]: command.body,
      }));
    try {
      await client.request<PaymentView>(
        command.kind === "create"
          ? paymentPath
          : `${paymentPath}/${encodeURIComponent(command.payment.id)}/verify`,
        command.body,
      );
      if (current !== generation.current) return;
      // Invalidate any earlier history read before showing the mutation result.
      const historyCurrent = ++historyGeneration.current;
      setPage(undefined);
      if (command.kind === "create") setDraft(undefined);
      else
        setVerifications((previous) => {
          const next = { ...previous };
          delete next[command.payment.id];
          return next;
        });
      setConfirmation(undefined);
      setNotice("recorded");
      setHistoryError(false);
      setLoading(true);
      try {
        const next = await client.request<PaymentPage>(paymentPath);
        if (historyCurrent === historyGeneration.current) {
          setPage(next);
          setOlder(false);
        }
      } catch {
        if (historyCurrent === historyGeneration.current) setHistoryError(true);
      } finally {
        if (historyCurrent === historyGeneration.current) setLoading(false);
      }
    } catch (error) {
      if (current === generation.current) {
        if (
          command.kind === "create" &&
          !alreadyUncertain &&
          error instanceof ApiError &&
          error.status === 409 &&
          error.message === "PAYMENT_REFERENCE_EXISTS"
        ) {
          setDraft(
            (previous) => previous && { ...previous, frozen: undefined },
          );
          setConfirmation(undefined);
          setNotice("reference_exists");
        } else if (
          command.kind === "verify" &&
          error instanceof ApiError &&
          error.status === 503 &&
          error.message === "PAYMENT_VERIFICATION_UNAVAILABLE"
        ) {
          setVerifications((previous) => {
            const next = { ...previous };
            delete next[command.payment.id];
            return next;
          });
          setConfirmation(undefined);
          setNotice("verification_unavailable");
        } else {
          setNotice(
            command.kind === "verify" &&
              error instanceof ApiError &&
              error.status === 409 &&
              error.message === "PAYMENT_VERIFICATION_IN_PROGRESS"
              ? "verification_in_progress"
              : "uncertain",
          );
          // Keep this exact operation and body for an explicitly confirmed retry.
          if (command.kind === "create") setConfirmation(undefined);
        }
      }
    } finally {
      if (current === generation.current) {
        sending.current = false;
        setBusy(false);
      }
    }
  }

  const route = (mode: PaymentConnectionView["mode"]) =>
    mode === "servinexa_makuta"
      ? text(
          "Servinexa’s own MAKUTA account",
          "Compte MAKUTA propre à Servinexa",
        )
      : text(
          "Merchant-owned API (not customer MAKUTA credentials)",
          "API du marchand (sans identifiants MAKUTA du client)",
        );
  const messages = {
    reference_exists: text(
      "This business reference already belongs to a payment. This new request was not sent. Inspect history; edit the reference only for a genuinely different payment, or cancel.",
      "Cette référence métier appartient déjà à un paiement. Cette nouvelle demande n’a pas été envoyée. Consultez l’historique ; modifiez la référence uniquement pour un paiement réellement différent, ou annulez.",
    ),
    verification_unavailable: text(
      "This verification attempt ended without confirming the outcome. Review verification again to start a new request, then explicitly confirm the next call. Do not recreate the payment.",
      "Cette tentative de vérification est terminée sans confirmer le résultat. Examinez à nouveau la vérification pour démarrer une nouvelle demande, puis confirmez explicitement le prochain appel. Ne recréez pas le paiement.",
    ),
    verification_in_progress: text(
      "This verification is still in progress. Refresh history or check the same verification request again with confirmation. No provider retry is automatic.",
      "Cette vérification est toujours en cours. Actualisez l’historique ou contrôlez à nouveau la même demande de vérification après confirmation. Aucun nouvel essai auprès du prestataire n’est automatique.",
    ),
    uncertain: text(
      "Outcome uncertain. Do not create a replacement payment. Reconcile the same request or verify its history record; no automatic retry occurs.",
      "Résultat incertain. Ne créez pas de paiement de remplacement. Rapprochez la même demande ou vérifiez son historique ; aucun nouvel essai automatique.",
    ),
    recorded: text(
      "Result recorded. Pending or unknown is not proof of payment. Reconcile using verification; do not create a replacement.",
      "Résultat enregistré. En attente ou inconnu ne prouve pas le paiement. Utilisez la vérification pour le rapprochement ; ne créez pas de remplacement.",
    ),
    invalid: text(
      "Enter a positive exact amount using the configured currency precision.",
      "Saisissez un montant positif exact selon la précision de la devise configurée.",
    ),
    copied: text("ID copied.", "Identifiant copié."),
    copy_failed: text(
      "Copy unavailable. Select the ID to copy it.",
      "Copie indisponible. Sélectionnez l’identifiant pour le copier.",
    ),
  };

  return (
    <section className={styles.panel} aria-labelledby={`${id}-heading`}>
      <h3 id={`${id}-heading`}>
        {text(
          "Payments · UAT / test only",
          "Paiements · UAT / test uniquement",
        )}
      </h3>
      <p>
        {text(
          "UAT testing only, not production authorization or proof of production readiness. Loading status and history never contacts a payment provider.",
          "Tests UAT uniquement : ni autorisation de production ni preuve de disponibilité en production. Le chargement du statut et de l’historique ne contacte jamais un prestataire de paiement.",
        )}
      </p>
      {!admin && (
        <p>
          {text(
            "Read-only. Only a workspace Developer (admin) may make provider calls.",
            "Lecture seule. Seul le Développeur de l’espace (admin) peut appeler le prestataire.",
          )}
        </p>
      )}
      {statusError && (
        <MessageBar intent="error" role="status">
          {text(
            "Payment settings unavailable.",
            "Configuration des paiements indisponible.",
          )}
        </MessageBar>
      )}
      {statusError && (
        <Button type="button" onClick={() => setReload((value) => value + 1)}>
          {text(
            "Reload payment settings",
            "Recharger la configuration des paiements",
          )}
        </Button>
      )}
      {!status && !statusError && (
        <p role="status">
          {text(
            "Loading payment settings…",
            "Chargement de la configuration des paiements…",
          )}
        </p>
      )}
      {status && !status.enabled && (
        <p role="status">
          {text(
            "Payments are disabled on this deployment.",
            "Les paiements sont désactivés sur ce déploiement.",
          )}
        </p>
      )}
      {status?.enabled && status.connections.length === 0 && (
        <p>
          {text(
            "No UAT payment connection has been approved.",
            "Aucune connexion de paiement UAT n’a été approuvée.",
          )}
        </p>
      )}
      {status?.enabled && status.connections.length > 0 && (
        <>
          <Label htmlFor={`${id}-connection`}>
            {text("UAT payment connection", "Connexion de paiement UAT")}
          </Label>
          <Select
            id={`${id}-connection`}
            value={selected}
            disabled={busy || !!draft || !!confirmation}
            onChange={(event) => {
              setSelected(event.target.value);
              setNotice(undefined);
            }}
          >
            {status.connections.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </Select>
          {connection && (
            <>
              <p>
                {text("Account route: ", "Acheminement : ")}
                {route(connection.mode)}
              </p>
              <p>
                {text(
                  "UAT approval expires: ",
                  "Expiration de l’approbation UAT : ",
                )}
                {date(connection.expires_at)}
              </p>
              {expired && (
                <MessageBar intent="warning">
                  {text(
                    "UAT approval expired. Provider calls are unavailable.",
                    "L’approbation UAT a expiré. Les appels au prestataire sont indisponibles.",
                  )}
                </MessageBar>
              )}
              <details>
                <summary>
                  {text(
                    "Connection technical details",
                    "Détails techniques de la connexion",
                  )}
                </summary>
                <p>
                  {text("Connection ID: ", "Identifiant de connexion : ")}
                  <code>{connection.id}</code>
                </p>
                <Button type="button" onClick={() => void copy(connection.id)}>
                  {text(
                    "Copy connection ID",
                    "Copier l’identifiant de connexion",
                  )}
                </Button>
              </details>
              <Button
                id={`${id}-add`}
                type="button"
                disabled={
                  !canCall ||
                  busy ||
                  !!draft ||
                  !!confirmation ||
                  connection.currencies.length === 0 ||
                  connection.operators.length === 0
                }
                onClick={() => {
                  setNotice(undefined);
                  setDraft({
                    requestId: crypto.randomUUID().replaceAll("-", ""),
                    reference: "",
                    amount: "",
                    phone: "",
                    reason: "",
                    email: "",
                    currency: connection.currencies[0]!.code,
                    operator: connection.operators[0]!,
                  });
                }}
              >
                {text("Add UAT payment", "Ajouter un paiement UAT")}
              </Button>
              {draft && (
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (!canCall || busy || draft.frozen) return;
                    const currency = connection.currencies.find(
                      (item) => item.code === draft.currency,
                    );
                    const minor =
                      currency &&
                      minorUnits(draft.amount, currency.minor_unit_exponent);
                    if (!minor || !currency) {
                      setNotice("invalid");
                      return;
                    }
                    setNotice(undefined);
                    setConfirmation({
                      kind: "create",
                      body: {
                        request_id: draft.requestId,
                        business_reference: draft.reference,
                        amount_minor: minor,
                        currency: currency.code,
                        minor_unit_exponent: currency.minor_unit_exponent,
                        operator: draft.operator,
                        account_number: draft.phone,
                        reason: draft.reason,
                        ...(draft.email ? { email: draft.email } : {}),
                        confirmProviderCalls: true,
                      },
                    });
                  }}
                >
                  <fieldset
                    className={styles.fields}
                    disabled={!canCall || busy || !!draft.frozen}
                  >
                    <legend>
                      {text("New UAT payment", "Nouveau paiement UAT")}
                    </legend>
                    <Label htmlFor={`${id}-reference`}>
                      {text("Business reference", "Référence métier")}
                    </Label>
                    <Input
                      id={`${id}-reference`}
                      required
                      maxLength={128}
                      pattern={"[A-Za-z0-9][A-Za-z0-9_.:\\-]*"}
                      value={draft.reference}
                      onChange={(event) =>
                        setDraft({ ...draft, reference: event.target.value })
                      }
                    />
                    <Label htmlFor={`${id}-currency`}>
                      {text("Currency", "Devise")}
                    </Label>
                    <Select
                      id={`${id}-currency`}
                      value={draft.currency}
                      onChange={(event) =>
                        setDraft({ ...draft, currency: event.target.value })
                      }
                    >
                      {connection.currencies.map((item) => (
                        <option key={item.code} value={item.code}>
                          {item.code}
                        </option>
                      ))}
                    </Select>
                    <Label htmlFor={`${id}-amount`}>
                      {text(
                        "Amount (decimal, no grouping)",
                        "Montant (décimal, sans séparateur de milliers)",
                      )}
                    </Label>
                    <Input
                      id={`${id}-amount`}
                      inputMode="decimal"
                      required
                      maxLength={25}
                      value={draft.amount}
                      onChange={(event) =>
                        setDraft({ ...draft, amount: event.target.value })
                      }
                    />
                    <p>
                      {text(
                        "Allowed decimal places: ",
                        "Décimales autorisées : ",
                      )}
                      {
                        connection.currencies.find(
                          (item) => item.code === draft.currency,
                        )?.minor_unit_exponent
                      }
                    </p>
                    <Label htmlFor={`${id}-operator`}>
                      {text("Payment operator", "Opérateur de paiement")}
                    </Label>
                    <Select
                      id={`${id}-operator`}
                      value={draft.operator}
                      onChange={(event) =>
                        setDraft({ ...draft, operator: event.target.value })
                      }
                    >
                      {connection.operators.map((operator) => (
                        <option key={operator} value={operator}>
                          {operatorLabel(operator, connection.mode, fr)}
                        </option>
                      ))}
                    </Select>
                    <Label htmlFor={`${id}-phone`}>
                      {text(
                        "Test phone number (not a card number / PAN or PIN)",
                        "Téléphone de test (ni numéro de carte / PAN ni code PIN)",
                      )}
                    </Label>
                    <Input
                      id={`${id}-phone`}
                      type="tel"
                      required
                      maxLength={16}
                      pattern="\+?[1-9][0-9]{7,14}"
                      autoComplete="off"
                      value={draft.phone}
                      onChange={(event) =>
                        setDraft({ ...draft, phone: event.target.value })
                      }
                    />
                    <Label htmlFor={`${id}-reason`}>
                      {text("Payment reason", "Motif du paiement")}
                    </Label>
                    <Input
                      id={`${id}-reason`}
                      required
                      maxLength={160}
                      value={draft.reason}
                      onChange={(event) =>
                        setDraft({ ...draft, reason: event.target.value })
                      }
                    />
                    <Label htmlFor={`${id}-email`}>
                      {text(
                        connection.mode === "servinexa_makuta"
                          ? "Test email (required for card checkout)"
                          : "Test email (optional)",
                        connection.mode === "servinexa_makuta"
                          ? "E-mail de test (obligatoire pour le paiement par carte)"
                          : "E-mail de test (facultatif)",
                      )}
                    </Label>
                    <Input
                      id={`${id}-email`}
                      type="email"
                      required={
                        connection.mode === "servinexa_makuta" &&
                        draft.operator === "DRC_VISA_CNP"
                      }
                      maxLength={254}
                      autoComplete="off"
                      value={draft.email}
                      onChange={(event) =>
                        setDraft({ ...draft, email: event.target.value })
                      }
                    />
                    <Button type="submit">
                      {text("Review UAT payment", "Examiner le paiement UAT")}
                    </Button>
                  </fieldset>
                  {draft.frozen ? (
                    <Button
                      type="button"
                      disabled={!canCall || busy}
                      onClick={() =>
                        setConfirmation({ kind: "create", body: draft.frozen! })
                      }
                    >
                      {text(
                        "Reconcile same request",
                        "Rapprocher la même demande",
                      )}
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setDraft(undefined);
                        setNotice(undefined);
                        document.getElementById(`${id}-add`)?.focus();
                      }}
                    >
                      {text("Cancel payment", "Annuler le paiement")}
                    </Button>
                  )}
                  <details>
                    <summary>
                      {text(
                        "Request technical details",
                        "Détails techniques de la demande",
                      )}
                    </summary>
                    <p>
                      {text("Request ID: ", "Identifiant de demande : ")}
                      <code>{draft.requestId}</code>
                    </p>
                    <Button
                      type="button"
                      onClick={() => void copy(draft.requestId)}
                    >
                      {text(
                        "Copy request ID",
                        "Copier l’identifiant de demande",
                      )}
                    </Button>
                  </details>
                </form>
              )}
              {notice && (
                <MessageBar
                  role="status"
                  intent={
                    [
                      "uncertain",
                      "invalid",
                      "reference_exists",
                      "verification_unavailable",
                      "verification_in_progress",
                    ].includes(notice)
                      ? "warning"
                      : "info"
                  }
                >
                  {messages[notice]}
                </MessageBar>
              )}
              <h4>
                {text("UAT payment history", "Historique des paiements UAT")}
              </h4>
              {page && (
                <p>
                  {text(
                    "Total recorded payments: ",
                    "Total des paiements enregistrés : ",
                  )}
                  {number(page.total)}
                </p>
              )}
              <div className={styles.actions}>
                <Button
                  type="button"
                  disabled={loading || busy}
                  onClick={() => void history()}
                >
                  {text(
                    older
                      ? "Back to latest payments"
                      : "Refresh history (no provider call)",
                    older
                      ? "Retour aux derniers paiements"
                      : "Actualiser l’historique (sans appel au prestataire)",
                  )}
                </Button>
                {page?.next_cursor && (
                  <Button
                    type="button"
                    disabled={loading || busy}
                    onClick={() => void history(page.next_cursor!)}
                  >
                    {text("Next payment page", "Page suivante des paiements")}
                  </Button>
                )}
              </div>
              {loading && (
                <p role="status">
                  {text(
                    "Loading payment history…",
                    "Chargement de l’historique des paiements…",
                  )}
                </p>
              )}
              {historyError && (
                <MessageBar intent="error" role="status">
                  {text(
                    "History unavailable. Refresh history to retry without a provider call.",
                    "Historique indisponible. Actualisez-le pour réessayer sans appel au prestataire.",
                  )}
                </MessageBar>
              )}
              {page?.items.length === 0 && (
                <p>
                  {text(
                    "No recorded UAT payments.",
                    "Aucun paiement UAT enregistré.",
                  )}
                </p>
              )}
              {page?.items.slice(0, 100).map((payment) => (
                <PaymentRecord
                  key={payment.id}
                  payment={payment}
                  route={route(payment.mode)}
                  canCall={!!canCall && !busy && !draft}
                  verificationRequest={verifications[payment.id]}
                  onCopy={copy}
                  onVerify={(candidate) => {
                    const pending = verifications[payment.id];
                    setNotice(pending ? "uncertain" : undefined);
                    setConfirmation({
                      kind: "verify",
                      payment,
                      body: pending ?? {
                        request_id: crypto.randomUUID().replaceAll("-", ""),
                        confirmProviderCalls: true,
                        ...(candidate
                          ? { provider_transaction_id: candidate }
                          : {}),
                      },
                    });
                  }}
                />
              ))}
            </>
          )}
        </>
      )}
      {confirmation && (
        <Modal
          className={styles.panel}
          busy={busy}
          aria-labelledby={`${id}-confirm`}
          onClose={() => setConfirmation(undefined)}
        >
          <h3 id={`${id}-confirm`}>
            {text(
              "Confirm real UAT provider call",
              "Confirmer l’appel réel au prestataire UAT",
            )}
          </h3>
          <p>
            {text(
              "This makes a real test call, not a simulation. Confirm only for your authorized UAT data. No automatic retries.",
              "Ceci effectue un appel de test réel, pas une simulation. Confirmez uniquement pour vos données UAT autorisées. Aucun nouvel essai automatique.",
            )}
          </p>
          <p>
            {route(
              confirmation.kind === "create"
                ? connection!.mode
                : confirmation.payment.mode,
            )}
          </p>
          <p>
            {confirmation.kind === "create"
              ? `${confirmation.body.business_reference} · ${decimal(confirmation.body, fr)} ${confirmation.body.currency}`
              : `${text("Verify payment: ", "Vérifier le paiement : ")}${confirmation.payment.business_reference}`}
          </p>
          {confirmation.kind === "verify" &&
            confirmation.body.provider_transaction_id && (
              <p>
                {text(
                  "Manual recovery candidate (not proof of payment): ",
                  "Candidat de récupération manuelle (ne prouve pas le paiement) : ",
                )}
                <code>{confirmation.body.provider_transaction_id}</code>
              </p>
            )}
          {(notice === "uncertain" ||
            notice === "verification_in_progress") && (
            <MessageBar intent="warning" role="status">
              {messages[notice]}
            </MessageBar>
          )}
          <div className={styles.actions}>
            <Button
              type="button"
              disabled={busy}
              onClick={() => setConfirmation(undefined)}
            >
              {text("Cancel", "Annuler")}
            </Button>
            <Button
              type="button"
              className="primary"
              disabled={!canCall || busy || !active}
              onClick={() => void send()}
            >
              {text(
                "Confirm provider call",
                "Confirmer l’appel au prestataire",
              )}
            </Button>
          </div>
        </Modal>
      )}
    </section>
  );
}

function PaymentRecord({
  payment,
  route,
  canCall,
  verificationRequest,
  onCopy,
  onVerify,
}: {
  payment: PaymentView;
  route: string;
  canCall: boolean;
  verificationRequest?: VerifyPayment;
  onCopy: (value: string) => Promise<void>;
  onVerify: (candidate?: string) => void;
}) {
  const styles = useStyles();
  const { language, date } = useLocale();
  const fr = language === "fr";
  const text = (en: string, french: string) => (fr ? french : en);
  const [candidate, setCandidate] = useState("");
  const recoveryCandidate = verificationRequest
    ? (verificationRequest.provider_transaction_id ?? "")
    : candidate;
  const id = useId();
  const state = {
    unknown: text(
      "Unknown — reconciliation required",
      "Inconnu — rapprochement nécessaire",
    ),
    not_sent: text("Not sent", "Non envoyé"),
    pending: text("Pending", "En attente"),
    paid: text("Paid (UAT only)", "Payé (UAT uniquement)"),
    failed: text("Failed", "Échec"),
  };
  return (
    <article
      className={styles.record}
      aria-label={`${text("UAT payment", "Paiement UAT")} ${payment.business_reference}`}
    >
      <h5>{payment.business_reference}</h5>
      <Badge
        color={
          payment.state === "paid"
            ? "success"
            : payment.state === "failed"
              ? "danger"
              : payment.state === "pending"
                ? "warning"
                : "subtle"
        }
      >
        {state[payment.state]}
      </Badge>
      <p>
        {decimal(payment, fr)} {payment.currency} ·{" "}
        {operatorLabel(payment.operator, payment.mode, fr)}
      </p>
      <p>{route}</p>
      <p>
        {text("Created: ", "Créé le : ")}
        {date(payment.created_at)} ·{" "}
        {text("Last verified: ", "Dernière vérification : ")}
        {date(payment.checked_at)}
      </p>
      {(payment.state === "unknown" || payment.state === "pending") && (
        <p>
          {text(
            "Not proof of payment. Verify and reconcile; do not create a replacement.",
            "Ne prouve pas le paiement. Vérifiez et rapprochez ; ne créez pas de remplacement.",
          )}
        </p>
      )}
      <div className={styles.actions}>
        {payment.checkout_url && (
          <Link
            href={payment.checkout_url}
            target="_blank"
            rel="noopener noreferrer"
          >
            {text("Open UAT checkout for", "Ouvrir le paiement UAT pour")}{" "}
            {payment.business_reference}
          </Link>
        )}
        <Button
          type="button"
          disabled={!canCall || !payment.provider_transaction_id}
          onClick={() => onVerify()}
          aria-label={`${text("Verify status with provider", "Vérifier le statut auprès du prestataire")} · ${payment.business_reference}`}
        >
          {text(
            "Verify status with provider",
            "Vérifier le statut auprès du prestataire",
          )}
        </Button>
      </div>
      {!payment.provider_transaction_id && (
        <p>
          {text(
            "No provider transaction ID is recorded. Ordinary verification is unavailable; use manual transaction recovery with an independently obtained candidate ID.",
            "Aucun identifiant de transaction du prestataire n’est enregistré. La vérification ordinaire est indisponible ; utilisez la récupération manuelle avec un identifiant candidat obtenu indépendamment.",
          )}
        </p>
      )}
      {verificationRequest && (
        <p>
          {text(
            "An unresolved verification request is retained. Reviewing verification reuses its exact request ID and candidate until its outcome is known.",
            "Une demande de vérification non résolue est conservée. Examiner la vérification réutilise exactement son identifiant et son candidat jusqu’à ce que son résultat soit connu.",
          )}
        </p>
      )}
      <details>
        <summary>
          {text(
            "Manual transaction recovery",
            "Récupération manuelle de transaction",
          )}
        </summary>
        <p>
          {text(
            "Only enter a provider transaction ID obtained independently for this payment. This is a candidate for reconciliation, not proof of payment.",
            "Saisissez uniquement un identifiant de transaction obtenu indépendamment pour ce paiement. C’est un candidat au rapprochement, pas une preuve de paiement.",
          )}
        </p>
        <Label htmlFor={`${id}-candidate`}>
          {text(
            "Candidate provider transaction ID",
            "Identifiant de transaction candidat du prestataire",
          )}
        </Label>
        <Input
          id={`${id}-candidate`}
          disabled={!canCall || !!verificationRequest}
          maxLength={128}
          value={recoveryCandidate}
          onChange={(event) => setCandidate(event.target.value)}
        />
        <Button
          type="button"
          disabled={
            !canCall ||
            !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(recoveryCandidate)
          }
          onClick={() => onVerify(recoveryCandidate)}
          aria-label={`${text("Review manual recovery for", "Examiner la récupération manuelle pour")} ${payment.business_reference}`}
        >
          {text("Review manual recovery", "Examiner la récupération manuelle")}
        </Button>
      </details>
      <details>
        <summary>
          {text("Payment technical details", "Détails techniques du paiement")}
        </summary>
        <p>
          {text("Operator code: ", "Code de l’opérateur : ")}
          <code>{payment.operator}</code>
        </p>
        {[
          [text("Payment ID", "Identifiant de paiement"), payment.id],
          [
            text("Connection ID", "Identifiant de connexion"),
            payment.connection_id,
          ],
          [
            text("Provider reference", "Référence du prestataire"),
            payment.provider_reference,
          ],
          [
            text(
              "Provider transaction ID",
              "Identifiant de transaction du prestataire",
            ),
            payment.provider_transaction_id,
          ],
        ].map(
          ([label, value]) =>
            value && (
              <div key={label}>
                <p>
                  {label}: <code>{value}</code>
                </p>
                <Button
                  type="button"
                  onClick={() => void onCopy(value)}
                  aria-label={`${text("Copy ID", "Copier l’identifiant")} · ${label} · ${payment.business_reference}`}
                >
                  {text("Copy ID", "Copier l’identifiant")}
                </Button>
              </div>
            ),
        )}
      </details>
    </article>
  );
}
