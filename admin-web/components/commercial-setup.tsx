"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import type { JsonApi } from "@servinexa/api-client";
import {
  billingCurrencyExponent,
  type CommercialActivationRequest,
  type CommercialProfile,
  type StudioRole,
} from "@servinexa/contracts";
import { useLocale } from "../../web/lib/i18n";
import { useCommercialOnboarding } from "../../web/lib/use-commercial-onboarding";
import {
  Button,
  Card,
  Input,
  Label,
  Select,
  Textarea,
} from "../../web/components/ui";
import CommercialOfferDetails from "../../web/components/commercial-offer-details";
import styles from "../../web/components/commercial-onboarding.module.css";
import InvoiceSnapshotSetup from "./invoice-snapshots";
import BillingSettlementSetup from "./billing-settlement";

function Field({
  name,
  label,
  value = "",
  multiline = false,
  required = true,
  pattern,
}: {
  name: string;
  label: string;
  value?: string;
  multiline?: boolean;
  required?: boolean;
  pattern?: string;
}) {
  const id = useId();
  return (
    <div className={styles.field}>
      <Label htmlFor={id}>{label}</Label>
      {multiline ? (
        <Textarea
          id={id}
          name={name}
          defaultValue={value}
          required={required}
          maxLength={2000}
        />
      ) : (
        <Input
          id={id}
          name={name}
          defaultValue={value}
          required={required}
          maxLength={300}
          {...(pattern ? { pattern } : {})}
        />
      )}
    </div>
  );
}
function Choice({
  name,
  label,
  value = "",
  options,
}: {
  name: string;
  label: string;
  value?: string;
  options: [string, string][];
}) {
  const id = useId();
  return (
    <div className={styles.field}>
      <Label htmlFor={id}>{label}</Label>
      <Select id={id} name={name} defaultValue={value} required>
        <option value="">—</option>
        {options.map(([key, text]) => (
          <option value={key} key={key}>
            {text}
          </option>
        ))}
      </Select>
    </div>
  );
}
const values = (event: FormEvent<HTMLFormElement>) => {
  event.preventDefault();
  const data = new FormData(event.currentTarget);
  return (key: string) => String(data.get(key) ?? "").trim();
};

export default function CommercialSetup(props: {
  api: JsonApi;
  tenant: string;
  role?: StudioRole;
}) {
  return (
    <ScopedCommercialSetup key={`${props.tenant}:${props.role}`} {...props} />
  );
}
function ScopedCommercialSetup({
  api,
  tenant,
  role,
}: {
  api: JsonApi;
  tenant: string;
  role?: StudioRole;
}) {
  const { language, date } = useLocale();
  const l = (en: string, fr: string) => (language === "fr" ? fr : en);
  const {
    status,
    configured,
    client,
    busy,
    error,
    run,
    refresh,
    offset,
    previous,
    next,
  } = useCommercialOnboarding(api, tenant);
  const [starts, setStarts] = useState("");
  const [ends, setEnds] = useState("");
  const [reason, setReason] = useState("");
  const activationAttempt = useRef<CommercialActivationRequest | null>(null);
  useEffect(() => {
    setStarts("");
    setEnds("");
    setReason("");
    activationAttempt.current = null;
  }, [api, tenant]);
  const authorized = role === "operator";
  const profile = status?.profile;
  const disabled = busy || !authorized || !status;
  const placement: [CommercialProfile["runtime_placement"], string][] = [
    ["managed_gcp", l("Managed GCP", "GCP géré")],
    ["customer_premises", l("Customer premises", "Chez le client")],
    ["hybrid", l("Hybrid", "Hybride")],
  ];
  const payer: [string, string][] = [
    ["customer", l("Customer", "Client")],
    ["sponsor", l("Contracted sponsor", "Sponsor contractuel")],
  ];
  const saveProfile = (event: FormEvent<HTMLFormElement>) => {
    const get = values(event);
    if (!authorized || !status) return;
    void run(() =>
      client.configure(tenant, {
        revision: status.revision,
        legal_name: get("legal_name"),
        billing_address: get("billing_address"),
        jurisdiction: get("jurisdiction"),
        currency: get("currency"),
        minor_unit_exponent: billingCurrencyExponent(get("currency")) ?? -1,
        tax_treatment: get("tax_treatment"),
        payment_terms: get("payment_terms"),
        runtime_placement: get(
          "runtime_placement",
        ) as CommercialProfile["runtime_placement"],
        contract_refs: get("contract_refs")
          .split(/[\n,]+/)
          .map((value) => value.trim())
          .filter(Boolean),
        ...(get("source_ref") ? { source_ref: get("source_ref") } : {}),
        ...(get("private_business_note")
          ? { private_business_note: get("private_business_note") }
          : {}),
      }),
    );
  };
  const publishOffer = (event: FormEvent<HTMLFormElement>) => {
    const get = values(event);
    if (!authorized || !status || !profile) return;
    const id = crypto.randomUUID();
    void run(() =>
      client.publishOffer(tenant, {
        id,
        revision: status.revision,
        profile_revision: profile.revision,
        plan: {
          ...(get("service_tier") === "trial"
            ? { service_tier: "trial" as const }
            : {}),
          id: `plan.${id}`,
          version: id,
          currency: profile.currency,
          minor_unit_exponent: profile.minor_unit_exponent,
          subscription_minor: get("subscription_minor"),
          included_usage_quantity: get("included_usage_quantity"),
          usage_unit_minor: get("usage_unit_minor"),
          unit_divisor: get("unit_divisor"),
          usage_metric: "conversation",
          rounding_policy: "period_half_up",
          overage_enabled: get("overage_enabled") === "enabled",
          overage_spend_cap_minor: get("overage_spend_cap_minor"),
          ...(get("overage_approval_ref")
            ? { overage_approval_ref: get("overage_approval_ref") }
            : {}),
          subscription_owner: get("subscription_owner") as
            "customer" | "sponsor",
          usage_owner: get("usage_owner") as "customer" | "sponsor",
          ...(get("sponsor_ref") ? { sponsor_ref: get("sponsor_ref") } : {}),
          provider_fee_policy: get("provider_fee_policy") as
            "customer_direct" | "included_in_subscription",
          terms: get("terms"),
          tax_terms: profile.tax_treatment,
        },
      }),
    );
  };
  const activate = (offer_id: string, state: "active" | "suspended") => {
    if (!authorized || !status) return;
    const current = status.current_activation;
    const resume =
      current?.offer_id === offer_id && current.state === "suspended";
    const candidate: CommercialActivationRequest = {
      id: crypto.randomUUID(),
      revision: status.revision,
      offer_id,
      state,
      reason,
      starts_at:
        state === "suspended" || resume
          ? current!.period.starts_at
          : new Date(starts).getTime() / 1000,
      ends_at:
        state === "suspended" || resume
          ? current!.period.ends_at
          : new Date(ends).getTime() / 1000,
    };
    const previous = activationAttempt.current;
    const same =
      previous &&
      previous.offer_id === candidate.offer_id &&
      previous.state === candidate.state &&
      previous.reason === candidate.reason &&
      previous.starts_at === candidate.starts_at &&
      previous.ends_at === candidate.ends_at;
    const request = same ? previous : candidate;
    activationAttempt.current = request;
    void run(async () => {
      await client.activate(tenant, request);
      if (activationAttempt.current === request)
        activationAttempt.current = null;
    });
  };
  return (
    <Card
      as="section"
      id={role === "operator" ? "operator-commercial" : undefined}
      className={`card ${styles.panel}`}
      aria-label={l("Commercial onboarding", "Configuration commerciale")}
    >
      <h2>{l("Commercial onboarding", "Configuration commerciale")}</h2>
      <p>
        {l(
          "Configure this workspace, not a platform-wide tariff. Published offers and customer acceptances are immutable. Changes require a new offer and acceptance.",
          "Configurez cet espace, pas un tarif global. Les offres publiées et les acceptations client sont immuables. Toute modification exige une nouvelle offre et son acceptation.",
        )}
      </p>
      <p>
        {l(
          "Invoice-first only: no online collection or payment details. Draft invoices are not statutory invoices. Workspace verification and exact release authorization remain separate.",
          "Facturation préalable : aucun encaissement en ligne ni coordonnées de paiement. Les brouillons ne sont pas des factures légales. La vérification de l’espace et l’autorisation exacte de mise en service restent distinctes.",
        )}
      </p>
      {!authorized && configured !== false && (
        <p role="alert">
          {l(
            "Authorized commercial operator access required.",
            "Un opérateur commercial autorisé est requis.",
          )}
        </p>
      )}
      <Button disabled={busy} onClick={() => void run(refresh, false)}>
        {l(
          "Refresh commercial setup",
          "Actualiser la configuration commerciale",
        )}
      </Button>
      {error && (
        <p role="alert">
          {l(
            "Commercial action unavailable or conflicted. Refresh and review before retrying. If activation is pending, reconcile it; do not create a replacement.",
            "L’action commerciale est indisponible ou en conflit. Actualisez et vérifiez avant de réessayer. Si une activation est en attente, rapprochez-la sans la remplacer.",
          )}
        </p>
      )}
      {configured === false && (
        <p role="status">
          {l(
            "Commercial onboarding is not configured for this installation. Sandbox remains available within its free limits. No commercial records or actions are available here.",
            "La configuration commerciale n’est pas activée pour cette installation. Le Sandbox reste disponible dans ses limites gratuites. Aucun dossier ni aucune action commerciale n’est disponible ici.",
          )}
        </p>
      )}
      {configured !== false && !status && !error && (
        <p role="status">{l("Loading…", "Chargement…")}</p>
      )}
      {status && (
        <>
          <details>
            <summary>
              {l(
                "Workspace billing identity and terms",
                "Identité de facturation et conditions de l’espace",
              )}
            </summary>
            <form key={profile?.revision ?? "new"} onSubmit={saveProfile}>
              <fieldset className={styles.form} disabled={disabled}>
                <legend>
                  {l(
                    "Versioned workspace configuration",
                    "Configuration versionnée de l’espace",
                  )}
                </legend>
                <Field
                  name="legal_name"
                  label={l(
                    "Legal billing name",
                    "Raison sociale de facturation",
                  )}
                  value={profile?.legal_name}
                />
                <Field
                  name="billing_address"
                  label={l("Billing address", "Adresse de facturation")}
                  value={profile?.billing_address}
                  multiline
                />
                <Field
                  name="jurisdiction"
                  label={l(
                    "Billing jurisdiction",
                    "Juridiction de facturation",
                  )}
                  value={profile?.jurisdiction}
                />
                <Field
                  name="currency"
                  label={l("ISO currency code", "Code devise ISO")}
                  value={profile?.currency}
                  pattern="[A-Z]{3}"
                />
                <Choice
                  name="runtime_placement"
                  label={l("Runtime placement", "Emplacement Runtime")}
                  value={profile?.runtime_placement}
                  options={placement}
                />
                <Field
                  name="tax_treatment"
                  label={l(
                    "Agreed tax treatment (no automatic tax calculation)",
                    "Traitement fiscal convenu (aucun calcul automatique)",
                  )}
                  value={profile?.tax_treatment}
                  multiline
                />
                <Field
                  name="payment_terms"
                  label={l(
                    "Agreed invoice payment terms",
                    "Conditions de paiement des factures convenues",
                  )}
                  value={profile?.payment_terms}
                  multiline
                />
                <Field
                  name="contract_refs"
                  label={l(
                    "Contract references, comma-separated (no URLs)",
                    "Références contractuelles séparées par des virgules (sans URL)",
                  )}
                  value={profile?.contract_refs.join(", ")}
                  required={false}
                />
                <Field
                  name="source_ref"
                  label={l(
                    "Private source reference (no URLs)",
                    "Référence de source privée (sans URL)",
                  )}
                  required={false}
                />
                <Field
                  name="private_business_note"
                  label={l(
                    "Private business note (never credentials)",
                    "Note commerciale privée (jamais d’identifiants)",
                  )}
                  required={false}
                  multiline
                />
                <Button type="submit">
                  {l(
                    "Save new configuration revision",
                    "Enregistrer une nouvelle révision",
                  )}
                </Button>
              </fieldset>
            </form>
          </details>
          {profile && (
            <details>
              <summary>
                {l(
                  "Prepare a new immutable offer",
                  "Préparer une nouvelle offre immuable",
                )}
              </summary>
              <p>
                {l(
                  "Amounts are exact minor-unit integers, not decimal prices.",
                  "Les montants sont des entiers exacts en unités monétaires mineures, pas des prix décimaux.",
                )}{" "}
                {profile.currency} / {profile.minor_unit_exponent}
              </p>
              <form onSubmit={publishOffer}>
                <fieldset className={styles.form} disabled={disabled}>
                  <legend>
                    {l(
                      "Explicit negotiated plan",
                      "Plan explicitement négocié",
                    )}
                  </legend>
                  <Field
                    name="subscription_minor"
                    label={l(
                      "Subscription per period (minor units)",
                      "Abonnement par période (unités mineures)",
                    )}
                    pattern="(0|[1-9][0-9]{0,17})"
                  />
                  <Choice
                    name="service_tier"
                    label={l(
                      "Financial service tier",
                      "Niveau de service financier",
                    )}
                    value="live"
                    options={[
                      ["live", l("Live", "En service")],
                      [
                        "trial",
                        l(
                          "Customer-free Trial",
                          "Essai gratuit pour le client",
                        ),
                      ],
                    ]}
                  />
                  <p>
                    {l(
                      "Trial requires zero subscription and usage prices, a positive included allowance, no overage and a zero spend cap; provider fees are included. This financial tier does not authorize real-SIM access.",
                      "L’essai exige des prix d’abonnement et d’usage nuls, une franchise positive, aucun dépassement et un plafond de dépense nul ; les frais fournisseur sont inclus. Ce niveau financier n’autorise pas l’accès à une SIM réelle.",
                    )}
                  </p>
                  <Field
                    name="included_usage_quantity"
                    label={l(
                      "Included conversations",
                      "Conversations incluses",
                    )}
                    pattern="(0|[1-9][0-9]{0,11})"
                  />
                  <Field
                    name="usage_unit_minor"
                    label={l(
                      "Usage rate numerator (minor units)",
                      "Numérateur du tarif d’utilisation (unités mineures)",
                    )}
                    pattern="(0|[1-9][0-9]{0,17})"
                  />
                  <Field
                    name="unit_divisor"
                    label={l(
                      "Rate denominator (conversations)",
                      "Dénominateur du tarif (conversations)",
                    )}
                    pattern="[1-9][0-9]{0,11}"
                  />
                  <Choice
                    name="overage_enabled"
                    label={l(
                      "Overage permission",
                      "Autorisation de dépassement",
                    )}
                    options={[
                      ["disabled", l("Disabled", "Désactivé")],
                      [
                        "enabled",
                        l("Explicitly enabled", "Explicitement autorisé"),
                      ],
                    ]}
                  />
                  <Field
                    name="overage_spend_cap_minor"
                    label={l(
                      "Overage cap per period (minor units)",
                      "Plafond de dépassement par période (unités mineures)",
                    )}
                    pattern="(0|[1-9][0-9]{0,17})"
                  />
                  <Field
                    name="overage_approval_ref"
                    label={l(
                      "Overage approval reference (required when enabled)",
                      "Référence d’autorisation de dépassement (requise si autorisé)",
                    )}
                    required={false}
                  />
                  <Choice
                    name="subscription_owner"
                    label={l("Subscription payer", "Payeur de l’abonnement")}
                    options={payer}
                  />
                  <Choice
                    name="usage_owner"
                    label={l("Usage payer", "Payeur de l’utilisation")}
                    options={payer}
                  />
                  <Field
                    name="sponsor_ref"
                    label={l(
                      "Contracted sponsor reference (required for sponsorship)",
                      "Référence du sponsor contractuel (requise pour un parrainage)",
                    )}
                    required={false}
                  />
                  <Choice
                    name="provider_fee_policy"
                    label={l(
                      "Provider fee ownership",
                      "Prise en charge des frais fournisseur",
                    )}
                    options={[
                      [
                        "customer_direct",
                        l(
                          "Customer pays provider directly",
                          "Le client paie directement le fournisseur",
                        ),
                      ],
                      [
                        "included_in_subscription",
                        l(
                          "Included in subscription",
                          "Inclus dans l’abonnement",
                        ),
                      ],
                    ]}
                  />
                  <Field
                    name="terms"
                    label={l("Commercial terms", "Conditions commerciales")}
                    multiline
                  />
                  <Button type="submit">
                    {l(
                      "Publish offer for customer review",
                      "Publier l’offre pour examen client",
                    )}
                  </Button>
                </fieldset>
              </form>
            </details>
          )}
          {status.pending_activation && (
            <div role="status">
              <p>
                {l(
                  "Activation pending reconciliation",
                  "Activation en attente de rapprochement",
                )}{" "}
                — {status.pending_activation.id}
              </p>
              <Button
                disabled={disabled}
                onClick={() =>
                  void run(() =>
                    client.reconcile(tenant, status.pending_activation!.id),
                  )
                }
              >
                {l(
                  "Reconcile pending activation",
                  "Rapprocher l’activation en attente",
                )}
              </Button>
            </div>
          )}
          <fieldset
            className={styles.form}
            disabled={disabled || !!status.pending_activation}
          >
            <legend>
              {l(
                "Guarded commercial activation",
                "Activation commerciale contrôlée",
              )}
            </legend>
            <div className={styles.field}>
              <Label htmlFor="commercial-start">
                {l("Period start", "Début de période")}
              </Label>
              <Input
                id="commercial-start"
                type="datetime-local"
                value={starts}
                onChange={(event) => setStarts(event.target.value)}
              />
            </div>
            <div className={styles.field}>
              <Label htmlFor="commercial-end">
                {l("Period end", "Fin de période")}
              </Label>
              <Input
                id="commercial-end"
                type="datetime-local"
                value={ends}
                onChange={(event) => setEnds(event.target.value)}
              />
            </div>
            <div className={styles.field}>
              <Label htmlFor="commercial-reason">
                {l(
                  "Activation / suspension reason",
                  "Motif d’activation / suspension",
                )}
              </Label>
              <Textarea
                id="commercial-reason"
                maxLength={2000}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
            </div>
          </fieldset>
          {status.current_activation && (
            <p>
              {l("Commercial state", "État commercial")}:{" "}
              {status.current_activation.state === "active"
                ? l("Active", "Actif")
                : l("Suspended", "Suspendu")}{" "}
              — {date(status.current_activation.period.starts_at)} —{" "}
              {date(status.current_activation.period.ends_at)}
            </p>
          )}
          {status.offers.map(({ offer, acceptance }) => (
            <article key={offer.id} className={styles.panel}>
              <h3>
                {l("Published offer", "Offre publiée")} —{" "}
                {date(offer.created_at)}
              </h3>
              <CommercialOfferDetails offer={offer} />
              <p>
                {acceptance
                  ? l(
                      "Customer accepted this version.",
                      "Le client a accepté cette version.",
                    )
                  : l(
                      "Waiting for customer administrator acceptance.",
                      "En attente de l’acceptation de l’administrateur client.",
                    )}
              </p>
              <Button
                disabled={
                  disabled ||
                  !!status.pending_activation ||
                  !acceptance ||
                  !reason.trim() ||
                  ((!starts || !ends) &&
                    !(
                      status.current_activation?.offer_id === offer.id &&
                      status.current_activation.state === "suspended"
                    ))
                }
                onClick={() => activate(offer.id, "active")}
              >
                {l(
                  "Activate accepted commercial offer",
                  "Activer l’offre commerciale acceptée",
                )}
              </Button>
            </article>
          ))}
          {status.current_activation?.state === "active" && (
            <Button
              disabled={
                disabled || !!status.pending_activation || !reason.trim()
              }
              onClick={() =>
                activate(status.current_activation!.offer_id, "suspended")
              }
            >
              {l(
                "Suspend commercial entitlement",
                "Suspendre le droit commercial",
              )}
            </Button>
          )}
          <div className={styles.actions}>
            <Button disabled={busy || offset === 0} onClick={previous}>
              {l("Newer offers", "Offres plus récentes")}
            </Button>
            <Button disabled={busy || status.offers.length < 20} onClick={next}>
              {l("Older offers", "Offres plus anciennes")}
            </Button>
          </div>
        </>
      )}
      <InvoiceSnapshotSetup api={api} tenant={tenant} role={role} />
      {configured === true && status && (
        <BillingSettlementSetup api={api} tenant={tenant} role={role} />
      )}
    </Card>
  );
}
