export const commercialFrench: Record<string, string> = {
  "Issued invoices": "Factures émises",
  "Recorded payments": "Paiements enregistrés",
  "Payment allocations": "Affectations de paiement",
  "Allocation reversals": "Annulations d’affectation",
  "Credit notes": "Avoirs",
  "Recorded refunds": "Remboursements enregistrés",
  "Historical reconciliations": "Rapprochements historiques",
  "Invoice identity and assessed drafts":
    "Identités de facturation et projets évalués",
  "Record externally approved identity, tax and FX decisions only. Nothing here issues a statutory invoice, approves legal treatment, collects payment or changes accepted commercial terms.":
    "Enregistrez uniquement les décisions d’identité, de fiscalité et de change approuvées à l’extérieur. Aucune facture légale n’est émise, aucun traitement juridique n’est approuvé, aucun paiement n’est encaissé et aucune condition commerciale acceptée n’est modifiée ici.",
  "Refresh invoice configuration": "Actualiser la configuration des factures",
  "Loading invoice configuration…":
    "Chargement de la configuration des factures…",
  "Invoice configuration failed or conflicted. Review references and supplied assessment; retrying unchanged input reuses the same request ID.":
    "La configuration de facture a échoué ou présente un conflit. Vérifiez les références et l’évaluation fournies ; une nouvelle tentative avec les mêmes données réutilise le même ID de requête.",
  "Source unassessed draft": "Projet source sans évaluation fiscale",
  "Choose an existing draft": "Choisir un projet existant",
  "Newer source drafts": "Projets sources plus récents",
  "Older source drafts": "Projets sources plus anciens",
  "Record a new externally approved basis":
    "Enregistrer une nouvelle base approuvée à l’extérieur",
  "All decision fields are explicit. Ratios are exact integers, not decimal prices. Same-currency FX must be 1 / 1. Zero tax still requires an external assessment. This form supports one optional supplied tax identifier per party.":
    "Toutes les décisions doivent être renseignées explicitement. Les rapports sont des entiers exacts, pas des prix décimaux. Le change dans une même devise doit être de 1 / 1. Une taxe nulle exige aussi une évaluation externe. Ce formulaire permet un identifiant fiscal fourni facultatif par partie.",
  "Versioned invoice basis": "Base de facture versionnée",
  "Approved seller identity": "Identité du vendeur approuvée",
  "Approved buyer / payer identity":
    "Identité de l’acheteur / payeur approuvée",
  "Seller identity version reference":
    "Référence de version de l’identité du vendeur",
  "Buyer identity version reference":
    "Référence de version de l’identité de l’acheteur",
  "Seller legal name": "Raison sociale du vendeur",
  "Buyer legal name": "Raison sociale de l’acheteur",
  "Seller billing address": "Adresse de facturation du vendeur",
  "Buyer billing address": "Adresse de facturation de l’acheteur",
  "Seller jurisdiction": "Juridiction du vendeur",
  "Buyer jurisdiction": "Juridiction de l’acheteur",
  "Seller supplied tax identifier scheme":
    "Type d’identifiant fiscal fourni du vendeur",
  "Buyer supplied tax identifier scheme":
    "Type d’identifiant fiscal fourni de l’acheteur",
  "Seller supplied tax identifier": "Identifiant fiscal fourni du vendeur",
  "Buyer supplied tax identifier": "Identifiant fiscal fourni de l’acheteur",
  "Finance approval reference": "Référence d’approbation financière",
  "Payment terms": "Conditions de paiement",
  "Invoice currency (ISO code)": "Devise de facturation (code ISO)",
  "Invoice minor-unit exponent":
    "Exposant des unités monétaires mineures de la facture",
  "FX numerator": "Numérateur du taux de change",
  "FX denominator": "Dénominateur du taux de change",
  "FX source reference": "Référence de la source du taux de change",
  "FX effective time (UTC)": "Date d’effet du taux de change (UTC)",
  "Recorded tax treatment": "Traitement fiscal enregistré",
  "Tax assessment reference": "Référence de l’évaluation fiscale",
  "Tax assessment time (UTC)": "Date de l’évaluation fiscale (UTC)",
  "Tax numerator": "Numérateur du taux fiscal",
  "Tax denominator": "Dénominateur du taux fiscal",
  "I am recording an externally reviewed tax assessment, including any explicit zero rate; this action does not approve it.":
    "J’enregistre une évaluation fiscale examinée à l’extérieur, y compris tout taux nul explicite ; cette action ne l’approuve pas.",
  "Record externally approved basis":
    "Enregistrer la base approuvée à l’extérieur",
  "External approval basis recorded. No invoice issued.":
    "Base d’approbation externe enregistrée. Aucune facture émise.",
  "Approved basis for this period and payer":
    "Base approuvée pour cette période et ce payeur",
  "Choose an existing approved basis": "Choisir une base approuvée existante",
  "Only bases matching the selected draft's period and payer are selectable. Records are paginated.":
    "Seules les bases correspondant à la période et au payeur du projet sélectionné sont proposées. Les registres sont paginés.",
  "Newer invoice bases": "Bases de facture plus récentes",
  "Older invoice bases": "Bases de facture plus anciennes",
  "Create assessed draft snapshot": "Créer l’instantané du projet évalué",
  "Assessed draft snapshots": "Instantanés de projets évalués",
  "Assessed draft snapshot": "Instantané du projet évalué",
  "Assessed draft · not issued · not collected":
    "Projet évalué · non émis · non encaissé",
  "Recorded external assessment only. No statutory invoice, payment or legal approval is created.":
    "Enregistrement d’une évaluation externe uniquement. Aucune facture légale, aucun paiement ni aucune approbation juridique n’est créé.",
  "Invoice subtotal": "Sous-total de la facture",
  "Assessed tax": "Taxe évaluée",
  "Assessed draft total": "Total du projet évalué",
  "Invoice currency / minor-unit exponent":
    "Devise de facturation / exposant des unités mineures",
  "Original draft subtotal": "Sous-total du projet initial",
  "As-of source adjustments": "Corrections sources à la date de l’instantané",
  "Adjusted source subtotal": "Sous-total source corrigé",
  "Source currency / minor-unit exponent":
    "Devise source / exposant des unités mineures",
  "Invoice payer": "Payeur de la facture",
  "FX ratio (invoice major units per source major unit)":
    "Rapport de change (unités principales de facturation par unité principale source)",
  "FX effective time": "Date d’effet du taux de change",
  "Tax assessment time": "Date de l’évaluation fiscale",
  "Tax ratio (tax-exclusive)": "Rapport fiscal (hors taxes)",
  "Basis recorded by": "Base enregistrée par",
  "Basis recorded at": "Date d’enregistrement de la base",
  "Round the converted subtotal half up to invoice minor units, then calculate and round the assessed tax half up. Source usage lines remain in source currency.":
    "Arrondir le sous-total converti à l’unité mineure de facturation (demi vers le haut), puis calculer et arrondir la taxe évaluée de la même façon. Les lignes de consommation sources restent dans leur devise d’origine.",
  "No tax identifier supplied; no registration claim.":
    "Aucun identifiant fiscal fourni ; aucune immatriculation n’est affirmée.",
  "Identity version reference": "Référence de version de l’identité",
  "Billing jurisdiction": "Juridiction de facturation",
  "Snapshot ID": "ID de l’instantané",
  "Source draft ID": "ID du projet source",
  "Basis ID": "ID de la base",
  "Exact immutable snapshot (JSON)": "Instantané immuable exact (JSON)",
  "Review exact approved basis": "Vérifier la base approuvée exacte",
  "Snapshot recorded by": "Instantané enregistré par",
  "Snapshot recorded at": "Date d’enregistrement de l’instantané",
  "Only a single tax-exclusive, invoice-wide externally assessed ratio is supported. Mixed, inclusive, withholding or compound taxes need separate qualification.":
    "Seul un rapport fiscal unique, hors taxes, évalué à l’extérieur pour toute la facture est pris en charge. Les taxes mixtes, incluses, retenues à la source ou composées nécessitent une qualification distincte.",
  "Current period Runtime usage": "Consommation du Runtime pour la période",
  "Recorded conversations this period":
    "Conversations enregistrées pour la période",
  "Automatically metered conversations":
    "Conversations comptabilisées automatiquement",
  "Included conversations remaining": "Conversations incluses restantes",
  "Estimated conversation overage": "Dépassement de conversations estimé",
  "Remaining overage budget": "Budget de dépassement restant",
  "Included conversations exhausted. New conversations require approved overage.":
    "Conversations incluses épuisées. Les nouvelles conversations nécessitent un dépassement approuvé.",
  "Overage spending limit reached. New conversations are blocked.":
    "Plafond de dépenses de dépassement atteint. Les nouvelles conversations sont bloquées.",
  "Usage estimates exclude subscription and taxes. Financial records remain subject to review.":
    "Les estimations de consommation excluent l’abonnement et les taxes. Les registres financiers restent soumis à examen.",
  per: "pour",
  conversations: "conversations",
  "Provider fees": "Frais du fournisseur",
  "Customer’s direct provider agreement":
    "Contrat direct du client avec le fournisseur",
  "Included in the subscription": "Inclus dans l’abonnement",
  "Conversation overage is rounded once per billing period to the nearest minor unit (half up).":
    "Le dépassement de conversations est arrondi une seule fois par période de facturation à l’unité monétaire mineure la plus proche (demi vers le haut).",
  "Billing & usage": "Facturation et consommation",
  "Refresh billing": "Actualiser la facturation",
  "Workspace subscription and Runtime usage. Individual AI credits are separate and do not pay these charges.":
    "Abonnement de l’espace client et consommation du Runtime. Les crédits IA individuels sont distincts et ne règlent pas ces frais.",
  "Read-only commercial records. Payment collection is not enabled. No payment details are requested here.":
    "Registres commerciaux en lecture seule. L’encaissement n’est pas activé. Aucune donnée de paiement n’est demandée ici.",
  "Loading billing records…": "Chargement des registres de facturation…",
  "Billing records are unavailable. Refresh to retry; no commercial changes were made.":
    "Les registres de facturation sont indisponibles. Actualisez pour réessayer ; aucune modification commerciale n’a été effectuée.",
  "Commercial billing is not configured for this installation. No subscription price or usage balance is available.":
    "La facturation commerciale n’est pas configurée pour cette installation. Aucun tarif d’abonnement ni solde de consommation n’est disponible.",
  "Current subscription": "Abonnement actuel",
  "No workspace entitlement has been recorded. No plan or price is assumed.":
    "Aucun droit commercial n’est enregistré pour cet espace client. Aucune offre ni aucun tarif n’est présumé.",
  "Active entitlement": "Droit commercial actif",
  "Suspended entitlement": "Droit commercial suspendu",
  "Billing period": "Période de facturation",
  "Commercial admission permitted; workspace verification and channel approvals still apply.":
    "Admission commerciale autorisée ; la vérification de l’espace client et les approbations des canaux restent requises.",
  "Commercial admission blocked. Existing admitted sessions are not a new purchase.":
    "Admission commerciale bloquée. Les sessions déjà admises ne constituent pas un nouvel achat.",
  "Subscription per period": "Abonnement par période",
  "Included conversations per period": "Conversations incluses par période",
  "Conversation overage rate": "Tarif des conversations supplémentaires",
  "Overage authorization": "Autorisation de dépassement",
  "Explicitly enabled": "Explicitement activé",
  "Not enabled": "Non activé",
  "Overage spend cap per period":
    "Plafond de dépenses supplémentaires par période",
  "Subscription payer": "Payeur de l’abonnement",
  "Runtime usage payer": "Payeur de la consommation du Runtime",
  "Contracted sponsor": "Sponsor contractuel",
  Customer: "Client",
  "Commercial terms": "Conditions commerciales",
  "Tax terms": "Conditions fiscales",
  "Commercial record type": "Type de registre commercial",
  "Draft invoices": "Projets de facture",
  "Conversation usage": "Consommation de conversations",
  "Invoice adjustments": "Corrections de facture",
  "Records are paginated, not a complete period usage total.":
    "Les registres sont paginés et ne représentent pas la consommation totale de la période.",
  "No commercial records on this page.":
    "Aucun registre commercial sur cette page.",
  "Draft · not collected": "Projet · non encaissé",
  "Tax not calculated. Not a legal invoice or proof of payment.":
    "Taxes non calculées. Ce document n’est ni une facture légale ni une preuve de paiement.",
  Conversations: "Conversations",
  "Included conversations": "Conversations incluses",
  "Overage conversations": "Conversations supplémentaires",
  "Adjustment in invoice minor units":
    "Correction en unités monétaires mineures de la facture",
  Credit: "Avoir",
  "Record ID": "ID de l’enregistrement",
  "Period ID": "ID de la période",
  "Invoice ID": "ID de la facture",
  "Previous page": "Page précédente",
  "Next page": "Page suivante",
  "Sandbox usage & limits": "Consommation et limites du bac à sable",
  "Refresh Sandbox usage": "Actualiser la consommation du bac à sable",
  "Workspace-wide testing quotas, separate from subscription charges and AI credits. The server checks every admission; these counters do not grant capacity.":
    "Quotas de test de l’espace client, distincts des frais d’abonnement et des crédits IA. Le serveur contrôle chaque admission ; ces compteurs n’accordent aucune capacité.",
  "Loading Sandbox usage…": "Chargement de la consommation du bac à sable…",
  "Sandbox usage is unavailable. Refresh to retry; server limits still apply.":
    "La consommation du bac à sable est indisponible. Actualisez pour réessayer ; les limites du serveur restent applicables.",
  "No Sandbox limits are configured in this environment. No quota counters are displayed.":
    "Aucune limite de bac à sable n’est configurée dans cet environnement. Aucun compteur de quota n’est affiché.",
  "Sandbox apps, including archived":
    "Applications du bac à sable, archives comprises",
  "Preview starts today": "Démarrages d’aperçu aujourd’hui",
  "Admitted preview mutations this minute":
    "Modifications d’aperçu admises cette minute",
  "Authoring metadata storage (bytes)":
    "Stockage des métadonnées de conception (octets)",
  "Unpublished drafts allowed per app":
    "Brouillons non publiés autorisés par application",
  "Daily preview allowance resets":
    "Réinitialisation du quota quotidien d’aperçus",
  "Preview request allowance resets":
    "Réinitialisation du quota de requêtes d’aperçu",
  "Storage covers authoring metadata, not all Runtime journals or customer data. Archiving an app does not free an app slot. Reuse an existing app, remove unused unpublished drafts, or request a reviewed increase.":
    "Le stockage couvre les métadonnées de conception, pas tous les journaux du Runtime ni les données client. Archiver une application ne libère pas de place. Réutilisez une application, supprimez les brouillons non publiés inutilisés ou demandez une augmentation soumise à examen.",
  "At the daily limit, wait until the displayed reset before starting another preview. Admitted previews can continue; minute throttling still applies. Your unsaved canvas is not discarded.":
    "À la limite quotidienne, attendez la réinitialisation affichée avant de démarrer un nouvel aperçu. Les aperçus déjà admis peuvent continuer ; la limite par minute reste applicable. Votre canevas non enregistré est conservé.",
  "Workspace subscription, Runtime records and Sandbox quotas. AI credits remain separate.":
    "Abonnement de l’espace client, registres du Runtime et quotas du bac à sable. Les crédits IA restent distincts.",
  "The workspace Sandbox app limit is reached, including archived apps. Reuse an existing app or request a reviewed increase.":
    "La limite d’applications du bac à sable de l’espace client est atteinte, archives comprises. Réutilisez une application ou demandez une augmentation soumise à examen.",
  "The daily workspace Sandbox preview allowance is exhausted. Check the reset time or request a reviewed increase.":
    "Le quota quotidien d’aperçus du bac à sable de l’espace client est épuisé. Consultez l’heure de réinitialisation ou demandez une augmentation soumise à examen.",
  "Too many Sandbox preview requests. Wait for the next minute before trying again.":
    "Trop de requêtes d’aperçu du bac à sable. Attendez la minute suivante avant de réessayer.",
  "This Sandbox app has reached its saved draft limit. Reuse or remove an unpublished draft.":
    "Cette application du bac à sable a atteint sa limite de brouillons enregistrés. Réutilisez ou supprimez un brouillon non publié.",
  "The workspace Sandbox authoring storage limit is reached. Remove unused drafts or request a reviewed increase.":
    "La limite de stockage de conception du bac à sable de l’espace client est atteinte. Supprimez les brouillons inutilisés ou demandez une augmentation soumise à examen.",
};
