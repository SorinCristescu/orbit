import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { Providers } from "./providers";
import { RegisterServiceWorker } from "./register-sw";
import "./globals.css";
import { THEME_BOOT_SCRIPT } from "@orbit/ui";

export const metadata: Metadata = {
  title: "Orbit",
  description: "A keyboard-driven AI assistant that follows you across every machine you own.",
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, statusBarStyle: "default", title: "Orbit" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // PRD §5 F12: the composer is bottom-anchored and safe-area aware, which
  // needs the viewport to extend under the notch.
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#faf9f5" },
    { media: "(prefers-color-scheme: dark)", color: "#232220" },
  ],
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* Before paint: the preference lives in Convex, so without this the
            system theme renders first and swaps once the query resolves. */}
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />
      </head>
      <body className="antialiased">
        <Providers>{children}</Providers>
        <RegisterServiceWorker />
      </body>
    </html>
  );
}
