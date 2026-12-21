/**
 * Sentinelle Marge (F1 — Phase 5 M16).
 *
 * Analyse déterministe et zéro hallucination :
 *   - Utilise strictement l'arithmétique en centimes (`money-dz.ts`).
 *   - Ne devine JAMAIS un coût manquant (`0 DA` ou recette absente → `confidence: 'missing_data'`,
 *     jamais de marge fictive à 100 % ni de repli `prix * 0.42`).
 *   - Intègre les frais divers configurables (`diversPct`, défaut 2 %) et détecte
 *     les dérives prix matière (`±5 %` / `±10 %`).
 *   - Arrondit les prix conseillés aux paliers algériens propres (`10 DA` ou `50 DA`).
 *   - Propose 3 leviers concrets et compréhensibles pour le patron.
 */

import { centsToDa, daToCents, roundHalfUp } from "../money-dz.ts";
import type { FlowConfidenceLevel } from "./types.ts";

export interface MarginSentinelProductInput {
  articleId: string;
  name: string;
  sellingPriceDa: number;
  /** Coût unitaire réel issu de `recipe-cost-engine` ou CUMP lots (`null` / `0` = inconnu). */
  unitCostDa: number | null | undefined;
  /** Coût précédent connu (si suivi historique disponible) pour détecter les hausses `±5 % / ±10 %`. */
  previousUnitCostDa?: number | null;
  /** Indique si une fiche recette ou un prix d'achat est bien relié. */
  hasRecipeOrPurchaseCost?: boolean;
  /** Volume mensuel estimé (à partir des ventes réelles 7 j × 30/7). */
  estimatedMonthlyUnits?: number;
}

export interface MarginSentinelActionOption {
  id: "price_adjust" | "recipe_review" | "pack_rebalance";
  label: string;
  detail: string;
  targetPriceDa?: number;
}

export interface MarginSentinelEvaluation {
  articleId: string;
  name: string;
  sellingPriceDa: number;
  unitCostDa: number;
  effectiveUnitCostDa: number;
  diversPct: number;
  marginPct: number | null;
  costDriftPct: number | null;
  driftSeverity: "aucune" | "attention" | "alerte";
  recommendedPriceDa: number;
  roundingStepDa: 10 | 50;
  estimatedMonthlyGainDa: number;
  confidence: FlowConfidenceLevel;
  proofLine: string;
  options: MarginSentinelActionOption[];
}

/**
 * Arrondi aux paliers monétaires algériens naturels :
 *   - `< 500 DA` → multiple de 10 DA supérieur
 *   - `>= 500 DA` → multiple de 50 DA supérieur
 */
export function roundToAlgerianTierDa(valueDa: number, stepOverride?: 10 | 50): number {
  const clean = Math.max(0, Number.isFinite(valueDa) ? valueDa : 0);
  if (clean <= 0) return 0;
  const step = stepOverride ?? (clean >= 500 ? 50 : 10);
  return Math.ceil(clean / step) * step;
}

/**
 * Évalue la rentabilité réelle de chaque produit fini sans jamais inventer de coût manquant.
 */
export function evaluateMarginSentinel(params: {
  products: readonly MarginSentinelProductInput[];
  targetMinMarginPct?: number;
  diversPct?: number;
  warningDriftPct?: number;
  criticalDriftPct?: number;
}): {
  alerts: MarginSentinelEvaluation[];
  missingDataItems: MarginSentinelEvaluation[];
  healthyCount: number;
} {
  const targetMinMarginPct = Math.max(10, Math.min(80, params.targetMinMarginPct ?? 45));
  const diversPct = Math.max(0, Math.min(20, params.diversPct ?? 2));
  const warningDriftPct = Math.max(1, params.warningDriftPct ?? 5);
  const criticalDriftPct = Math.max(warningDriftPct, params.criticalDriftPct ?? 10);

  const alerts: MarginSentinelEvaluation[] = [];
  const missingDataItems: MarginSentinelEvaluation[] = [];
  let healthyCount = 0;

  for (const p of params.products) {
    const priceCents = Math.max(0, daToCents(p.sellingPriceDa || 0));
    const sellingPriceDa = centsToDa(priceCents);
    const rawCost = p.unitCostDa != null && Number.isFinite(p.unitCostDa) ? p.unitCostDa : 0;
    const costMissing =
      p.hasRecipeOrPurchaseCost === false || rawCost <= 0 || priceCents <= 0;

    if (costMissing) {
      missingDataItems.push({
        articleId: p.articleId,
        name: p.name,
        sellingPriceDa,
        unitCostDa: 0,
        effectiveUnitCostDa: 0,
        diversPct,
        marginPct: null,
        costDriftPct: null,
        driftSeverity: "aucune",
        recommendedPriceDa: sellingPriceDa,
        roundingStepDa: sellingPriceDa >= 500 ? 50 : 10,
        estimatedMonthlyGainDa: 0,
        confidence: "missing_data",
        proofLine: "Prix de vente ou coût manquant : marge non calculée pour éviter toute erreur.",
        options: [
          {
            id: "recipe_review",
            label: "Compléter la fiche recette",
            detail: "Renseignez les ingrédients et le coût d’achat réel avant d’ajuster le prix.",
          },
        ],
      });
      continue;
    }

    const baseCostCents = Math.max(0, daToCents(rawCost));
    const effectiveCostCents = Math.round(baseCostCents * (1 + diversPct / 100));
    const effectiveUnitCostDa = centsToDa(effectiveCostCents);

    const prevCostCents =
      p.previousUnitCostDa != null && Number.isFinite(p.previousUnitCostDa) && p.previousUnitCostDa > 0
        ? daToCents(p.previousUnitCostDa)
        : 0;
    const costDriftPct =
      prevCostCents > 0
        ? roundHalfUp(((baseCostCents - prevCostCents) / prevCostCents) * 100)
        : null;
    const driftSeverity: MarginSentinelEvaluation["driftSeverity"] =
      costDriftPct !== null && costDriftPct >= criticalDriftPct
        ? "alerte"
        : costDriftPct !== null && costDriftPct >= warningDriftPct
          ? "attention"
          : "aucune";

    const marginPct =
      priceCents > 0
        ? roundHalfUp(((priceCents - effectiveCostCents) / priceCents) * 100)
        : 0;

    const belowMarginFloor = priceCents > 0 && marginPct < targetMinMarginPct;
    const hasSignificantDrift = driftSeverity !== "aucune";

    if (!belowMarginFloor && !hasSignificantDrift) {
      healthyCount += 1;
      continue;
    }

    const denom = Math.max(0.15, 1 - targetMinMarginPct / 100);
    const rawTargetDa = centsToDa(effectiveCostCents) / denom;
    // Palier algérien : 10 DA pour les gâteaux individuels (< 500 DA), 50 DA pour pièces/entremets
    const roundingStepDa: 10 | 50 = Math.max(sellingPriceDa, rawTargetDa) >= 500 ? 50 : 10;
    const computedTier = roundToAlgerianTierDa(rawTargetDa, roundingStepDa);
    const recommendedPriceDa = belowMarginFloor
      ? Math.max(roundToAlgerianTierDa(sellingPriceDa + roundingStepDa, roundingStepDa), computedTier)
      : Math.max(sellingPriceDa, computedTier);

    const monthlyUnits = Math.max(0, Math.round(p.estimatedMonthlyUnits ?? 0));
    const unitDeltaCents = Math.max(0, daToCents(recommendedPriceDa) - priceCents);
    const estimatedMonthlyGainDa = Math.round(centsToDa(unitDeltaCents * monthlyUnits));

    const driftNote =
      costDriftPct !== null && costDriftPct > 0
        ? ` · Coût matière +${costDriftPct.toFixed(1)} %`
        : "";
    const proofLine = `Coût complet ${Math.round(effectiveUnitCostDa)} DA (dont +${diversPct} % frais divers) vs prix ${Math.round(sellingPriceDa)} DA → marge ${marginPct.toFixed(1)} %${driftNote}.`;

    const options: MarginSentinelActionOption[] = [
      {
        id: "price_adjust",
        label: `Passer à ${recommendedPriceDa} DA`,
        detail: `Palier ${roundingStepDa} DA · restaure la marge cible (${targetMinMarginPct} %)`,
        targetPriceDa: recommendedPriceDa,
      },
      {
        id: "recipe_review",
        label: "Revoir le grammage / fournisseur",
        detail: "Vérifiez le prix d’achat du beurre, chocolat ou amandes sur la fiche recette.",
      },
      {
        id: "pack_rebalance",
        label: "Vendre en boîte / assortiment",
        detail: "Compensez la marge serrée en associant cette pièce avec un produit plus rentable.",
      },
    ];

    alerts.push({
      articleId: p.articleId,
      name: p.name,
      sellingPriceDa,
      unitCostDa: centsToDa(baseCostCents),
      effectiveUnitCostDa,
      diversPct,
      marginPct,
      costDriftPct,
      driftSeverity,
      recommendedPriceDa,
      roundingStepDa,
      estimatedMonthlyGainDa,
      confidence: "reliable",
      proofLine,
      options,
    });
  }

  alerts.sort(
    (a, b) =>
      (a.driftSeverity === "alerte" ? 0 : a.driftSeverity === "attention" ? 1 : 2) -
        (b.driftSeverity === "alerte" ? 0 : b.driftSeverity === "attention" ? 1 : 2) ||
      (a.marginPct ?? 999) - (b.marginPct ?? 999) ||
      b.estimatedMonthlyGainDa - a.estimatedMonthlyGainDa,
  );

  return { alerts, missingDataItems, healthyCount };
}
