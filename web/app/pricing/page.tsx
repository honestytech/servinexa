import type { Metadata } from "next";
import PublicHome from "../../components/public-home";

export const metadata: Metadata = {
  title: "Pricing & usage · Servinexa",
  description:
    "Start free in Sandbox and understand agreed Production terms, workspace usage, provider fees and separate AI costs before activation.",
};

export default function PricingPage() {
  return <PublicHome page="pricing" />;
}
