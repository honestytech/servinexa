import type { Metadata } from "next";
import "../../web/app/globals.css";
import { AccessibilityNavigation, UiProvider } from "../../web/components/ui";

export const metadata: Metadata = {
  title: "Servinexa · Administration",
  description:
    process.env.NEXT_PUBLIC_SERVINEXA_SINGLE_HOST === "true"
      ? "Servinexa service workflows. Simulation mode; no real provider calls."
      : "Restricted customer verification and AI credit administration.",
};
export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>
        <UiProvider portal="operator">
          <AccessibilityNavigation />
          {children}
        </UiProvider>
      </body>
    </html>
  );
}
