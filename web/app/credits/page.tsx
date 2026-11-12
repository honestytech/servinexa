import type { Metadata } from "next";
import PublicHome from "../../components/public-home";

export const metadata: Metadata = {
  title: "Credits & licenses · Servinexa",
  description:
    "Open-source icon acknowledgements and license information for the Servinexa website.",
};

export default function CreditsPage() {
  return <PublicHome page="credits" />;
}
