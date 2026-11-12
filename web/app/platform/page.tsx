import type { Metadata } from "next";
import PublicHome from "../../components/public-home";

export const metadata: Metadata = {
  title: "Platform · Servinexa",
  description:
    "Explore Servinexa Menu Studio, Sandbox API testing, release controls and managed cloud or planned on-premises deployment.",
};

export default function PlatformPage() {
  return <PublicHome page="platform" />;
}
