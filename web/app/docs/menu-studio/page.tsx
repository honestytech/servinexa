import type { Metadata } from "next";
import StudioGuide from "../../../components/studio-guide";

export const metadata: Metadata = {
  title: "Menu Studio guide · Servinexa",
  description:
    "Learn to design menus in Servinexa: templates, nodes, choices, variables, API integrations, Sandbox testing and publishing. Available in English and French.",
};

export default function StudioGuidePage() {
  return <StudioGuide />;
}
