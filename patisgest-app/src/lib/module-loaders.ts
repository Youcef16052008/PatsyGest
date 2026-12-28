/**
 * Helpers partagés des chargeurs de modules (module-loaders).
 *
 * Centralise les transformations pures utilisées par les chargeurs des
 * modules de l'app (simulation, recettes, clôture) afin de les réutiliser
 * et de delegate le calcul canonique de coûts au noyau `recipe-cost-engine`.
 */

import { computeEffectiveOverheadPctFromDb } from "./recipe-cost-engine.ts";

/**
 * Extrait le taux de frais généraux siggé (en %) depuis un `config_json`
 * de signature, arrondi à 2 décimales (noyau `recipe-cost-engine`).
 * Retourne `null` si aucun taux signé positif n'est présent.
 */
export function computeSigOverheadPct(
  rawSig: Record<string, unknown> | null | undefined,
): number | null {
  const sig = Number(rawSig?.overheadRatePct ?? rawSig?.overhead_rate_pct ?? 0);
  if (!Number.isFinite(sig) || sig <= 0) return null;
  return computeEffectiveOverheadPctFromDb({
    chargeBills30dDa: 0,
    monthlyRevenueDa: 0,
    sigOverheadPct: sig,
  }).effectiveOverheadPct;
}
