/**
 * S01-F001 (renommé d'après audit — l'ancien nom `cleServiceTestAutorisee`
 * ressemblait à un contrôle cryptographique sans l'être).
 *
 * Admission d'une clé service_role en APERÇU ONLY. Ne vérifie PAS la
 * signature du JWT : Supabase reste seul responsable de l'authentification
 * réelle (une clé forgée est rejetée par GoTrue/PostgREST à l'usage).
 *
 * INVARIANT DE DÉPLOIEMENT (T17/T18) : la PRODUCTION ne doit JAMAIS pointer
 * vers le projet pilote `gmmjrzyhvihxvaqvuoxy` — en production cette fonction
 * est un no-op (admission totale) et la sécurité repose entièrement sur
 * Supabase. Les clés opaques sont refusées dans l'aperçu isolé.
 */
export function admissionServiceRolePilote(vercelEnv: string | undefined, testBuild: string | undefined, key: string): boolean {
  if (vercelEnv !== "preview") return true;
  if (testBuild !== "1") return false;
  try {
    const parts = key.split(".");
    if (parts.length !== 3) return false;
    const payload = JSON.parse(atob(parts[1].replace(/-/g, "+").replace(/_/g, "/"))) as { ref?: unknown; role?: unknown };
    return payload.ref === "gmmjrzyhvihxvaqvuoxy" && payload.role === "service_role";
  } catch { return false; }
}
