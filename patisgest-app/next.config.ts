import type { NextConfig } from "next";

const allowedDevOrigins = [
  ...(process.env.E2B_SANDBOX_ID
    ? [`3000-${process.env.E2B_SANDBOX_ID}.e2b.app`]
    : []),
  ...(process.env.NG_ALLOWED_HOSTS
    ? process.env.NG_ALLOWED_HOSTS.split(",").map((h) => h.trim()).filter(Boolean)
    : []),
];

const nextConfig: NextConfig = {
  output: "standalone",
  // L'Edge local n'expose pas forcément VERCEL_ENV à l'exécution : figer ce
  // booléen non secret à la compilation, en plus du contrôle côté serveur.
  env: {
    PATISGEST_PREVIEW_BLOCKED: process.env.VERCEL_ENV === "preview" ? "1" : "0",
    // Mode « tout gratuit » : pas d'essai, pas de verrouillage, pas de paiement
    // tant que l'abonnement n'est pas ouvert. Piloté par `lib/licence-mode.ts`.
    NEXT_PUBLIC_PATISGEST_MODE_GRATUIT: process.env.PATISGEST_MODE_GRATUIT ?? "1",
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
            {
              key: "Content-Security-Policy",
              // S17-F002 : la politique ne couvrait que le cadrage et les
              // formulaires — `script-src` absent signifie « aucune
              // restriction » pour les navigateurs, donc un XSS pouvait charger
              // n'importe quel script distant.
              //
              // `'unsafe-inline'` reste nécessaire pour l'amorçage RSC de Next
              // (aucun nonce n'est injecté par `next.config.ts`). Le gain réel
              // est le blocage des origines externes : plus de `<script
              // src="https://evil…">`, plus de formulaire vers un tiers.
              value: [
                "default-src 'self'",
                "script-src 'self' 'unsafe-inline'",
                "style-src 'self' 'unsafe-inline'",
                "img-src 'self' data: blob:",
                "font-src 'self' data:",
                "media-src 'self' blob:",
                "connect-src 'self' https://*.supabase.co wss://*.supabase.co",
                "worker-src 'self' blob:",
                "manifest-src 'self'",
                "frame-src 'none'",
                "frame-ancestors 'none'",
                "base-uri 'self'",
                "object-src 'none'",
                "form-action 'self'",
                "upgrade-insecure-requests",
              ].join("; "),
            },
          ]
        : []),
    ];
    return [
      {
        source: "/(.*)",
        headers: securityHeaders,
      },
    ];
  },
};

export default nextConfig;
