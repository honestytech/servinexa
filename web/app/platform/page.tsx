import PublicHome from "../../components/public-home";
import { publicPageMetadata } from "../../lib/site-metadata";

export const metadata = publicPageMetadata("/platform");

export default function PlatformPage() {
  return <PublicHome page="platform" />;
}
