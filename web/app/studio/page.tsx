import Dashboard from "../../components/dashboard";
import { privatePageMetadata } from "../../lib/site-metadata";
import "./studio.css";

export const metadata = privatePageMetadata;

export default function StudioPage() {
  return <Dashboard canonical />;
}
