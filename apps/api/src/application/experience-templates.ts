import {
  canonicalJson,
  parseExperience,
  type ExperienceDefinition,
  type ExperienceNode,
  type MenuNode,
  type StudioTemplate,
  type VariableDefinition,
} from "@servinexa/contracts";

function variable(
  value = "",
  sensitivity: VariableDefinition["sensitivity"] = "public",
): VariableDefinition {
  return {
    type: "string",
    max_length: 256,
    default: value,
    sensitivity,
    persistence: "conversation",
  };
}

export function customerExperienceTemplates(): StudioTemplate[] {
  return (["en", "fr"] as const).flatMap((locale) => {
    const text = (en: string, fr: string) => (locale === "fr" ? fr : en);
    const names: Record<string, string> = {
      start: text("Start", "Début"),
      welcome: text("Welcome", "Accueil"),
      domain: text("Job domain", "Domaine d'emploi"),
      validity: text("Validity", "Validité"),
      category: text("Support category", "Catégorie d'assistance"),
      description: text("Issue description", "Description du problème"),
      review: text("Review request", "Vérifier la demande"),
      service: text("Service", "Service"),
      slot: text("Preferred time", "Créneau souhaité"),
      reference: text("Order reference", "Référence de commande"),
      status: text("Route order status", "Orienter selon le statut"),
      processing: text("Processing", "En traitement"),
      shipped: text("Shipped", "Expédiée"),
      unavailable: text("API setup required", "API à configurer"),
      summary: text("Summary", "Récapitulatif"),
      offers: text(
        "Offers, bundles and services",
        "Offres, forfaits et services",
      ),
      request_route: text(
        "Activation or deactivation",
        "Activation ou désactivation",
      ),
      periods: text("Billing period", "Période de souscription"),
      payment_method: text("Payment method", "Mode de paiement"),
      activation_review: text("Review activation", "Vérifier l'activation"),
      activation_result: text(
        "Activation API required",
        "API d'activation requise",
      ),
      deactivation_review: text(
        "Review deactivation",
        "Vérifier la désactivation",
      ),
      deactivation_result: text(
        "Deactivation API required",
        "API de désactivation requise",
      ),
      bill_type: text("Bill type", "Type de facture"),
      bill_reference: text("Billing reference", "Référence de facturation"),
      bill_lookup: text(
        "Route billing API result",
        "Orienter selon la facture",
      ),
      bill_review: text("Review bill", "Vérifier la facture"),
      payment_review: text("Review payment", "Vérifier le paiement"),
      payment_result: text("Payment API required", "API de paiement requise"),
      goodbye: text("Goodbye", "Fin de session"),
    };
    const menu = (message: string, choices: MenuNode["choices"]): MenuNode => ({
      type: "menu",
      message,
      choices: [
        ...choices,
        { id: "9", label: text("Exit", "Quitter"), target: "goodbye" },
      ].sort((a, b) => a.id.localeCompare(b.id, "en", { numeric: true })),
    });
    const add = (
      kind: string,
      title: string,
      messages: Record<string, string>,
      variables: Record<string, VariableDefinition>,
      nodes: Record<string, ExperienceNode>,
    ): StudioTemplate => {
      const name = title + (locale === "fr" ? " (FR)" : " (EN)");
      const definition: ExperienceDefinition = parseExperience({
        schema_version: "1.2",
        id: `starter-${kind}-${locale}`,
        name,
        default_locale: locale,
        entry: "start",
        navigation: { history_return: true, main_menu_return: true },
        messages: {
          ...messages,
          goodbye: text("Thank you. Goodbye.", "Merci et à bientôt."),
        },
        variables,
        capability_refs: {},
        nodes: { ...nodes, goodbye: { type: "end", message: "goodbye" } },
      });
      return {
        name,
        definition: canonicalJson(definition),
        capabilities: "[]",
        canvas: {
          names: Object.fromEntries(
            Object.keys(definition.nodes).map((id) => [id, names[id]!]),
          ),
          positions: {},
        },
        responses: {},
      };
    };
    const price = text("Configure price", "Tarif à configurer");
    const periods = [
      text("Daily", "Journalier"),
      text("Weekly", "Hebdomadaire"),
      text("Monthly", "Mensuel"),
    ];
    const domains = [
      text("Finance and marketing", "FIN et MKTG"),
      text("Technology and IT", "TECH et IT"),
      text("Healthcare", "SANTE"),
      text("Law and human resources", "DROIT et RH"),
      text("Administration and education", "ADMIN et EDUC"),
    ];
    return [
      add(
        "job-alerts",
        text("Job alerts", "Alertes emploi"),
        {
          start: text("Choose your currency", "Choisissez votre devise"),
          welcome: text(
            "Welcome to JobAlert ({currency})",
            "Bienvenue sur JobAlert ({currency})",
          ),
          domain: text("Choose your job domain", "Choisissez votre domaine"),
          validity: text(
            "Choose validity ({currency})",
            "Choisissez la validité ({currency})",
          ),
          summary: text(
            "Subscription: {domain}, {period} - {amount} {currency}. Configure prices and APIs. This starter makes no subscription or payment.",
            "Souscription : {domain}, {period} - {amount} {currency}. Configurez les tarifs et les API. Ce modèle ne souscrit ni ne débite rien.",
          ),
        },
        {
          currency: variable("CDF"),
          domain: variable(),
          period: variable(),
          amount: variable(),
          daily_price: variable(price),
          weekly_price: variable(price),
          monthly_price: variable(price),
          ...Object.fromEntries(
            ["cdf", "usd"].flatMap((currency) =>
              ["daily", "weekly", "monthly"].map((period) => [
                `${currency}_${period}_price`,
                variable(price),
              ]),
            ),
          ),
        },
        {
          start: menu(
            "start",
            ["CDF", "USD"].map((currency, index) => ({
              id: String(index + 1),
              label: currency,
              target: "welcome",
              assign: { currency, domain: "", period: "", amount: "" },
              assign_from: Object.fromEntries(
                ["daily", "weekly", "monthly"].map((period) => [
                  `${period}_price`,
                  `${currency.toLowerCase()}_${period}_price`,
                ]),
              ),
            })),
          ),
          welcome: menu("welcome", [
            {
              id: "1",
              label: text("Subscribe", "S'abonner"),
              target: "domain",
            },
          ]),
          domain: menu(
            "domain",
            domains.map((domain, index) => ({
              id: String(index + 1),
              label: domain,
              target: "validity",
              assign: { domain },
            })),
          ),
          validity: menu(
            "validity",
            periods.map((period, index) => ({
              id: String(index + 1),
              label: `${period} ({${["daily", "weekly", "monthly"][index]}_price} {currency})`,
              target: "summary",
              assign: { period },
              assign_from: {
                amount: `${["daily", "weekly", "monthly"][index]}_price`,
              },
            })),
          ),
          summary: { type: "end", message: "summary" },
        },
      ),
      add(
        "support",
        text("Customer support request", "Demande d'assistance"),
        {
          start: text(
            "What do you need help with?",
            "Quel est votre besoin d'assistance ?",
          ),
          description: text(
            "Describe the issue. Do not enter passwords, PINs or payment details.",
            "Décrivez le problème, sans mot de passe, code PIN ni donnée de paiement.",
          ),
          review: text(
            "Category: {category}. Prepare this request?",
            "Catégorie : {category}. Préparer cette demande ?",
          ),
          summary: text(
            "Request prepared. Connect your support API to create a ticket. Nothing has been submitted.",
            "Demande préparée. Connectez votre API d'assistance pour créer un ticket. Rien n'a été envoyé.",
          ),
        },
        {
          category: variable(),
          description: variable("", "sensitive"),
        },
        {
          start: menu(
            "start",
            [
              text("Technical support", "Assistance technique"),
              text("Billing question", "Question de facturation"),
              text("Other question", "Autre question"),
            ].map((category, index) => ({
              id: String(index + 1),
              label: category,
              target: "description",
              assign: { category },
            })),
          ),
          description: {
            type: "collect",
            message: "description",
            variable: "description",
            next: "review",
            validation: { min_length: 1, max_length: 256 },
          },
          review: menu("review", [
            {
              id: "1",
              label: text("Prepare request", "Préparer la demande"),
              target: "summary",
            },
            {
              id: "2",
              label: text("Edit description", "Modifier la description"),
              target: "description",
            },
          ]),
          summary: { type: "end", message: "summary" },
        },
      ),
      add(
        "appointments",
        text("Appointment request", "Demande de rendez-vous"),
        {
          start: text("Choose a service", "Choisissez un service"),
          slot: text(
            "Choose a preferred time for {service}",
            "Choisissez un créneau pour {service}",
          ),
          summary: text(
            "Preference: {service}, {slot}. Connect your booking API to check availability and reserve. No appointment has been booked.",
            "Préférence : {service}, {slot}. Connectez votre API de réservation pour vérifier et réserver. Aucun rendez-vous n'a été pris.",
          ),
        },
        {
          service: variable(),
          slot: variable(),
        },
        {
          start: menu(
            "start",
            [
              text("Consultation", "Consultation"),
              text("Installation", "Installation"),
              text("Maintenance", "Maintenance"),
            ].map((service, index) => ({
              id: String(index + 1),
              label: service,
              target: "slot",
              assign: { service },
            })),
          ),
          slot: menu(
            "slot",
            [text("Morning", "Matin"), text("Afternoon", "Après-midi")].map(
              (slot, index) => ({
                id: String(index + 1),
                label: slot,
                target: "summary",
                assign: { slot },
              }),
            ),
          ),
          summary: { type: "end", message: "summary" },
        },
      ),
      add(
        "order-status",
        text("Order status lookup", "Suivi de commande"),
        {
          start: text("Order tracking", "Suivi de commande"),
          reference: text(
            "Enter an order reference. Do not enter payment details.",
            "Saisissez une référence de commande, sans donnée de paiement.",
          ),
          processing: text(
            "Your order is being processed.",
            "Votre commande est en traitement.",
          ),
          shipped: text(
            "Your order has shipped.",
            "Votre commande a été expédiée.",
          ),
          unavailable: text(
            "No order API is connected. Add a lookup action before the status decision and map its output to order_status. No live status was retrieved.",
            "Aucune API de commande n'est connectée. Ajoutez une action avant la décision et mappez son résultat vers order_status. Aucun statut réel n'a été récupéré.",
          ),
        },
        {
          order_reference: variable("", "internal"),
          order_status: variable("not_connected"),
        },
        {
          start: menu("start", [
            {
              id: "1",
              label: text("Check an order", "Consulter une commande"),
              target: "reference",
            },
          ]),
          reference: {
            type: "collect",
            message: "reference",
            variable: "order_reference",
            next: "status",
            validation: { min_length: 1, max_length: 64 },
          },
          status: {
            type: "decision",
            cases: [
              {
                variable: "order_status",
                operator: "equals",
                value: "processing",
                target: "processing",
              },
              {
                variable: "order_status",
                operator: "equals",
                value: "shipped",
                target: "shipped",
              },
            ],
            default: "unavailable",
          },
          processing: { type: "end", message: "processing" },
          shipped: { type: "end", message: "shipped" },
          unavailable: { type: "end", message: "unavailable" },
        },
      ),
      add(
        "subscriptions",
        text("Offers and subscriptions", "Offres et souscriptions"),
        {
          start: text("Choose your currency", "Choisissez votre devise"),
          welcome: text(
            "Welcome. Activate or deactivate a subscription? ({currency})",
            "Bienvenue. Activer ou désactiver une souscription ? ({currency})",
          ),
          offers: text(
            "Choose an offer, bundle or service",
            "Choisissez une offre, un forfait ou un service",
          ),
          periods: text(
            "Choose a billing period ({currency})",
            "Choisissez une période de souscription ({currency})",
          ),
          payment_method: text(
            "Choose a payment method to configure. No payment is sent.",
            "Choisissez un mode de paiement à configurer. Aucun paiement n'est envoyé.",
          ),
          activation_review: text(
            "Review: {offer_type}, {period}, {amount} {currency}, {payment_method}. Confirm this preview?",
            "Récapitulatif : {offer_type}, {period}, {amount} {currency}, {payment_method}. Confirmer cet aperçu ?",
          ),
          activation_result: text(
            "Connect your payment and activation APIs. No payment was executed and no subscription was activated.",
            "Connectez vos API de paiement et d'activation. Aucun paiement n'a été exécuté et aucune souscription n'a été activée.",
          ),
          deactivation_review: text(
            "Deactivate {offer_type}? This path has no payment step.",
            "Désactiver {offer_type} ? Ce parcours ne comporte aucun paiement.",
          ),
          deactivation_result: text(
            "Connect your subscription API to deactivate a service. Nothing was changed and no payment was requested.",
            "Connectez votre API de souscription pour désactiver un service. Rien n'a été modifié et aucun paiement n'a été demandé.",
          ),
        },
        {
          currency: variable("CDF"),
          request_kind: variable(),
          offer_type: variable(),
          period: variable(),
          amount: variable(),
          payment_method: variable(),
          ...Object.fromEntries(
            ["daily", "weekly", "monthly", "annual"].map((period) => [
              `${period}_price`,
              variable(price),
            ]),
          ),
          ...Object.fromEntries(
            ["cdf", "usd"].flatMap((currency) =>
              ["daily", "weekly", "monthly", "annual"].map((period) => [
                `${currency}_${period}_price`,
                variable(price),
              ]),
            ),
          ),
        },
        {
          start: menu(
            "start",
            ["CDF", "USD"].map((currency, index) => ({
              id: String(index + 1),
              label: currency,
              target: "welcome",
              assign: {
                currency,
                request_kind: "",
                offer_type: "",
                period: "",
                amount: "",
                payment_method: "",
              },
              assign_from: Object.fromEntries(
                ["daily", "weekly", "monthly", "annual"].map((period) => [
                  `${period}_price`,
                  `${currency.toLowerCase()}_${period}_price`,
                ]),
              ),
            })),
          ),
          welcome: menu("welcome", [
            {
              id: "1",
              label: text("Activate", "Activer"),
              target: "offers",
              assign: { request_kind: "activate" },
            },
            {
              id: "2",
              label: text("Deactivate", "Désactiver"),
              target: "offers",
              assign: { request_kind: "deactivate" },
            },
          ]),
          offers: menu(
            "offers",
            [
              text("Offers", "Offres"),
              text("Bundles", "Forfaits"),
              text("Services", "Services"),
            ].map((offer_type, index) => ({
              id: String(index + 1),
              label: offer_type,
              target: "request_route",
              assign: { offer_type },
            })),
          ),
          request_route: {
            type: "decision",
            cases: [
              {
                variable: "request_kind",
                operator: "equals",
                value: "deactivate",
                target: "deactivation_review",
              },
            ],
            default: "periods",
          },
          periods: menu(
            "periods",
            [...periods, text("Yearly", "Annuel")].map((period, index) => ({
              id: String(index + 1),
              label: `${period} ({${["daily", "weekly", "monthly", "annual"][index]}_price} {currency})`,
              target: "payment_method",
              assign: { period },
              assign_from: {
                amount: `${["daily", "weekly", "monthly", "annual"][index]}_price`,
              },
            })),
          ),
          payment_method: menu(
            "payment_method",
            [
              text("Mobile money", "Mobile money"),
              text("Payment link", "Lien de paiement"),
            ].map((payment_method, index) => ({
              id: String(index + 1),
              label: payment_method,
              target: "activation_review",
              assign: { payment_method },
            })),
          ),
          activation_review: menu("activation_review", [
            {
              id: "1",
              label: text(
                "Confirm activation preview",
                "Confirmer l'aperçu d'activation",
              ),
              target: "activation_result",
            },
            {
              id: "2",
              label: text("Change selection", "Modifier le choix"),
              target: "welcome",
            },
          ]),
          activation_result: { type: "end", message: "activation_result" },
          deactivation_review: menu("deactivation_review", [
            {
              id: "1",
              label: text(
                "Confirm deactivation preview",
                "Confirmer l'aperçu de désactivation",
              ),
              target: "deactivation_result",
            },
            {
              id: "2",
              label: text("Keep subscription", "Conserver la souscription"),
              target: "welcome",
            },
          ]),
          deactivation_result: { type: "end", message: "deactivation_result" },
        },
      ),
      add(
        "bill-payment",
        text("Utility bill payment", "Paiement de factures"),
        {
          start: text("Choose your currency", "Choisissez votre devise"),
          bill_type: text(
            "Choose a bill type",
            "Choisissez un type de facture",
          ),
          bill_reference: text(
            "Enter a billing reference, not a password, PIN or card number.",
            "Saisissez une référence de facturation, sans mot de passe, code PIN ni numéro de carte.",
          ),
          unavailable: text(
            "No billing API is connected. Add a lookup action and map its outputs to bill_status and amount before the decision. No bill was retrieved and no payment was made.",
            "Aucune API de facturation n'est connectée. Ajoutez une action de consultation et associez ses sorties à bill_status et amount avant la décision. Aucune facture n'a été récupérée et aucun paiement n'a été exécuté.",
          ),
          bill_review: text(
            "{bill_type}: {amount} {currency}. Review the bill before choosing a payment method.",
            "{bill_type} : {amount} {currency}. Vérifiez la facture avant de choisir un mode de paiement.",
          ),
          payment_method: text(
            "Choose a payment method to configure. No payment is sent.",
            "Choisissez un mode de paiement à configurer. Aucun paiement n'est envoyé.",
          ),
          payment_review: text(
            "Review: {bill_type}, {amount} {currency}, {payment_method}. Confirm this preview?",
            "Récapitulatif : {bill_type}, {amount} {currency}, {payment_method}. Confirmer cet aperçu ?",
          ),
          payment_result: text(
            "Connect your payment API and handle its success, failure and pending outcomes. No payment was executed.",
            "Connectez votre API de paiement et gérez ses résultats : succès, échec et attente. Aucun paiement n'a été exécuté.",
          ),
        },
        {
          currency: variable("CDF"),
          bill_type: variable(),
          billing_reference: variable("", "internal"),
          bill_status: variable("not_connected"),
          amount: variable(price),
          payment_method: variable(),
        },
        {
          start: menu(
            "start",
            ["CDF", "USD"].map((currency, index) => ({
              id: String(index + 1),
              label: currency,
              target: "bill_type",
              assign: { currency },
            })),
          ),
          bill_type: menu(
            "bill_type",
            [
              text("Electricity", "Électricité"),
              text("Water", "Eau"),
              text("Internet", "Internet"),
            ].map((bill_type, index) => ({
              id: String(index + 1),
              label: bill_type,
              target: "bill_reference",
              assign: { bill_type },
            })),
          ),
          bill_reference: {
            type: "collect",
            message: "bill_reference",
            variable: "billing_reference",
            next: "bill_lookup",
            validation: { min_length: 1, max_length: 64 },
          },
          bill_lookup: {
            type: "decision",
            cases: [
              {
                variable: "bill_status",
                operator: "equals",
                value: "found",
                target: "bill_review",
              },
            ],
            default: "unavailable",
          },
          unavailable: { type: "end", message: "unavailable" },
          bill_review: menu("bill_review", [
            {
              id: "1",
              label: text(
                "Choose payment method",
                "Choisir le mode de paiement",
              ),
              target: "payment_method",
            },
          ]),
          payment_method: menu(
            "payment_method",
            [
              text("Mobile money", "Mobile money"),
              text("Payment link", "Lien de paiement"),
            ].map((payment_method, index) => ({
              id: String(index + 1),
              label: payment_method,
              target: "payment_review",
              assign: { payment_method },
            })),
          ),
          payment_review: menu("payment_review", [
            {
              id: "1",
              label: text(
                "Confirm payment preview",
                "Confirmer l'aperçu de paiement",
              ),
              target: "payment_result",
            },
            {
              id: "2",
              label: text(
                "Change payment method",
                "Modifier le mode de paiement",
              ),
              target: "payment_method",
            },
          ]),
          payment_result: { type: "end", message: "payment_result" },
        },
      ),
    ];
  });
}
