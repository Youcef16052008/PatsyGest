import type { SubscriptionStatus, TrialLicensePayload } from "./trial-crypto.ts";

export interface ClientTrialStatus {
  clientId: string;
  clientNom: string;
  statutAbonnement: SubscriptionStatus;
  essaiDureeJours: number;
  essaiDebutAt: string;
  essaiFinAt: string;
  payeAt: string | null;
  licenseVersion: number;
  serverNow: string;
  verrouille: boolean;
  joursRestants: number;
  utilisateurTelephone: string | null;
  signedBundle: {
    token: string;
    publicJwk: Record<string, unknown>;
    payload: TrialLicensePayload;
  };
}

export type CachedTrialEntry = {
  status: ClientTrialStatus;
  verifiedAtMs: number;
};

/** Fenêtre maximale de grâce serveur sur timeout RPC (15 minutes). */
export const GRACE_CACHE_ESSAI_MS = 15 * 60 * 1_000;

/**
 * Résolution pure et testable du repli sur timeout RPC (Lot B.2) :
 * - Un statut frais (`fresh !== null`) est toujours prioritaire et rafraîchit le cache.
 * - Sur timeout (`fresh === null`), on réutilise le dernier statut vérifié dans la fenêtre de grâce :
 *   - Si le compte était déjà verrouillé/suspendu -> reste verrouillé (aucun fail-open !).
 *   - Si l'essai est arrivé à échéance depuis la dernière vérification -> bascule en verrouillé.
 *   - Sinon (payé ou essai encore valide dans la fenêtre de grâce) -> conserve le statut vérifié.
 *   - Au-delà de la fenêtre de grâce (ou sans cache préalable) -> retourne `null`.
 */
export function resoudreStatutEssaiSurTimeout(
  fresh: ClientTrialStatus | null,
  cached: CachedTrialEntry | undefined,
  nowMs: number = Date.now(),
  graceMs: number = GRACE_CACHE_ESSAI_MS,
): ClientTrialStatus | null {
  if (fresh) return fresh;
  if (!cached) return null;

  const { status, verifiedAtMs } = cached;
  // Un verrouillage confirmé ne disparaît jamais sur un simple timeout réseau.
  if (status.verrouille || status.statutAbonnement === "suspendu") {
    return { ...status, verrouille: true, joursRestants: 0 };
  }

  // Si l'essai a expiré entre-temps, verrouiller même si le RPC a expiré.
  if (status.statutAbonnement === "essai") {
    const expiresAtMs = Date.parse(status.essaiFinAt);
    if (!Number.isFinite(expiresAtMs) || !Number.isFinite(nowMs) || nowMs >= expiresAtMs) {
      return { ...status, verrouille: true, joursRestants: 0 };
    }
  }

  // Dans la période de grâce bornée, réutiliser le statut vérifié.
  const age = nowMs - verifiedAtMs;
  if (Number.isFinite(age) && age >= 0 && Number.isFinite(graceMs) && graceMs >= 0 && age <= graceMs) {
    return status;
  }

  return null;
}
