/**
 * Moteur pur et unifié de calcul de coût de revient des recettes (M6 — Phase 2).
 *
 * Zéro dépendance DOM, Next.js ou Supabase.
 * Réutilise strictement :
 *   - `money-dz.ts` (arithmétique exacte en centimes / roundHalfUp)
 *   - `units-dz.ts` (conversions canoniques mg/g/kg, ml/cl/L, pcs sans dérive)
 *
 * Principes :
 *   1. Prix matière canonique : CUMP des lots actifs non bloqués et non périmés
 *      (`pu > 0`), repli sur le dernier PU d'achat connu (`historique_prix` ->
 *      `articles.dernier_pu_achat`). JAMAIS `articles.pv_ht`.
 *   2. Sous-recettes récursives avec détection anti-cycle (profondeur max 10)
 *      incluant matières + main-d'œuvre directe + énergie/emballage.
 *   3. Perte cuisson (cuisson) : rendement net = rendement brut × (1 − cuisson % / 100).
 *   4. Main-d'œuvre chargée (MO chargée) : (moMin / 60) × hourlyRate × (1 + chargesPct / 100).
 *   5. Quote-part de frais généraux calculée côté serveur depuis la base
 *      (`charges_factures` + `sig_configurations` / `pricing_hub_configs`), jamais
 *      dépendante d'un pont `localStorage` en mode Supabase.
 */

import { centsToDa, daToCents, roundHalfUp } from "./money-dz.ts";
import { convertQuantity, round4 } from "./units-dz.ts";

export type CanonicalCostSource = "cump_lots" | "dernier_pu_connu" | "inconnu";

export type CanonicalUnitCostEntry = {
  unitCostDa: number;
  source: CanonicalCostSource;
  lotCount: number;
  stockTotal: number;
};

export type CanonicalLotRow = {
  article_id: string;
  qte_rest: number;
  pu: number;
  bloque?: boolean | null;
  dlc?: string | null;
};

/**
 * Construit la carte canonique des coûts unitaires par article :
 *   1. CUMP des lots éligibles (non bloqués, non périmés à `asOf`, qte > 0, pu > 0)
 *   2. Repli sur le dernier prix d'achat connu (> 0)
 *   3. Jamais `articles.pv_ht`
 */
export function computeCanonicalUnitCostMap(input: {
  lots: readonly CanonicalLotRow[];
  fallbackPuByArticle?: ReadonlyMap<string, number>;
  asOf?: string;
}): Map<string, CanonicalUnitCostEntry> {
  const weightedCentsSum = new Map<string, number>();
  const qtySum = new Map<string, number>();
  const lotCount = new Map<string, number>();
  const latestAnyLotPu = new Map<string, number>();

  for (const l of input.lots) {
    const pu = Number(l.pu ?? 0);
    const qte = Number(l.qte_rest ?? 0);
    if (!Number.isFinite(pu) || pu <= 0) continue;
    if (!latestAnyLotPu.has(l.article_id)) {
      latestAnyLotPu.set(l.article_id, pu);
    }
    const isExpired = Boolean(input.asOf && l.dlc && l.dlc < input.asOf);
    if (l.bloque || isExpired || !Number.isFinite(qte) || qte <= 0) continue;
    weightedCentsSum.set(l.article_id, (weightedCentsSum.get(l.article_id) ?? 0) + qte * daToCents(pu));
    qtySum.set(l.article_id, (qtySum.get(l.article_id) ?? 0) + qte);
    lotCount.set(l.article_id, (lotCount.get(l.article_id) ?? 0) + 1);
  }

  const out = new Map<string, CanonicalUnitCostEntry>();

  for (const [artId, totalQty] of qtySum.entries()) {
    if (totalQty > 0) {
      const avgCents = (weightedCentsSum.get(artId) ?? 0) / totalQty;
      if (Number.isFinite(avgCents) && avgCents > 0) {
        out.set(artId, {
          unitCostDa: round4(centsToDa(Math.round(avgCents))),
          source: "cump_lots",
          lotCount: lotCount.get(artId) ?? 0,
          stockTotal: round4(totalQty),
        });
      }
    }
  }

  if (input.fallbackPuByArticle) {
    for (const [artId, fbPu] of input.fallbackPuByArticle.entries()) {
      if (!out.has(artId) && Number.isFinite(fbPu) && fbPu > 0) {
        out.set(artId, {
          unitCostDa: round4(fbPu),
          source: "dernier_pu_connu",
          lotCount: 0,
          stockTotal: 0,
        });
      }
    }
  }

  for (const [artId, lotPu] of latestAnyLotPu.entries()) {
    if (!out.has(artId) && Number.isFinite(lotPu) && lotPu > 0) {
      out.set(artId, {
        unitCostDa: round4(lotPu),
        source: "dernier_pu_connu",
        lotCount: 0,
        stockTotal: 0,
      });
    }
  }

  return out;
}

/**
 * Calcule le taux effectif de frais généraux côté serveur à partir de la base :
 *   - Priorité 1 : ratio réel `charges_factures (30 j) / CA (30 j)` si les deux sont > 0
 *   - Priorité 2 : taux configuré dans `sig_configurations` (`overheadRatePct`)
 *   - Borné proprement entre 0 % et 200 % pour éviter toute distorsion aberrante.
 */
export function computeEffectiveOverheadPctFromDb(input: {
  chargeBills30dDa: number;
  monthlyRevenueDa: number;
  sigOverheadPct?: number | null;
}): { effectiveOverheadPct: number; source: "charges_factures" | "sig_config" | "aucun" } {
  const bills = Number(input.chargeBills30dDa ?? 0);
  const rev = Number(input.monthlyRevenueDa ?? 0);
  const sig = Number(input.sigOverheadPct ?? 0);

  if (Number.isFinite(bills) && bills > 0 && Number.isFinite(rev) && rev > 0) {
    const billsCents = daToCents(bills);
    const revCents = daToCents(rev);
    if (revCents > 0) {
      const ratioPct = Math.min(200, Math.max(0, roundHalfUp((billsCents / revCents) * 100)));
      if (ratioPct > 0) {
        return { effectiveOverheadPct: ratioPct, source: "charges_factures" };
      }
    }
  }

  if (Number.isFinite(sig) && sig > 0) {
    return {
      effectiveOverheadPct: Math.min(200, roundHalfUp(sig)),
      source: "sig_config",
    };
  }

  return { effectiveOverheadPct: 0, source: "aucun" };
}

export type RecipeCostLine = {
  articleId?: string | null;
  subRecipeId?: string | null;
  qty: number;
  unit: string;
  paragePct?: number;
  fallbackUnitCostDa?: number | null;
  label?: string;
};

export type RecipeCostNode = {
  id: string;
  name: string;
  rendementBrut: number;
  rendementUnite: string;
  cuissonPertePct?: number;
  moMin?: number;
  energieDa?: number;
  emballageDa?: number;
  fraisGenerauxDa?: number;
  lines: readonly RecipeCostLine[];
};

export type RecipeCostBreakdown = {
  recipeId: string;
  rendementBrut: number;
  rendementNet: number;
  matiereDa: number;
  sousRecettesDa: number;
  moDa: number;
  energieDa: number;
  emballageDa: number;
  fraisGenerauxDa: number;
  overheadShareDa: number;
  coutTotalDa: number;
  coutParUniteDa: number;
  hasCycle: boolean;
  costsComplete: boolean;
  missingCostLabels: string[];
  missingUnitLabels: string[];
};

const MAX_SUB_RECIPE_DEPTH = 10;

/**
 * Calcule récursivement le coût complet d'une recette (matières + sous-recettes
 * incluant leur MO et énergie + perte cuisson cuisson + MO chargée MO chargée + frais généraux).
 * Anti-cycle garanti par pile d'ancêtres.
 */
export function computeRecursiveRecipeCost(
  recipeId: string,
  recipesById: ReadonlyMap<string, RecipeCostNode>,
  options: {
    articleUnitsById: ReadonlyMap<string, string>;
    unitCostsByArticle: ReadonlyMap<string, CanonicalUnitCostEntry>;
    hourlyRateDa?: number;
    chargesPct?: number;
    effectiveOverheadPct?: number;
    customConversions?: readonly { uniteFrom: string; uniteTo: string; facteur: number }[];
  },
  visiting: ReadonlySet<string> = new Set(),
  depth = 0,
  // S14-F001 — mémoïzation par calcul (par requête) : le même nœud de
  // sous-recette partagé par plusieurs chemins (losange) est calculé UNE fois
  // au lieu d'être recalculé par chemin. Les résultats INCOMPLETS ou CYCLIQUES
  // ne sont jamais mémorisés : ils dépendent du chemin (visiting) et doivent
  // rester propres à chaque parcours.
  memo: Map<string, RecipeCostBreakdown> = depth === 0 ? new Map() : (undefined as unknown as Map<string, RecipeCostBreakdown>),
): RecipeCostBreakdown {
  const calcule = memo ?? new Map<string, RecipeCostBreakdown>();
  const enMemo = depth > 0 ? calcule.get(recipeId) : undefined;
  if (enMemo) return enMemo;
  const recipe = recipesById.get(recipeId);
  if (!recipe || visiting.has(recipeId) || depth > MAX_SUB_RECIPE_DEPTH) {
    return {
      recipeId,
      rendementBrut: 0,
      rendementNet: 0,
      matiereDa: 0,
      sousRecettesDa: 0,
      moDa: 0,
      energieDa: 0,
      emballageDa: 0,
      fraisGenerauxDa: 0,
      overheadShareDa: 0,
      coutTotalDa: 0,
      coutParUniteDa: 0,
      hasCycle: Boolean(recipe && visiting.has(recipeId)),
      costsComplete: false,
      missingCostLabels: recipe ? [] : [recipeId],
      missingUnitLabels: [],
    };
  }

  const nextVisiting = new Set(visiting);
  nextVisiting.add(recipeId);

  const rendementBrut = Math.max(0.0001, Number(recipe.rendementBrut) || 1);
  const cuissonPct = Math.min(99.9, Math.max(0, Number(recipe.cuissonPertePct ?? 0) || 0));
  const rendementNet = round4(rendementBrut * (1 - cuissonPct / 100));

  let matiereCents = 0;
  let sousRecettesCents = 0;
  let hasCycle = false;
  let costsComplete = recipe.lines.length > 0;
  const missingCostLabels: string[] = [];
  const missingUnitLabels: string[] = [];

  for (const line of recipe.lines) {
    const rawQty = Number(line.qty);
    const paragePct = Math.max(0, Number(line.paragePct ?? 0) || 0);
    if (!Number.isFinite(rawQty) || rawQty <= 0) {
      costsComplete = false;
      continue;
    }
    const qtyWithParage = rawQty * (1 + paragePct / 100);

    if (line.subRecipeId) {
      const sub = recipesById.get(line.subRecipeId);
      if (!sub || nextVisiting.has(line.subRecipeId)) {
        hasCycle ||= Boolean(sub && nextVisiting.has(line.subRecipeId));
        costsComplete = false;
        missingCostLabels.push(line.label ?? line.subRecipeId);
        continue;
      }
      const convertedQty = convertQuantity(
        qtyWithParage,
        line.unit,
        sub.rendementUnite,
        options.customConversions,
      );
      if (convertedQty === null) {
        costsComplete = false;
        missingUnitLabels.push(`${line.label ?? sub.name} (${line.unit} → ${sub.rendementUnite})`);
        continue;
      }
      // On n'applique la quote-part de frais généraux globaux qu'à la racine (depth === 0)
      // pour éviter tout double comptage dans les sous-recettes imbriquées.
      const subBreakdown = computeRecursiveRecipeCost(
        sub.id,
        recipesById,
        { ...options, effectiveOverheadPct: 0 },
        nextVisiting,
        depth + 1,
        calcule,
      );
      hasCycle ||= subBreakdown.hasCycle;
      costsComplete &&= subBreakdown.costsComplete;
      missingCostLabels.push(...subBreakdown.missingCostLabels);
      missingUnitLabels.push(...subBreakdown.missingUnitLabels);
      // Résultat complet et sans cycle : indépendant du chemin, mémorisable.
      if (subBreakdown.costsComplete && !subBreakdown.hasCycle) calcule.set(sub.id, subBreakdown);

      const ratio = convertedQty / Math.max(0.0001, subBreakdown.rendementNet);
      const subCostDa = subBreakdown.coutTotalDa * ratio;
      sousRecettesCents += daToCents(subCostDa);
    } else if (line.articleId) {
      const targetUnit = options.articleUnitsById.get(line.articleId) ?? line.unit;
      const convertedQty = convertQuantity(
        qtyWithParage,
        line.unit,
        targetUnit,
        options.customConversions,
      );
      if (convertedQty === null) {
        costsComplete = false;
        missingUnitLabels.push(`${line.label ?? line.articleId} (${line.unit} → ${targetUnit})`);
        continue;
      }
      const canonical = options.unitCostsByArticle.get(line.articleId);
      const pu =
        canonical && canonical.unitCostDa > 0
          ? canonical.unitCostDa
          : Number.isFinite(line.fallbackUnitCostDa) && (line.fallbackUnitCostDa ?? 0) > 0
            ? Number(line.fallbackUnitCostDa)
            : 0;
      if (!(pu > 0)) {
        costsComplete = false;
        missingCostLabels.push(line.label ?? line.articleId);
        continue;
      }
      matiereCents += daToCents(convertedQty * pu);
    } else {
      const pu = Number.isFinite(line.fallbackUnitCostDa) && (line.fallbackUnitCostDa ?? 0) > 0
        ? Number(line.fallbackUnitCostDa)
        : 0;
      if (!(pu > 0)) {
        costsComplete = false;
        missingCostLabels.push(line.label ?? "ingrédient");
        continue;
      }
      matiereCents += daToCents(qtyWithParage * pu);
    }
  }

  const hourlyRateDa = Math.max(0, Number(options.hourlyRateDa ?? 0) || 0);
  const chargesPct = Math.max(0, Number(options.chargesPct ?? 0) || 0);
  const moMin = Math.max(0, Number(recipe.moMin ?? 0) || 0);
  const moCents = daToCents((moMin / 60) * hourlyRateDa * (1 + chargesPct / 100));
  const energieCents = daToCents(Math.max(0, Number(recipe.energieDa ?? 0) || 0));
  const emballageCents = daToCents(Math.max(0, Number(recipe.emballageDa ?? 0) || 0));
  const fraisGenerauxCents = daToCents(Math.max(0, Number(recipe.fraisGenerauxDa ?? 0) || 0));

  const baseTotalCents =
    matiereCents + sousRecettesCents + moCents + energieCents + emballageCents + fraisGenerauxCents;

  const overheadPct = depth === 0 ? Math.max(0, Number(options.effectiveOverheadPct ?? 0) || 0) : 0;
  const overheadShareCents = overheadPct > 0 ? Math.round((baseTotalCents * overheadPct) / 100) : 0;

  const totalCents = baseTotalCents + overheadShareCents;
  const coutTotalDa = centsToDa(totalCents);
  const coutParUniteDa = round4(coutTotalDa / Math.max(0.0001, rendementNet));

  return {
    recipeId: recipe.id,
    rendementBrut,
    rendementNet,
    matiereDa: centsToDa(matiereCents),
    sousRecettesDa: centsToDa(sousRecettesCents),
    moDa: centsToDa(moCents),
    energieDa: centsToDa(energieCents),
    emballageDa: centsToDa(emballageCents),
    fraisGenerauxDa: centsToDa(fraisGenerauxCents),
    overheadShareDa: centsToDa(overheadShareCents),
    coutTotalDa,
    coutParUniteDa,
    hasCycle,
    costsComplete: costsComplete && !hasCycle,
    missingCostLabels,
    missingUnitLabels,
  };
}
