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

function baseExperienceTemplates(): StudioTemplate[] {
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
      date: text("Preferred date", "Date souhaitée"),
      result: text("Request result", "Résultat de la demande"),
      reference: text("Order reference", "Référence de commande"),
      status: text("Route order status", "Orienter selon le statut"),
      processing: text("Processing", "En traitement"),
      shipped: text("Shipped", "Expédiée"),
      unavailable: text("Unavailable", "Indisponible"),
      delivered: text("Delivered", "Livrée"),
      not_found: text("Order not found", "Commande introuvable"),
      summary: text("Summary", "Récapitulatif"),
      offers: text("Available subscriptions", "Souscriptions disponibles"),
      request_route: text(
        "Activation or deactivation",
        "Activation ou désactivation",
      ),
      periods: text("Billing period", "Période de souscription"),
      payment_method: text("Payment method", "Mode de paiement"),
      activation_review: text("Review activation", "Vérifier l'activation"),
      activation_result: text("Activation result", "Résultat de l'activation"),
      deactivation_review: text(
        "Review deactivation",
        "Vérifier la désactivation",
      ),
      deactivation_result: text(
        "Deactivation result",
        "Résultat de la désactivation",
      ),
      bill_type: text("Bill type", "Type de facture"),
      bill_reference: text("Billing reference", "Référence de facturation"),
      bill_lookup: text(
        "Route billing API result",
        "Orienter selon la facture",
      ),
      payment_review: text("Review payment", "Vérifier le paiement"),
      payment_result: text("Payment result", "Résultat du paiement"),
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
      text("Yearly", "Annuel"),
    ];
    const periodKeys = ["daily", "weekly", "monthly", "annual"];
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
            "{domain}, {period}: {amount} {currency}. Confirm your subscription?",
            "{domain}, {period} : {amount} {currency}. Confirmer la souscription ?",
          ),
          result: text(
            "Subscriptions are not connected yet. No subscription or payment has been made.",
            "Les souscriptions ne sont pas encore connectées. Aucune souscription ni aucun paiement n'a été effectué.",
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
          annual_price: variable(price),
          ...Object.fromEntries(
            ["cdf", "usd"].flatMap((currency) =>
              periodKeys.map((period) => [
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
                periodKeys.map((period) => [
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
              label: `${period} ({${periodKeys[index]}_price} {currency})`,
              target: "summary",
              assign: { period },
              assign_from: {
                amount: `${periodKeys[index]}_price`,
              },
            })),
          ),
          summary: menu("summary", [
            { id: "1", label: text("Confirm", "Confirmer"), target: "result" },
            {
              id: "2",
              label: text("Change selection", "Modifier le choix"),
              target: "domain",
            },
          ]),
          result: { type: "end", message: "result" },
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
            "Category: {category}. Confirm your request?",
            "Catégorie : {category}. Confirmer la demande ?",
          ),
          summary: text(
            "Support requests are not connected yet. Your request has not been submitted.",
            "L'assistance n'est pas encore connectée. Votre demande n'a pas été envoyée.",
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
              label: text("Confirm request", "Confirmer la demande"),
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
          date: text(
            "Enter your preferred date (YYYY-MM-DD).",
            "Saisissez la date souhaitée (AAAA-MM-JJ).",
          ),
          summary: text(
            "{service}, {date}, {slot}. Confirm your appointment request?",
            "{service}, {date}, {slot}. Confirmer la demande de rendez-vous ?",
          ),
          result: text(
            "Bookings are not connected yet. No appointment has been reserved.",
            "La réservation n'est pas encore connectée. Aucun rendez-vous n'a été réservé.",
          ),
        },
        {
          service: variable(),
          slot: variable(),
          date: variable(),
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
              target: "date",
              assign: { service },
            })),
          ),
          date: {
            type: "collect",
            message: "date",
            variable: "date",
            next: "slot",
            validation: { min_length: 10, max_length: 10 },
          },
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
          summary: menu("summary", [
            {
              id: "1",
              label: text("Confirm request", "Confirmer la demande"),
              target: "result",
            },
            {
              id: "2",
              label: text("Change date", "Modifier la date"),
              target: "date",
            },
          ]),
          result: { type: "end", message: "result" },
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
            "Order tracking is currently unavailable. Please try again later.",
            "Le suivi de commande est indisponible. Veuillez réessayer plus tard.",
          ),
          delivered: text(
            "Your order has been delivered.",
            "Votre commande a été livrée.",
          ),
          not_found: text(
            "No matching order was found. Check your reference.",
            "Aucune commande ne correspond. Vérifiez votre référence.",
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
              {
                variable: "order_status",
                operator: "equals",
                value: "delivered",
                target: "delivered",
              },
              {
                variable: "order_status",
                operator: "equals",
                value: "not_found",
                target: "not_found",
              },
            ],
            default: "unavailable",
          },
          processing: { type: "end", message: "processing" },
          shipped: { type: "end", message: "shipped" },
          unavailable: { type: "end", message: "unavailable" },
          delivered: { type: "end", message: "delivered" },
          not_found: { type: "end", message: "not_found" },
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
            "Choose your subscription",
            "Choisissez votre souscription",
          ),
          periods: text(
            "Choose a billing period ({currency})",
            "Choisissez une période de souscription ({currency})",
          ),
          payment_method: text(
            "Choose your payment method",
            "Choisissez votre mode de paiement",
          ),
          activation_review: text(
            "{offer}, {period}: {amount} {currency}, {payment_method}. Confirm activation?",
            "{offer}, {period} : {amount} {currency}, {payment_method}. Confirmer l'activation ?",
          ),
          activation_result: text(
            "Subscriptions are not connected yet. No activation or payment has been made.",
            "Les souscriptions ne sont pas encore connectées. Aucune activation ni aucun paiement n'a été effectué.",
          ),
          deactivation_review: text(
            "Deactivate {offer}?",
            "Désactiver {offer} ?",
          ),
          deactivation_result: text(
            "Subscriptions are not connected yet. Your subscription has not been changed.",
            "Les souscriptions ne sont pas encore connectées. Votre souscription n'a pas été modifiée.",
          ),
        },
        {
          currency: variable("CDF"),
          request_kind: variable(),
          offer: variable(),
          offer_1_name: variable(text("News alerts", "Alertes actualités")),
          offer_2_name: variable(text("Job alerts", "Alertes emploi")),
          offer_3_name: variable(text("Learning tips", "Conseils pratiques")),
          period: variable(),
          amount: variable(),
          payment_method: variable(),
          ...Object.fromEntries(
            periodKeys.map((period) => [`${period}_price`, variable(price)]),
          ),
          ...Object.fromEntries(
            ["cdf", "usd"].flatMap((currency) =>
              periodKeys.map((period) => [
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
                offer: "",
                period: "",
                amount: "",
                payment_method: "",
              },
              assign_from: Object.fromEntries(
                periodKeys.map((period) => [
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
            [1, 2, 3].map((number, index) => ({
              id: String(index + 1),
              label: `{offer_${number}_name}`,
              target: "request_route",
              assign_from: { offer: `offer_${number}_name` },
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
            periods.map((period, index) => ({
              id: String(index + 1),
              label: `${period} ({${periodKeys[index]}_price} {currency})`,
              target: "payment_method",
              assign: { period },
              assign_from: {
                amount: `${periodKeys[index]}_price`,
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
              label: text("Confirm activation", "Confirmer l'activation"),
              target: "activation_result",
            },
            {
              id: "2",
              label: text("Change selection", "Modifier le choix"),
              target: "offers",
            },
          ]),
          activation_result: { type: "end", message: "activation_result" },
          deactivation_review: menu("deactivation_review", [
            {
              id: "1",
              label: text("Confirm deactivation", "Confirmer la désactivation"),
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
            "Billing is currently unavailable. No payment has been made.",
            "La facturation est indisponible. Aucun paiement n'a été effectué.",
          ),
          payment_method: text(
            "Choose your payment method",
            "Choisissez votre mode de paiement",
          ),
          payment_review: text(
            "{bill_type}: {amount} {currency}, {payment_method}. Confirm payment?",
            "{bill_type} : {amount} {currency}, {payment_method}. Confirmer le paiement ?",
          ),
          payment_result: text(
            "Payments are not connected yet. No payment has been made.",
            "Les paiements ne sont pas encore connectés. Aucun paiement n'a été effectué.",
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
                target: "payment_method",
              },
            ],
            default: "unavailable",
          },
          unavailable: { type: "end", message: "unavailable" },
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
              label: text("Confirm payment", "Confirmer le paiement"),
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

/**
 * Servinexa-authored, customer-editable WhatsApp shop starters. They are
 * ordinary capability-free menus: the merchant's Meta catalogue and native cart
 * stay in Meta, and nothing here maps catalogue presentations, accepts orders,
 * reserves stock, takes payment or sends follow-up messages.
 */
export function commerceStarterTemplates(): StudioTemplate[] {
  return (["en", "fr"] as const).map((locale) => {
    const text = (en: string, fr: string) => (locale === "fr" ? fr : en);
    const name = text("WhatsApp shop", "Boutique WhatsApp") + (locale === "fr" ? " (FR)" : " (EN)");
    const back = { id: "9", label: text("Exit", "Quitter"), target: "goodbye" };
    const menu = (message: string, choices: MenuNode["choices"]): MenuNode => ({
      type: "menu",
      message,
      choices: [...choices, back],
    });
    const definition: ExperienceDefinition = parseExperience({
      schema_version: "1.2",
      id: `starter-whatsapp-shop-${locale}`,
      name,
      default_locale: locale,
      entry: "start",
      navigation: { history_return: true, main_menu_return: true },
      messages: {
        start: text(
          "Welcome to {business_name}. What would you like to do?",
          "Bienvenue chez {business_name}. Que souhaitez-vous faire ?",
        ),
        browse: text(
          "Open our catalogue from the shop button in this chat, add products to your cart and send the cart to us.",
          "Ouvrez notre catalogue avec le bouton boutique de cette discussion, ajoutez des produits au panier et envoyez-nous le panier.",
        ),
        ordering: text(
          "Sending a cart is a purchase request to {business_name}. It does not confirm the order, reserve stock or take payment.",
          "L'envoi d'un panier est une demande d'achat à {business_name}. Il ne confirme pas la commande, ne réserve pas de stock et n'effectue aucun paiement.",
        ),
        contact: text("{contact_details}", "{contact_details}"),
        goodbye: text("Thank you. Goodbye.", "Merci et à bientôt."),
      },
      variables: {
        business_name: variable(text("Your business", "Votre entreprise")),
        contact_details: variable(
          text(
            "Add your phone number, email or opening hours here.",
            "Ajoutez ici votre téléphone, e-mail ou horaires d'ouverture.",
          ),
        ),
      },
      capability_refs: {},
      nodes: {
        start: menu("start", [
          { id: "1", label: text("Browse products", "Voir les produits"), target: "browse" },
          { id: "2", label: text("How ordering works", "Comment commander"), target: "ordering" },
          { id: "3", label: text("Contact us", "Nous contacter"), target: "contact" },
        ]),
        browse: menu("browse", [
          { id: "1", label: text("How ordering works", "Comment commander"), target: "ordering" },
        ]),
        ordering: menu("ordering", [
          { id: "1", label: text("Contact us", "Nous contacter"), target: "contact" },
        ]),
        contact: menu("contact", []),
        goodbye: { type: "end", message: "goodbye" },
      },
    });
    const names: Record<string, string> = {
      start: text("Welcome", "Accueil"),
      browse: text("Browse products", "Voir les produits"),
      ordering: text("How ordering works", "Comment commander"),
      contact: text("Contact", "Contact"),
      goodbye: text("Goodbye", "Fin de session"),
    };
    return {
      name,
      definition: canonicalJson(definition),
      capabilities: "[]",
      canvas: { names, positions: {} },
      responses: {},
      guide: { kind: "whatsapp_commerce", choices: ["business_name", "contact_details"] },
    };
  });
}

/** Existing starters keep their indexes; guided starters are appended. */
export function customerExperienceTemplates(): StudioTemplate[] {
  return [...baseExperienceTemplates(), ...commerceStarterTemplates()];
}
