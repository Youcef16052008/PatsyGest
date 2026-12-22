import { createAdminClient } from "./supabase/admin";

/**
 * Purge des tables techniques à croissance non bornée (migration 69).
 *
 * `patisgest_rate_limits` accumule un compteur par couple (seau, fenêtre) et
 * `assistant_idempotency` une clé par requête : sans élagage, ces deux tables
 * grossissent indéfiniment et finissent par peser sur les sauvegardes et les
 * restaurations, qui les lisent ligne à ligne.
 *
 * La suppression se fait DANS LA BASE (`patisgest_purger_tables_techniques`,
 * réservée au `service_role`) : effacer depuis l'application exigerait un
 * `DELETE` en masse exposé à PostgREST, donc une surface d'écriture de plus sur
 * des tables d'infrastructure.
 *
 * Ne lève jamais : un élagage raté ne doit pas faire échouer le balayage de
 * connectivité ni une sonde de santé. Le résultat est rendu pour être journalisé.
 */
export type ResultatPurge = {
  ok: boolean;
  /** Nombre de fenêtres de limitation de débit expirées supprimées. */
  rateLimits: number;
  /** Nombre de clés d'idempotence de l'assistant expirées supprimées. */
  idempotency: number;
  error?: string;
};

export async function purgerTablesTechniques(): Promise<ResultatPurge> {
  const admin = createAdminClient();
  if (!admin) {
    return {
      ok: false,
      rateLimits: 0,
      idempotency: 0,
      error: "SUPABASE_SERVICE_ROLE_KEY manquant : purge impossible.",
    };
  }

  try {
    const { data, error } = await admin.rpc("patisgest_purger_tables_techniques");
    // RPC absente = base pas encore migrée : ce n'est pas une panne, on le dit
    // sans faire échouer l'appelant (le déploiement peut précéder la migration).
    if (error) {
      if (error.code === "42883" || error.code === "PGRST202") {
        return { ok: false, rateLimits: 0, idempotency: 0, error: "La purge n’est pas encore disponible sur cet espace." };
      }
      return { ok: false, rateLimits: 0, idempotency: 0, error: "Purge refusée par la base." };
    }

    const ligne = (data ?? {}) as { rate_limits_deleted?: unknown; assistant_idempotency_deleted?: unknown };
    const nombre = (v: unknown): number => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : 0);
    return {
      ok: true,
      rateLimits: nombre(ligne.rate_limits_deleted),
      idempotency: nombre(ligne.assistant_idempotency_deleted),
    };
  } catch {
    return { ok: false, rateLimits: 0, idempotency: 0, error: "Purge interrompue." };
  }
}
