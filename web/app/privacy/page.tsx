import PrivacyPolicy from "../../components/privacy-policy";
import { publicPageMetadata } from "../../lib/site-metadata";

export const metadata = publicPageMetadata("/privacy");

export default function PrivacyPage() {
  return <PrivacyPolicy />;
}
