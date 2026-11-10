import type { Metadata } from "next";
import "@xyflow/react/dist/style.css";
import "./globals.css";
import { AccessibilityNavigation, UiProvider } from "../components/ui";

export const metadata: Metadata = {
  title: "Servinexa",
  description:
    process.env.NEXT_PUBLIC_SERVINEXA_SINGLE_HOST === "true"
      ? "Servinexa service workflows. Simulation mode; no real provider calls."
      : "Live USSD configuration, visual menu design and reviewed AI proposals.",
};
export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>
        <UiProvider portal="customer">
          <AccessibilityNavigation />
          {children}
        </UiProvider>
      </body>
    </html>
  );
}
