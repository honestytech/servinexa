import type { Metadata } from "next";
import PublicHome from "../../components/public-home";

export const metadata: Metadata = {
  title: "Channels & providers · Servinexa",
  description:
    "Check Servinexa channel availability and provider requirements for Web Chat, USSD, WhatsApp, Messenger, SMS and phone.",
};

export default function ChannelsPage() {
  return <PublicHome page="channels" />;
}
