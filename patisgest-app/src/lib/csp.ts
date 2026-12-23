/**
 * Politique de sécurité du contenu (S17-F002 puis S17-F003).
 *
 * S17-F002 avait introduit une politique faute de mieux : `script-src 'self'
 * 'unsafe-inline'`. Elle bloquait bien les origines externes (`<script
 * src="https://evil…">`), mais `'unsafe-inline'` laissait passer n'importe quel
 * script inséré dans la page — c'est-à-dire exactement ce qu'un XSS cherche à
 * faire. Une politique qui autorise l'inline ne protège pas de l'injection.
 *
 * S17-F003 : la politique est désormais émise par `proxy.ts` avec un nonce
 * aléatoire par réponse. Next.js lit l'en-tête `Content-Security-Policy` de la
 * requête et reporte le nonce sur ses propres scripts d'amorçage, ce qui permet
 * de retirer `'unsafe-inline'` sans casser l'hydratation.
 *
 * `'strict-dynamic'` complète le dispositif : seuls les scripts chargés par un
 * script déjà approuvé s'exécutent, ce qui couvre les morceaux chargés à la
 * demande par Next sans avoir à maintenir une liste d'origines.
 */

/** Nonce imprévisible : 32 caractères hexadécimaux, un par réponse. */
export function creerNonce(): string {
  return crypto.randomUUID().replace(/-/g, "");
}

/**
 * Politique complète pour une réponse donnée.
 *
 * `style-src` conserve `'unsafe-inline'` : Next injecte des styles en ligne à
 * l'hydratation et ne leur applique pas le nonce. Le risque résiduel (injection
 * de CSS) n'équivaut pas à l'exécution de script.
 */
function extraireOriginesSupabase(supabaseUrl: string | undefined): string[] {
  const brut = (supabaseUrl ?? "").trim();
  if (!brut) return [];
  try {
    const u = new URL(brut);
    if (u.protocol !== "https:" && u.protocol !== "http:") return [];
    const wsProtocol = u.protocol === "https:" ? "wss:" : "ws:";
    return [u.origin, `${wsProtocol}//${u.host}`];
  } catch {
    return [];
  }
}

export function construireCsp(nonce: string, supabaseUrl?: string): string {
  const originesConnect = new Set<string>([
    "'self'",
    "https://*.supabase.co",
    "wss://*.supabase.co",
    ...extraireOriginesSupabase(supabaseUrl),
  ]);
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "media-src 'self' blob:",
    `connect-src ${Array.from(originesConnect).join(" ")}`,
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "frame-src 'none'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "object-src 'none'",
    "form-action 'self'",
    "upgrade-insecure-requests",
  ].join("; ");
}

/**
 * La politique n'est appliquée qu'en production : `next dev` a besoin
 * d'`eval` pour le rechargement à chaud, et l'imposer en développement
 * n'apprendrait rien sur la production.
 */
export function cspActive(environnement: string | undefined): boolean {
  return environnement === "production";
}
