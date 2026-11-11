"use client";

import type { JsonApi } from "@servinexa/api-client";
import type { StudioRole } from "@servinexa/contracts";
import { useLocale } from "../lib/i18n";
import { useCommercialOnboarding } from "../lib/use-commercial-onboarding";
import { Button, Card } from "./ui";
import CommercialOfferDetails from "./commercial-offer-details";
import styles from "./commercial-onboarding.module.css";

export default function CommercialReview(props: {
  api: JsonApi;
  tenant: string;
  actorTenant?: string;
  role?: StudioRole;
}) {
  return (
    <ScopedCommercialReview
      key={`${props.tenant}:${props.role}:${props.actorTenant}`}
      {...props}
    />
  );
}
function ScopedCommercialReview({
  api,
  tenant,
  actorTenant,
  role,
}: {
  api: JsonApi;
  tenant: string;
  actorTenant?: string;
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
  const authorized = role === "admin" && actorTenant === tenant;
  return (
    <Card
      as="section"
      className={`card ${styles.panel}`}
      aria-label={l(
        "Workspace commercial offers",
        "Offres commerciales de l’espace",
      )}
    >
      <h2>
        {l("Workspace commercial offers", "Offres commerciales de l’espace")}
      </h2>
      <p>
        {l(
          "Sandbox stays free and document-free within its limits. Production requires workspace verification, accepted commercial terms and separate release authorization.",
          "Le Sandbox reste gratuit et sans documents dans ses limites. La Production exige la vérification de l’espace, des conditions commerciales acceptées et une autorisation de mise en service distincte.",
        )}
      </p>
      <p>
        {l(
          "Invoice-first only. No payment is collected here; draft invoices are not statutory invoices.",
          "Facturation préalable uniquement. Aucun paiement n’est encaissé ici ; les brouillons ne sont pas des factures légales.",
        )}
      </p>
      <Button disabled={busy} onClick={() => void run(refresh, false)}>
        {l("Refresh offers", "Actualiser les offres")}
      </Button>
      {error && (
        <p role="alert">
          {l(
            "Commercial details unavailable or changed. Refresh and review the exact version before retrying. No acceptance or activation is assumed.",
            "Les informations commerciales sont indisponibles ou ont changé. Actualisez et vérifiez la version exacte avant de réessayer. Aucune acceptation ni activation n’est présumée.",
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
      {status?.offers.length === 0 && (
        <p>
          {l(
            "No commercial offer yet. Contact the commercial team when ready for Production.",
            "Aucune offre commerciale. Contactez l’équipe commerciale lorsque vous souhaitez passer en Production.",
          )}
        </p>
      )}
      {status?.offers.map(({ offer, acceptance }) => (
        <article className={styles.panel} key={offer.id}>
          <h3>
            {l("Immutable offer", "Offre immuable")} — {date(offer.created_at)}
          </h3>
          <CommercialOfferDetails offer={offer} />
          {acceptance ? (
            <p role="status">
              {l("Accepted", "Acceptée")} — {date(acceptance.accepted_at)}
            </p>
          ) : (
            <Button
              disabled={busy || !authorized}
              onClick={() =>
                void run(() =>
                  client.accept(tenant, {
                    revision: status.revision,
                    offer_id: offer.id,
                  }),
                )
              }
            >
              {l(
                "Accept this exact offer version",
                "Accepter cette version exacte de l’offre",
              )}
            </Button>
          )}
        </article>
      ))}
      {!authorized && (
        <p>
          {l(
            "Accepting an offer requires this workspace’s developer account.",
            "L’acceptation d’une offre nécessite le compte développeur de cet espace.",
          )}
        </p>
      )}
      {status && (
        <div className={styles.actions}>
          <Button disabled={busy || offset === 0} onClick={previous}>
            {l("Newer offers", "Offres plus récentes")}
          </Button>
          <Button disabled={busy || status.offers.length < 20} onClick={next}>
            {l("Older offers", "Offres plus anciennes")}
          </Button>
        </div>
      )}
    </Card>
  );
}
