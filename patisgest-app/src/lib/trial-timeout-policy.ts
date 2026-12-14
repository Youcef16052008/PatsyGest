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


export type CachedTrialEntry = { status: ClientTrialStatus; verifiedAtMs: number };
export const GRACE_CACHE_ESSAI_MS = 15 * 60_000;

/** Repli local seulement : aucune panne ne doit effacer un verrou connu.
 * null signifie indisponible, PAS une autorisation. Le consommateur décide
 * du comportement sans cache ; cette fonction ne crée aucun jeton signé.
 */
export function resoudreStatutEssaiSurTimeout(
  fresh: ClientTrialStatus | null,
  cached: CachedTrialEntry | undefined,
  nowMs = Date.now(),
  graceMs = GRACE_CACHE_ESSAI_MS,
): ClientTrialStatus | null {
  if (fresh) return fresh;
  if (!cached) return null;
  const { status, verifiedAtMs } = cached;
  if (status.verrouille || status.statutAbonnement === "suspendu") {
    return { ...status, verrouille: true, joursRestants: 0 };
  }
  if (status.statutAbonnement === "essai") {
    const expires = Date.parse(status.essaiFinAt);
    // Ne pas prolonger un essai dont la date est illisible.
    if (!Number.isFinite(expires) || !Number.isFinite(nowMs) || nowMs >= expires) {
      return { ...status, verrouille: true, joursRestants: 0 };
    }
  }
  const age = nowMs - verifiedAtMs;
  if (!Number.isFinite(age) || age < 0 || !Number.isFinite(graceMs) || graceMs < 0 || age > graceMs) return null;
  return status;
}
