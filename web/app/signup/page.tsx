import Dashboard from "../../components/dashboard";
import { privatePageMetadata } from "../../lib/site-metadata";
import "../studio/studio.css";

export const metadata = privatePageMetadata;

export default function SignupPage() {
  return <Dashboard canonical signup />;
}
