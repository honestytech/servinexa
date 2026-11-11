"use client";

import type { CommercialOffer } from "@servinexa/contracts";
import { useState } from "react";
import { useLocale } from "../lib/i18n";
import { commercialAmount, commercialQuantity } from "../lib/commercial-format";
import styles from "./commercial-onboarding.module.css";
import { Button } from "./ui";

export default function CommercialOfferDetails({
  offer,
}: {
  offer: CommercialOffer;
}) {
  const { language } = useLocale();
  const l = (en: string, fr: string) => (language === "fr" ? fr : en);
  const { plan, profile } = offer;
  const [copyState, setCopyState] = useState<"copied" | "failed" | null>(null);
  const copy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopyState("copied");
    } catch {
      setCopyState("failed");
    }
  };
  const amount = (value: string) =>
    commercialAmount(value, plan.currency, plan.minor_unit_exponent, language);
  const party = (value: string) =>
    value === "sponsor"
      ? l("Contracted sponsor", "Sponsor contractuel")
      : l("Customer", "Client");
  const facts = [
    [l("Billing identity", "Identité de facturation"), profile.legal_name],
    [l("Billing address", "Adresse de facturation"), profile.billing_address],
    [l("Jurisdiction", "Juridiction"), profile.jurisdiction],
    [
      l("Runtime placement", "Emplacement Runtime"),
      profile.runtime_placement === "managed_gcp"
        ? l("Managed GCP", "GCP géré")
        : profile.runtime_placement === "hybrid"
          ? l("Hybrid", "Hybride")
          : l("Customer premises", "Chez le client"),
    ],
    [
      l("Subscription per period", "Abonnement par période"),
      amount(plan.subscription_minor),
    ],
    [
      l("Included conversations", "Conversations incluses"),
      commercialQuantity(plan.included_usage_quantity, language),
    ],
    [
      l("Usage rate", "Tarif d’utilisation"),
      `${amount(plan.usage_unit_minor)} / ${commercialQuantity(plan.unit_divisor ?? "1", language)} ${l("conversations", "conversations")}`,
    ],
    [
      l("Overage", "Dépassement"),
      plan.overage_enabled
        ? l("Explicitly enabled", "Explicitement autorisé")
        : l("Disabled", "Désactivé"),
    ],
    [
      l("Overage spend cap", "Plafond de dépenses de dépassement"),
      amount(plan.overage_spend_cap_minor),
    ],
    [
      l("Subscription payer", "Payeur de l’abonnement"),
      party(plan.subscription_owner),
    ],
    [l("Usage payer", "Payeur de l’utilisation"), party(plan.usage_owner)],
    [
      l("Provider fees", "Frais du fournisseur"),
      plan.provider_fee_policy === "included_in_subscription"
        ? l("Included in subscription", "Inclus dans l’abonnement")
        : l(
            "Customer pays provider directly",
            "Le client paie directement le fournisseur",
          ),
    ],
    [l("Commercial terms", "Conditions commerciales"), plan.terms],
    [l("Tax treatment", "Traitement fiscal"), profile.tax_treatment],
    [l("Payment terms", "Conditions de paiement"), profile.payment_terms],
  ];
  return (
    <>
      <dl className={styles.facts}>
        {facts.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <details>
        <summary>
          {l(
            "Exact version and contract references",
            "Version exacte et références contractuelles",
          )}
        </summary>
        <dl className={styles.facts}>
          <div>
            <dt>{l("Offer", "Offre")}</dt>
            <dd>
              <code>{offer.id}</code>
              <Button
                aria-label={`${l("Copy offer ID", "Copier l’identifiant de l’offre")}: ${offer.id}`}
                onClick={() => void copy(offer.id)}
              >
                {l("Copy ID", "Copier l’identifiant")}
              </Button>
            </dd>
          </div>
          <div>
            <dt>{l("Plan / version", "Plan / version")}</dt>
            <dd>
              <code>{plan.id}</code> / {plan.version}
              <Button
                aria-label={`${l("Copy plan ID", "Copier l’identifiant du plan")}: ${plan.id}`}
                onClick={() => void copy(plan.id)}
              >
                {l("Copy ID", "Copier l’identifiant")}
              </Button>
            </dd>
          </div>
          <div>
            <dt>{l("Profile revision", "Révision du profil")}</dt>
            <dd>{profile.revision}</dd>
          </div>
          <div>
            <dt>{l("Contract references", "Références contractuelles")}</dt>
            <dd>{profile.contract_refs.join(", ") || "—"}</dd>
          </div>
          {plan.sponsor_ref && (
            <div>
              <dt>{l("Sponsor reference", "Référence du sponsor")}</dt>
              <dd>{plan.sponsor_ref}</dd>
            </div>
          )}
          {plan.overage_approval_ref && (
            <div>
              <dt>
                {l(
                  "Overage approval reference",
                  "Référence d’autorisation de dépassement",
                )}
              </dt>
              <dd>{plan.overage_approval_ref}</dd>
            </div>
          )}
        </dl>
        {copyState && (
          <p role="status">
            {copyState === "copied"
              ? l("ID copied.", "Identifiant copié.")
              : l(
                  "Could not copy the ID. Select and copy the full reference above.",
                  "Impossible de copier l’identifiant. Sélectionnez et copiez la référence complète ci-dessus.",
                )}
          </p>
        )}
      </details>
    </>
  );
}
