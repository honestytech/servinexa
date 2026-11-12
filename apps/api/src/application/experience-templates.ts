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
        id: `starter.${kind}.${locale}`,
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
    ];
  });
}
