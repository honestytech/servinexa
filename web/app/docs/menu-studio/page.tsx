import StudioGuide from "../../../components/studio-guide";
import { publicPageMetadata } from "../../../lib/site-metadata";

export const metadata = publicPageMetadata("/docs/menu-studio");

export default function StudioGuidePage() {
  return <StudioGuide />;
}
