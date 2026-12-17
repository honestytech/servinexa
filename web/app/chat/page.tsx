import LocalWebChat from "../../components/local-web-chat";
import { notFound } from "next/navigation";
import { privatePageMetadata } from "../../lib/site-metadata";
import "../studio/studio.css";

export const metadata = privatePageMetadata;

export default function ChatPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <LocalWebChat />;
}
