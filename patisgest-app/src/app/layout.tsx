import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { cookies } from "next/headers";
import { APPEARANCE_COOKIE, modeActif, readAppearance } from "@/lib/appearance";
import { LOCALE_COOKIE, readLocale } from "@/lib/i18n-dict";
import { lireLangueProfil } from "@/lib/locale-profil";
import { AppearanceProvider } from "@/components/appearance";
import { LocaleProvider } from "@/components/locale-provider";
import ServiceWorkerSetup from "@/components/service-worker";
import "./globals.css";

export const metadata: Metadata = {
  title: "PâtisGest — Boulangerie, Viennoiserie, Pâtisserie & Cake Shop",
  description: "Gérez votre boulangerie, viennoiserie, pâtisserie ou cake shop : stocks, recettes, production, commandes, caisse et rentabilité.",
  applicationName: "PâtisGest",
  // NF-06 : installation sur tablette Android / PC.
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, statusBarStyle: "default", title: "PâtisGest" },
  icons: {
    icon: [{ url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }],
    apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180" }],
  },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#6d28d9" },
    { media: "(prefers-color-scheme: dark)", color: "#1e1b4b" },
  ],
  width: "device-width",
  initialScale: 1,
  // Une caisse ne doit pas dézoomer sous le doigt du vendeur.
  maximumScale: 5,
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const cookieStore = await cookies();
  const initial = readAppearance(cookieStore.get(APPEARANCE_COOKIE)?.value);
  const cookieLocale = readLocale(cookieStore.get(LOCALE_COOKIE)?.value);
  const profilLocale = await lireLangueProfil();
  const locale = profilLocale ?? cookieLocale;
  return <html lang={locale} dir={locale === "ar" ? "rtl" : "ltr"} data-design={initial.design} data-mode={modeActif(initial)}>
    <body className="antialiased"><LocaleProvider initialLocale={locale}><AppearanceProvider initial={initial}>{children}</AppearanceProvider></LocaleProvider><ServiceWorkerSetup/></body>
  </html>;
}
