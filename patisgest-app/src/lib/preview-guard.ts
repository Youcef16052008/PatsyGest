/**
 * Les aperçus Vercel ne sont pas des bacs à sable : tant qu'une base isolée
 * n'est pas configurée et vérifiée, aucun accès métier n'y est autorisé.
 * Il s'agit d'un garde-fou applicatif, pas d'une modification des droits API.
 */
type TestPreview = { build?: string; enabled?: string; branch?: string; allowedBranch?: string; supabaseUrl?: string };

export function previewBloquee(vercelEnv: string | undefined, buildFlag?: string, test?: TestPreview): boolean {
  // Un build de test ne peut jamais être promu en production : les valeurs
  // NEXT_PUBLIC_* y sont figées à la compilation. Même une configuration
  // partielle ou un environnement inconnu échoue fermé.
  // La branche autorisée n'est pas codée en dur : elle est fournie par
  // PATISGEST_ISOLATED_TEST_BRANCH (opt-in explicite du déploiement). Si elle
  // n'est pas configurée, aucune branche ne correspond → bloqué.
  if (test?.build === "1") {
    return !(vercelEnv === "preview" && test.enabled === "1" && Boolean(test.allowedBranch) &&
      test.branch === test.allowedBranch &&
      test.supabaseUrl === "https://gmmjrzyhvihxvaqvuoxy.supabase.co");
  }
  /*
   * `buildFlag` est figé à la compilation par `next.config.ts` : il vaut "1"
   * si le build a été fait sur un déploiement `preview`. Après une PROMOTION
   * de ce build vers la production, `VERCEL_ENV` devient "production" mais le
   * drapeau reste "1" dans le paquet — et toutes les routes rendaient 503,
   * définitivement, calculateur public compris.
   *
   * L'environnement d'exécution est la seule source fiable : s'il dit
   * « production », on ne bloque jamais, quel que soit le drapeau figé.
   * Le drapeau ne sert donc plus qu'au cas où l'environnement est inconnu
   * (exécution hors Vercel, où `VERCEL_ENV` n'est pas injecté).
   */
  if (vercelEnv === "production") return false;
  return vercelEnv === "preview" || buildFlag === "1";
}

/** Seul le calculateur sans compte est servi dans l'aperçu désactivé. */
export function routePubliquePreview(pathname: string, method: string): boolean {
  return pathname === "/estimation" && (method === "GET" || method === "HEAD");
}

/** Même vérification dans le proxy et dans chaque client serveur. */
export function previewBloqueeCourante(): boolean {
  return previewBloquee(process.env.VERCEL_ENV, process.env.PATISGEST_PREVIEW_BLOCKED, {
    build: process.env.PATISGEST_ISOLATED_TEST_BUILD,
    enabled: process.env.PATISGEST_ISOLATED_TEST_ENABLED,
    branch: process.env.VERCEL_GIT_COMMIT_REF,
    allowedBranch: process.env.PATISGEST_ISOLATED_TEST_BRANCH,
    supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
  });
}
