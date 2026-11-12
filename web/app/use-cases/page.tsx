import type { Metadata } from "next";
import PublicHome from "../../components/public-home";

export const metadata: Metadata = {
  title: "Use cases & templates · Servinexa",
  description:
    "Explore six editable English and French Menu Studio templates for subscriptions, customer support, appointments, orders and bill payment.",
};

export default function UseCasesPage() {
  return <PublicHome page="use-cases" />;
}
