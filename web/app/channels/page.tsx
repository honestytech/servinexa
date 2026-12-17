import PublicHome from "../../components/public-home";
import { publicPageMetadata } from "../../lib/site-metadata";

export const metadata = publicPageMetadata("/channels");

export default function ChannelsPage() {
  return <PublicHome page="channels" />;
}
