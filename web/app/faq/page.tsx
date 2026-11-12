import type { Metadata } from "next";
import PublicHome from "../../components/public-home";

export const metadata: Metadata = {
  title: "Frequently asked questions · Servinexa",
  description:
    "Answers about Servinexa accounts, Menu Studio, APIs, provider requirements, data access, support and Production activation.",
};

export default function FaqPage() {
  return <PublicHome page="faq" />;
}
