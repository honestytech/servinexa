import type { Metadata } from "next";
import PrivacyPolicy from "../../components/privacy-policy";

export const metadata: Metadata = {
  title: "Privacy Policy · Servinexa LLC",
  description:
    "How Servinexa LLC handles personal data, WhatsApp business information and data deletion requests.",
  alternates: { canonical: "https://www.servinexa.com/privacy" },
  robots: { index: true, follow: true },
};

export default function PrivacyPage() {
  return <PrivacyPolicy />;
}
