import PublicHome from "../../components/public-home";
import { publicPageMetadata } from "../../lib/site-metadata";

export const metadata = publicPageMetadata("/faq");

export default function FaqPage() {
  return <PublicHome page="faq" />;
}
