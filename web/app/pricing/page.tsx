import PublicHome from "../../components/public-home";
import { publicPageMetadata } from "../../lib/site-metadata";

export const metadata = publicPageMetadata("/pricing");

export default function PricingPage() {
  return <PublicHome page="pricing" />;
}
