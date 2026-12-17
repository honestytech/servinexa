import PublicHome from "../../components/public-home";
import { publicPageMetadata } from "../../lib/site-metadata";

export const metadata = publicPageMetadata("/credits");

export default function CreditsPage() {
  return <PublicHome page="credits" />;
}
