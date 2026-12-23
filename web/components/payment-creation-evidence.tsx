"use client";

import { useId, useState } from "react";
import { makeStyles, tokens } from "@fluentui/react-components";
import type {
  PaymentCreationEvidenceField,
  PaymentResponseIssue,
  PaymentView,
} from "@servinexa/contracts";
import { Button, Textarea } from "./ui";
import { useLocale } from "../lib/i18n";

const useStyles = makeStyles({
  evidence: {
    display: "grid",
    gap: tokens.spacingVerticalS,
    minWidth: 0,
    overflowWrap: "anywhere",
    "& dl, & ul": { margin: 0 },
    "& dt": { fontWeight: tokens.fontWeightSemibold },
    "& dd": { marginInlineStart: 0, marginBottom: tokens.spacingVerticalS },
    "& code": { whiteSpace: "normal", overflowWrap: "anywhere" },
  },
  json: {
    minWidth: 0,
    width: "100%",
    "& textarea": {
      fontFamily: tokens.fontFamilyMonospace,
      overflowWrap: "anywhere",
    },
  },
});

export default function PaymentCreationEvidence({
  payment,
  onCopy,
}: {
  payment: PaymentView;
  onCopy: (value: string) => Promise<void>;
}) {
  const styles = useStyles();
  const id = useId();
  const [copyResult, setCopyResult] = useState<{
    json: string;
    status: "copied" | "failed";
  } | null>(null);
  const { language, date } = useLocale();
  const text = (en: string, fr: string) => (language === "fr" ? fr : en);
  const evidence = payment.creation_evidence;
  if (!evidence) return null;
  const reasons: Record<PaymentResponseIssue, string> = {
    TRANSACTION_ID_INVALID: text(
      "The returned transaction ID is missing or invalid.",
      "L’identifiant de transaction renvoyé est absent ou invalide.",
    ),
    TRANSACTION_ID_MISMATCH: text(
      "The returned transaction ID does not match the transaction being checked.",
      "L’identifiant renvoyé ne correspond pas à la transaction contrôlée.",
    ),
    REFERENCE_MISMATCH: text(
      "The returned reference is missing or differs from the request reference.",
      "La référence renvoyée est absente ou diffère de celle de la demande.",
    ),
    CURRENCY_MISMATCH: text(
      "The returned currency is missing or differs from the requested currency.",
      "La devise renvoyée est absente ou diffère de la devise demandée.",
    ),
    FEE_MODE_MISMATCH: text(
      "The returned fee mode does not match the approved fee policy.",
      "Le mode de frais renvoyé ne correspond pas à la politique approuvée.",
    ),
    AMOUNT_INVALID: text(
      "The returned amount is missing or cannot be represented in the requested minor units.",
      "Le montant renvoyé est absent ou ne peut pas être représenté dans les unités mineures demandées.",
    ),
    AMOUNT_MISMATCH: text(
      "The returned amount differs from the requested amount.",
      "Le montant renvoyé diffère du montant demandé.",
    ),
    DEBIT_INVALID: text(
      "The returned debit is missing or has invalid precision.",
      "Le débit renvoyé est absent ou sa précision est invalide.",
    ),
    FEE_INVALID: text(
      "The returned fee is missing or has invalid precision.",
      "Les frais renvoyés sont absents ou leur précision est invalide.",
    ),
    CREDIT_INVALID: text(
      "The returned credit is missing or has invalid precision.",
      "Le crédit renvoyé est absent ou sa précision est invalide.",
    ),
    FEE_TOTAL_MISMATCH: text(
      "Debit, fee and credit do not balance against the requested amount under the selected fee mode.",
      "Le débit, les frais et le crédit ne concordent pas avec le montant demandé selon le mode de frais sélectionné.",
    ),
    STATUS_INVALID: text(
      "The returned status is invalid.",
      "Le statut renvoyé est invalide.",
    ),
    CHECKOUT_URL_REJECTED: text(
      "The returned checkout URL is not approved.",
      "L’URL de paiement renvoyée n’est pas approuvée.",
    ),
  };
  const comparison = evidence.comparison;
  const missing = text("Not retained", "Non conservé");
  const returned = (
    field: PaymentCreationEvidenceField,
    value: string | null,
  ) =>
    comparison?.redacted_fields?.includes(field)
      ? text("Withheld (sensitive echo)", "Masqué (donnée sensible répétée)")
      : value;
  const json = JSON.stringify(
    {
      payment_id: payment.id,
      business_reference: payment.business_reference,
      creation_evidence: evidence,
    },
    null,
    2,
  );
  const copyStatus = copyResult?.json === json ? copyResult.status : null;
  async function copyEvidence() {
    setCopyResult(null);
    try {
      await navigator.clipboard.writeText(json);
      setCopyResult({ json, status: "copied" });
    } catch {
      setCopyResult({ json, status: "failed" });
    }
  }
  const rows = comparison
    ? [
        [
          text(
            "Requested amount (exact decimal)",
            "Montant demandé (décimal exact)",
          ),
          comparison.requested_amount,
        ],
        [
          text("Requested currency", "Devise demandée"),
          comparison.requested_currency,
        ],
        [
          text("Requested fee mode", "Mode de frais demandé"),
          comparison.requested_fee_mode,
        ],
        [
          text(
            "Returned amount (exact decimal)",
            "Montant renvoyé (décimal exact)",
          ),
          returned("returned_amount", comparison.returned_amount),
        ],
        [
          text("Returned currency", "Devise renvoyée"),
          comparison.returned_currency,
        ],
        [
          text("Returned fee mode", "Mode de frais renvoyé"),
          comparison.returned_fee_mode,
        ],
        [
          text("Returned fee", "Frais renvoyés"),
          returned("returned_fee", comparison.returned_fee),
        ],
        [
          text("Returned debit", "Débit renvoyé"),
          returned("returned_debit", comparison.returned_debit),
        ],
        [
          text("Returned credit", "Crédit renvoyé"),
          returned("returned_credit", comparison.returned_credit),
        ],
        [
          text(
            "Returned reference matches request",
            "La référence renvoyée correspond à la demande",
          ),
          comparison.reference_matches ? text("Yes", "Oui") : text("No", "Non"),
        ],
      ]
    : [];
  return (
    <section className={styles.evidence} aria-labelledby={id}>
      <h6 id={id}>
        {text(
          "Creation response evidence",
          "Preuves de la réponse de création",
        )}
      </h6>
      <p>
        {text(
          "Read-only evidence from the encrypted payment record. Opening or copying it makes no provider call. An HTTP response or validation failure does not establish the final payment outcome.",
          "Preuves en lecture seule issues du paiement chiffré. Leur consultation ou copie n’appelle aucun prestataire. Une réponse HTTP ou un échec de validation ne détermine pas le résultat final du paiement.",
        )}
      </p>
      {evidence.events.length ? (
        <ul
          aria-label={text(
            "Recorded creation diagnostics",
            "Diagnostics de création enregistrés",
          )}
        >
          {evidence.events.map((event, index) => (
            <li key={index}>
              <time dateTime={new Date(event.observed_at * 1000).toISOString()}>
                {date(event.observed_at)}
              </time>{" "}
              · <code>{event.stage}</code> · <code>{event.code}</code>
              {event.http_status !== null && <> · HTTP {event.http_status}</>}
            </li>
          ))}
        </ul>
      ) : (
        <p>
          {text(
            "Network diagnostics were not retained.",
            "Les diagnostics réseau n’ont pas été conservés.",
          )}
        </p>
      )}
      {evidence.validation_basis && (
        <p>
          {evidence.validation_basis === "recorded"
            ? text(
                "These validation reasons were recorded when the response was rejected.",
                "Ces motifs de validation ont été enregistrés lors du rejet de la réponse.",
              )
            : text(
                "These comparisons are reconstructed from retained fields; they are not original server-log messages.",
                "Ces comparaisons sont reconstituées à partir des champs conservés ; ce ne sont pas des messages du journal d’origine.",
              )}
        </p>
      )}
      {evidence.validation_issues.length > 0 && (
        <ul aria-label={text("Validation findings", "Constats de validation")}>
          {evidence.validation_issues.map((issue) => (
            <li key={issue}>
              <code>{issue}</code>: {reasons[issue]}
            </li>
          ))}
        </ul>
      )}
      {comparison ? (
        <>
          {!!comparison.redacted_fields?.length && (
            <p>
              {text(
                "Some returned fields are withheld because they repeat a known sensitive value. Validation comparisons still use the retained values.",
                "Certains champs renvoyés sont masqués car ils répètent une donnée sensible connue. Les comparaisons de validation utilisent toujours les valeurs conservées.",
              )}
            </p>
          )}
          {!evidence.validation_issues.length && (
            <p>
              {text(
                "No mismatch was found in the retained financial fields. This does not confirm payment success.",
                "Aucun écart n’a été trouvé dans les champs financiers conservés. Cela ne confirme pas la réussite du paiement.",
              )}
            </p>
          )}
          <dl>
            {rows.map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>
                  <code>{value ?? missing}</code>
                </dd>
              </div>
            ))}
          </dl>
          <p>
            {comparison.requested_fee_mode === "ADD"
              ? text(
                  "ADD: expected debit = requested amount + fee; expected credit = requested amount.",
                  "ADD : débit attendu = montant demandé + frais ; crédit attendu = montant demandé.",
                )
              : text(
                  "DEDUCT: expected debit = requested amount; expected credit + fee = requested amount.",
                  "DEDUCT : débit attendu = montant demandé ; crédit attendu + frais = montant demandé.",
                )}
          </p>
          {(comparison.returned_transaction_id ||
            comparison.redacted_fields?.includes(
              "returned_transaction_id",
            )) && (
            <div>
              <p>
                {text(
                  "Returned transaction ID (not proof of a validated association): ",
                  "Identifiant de transaction renvoyé (ne prouve pas une association validée) : ",
                )}
                <code>
                  {returned(
                    "returned_transaction_id",
                    comparison.returned_transaction_id,
                  )}
                </code>
              </p>
              {comparison.returned_transaction_id && (
                <Button
                  type="button"
                  onClick={() =>
                    void onCopy(comparison.returned_transaction_id!)
                  }
                  aria-label={`${text("Copy ID", "Copier l’identifiant")} · ${text("Returned transaction ID", "Identifiant de transaction renvoyé")} · ${payment.business_reference}`}
                >
                  {text("Copy ID", "Copier l’identifiant")}
                </Button>
              )}
            </div>
          )}
        </>
      ) : (
        <p>
          {text(
            "No comparable financial response was retained. This does not establish that the payment failed.",
            "Aucune réponse financière comparable n’a été conservée. Cela ne prouve pas l’échec du paiement.",
          )}
        </p>
      )}
      <Button
        type="button"
        aria-label={`${text("Copy creation evidence", "Copier les preuves de création")} · ${payment.business_reference}`}
        onClick={() => void copyEvidence()}
      >
        {text("Copy creation evidence", "Copier les preuves de création")}
      </Button>
      {copyStatus && (
        <p id={`${id}-copy-feedback`} role="status">
          {copyStatus === "copied"
            ? text("Creation evidence copied.", "Preuves de création copiées.")
            : text(
                "Could not copy creation evidence. Select and copy the JSON below.",
                "Impossible de copier les preuves de création. Sélectionnez et copiez le JSON ci-dessous.",
              )}
        </p>
      )}
      {copyStatus === "failed" && (
        <>
          <label htmlFor={`${id}-json`}>
            {text("Creation evidence JSON", "Preuves de création JSON")}
          </label>
          <Textarea
            id={`${id}-json`}
            className={styles.json}
            aria-label={`${text("Creation evidence JSON", "Preuves de création JSON")} · ${payment.business_reference}`}
            aria-describedby={`${id}-copy-feedback`}
            value={json}
            readOnly
            rows={10}
            autoFocus
            onFocus={(event) => event.currentTarget.select()}
          />
        </>
      )}
    </section>
  );
}
