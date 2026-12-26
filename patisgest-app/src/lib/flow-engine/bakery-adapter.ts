import type { DailyProductionSummary } from "../daily-production";
import type { DashboardSale } from "../dashboard-insights";
import type {
  MultiShopClosing,
  MultiShopSale,
} from "../multi-boutique-analytics";
import { fefo, recipeCost, type State } from "../patisgest-store";
import type { TomorrowLabPlan } from "../tomorrow-lab";
import {
  plusJours,
  type StockArticle,
  type StockLot,
  type WorkspaceSite,
} from "../workspace-data";
import type { BoutiqueVelocityInput } from "./cash-and-network";
import {
  computeSmartDemandForecast,
  type DemandSaleRecord,
} from "./demand-forecast";
import { inferAlgerianWholesalePack } from "./runway-f2";
import {
  DEFAULT_FLOW_STRATEGY_CONFIG,
  type FlowStrategyConfig,
} from "./strategy-config";
import type {
  FlowOptimizationInput,
  FlowProductCandidate,
  FlowResource,
  ShowcaseRescueProductInput,
  StockRunwayIngredientInput,
} from "./types";
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
export function buildFlowOptimizationInputFromDemo(p: {
  state: State;
  targetDate: string;
  ovenTrayCapacity?: number;
  labMinuteCapacity?: number;
  resourceOverrides?: Readonly<Record<string, number>>;
  strategyConfig?: FlowStrategyConfig;
  closings?: readonly MultiShopClosing[];
}): FlowOptimizationInput {
  const s = p.state,
    cfg = p.strategyConfig ?? DEFAULT_FLOW_STRATEGY_CONFIG,
    ingredients = s.articles.filter((a) => a.niveau !== "produit"),
    resources: FlowResource[] = ingredients.map((a) => {
      const lots = fefo(s.lots, a.id, "Labo", p.targetDate),
        pack = inferAlgerianWholesalePack(a.nom, a.unite);
      return {
        id: a.id,
        name: a.nom,
        unit: a.unite,
        kind: "ingredient",
        available:
          p.resourceOverrides?.[a.id] ?? lots.reduce((n, l) => n + l.qte, 0),
        unitCostDa: lots.find((l) => l.pu > 0)?.pu ?? 0,
        packSize: pack.packSize,
        packLabel: pack.packLabel,
      };
    });
  const sales: DemandSaleRecord[] = [];
  for (const x of s.sales) {
    const lines = x.lines?.length
      ? x.lines
      : [{ articleId: x.articleId, qty: x.qty }];
    for (const l of lines)
      if (l.qty > 0)
        sales.push({ date: x.date, articleId: l.articleId, qty: l.qty });
  }
  const recipeIds = s.recipes.map((r) => r.productId),
    closingByDate = new Map<string, Map<string, number>>();
  for (const c of s.closings ?? []) {
    if (c.date >= p.targetDate) continue;
    const by = closingByDate.get(c.date) ?? new Map<string, number>();
    for (const l of c.lines ?? [])
      by.set(
        l.articleId,
        (by.get(l.articleId) ?? 0) +
          Math.max(0, l.jete) +
          Math.max(0, l.reporte),
      );
    closingByDate.set(c.date, by);
  }
  for (const c of p.closings ?? []) {
    if (c.date >= p.targetDate) continue;
    const by = closingByDate.get(c.date) ?? new Map<string, number>();
    for (const l of c.lignes ?? [])
      if (l.articleId)
        by.set(
          l.articleId,
          (by.get(l.articleId) ?? 0) +
            Math.max(0, l.jete ?? 0) +
            Math.max(0, l.reporte ?? 0),
        );
    closingByDate.set(c.date, by);
  }
  const closingDates = [...closingByDate.keys()].sort((a, b) =>
      b.localeCompare(a),
    ),
    unsoldDays: Record<string, number> = {};
  for (const id of recipeIds) {
    let count = 0;
    for (const day of closingDates) {
      if ((closingByDate.get(day)?.get(id) ?? 0) > 0) count++;
      else break;
    }
    unsoldDays[id] = count;
  }
  const forecast = computeSmartDemandForecast({
    targetDate: p.targetDate,
    productIds: recipeIds,
    sales,
    fallbackDailyByProductId: Object.fromEntries(
      s.articles
        .filter((a) => a.niveau === "produit")
        .map((a) => [a.id, a.seuil > 0 ? a.seuil * 1.5 : 24]),
    ),
    consecutiveUnsoldDaysByProductId: unsoldDays,
    calendarMode: cfg.calendarMode,
    enableAutoTrimFeedback: cfg.enableAutoTrimFeedback,
  });
  const products: FlowProductCandidate[] = s.recipes.flatMap((r) => {
    const a = s.articles.find(
        (x) => x.id === r.productId && x.niveau === "produit",
      ),
      v = r.versions.at(-1);
    if (!a || !v || !v.baseYield) return [];
    let cost = 0;
    try {
      cost = recipeCost(s, r.id).perUnit;
    } catch {
      return [];
    }
    const yieldN = Math.max(1, v.baseYield),
      price = a.prix * (1 + a.tva / 100),
      margin = Number.isFinite(cost) && cost > 0 ? yieldN * (price - cost) : 0,
      target = Math.max(
        1,
        Math.ceil(
          (forecast.byProductId[a.id]?.forecastUnits ?? yieldN * 2) / yieldN,
        ),
      ),
      existing = Math.floor(
        fefo(s.lots, a.id, "Boutique", p.targetDate).reduce(
          (n, l) => n + l.qte,
          0,
        ) / yieldN,
      );
    return [
      {
        id: a.id,
        code: a.code,
        name: a.nom,
        unit: a.unite,
        batchYield: yieldN,
        sellingPriceDa: r2(price),
        unitCostDa: r2(cost),
        marginPerBatchDa: r2(margin),
        firmOrderBatches: 0,
        showcaseTargetBatches: target,
        existingShowcaseBatches: existing,
        ovenTraysPerBatch: 1,
        labMinutesPerBatch: Math.max(10, v.labourMinutes || 25),
        consumptions: v.ingredients.map((i) => ({
          resourceId: i.articleId,
          qtyPerBatch: i.qty * (1 + Math.max(0, i.parage || 0) / 100),
        })),
        recipeId: r.id,
        autoTrimPct: forecast.byProductId[a.id]?.autoTrimPct ?? 0,
        demandExplanation: forecast.byProductId[a.id]?.explanation,
      },
    ];
  });
  const sum = products.reduce((n, x) => n + x.showcaseTargetBatches, 0);
  return {
    targetDate: p.targetDate,
    resources,
    products,
    ovenTrayCapacity:
      p.ovenTrayCapacity ??
      Math.max(8, Math.min(24, Math.max(12, Math.round(sum * 0.78)))),
    labMinuteCapacity:
      p.labMinuteCapacity ?? Math.max(180, s.dailyCapacity || 480),
    strategyPreset: cfg.preset,
    minVarietyFloor: cfg.minVarietyFloor,
    maxBatchesPerProduct: cfg.maxBatchesPerProduct,
  };
}
export function buildFlowOptimizationInputFromTomorrowPlan(p: {
  plan: TomorrowLabPlan;
  pricesByArticleId?: Readonly<Record<string, number>>;
  unitCostsByArticleId?: Readonly<Record<string, number | null>>;
  ovenTrayCapacity?: number;
  labMinuteCapacity?: number;
  resourceOverrides?: Readonly<Record<string, number>>;
  strategyConfig?: FlowStrategyConfig;
}): FlowOptimizationInput {
  const cfg = p.strategyConfig ?? DEFAULT_FLOW_STRATEGY_CONFIG,
    resources: FlowResource[] = p.plan.matieres.map((m) => ({
      id: m.articleId,
      name: m.nom,
      unit: m.unite,
      kind: "ingredient",
      available: p.resourceOverrides?.[m.articleId] ?? m.disponibleLabo,
      ...(() => {
        const pack = inferAlgerianWholesalePack(m.nom, m.unite);
        return { packSize: pack.packSize, packLabel: pack.packLabel };
      })(),
    })),
    products: FlowProductCandidate[] = p.plan.lignes
      .filter((l) => l.recipe)
      .map((l) => {
        const price = p.pricesByArticleId?.[l.articleId] ?? 0,
          cost = p.unitCostsByArticleId?.[l.articleId] ?? 0,
          yieldN = l.unite.toLowerCase() === "kg" ? 1 : 12,
          batch = Math.max(1, Math.ceil(l.aPreparer / yieldN));
        return {
          id: l.articleId,
          code: l.code,
          name: l.nom,
          unit: l.unite,
          batchYield: yieldN,
          sellingPriceDa: price,
          unitCostDa: Number.isFinite(cost) && cost > 0 ? cost : 0,
          marginPerBatchDa: Number.isFinite(cost) && cost > 0 ? yieldN * (price - cost) : 0,
          firmOrderBatches: l.commandesConfirmees
            ? Math.ceil(l.commandesConfirmees / yieldN)
            : 0,
          showcaseTargetBatches: Math.max(
            0,
            Math.ceil(l.besoinVitrine / yieldN),
          ),
          existingShowcaseBatches: Math.floor(
            (l.stockBoutiqueUtilisable + l.stockLaboUtilisable) / yieldN,
          ),
          ovenTraysPerBatch: 1,
          labMinutesPerBatch: Math.max(
            10,
            Math.round(l.recipe?.dureeEstimeeMin ?? 25),
          ),
          consumptions: p.plan.matieres
            .filter((m) => m.produitsConcernes.includes(l.nom))
            .map((m) => ({
              resourceId: m.articleId,
              qtyPerBatch:
                m.besoin / Math.max(1, m.produitsConcernes.length * batch),
            })),
          recipeId: l.recipe!.recipeId,
        };
      });
  return {
    targetDate: p.plan.targetDate,
    resources,
    products,
    ovenTrayCapacity: p.ovenTrayCapacity ?? 16,
    labMinuteCapacity: p.labMinuteCapacity ?? 480,
    strategyPreset: cfg.preset,
    minVarietyFloor: cfg.minVarietyFloor,
    maxBatchesPerProduct: cfg.maxBatchesPerProduct,
  };
}
export function buildStockRunwayInputsFromWorkspace(p: {
  today: string;
  horizonDays?: number;
  articles: readonly (StockArticle & {
    prixTTC?: number;
    origine?: "recette" | "revente";
  })[];
  lots: readonly StockLot[];
  sales: readonly DashboardSale[];
  demoState?: State | null;
}): StockRunwayIngredientInput[] {
  return p.articles
    .filter((a) => a.niveau !== "produit")
    .map((a) => {
      const eligible = p.lots.filter(
          (l) =>
            l.articleId === a.id && !l.bloque && (!l.dlc || l.dlc >= p.today),
        ),
        qty = eligible.reduce((s, l) => s + l.qte, 0),
        unitCost =
          p.demoState?.lots.filter((l) => l.articleId === a.id).at(-1)?.pu ?? 0;
      return {
        articleId: a.id,
        code: a.code,
        name: a.nom,
        unit: a.unite,
        usableStock: qty,
        safetyStock: a.seuil,
        confirmedOrdersNeed: 0,
        avgDailyShowcaseBurn: (() => {
          const cutoff = plusJours(p.today, -30);
          const soldPerDay = p.sales
            .filter((sale) => sale.date.slice(0, 10) >= cutoff && sale.date.slice(0, 10) <= p.today)
            .flatMap((sale) => sale.lignes)
            .filter((line) => line.articleId === a.id)
            .reduce((sum, line) => sum + Math.max(0, line.qty), 0) / 30;
          if (soldPerDay > 0) return soldPerDay;
          // La consommation synthétique est réservée aux données de démonstration et étiquetée.
          return p.demoState ? a.seuil * 0.2 : 0;
        })(),
        confidence: p.sales.some((sale) => sale.date.slice(0, 10) >= plusJours(p.today, -30) && sale.lignes.some((line) => line.articleId === a.id)) ? "reliable" : p.demoState ? "cold_start" : "missing_data",
        burnSource: p.sales.some((sale) => sale.date.slice(0, 10) >= plusJours(p.today, -30) && sale.lignes.some((line) => line.articleId === a.id)) ? "mouvements_30j" : p.demoState ? "recettes_demo" : "missing_data",
        leadTimeDays: 2,
        unitCostDa: unitCost,
      };
    });
}
export function buildShowcaseRescueInputsFromWorkspace(p: {
  today: string;
  articles: readonly (StockArticle & {
    prixTTC?: number;
    origine?: "recette" | "revente";
  })[];
  lots: readonly StockLot[];
  sales: readonly DashboardSale[];
  unitCostsByArticleId: Readonly<Record<string, number | null>>;
  dailyProduction?: DailyProductionSummary | null;
  closings?: readonly MultiShopClosing[];
}): ShowcaseRescueProductInput[] {
  // Jours consécutifs d'invendus récents par article, dérivés des clôtures
  // réelles (même logique que buildFlowOptimizationInputFromTomorrowPlan).
  // Ne pas hardcoder 0 : F3 s'en sert pour le classement de sauvetage et
  // l'auto-trim du lendemain (trim = 20 % si ≥ 4 jours, 15 % si ≥ 3).
  const productIds = p.articles
    .filter((a) => a.niveau === "produit")
    .map((a) => a.id);
  const closingByDate = new Map<string, Map<string, number>>();
  for (const c of p.closings ?? []) {
    if (c.date >= p.today) continue;
    const by = closingByDate.get(c.date) ?? new Map<string, number>();
    for (const l of c.lignes ?? [])
      if (l.articleId)
        by.set(
          l.articleId,
          (by.get(l.articleId) ?? 0) +
            Math.max(0, l.jete ?? 0) +
            Math.max(0, l.reporte ?? 0),
        );
    closingByDate.set(c.date, by);
  }
  const closingDates = [...closingByDate.keys()].sort((a, b) =>
    b.localeCompare(a),
  );
  const unsoldDaysByArticleId: Record<string, number> = {};
  const unsoldQtyByArticleId: Record<string, number> = {};
  for (const id of productIds) {
    let count = 0;
    let qty = 0;
    for (const day of closingDates) {
      const dayQty = closingByDate.get(day)?.get(id) ?? 0;
      if (dayQty > 0) {
        count++;
        qty += dayQty;
      } else break;
    }
    unsoldDaysByArticleId[id] = count;
    unsoldQtyByArticleId[id] = count > 0 ? Math.round(qty / count) : 0;
  }
  return p.articles
    .filter((a) => a.niveau === "produit")
    .map((a) => {
      const sold = p.sales
          .filter((s) => s.date.slice(0, 10) === p.today)
          .flatMap((s) => s.lignes)
          .filter((l) => l.articleId === a.id)
          .reduce((n, l) => n + l.qty, 0),
        row = p.dailyProduction?.rows.find((r) => r.articleId === a.id),
        remaining =
          row?.keptRemaining ??
          p.lots
            .filter((l) => l.articleId === a.id && !l.bloque)
            .reduce((n, l) => n + l.qte, 0),
        price = a.prixTTC ?? 0,
        cost = p.unitCostsByArticleId[a.id] ?? 0;
      return {
        articleId: a.id,
        name: a.nom,
        unit: a.unite,
        producedToday: row?.producedToday ?? sold + remaining,
        soldToday: row?.soldToday ?? sold,
        remainingToday: remaining,
        sellingPriceDa: price,
        unitCostDa: cost ?? 0,
        avgDailySales:
          p.sales
            .flatMap((s) => s.lignes)
            .filter((l) => l.articleId === a.id)
            .reduce((n, l) => n + l.qty, 0) / 7,
        consecutiveUnsoldDays: unsoldDaysByArticleId[a.id] ?? 0,
        avgRecentUnsoldQty: unsoldQtyByArticleId[a.id] ?? 0,
      };
    });
}
export function buildMultiBoutiqueVelocityInputs(p: {
  today: string;
  sites: readonly WorkspaceSite[];
  multiShopSales: readonly MultiShopSale[];
  lots: readonly StockLot[];
}): BoutiqueVelocityInput[] {
  return p.sites
    .filter((s) => s.type === "boutique")
    .map((site) => {
      const sales = p.multiShopSales.filter(
          (x) =>
            x.siteId === site.id &&
            x.date >= plusJours(p.today, -6) &&
            x.date <= p.today,
        ),
        velocity: Record<string, number> = {};
      for (const s of sales)
        for (const l of s.lignes)
          velocity[l.articleId] = (velocity[l.articleId] ?? 0) + l.qty / 7;
      const stock: Record<string, number> = {};
      for (const l of p.lots)
        if (l.siteId === site.id && !l.bloque)
          stock[l.articleId] = (stock[l.articleId] ?? 0) + l.qte;
      return {
        siteId: site.id,
        siteLabel: site.label,
        avgDailySalesByProductId: velocity,
        shelfStockByProductId: stock,
      };
    });
}

/** Complète le radar avec le stock et les commandes ouverts vérifiés par la base. */
export function applyCloudStockContext(
  inputs: readonly StockRunwayIngredientInput[],
  snapshot: Record<string, unknown>,
): StockRunwayIngredientInput[] {
  if (!Array.isArray(snapshot.ingredients)) return [];
  const rows = new Map<string, { stock: number; order: number; cost: number }>();
  for (const value of snapshot.ingredients) {
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    const item = value as Record<string, unknown>;
    if (typeof item.article_id !== "string") continue;
    const raw = [item.usable_stock, item.on_order_qty, item.unit_cost_da];
    if (raw.some((n) => n == null || !Number.isFinite(Number(n)) || Number(n) < 0)) continue;
    rows.set(item.article_id, { stock: Number(raw[0]), order: Number(raw[1]), cost: Number(raw[2]) });
  }
  return inputs.flatMap((input) => {
    const row = rows.get(input.articleId);
    return row ? [{ ...input, usableStock: row.stock, onOrderQty: row.order, unitCostDa: row.cost }] : [];
  });
}
