import PublicHome from "../../components/public-home";
import { publicPageMetadata } from "../../lib/site-metadata";

export const metadata = publicPageMetadata("/use-cases");

export default function UseCasesPage() {
  return <PublicHome page="use-cases" />;
}
