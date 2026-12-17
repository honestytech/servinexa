import type { Metadata } from "next";
import type { Language } from "./locale";

export const publicOrigin = "https://www.servinexa.com";

const pages = {
  "/": {
    en: [
      "Build connected customer services — visually. · Servinexa",
      "Design workflows, connect your business APIs and test in a free Sandbox. Prepare your Production launch with Servinexa.",
    ],
    fr: [
      "Créez des services connectés pour vos clients — visuellement. · Servinexa",
      "Concevez des parcours, connectez vos API métier et testez dans un Sandbox gratuit. Préparez votre lancement en Production avec Servinexa.",
    ],
  },
  "/platform": {
    en: [
      "Platform · Servinexa",
      "Explore Servinexa Menu Studio, Sandbox API testing, release controls and managed cloud or planned on-premises deployment.",
    ],
    fr: [
      "Plateforme · Servinexa",
      "Découvrez Menu Studio, les tests d’API en Sandbox, les contrôles de publication et le cloud géré ou le déploiement sur site envisagé.",
    ],
  },
  "/channels": {
    en: [
      "Channels & providers · Servinexa",
      "Check Servinexa channel availability and provider requirements for Web Chat, USSD, WhatsApp, Messenger, SMS and phone.",
    ],
    fr: [
      "Canaux et fournisseurs · Servinexa",
      "Consultez la disponibilité des canaux et les exigences des fournisseurs pour Web Chat, USSD, WhatsApp, Messenger, SMS et téléphone.",
    ],
  },
  "/use-cases": {
    en: [
      "Use cases & templates · Servinexa",
      "Explore six editable English and French Menu Studio templates for subscriptions, customer support, appointments, orders and bill payment.",
    ],
    fr: [
      "Cas d’usage et modèles · Servinexa",
      "Découvrez six modèles Menu Studio modifiables en anglais et en français : abonnements, assistance, rendez-vous, commandes et paiement de factures.",
    ],
  },
  "/pricing": {
    en: [
      "Pricing & usage · Servinexa",
      "Start free in Sandbox and understand agreed Production terms, workspace usage, provider fees and separate AI costs before activation.",
    ],
    fr: [
      "Tarifs et utilisation · Servinexa",
      "Commencez gratuitement en Sandbox et comprenez les conditions de Production convenues, l’utilisation, les frais fournisseurs et les coûts d’IA distincts avant l’activation.",
    ],
  },
  "/faq": {
    en: [
      "Frequently asked questions · Servinexa",
      "Answers about Servinexa accounts, Menu Studio, APIs, provider requirements, data access, support and Production activation.",
    ],
    fr: [
      "Questions fréquentes · Servinexa",
      "Réponses sur les comptes Servinexa, Menu Studio, les API, les fournisseurs, l’accès aux données, l’assistance et l’activation en Production.",
    ],
  },
  "/credits": {
    en: [
      "Credits & licenses · Servinexa",
      "Open-source icon acknowledgements and license information for the Servinexa website.",
    ],
    fr: [
      "Crédits et licences · Servinexa",
      "Remerciements et informations de licence des icônes libres utilisées sur le site Servinexa.",
    ],
  },
  "/privacy": {
    en: [
      "Privacy Policy · Servinexa LLC",
      "How Servinexa LLC handles personal data, WhatsApp business information and data deletion requests.",
    ],
    fr: [
      "Politique de confidentialité · Servinexa LLC",
      "Comment Servinexa LLC traite les données personnelles, les informations WhatsApp Business et les demandes de suppression de données.",
    ],
  },
  "/docs/menu-studio": {
    en: [
      "Menu Studio guide · Servinexa",
      "Learn to design menus in Servinexa: templates, nodes, choices, variables, API integrations, Sandbox testing and publishing. Available in English and French.",
    ],
    fr: [
      "Guide Menu Studio · Servinexa",
      "Apprenez à concevoir des menus : modèles, nœuds, choix, variables, intégrations API, tests en Sandbox et publication. Disponible en anglais et en français.",
    ],
  },
  "/contact": {
    en: [
      "Let's plan your connected service. · Servinexa",
      "Contact Servinexa about your workflow project, support needs or Production planning.",
    ],
    fr: [
      "Préparons votre service connecté. · Servinexa",
      "Contactez Servinexa pour votre projet de parcours, vos besoins d’assistance ou la préparation de votre mise en Production.",
    ],
  },
} as const;

export type PublicPath = keyof typeof pages;
export const publicPaths = Object.keys(pages) as PublicPath[];
export const privatePaths = [
  "/login",
  "/signup",
  "/portal",
  "/studio",
  "/chat",
] as const;

export function localizedPageMetadata(pathname: string, language: Language) {
  if (!Object.hasOwn(pages, pathname)) return null;
  const [title, description] = pages[pathname as PublicPath][language];
  return { title, description };
}

// Server metadata stays crawlable in English; LocaleProvider applies the saved language.
export function publicPageMetadata(pathname: PublicPath): Metadata {
  const { title, description } = localizedPageMetadata(pathname, "en")!;
  const url = new URL(pathname, publicOrigin).href;
  const images = [
    {
      url: `${publicOrigin}/images/servinexa-share.png`,
      width: 1200,
      height: 630,
      alt: "Servinexa",
    },
  ];
  return {
    title,
    description,
    alternates: { canonical: url },
    robots: { index: true, follow: true },
    openGraph: {
      type: "website",
      siteName: "Servinexa",
      title,
      description,
      url,
      images,
    },
    twitter: { card: "summary_large_image", title, description, images },
  };
}

export const privatePageMetadata: Metadata = {
  title: "Servinexa",
  robots: { index: false, follow: false },
  alternates: { canonical: null },
  openGraph: null,
  twitter: null,
};
