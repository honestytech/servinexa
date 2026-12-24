import PublicHome from "../../components/public-home";
import { publicPageMetadata } from "../../lib/site-metadata";

export const metadata = publicPageMetadata("/contact");

export default function ContactPage() {
  return <PublicHome page="contact" />;
}
