/**
 * Défense contre une clé privilégiée de production mal configurée en aperçu.
 * Cette inspection ne vérifie pas la signature : Supabase reste responsable
 * de l'authentification. Les clés opaques sont refusées dans cet aperçu.
 */
export function cleServiceTestAutorisee(vercelEnv: string | undefined, testBuild: string | undefined, key: string): boolean {
  if (vercelEnv !== "preview") return true;
  if (testBuild !== "1") return false;
  try {
    const parts = key.split(".");
    if (parts.length !== 3) return false;
    const payload = JSON.parse(atob(parts[1].replace(/-/g, "+").replace(/_/g, "/"))) as { ref?: unknown; role?: unknown };
    return payload.ref === "gmmjrzyhvihxvaqvuoxy" && payload.role === "service_role";
  } catch { return false; }
}
