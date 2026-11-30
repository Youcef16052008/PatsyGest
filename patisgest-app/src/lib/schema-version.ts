/**
 * Revue F-19 : l'application refuse de fonctionner contre un schéma plus ancien
 * que celui qu'elle attend. Pur (sans Supabase) pour être testable.
 */

/**
 * Version de schéma attendue par ce build.
 *
 * Source de vérité unique : la dernière migration de la chaîne active. Le test
 * `schema-version-db.test.mjs` vérifie que cette constante ne prend pas de
 * retard sur `supabase/` (dérive 37/57/58 relevée par l'audit S18-F003).
 */
export const VERSION_SCHEMA_REQUISE = 59;

export type VerificationSchema =
  | { ok: true; version: number }
  | { ok: false; raison: "absent" | "ancien"; version: number | null; message: string };

/**
 * `ligne` : résultat de `select version from app_schema_version`, `null` si
 * aucune ligne ou table absente (`erreur` renseignée).
 */
export function verifierVersionSchema(
  ligne: { version: unknown } | null,
  erreur: { code?: string } | null,
  requise: number = VERSION_SCHEMA_REQUISE,
): VerificationSchema {
  const absent = (message: string): VerificationSchema => ({ ok: false, raison: "absent", version: null, message });
  if (erreur) return absent(`Base non à jour : la table de version est absente (appliquer la migration ${requise}).`);
  if (!ligne) return absent(`Base non à jour : aucune version de schéma enregistrée (appliquer la migration ${requise}).`);
  const version = Number(ligne.version);
  if (!Number.isInteger(version)) return absent("Version de schéma illisible.");
  if (version < requise) {
    return {
      ok: false,
      raison: "ancien",
      version,
      message: `Base en version ${version}, application attend ${requise} : appliquer les migrations manquantes avant usage.`,
    };
  }
  return { ok: true, version };
}
