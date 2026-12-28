import type { NextConfig } from "next";

const allowedDevOrigins = [
  ...(process.env.E2B_SANDBOX_ID
    ? [`3000-${process.env.E2B_SANDBOX_ID}.e2b.app`]
    : []),
  ...(process.env.NG_ALLOWED_HOSTS
    ? process.env.NG_ALLOWED_HOSTS.split(",").map((h) => h.trim()).filter(Boolean)
    : []),
];

// Aucune URL de projet Supabase ni de branche n'est codée en dur : le mode
// test isolé reste un opt-in explicite de preview et suppose une URL publique.
const isolatedTestPreview =
  process.env.VERCEL_ENV === "preview" &&
  process.env.PATISGEST_ISOLATED_TEST_PREVIEW === "1" &&
  Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL);

const nextConfig: NextConfig = {
  output: "standalone",
  // Les scripts du dépôt lancent Next depuis patisgest-app (deux lockfiles).
  // process.cwd() fonctionne aussi lors de l'import ESM des tests Node.
  turbopack: { root: process.cwd() },
  // L'Edge local n'expose pas forcément VERCEL_ENV à l'exécution : figer ce
  // booléen non secret à la compilation, en plus du contrôle côté serveur.
  env: {
    PATISGEST_PREVIEW_BLOCKED: process.env.VERCEL_ENV === "preview" ? "1" : "0",
    // Drapeau non secret figé : jamais de promotion d'un build relié au test.
    PATISGEST_ISOLATED_TEST_BUILD: isolatedTestPreview ? "1" : "0",
    PATISGEST_ISOLATED_TEST_ENABLED: isolatedTestPreview ? "1" : "0",
    // RT-07 : le mode gratuit est un opt-in explicite. La variable publique
    // est aussi disponible côté navigateur ; conserver le nom serveur historique.
    NEXT_PUBLIC_PATISGEST_MODE_GRATUIT:
      process.env.NEXT_PUBLIC_PATISGEST_MODE_GRATUIT ?? process.env.PATISGEST_MODE_GRATUIT ?? "0",
  },
  devIndicators: false,
  // Tesseract.js doit rester un paquet Node externe : le worker WASM et les
  // modèles sont chargés depuis des chemins de fichiers explicites.
  serverExternalPackages: ["tesseract.js", "tesseract.js-core"],
  outputFileTracingIncludes: {
    "/api/invoice-ocr": [
      "./node_modules/tesseract.js/**/*",
      "./node_modules/tesseract.js/src/worker-script/**/*",
      "./node_modules/tesseract.js-core/**/*",
      "./public/tessdata/**/*",
    ],
  },
  experimental: {
    // Sauvegarde : 4 Mio de fichier + l'enveloppe du formulaire, sous la
    // limite de 4,5 Mo du corps de requête sur l'hébergement de production.
    serverActions: { bodySizeLimit: "4.25mb" },
  },
  // Allow sandbox and AI Studio preview hosts to reach development resources.
  allowedDevOrigins: ["localhost", "127.0.0.1", "*.run.app", "*.e2b.app", ...allowedDevOrigins],
  async headers() {
    const isProd = process.env.NODE_ENV === "production";
    const securityHeaders = [
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=()" },
      ...(isProd
        ? [
            { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
            { key: "X-Frame-Options", value: "DENY" },
          ]
        : []),
    ];
    return [
      {
        source: "/(.*)",
        headers: securityHeaders,
      },
      {
        source: "/hors-ligne",
        headers: [
          { key: "X-Patisgest-Offline-Shell", value: "1" },
        ],
      },
      {
        source: "/vitrine/suivi/:path*",
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "Cache-Control", value: "private, no-store, max-age=0" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      },
      {
        // NF-02 : la coquille hors-ligne est un asset public cacheable. Cet
        // en-tête permet au service worker, au navigateur et aux outils d'audit
        // de reconnaître instantanément la page de secours hors-ligne (sans
        // dépendre du JS), sans exposer la moindre donnée client.
        source: "/hors-ligne",
        headers: [{ key: "X-Patisgest-Offline-Shell", value: "1" }],
      },
    ];
  },
};

export default nextConfig;
