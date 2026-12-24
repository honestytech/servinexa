import type { Metadata, Viewport } from "next";
import "@xyflow/react/dist/style.css";
import "./globals.css";
import { AccessibilityNavigation, UiProvider } from "../components/ui";
import { publicOrigin } from "../lib/site-metadata";

export const metadata: Metadata = {
  metadataBase: new URL(publicOrigin),
  title: "Servinexa",
  applicationName: "Servinexa",
  description:
    "Turn everyday requests into connected services. Design workflows visually, test in Sandbox and launch approved services with Servinexa.",
};
export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#0e1020" },
  ],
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
