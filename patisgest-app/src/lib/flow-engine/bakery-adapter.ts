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
function finiteNonNegative(value: unknown): number | null {
  if (typeof value === "number")
    return Number.isFinite(value) && value >= 0 ? value : null;
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value);
    return Number.isFinite(n) && n >= 0 ? n : null;
  }
  return null;
}

function snapshotIngredientRows(
  snapshot: Record<string, unknown> | null | undefined,
): Map<string, Record<string, unknown>> {
  const rows = new Map<string, Record<string, unknown>>();
  const raw = snapshot?.ingredients;
  if (!Array.isArray(raw)) return rows;
  for (const value of raw) {
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    const item = value as Record<string, unknown>;
    const id =
      typeof item.article_id === "string"
        ? item.article_id
        : typeof item.articleId === "string"
          ? item.articleId
          : null;
    if (id) rows.set(id, item);
  }
  return rows;
}

function firmOrderDemandByArticle(
  snapshot: Record<string, unknown> | null | undefined,
): Map<string, number> {
  const demand = new Map<string, number>();
  const firm = snapshot?.firm_orders;
  const orders =
    firm && typeof firm === "object"
      ? (firm as Record<string, unknown>).productions
      : null;
  if (!Array.isArray(orders)) return demand;
  for (const value of orders) {
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    const order = value as Record<string, unknown>;
    const needs = order.besoins ?? order.besoin;
    if (!Array.isArray(needs)) continue;
    for (const needValue of needs) {
      if (!needValue || typeof needValue !== "object" || Array.isArray(needValue))
        continue;
      const need = needValue as Record<string, unknown>;
      const id =
        typeof need.article_id === "string"
          ? need.article_id
          : typeof need.articleId === "string"
            ? need.articleId
            : typeof need.id === "string"
              ? need.id
              : null;
      const qty =
        finiteNonNegative(need.qte ?? need.qty ?? need.quantity) ?? 0;
      if (id && qty > 0)
        demand.set(id, (demand.get(id) ?? 0) + qty);
    }
  }
  return demand;
}

function closingLeftoverByArticle(
  closings: readonly MultiShopClosing[] | undefined,
  today: string,
): Map<string, Map<string, number>> {
  const byDate = new Map<string, Map<string, number>>();
  for (const closing of closings ?? []) {
    if (!closing || typeof closing.date !== "string") continue;
    const day = closing.date.slice(0, 10);
    if (day > today) continue;
    const byArticle = byDate.get(day) ?? new Map<string, number>();
    for (const line of closing.lignes ?? []) {
      if (!line?.articleId) continue;
      const leftover =
        Math.max(0, Number(line.jete ?? 0)) +
        Math.max(0, Number(line.reporte ?? 0));
      if (Number.isFinite(leftover) && leftover > 0)
        byArticle.set(line.articleId, (byArticle.get(line.articleId) ?? 0) + leftover);
    }
    byDate.set(day, byArticle);
  }
  return byDate;
}

function consecutiveUnsoldStats(
  closings: readonly MultiShopClosing[] | undefined,
  today: string,
  articleId: string,
): { days: number; avg: number } {
  const byDate = closingLeftoverByArticle(closings, today);
  const dates = [...byDate.keys()]
    .filter((day) => day <= today)
    .sort((a, b) => b.localeCompare(a));
  const start = dates[0];
  if (!start) return { days: 0, avg: 0 };
  let cursor = start,
    total = 0,
    days = 0;
  while (days < 3660) {
    const leftover = byDate.get(cursor)?.get(articleId) ?? 0;
    if (!(leftover > 0)) break;
    total += leftover;
    days++;
    const previous = plusJours(cursor, -1);
    if (previous >= cursor) break;
    cursor = previous;
  }
  return {
    days,
    avg: days ? Math.round((total / days) * 100) / 100 : 0,
  };
}

export interface FlowOptimizerWorkspaceBuild {
  input: FlowOptimizationInput | null;
  missing: string[];
  warnings: string[];
}

export function buildFlowOptimizationInputFromWorkspace(p: {
  today: string;
  articles: readonly (StockArticle & { prixTTC?: number })[];
  lots: readonly StockLot[];
  sales: readonly DashboardSale[];
  unitCostsByArticleId: Readonly<Record<string, number | null>>;
  snapshot: Record<string, unknown> | null;
  ovenTrayCapacity?: number;
  labMinuteCapacity?: number;
  strategyConfig?: FlowStrategyConfig;
}): FlowOptimizerWorkspaceBuild {
  const cfg = p.strategyConfig ?? DEFAULT_FLOW_STRATEGY_CONFIG;
  const snapshot = p.snapshot;
  const snapshotIngredients =
    snapshot && Array.isArray(snapshot.ingredients) ? snapshot.ingredients : [];
  const snapshotShowcase =
    snapshot && Array.isArray(snapshot.showcase_remaining)
      ? snapshot.showcase_remaining
      : [];
  const avgSales = new Map<string, number>();
  const cutoff = plusJours(p.today, -6);
  for (const sale of p.sales) {
    const day = sale.date.slice(0, 10);
    if (day < cutoff || day > p.today) continue;
    for (const line of sale.lignes) {
      if (!line.articleId || !(line.qty > 0)) continue;
      avgSales.set(line.articleId, (avgSales.get(line.articleId) ?? 0) + line.qty);
    }
  }
  for (const [id, total] of avgSales) avgSales.set(id, total / 7);

  const resources: FlowResource[] = snapshotIngredients.flatMap((value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return [];
    const row = value as Record<string, unknown>;
    const id = typeof row.article_id === "string" ? row.article_id : null;
    if (!id) return [];
    const name = typeof row.nom === "string" ? row.nom : id;
    const unit = typeof row.unite === "string" ? row.unite : "kg";
    const pack = inferAlgerianWholesalePack(name, unit);
    return [
      {
        id,
        name,
        unit,
        kind: "ingredient",
        available: finiteNonNegative(row.usable_stock) ?? 0,
        unitCostDa: finiteNonNegative(row.unit_cost_da) ?? 0,
        packSize: pack.packSize,
        packLabel: pack.packLabel,
      },
    ];
  });

  const products: FlowProductCandidate[] = snapshotShowcase.flatMap((value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return [];
    const row = value as Record<string, unknown>;
    const id = typeof row.article_id === "string" ? row.article_id : null;
    if (!id) return [];
    const price =
      finiteNonNegative(row.selling_price_ttc_da) ??
      finiteNonNegative(row.pv_ht_da) ??
      0;
    const cost = finiteNonNegative(row.unit_cost_da) ?? 0;
    const batchYield = finiteNonNegative(row.batch_yield) ?? 1;
    const labMinutes = finiteNonNegative(row.lab_minutes_per_batch) ?? 30;
    const ovenTrays = finiteNonNegative(row.oven_trays_per_batch) ?? 1;
    const firm = finiteNonNegative(row.firm_order_batches) ?? 0;
    const target =
      finiteNonNegative(row.showcase_target_batches) ??
      Math.ceil(avgSales.get(id) ?? 0);
    const existing = Math.floor(
      (finiteNonNegative(row.usable_stock) ?? 0) / batchYield,
    );
    const consumptions = Array.isArray(row.consumptions)
      ? row.consumptions.flatMap((entry) => {
          if (!entry || typeof entry !== "object" || Array.isArray(entry))
            return [];
          const need = entry as Record<string, unknown>;
          const resourceId =
            typeof need.resource_id === "string"
              ? need.resource_id
              : typeof need.resourceId === "string"
                ? need.resourceId
                : null;
          const qty = finiteNonNegative(
            need.qty_per_batch ?? need.qtyPerBatch,
          );
          return resourceId && qty != null
            ? [{ resourceId, qtyPerBatch: qty }]
            : [];
        })
      : [];
    return [
      {
        id,
        code: typeof row.code === "string" ? row.code : id,
        name: typeof row.nom === "string" ? row.nom : id,
        unit: typeof row.unite === "string" ? row.unite : "pcs",
        batchYield,
        sellingPriceDa: price,
        unitCostDa: cost,
        marginPerBatchDa:
          price > 0 && cost > 0 ? batchYield * (price - cost) : 0,
        firmOrderBatches: firm,
        showcaseTargetBatches: target,
        existingShowcaseBatches: existing,
        ovenTraysPerBatch: ovenTrays,
        labMinutesPerBatch: labMinutes,
        consumptions,
      },
    ];
  });

  if (resources.length === 0) {
    for (const a of p.articles.filter((x) => x.niveau !== "produit")) {
      const stock = p.lots
        .filter(
          (l) =>
            l.articleId === a.id && !l.bloque && (!l.dlc || l.dlc >= p.today),
        )
        .reduce((s, l) => s + l.qte, 0);
      const cost = p.unitCostsByArticleId[a.id] ?? 0;
      if (stock <= 0 && cost <= 0) continue;
      const pack = inferAlgerianWholesalePack(a.nom, a.unite);
      resources.push({
        id: a.id,
        name: a.nom,
        unit: a.unite,
        kind: "ingredient",
        available: stock,
        unitCostDa: cost,
        packSize: pack.packSize,
        packLabel: pack.packLabel,
      });
    }
  }

  if (products.length === 0) {
    for (const a of p.articles.filter((x) => x.niveau === "produit")) {
      const price = a.prixTTC ?? 0;
      const cost = p.unitCostsByArticleId[a.id] ?? 0;
      if (!(price > 0) || !(cost > 0)) continue;
      products.push({
        id: a.id,
        code: a.code,
        name: a.nom,
        unit: a.unite,
        batchYield: 1,
        sellingPriceDa: price,
        unitCostDa: cost,
        marginPerBatchDa: price - cost,
        firmOrderBatches: 0,
        showcaseTargetBatches: Math.ceil(avgSales.get(a.id) ?? 0),
        existingShowcaseBatches: 0,
        ovenTraysPerBatch: 1,
        labMinutesPerBatch: 30,
        consumptions: [],
      });
    }
  }

  const missing: string[] = [];
  if (resources.length === 0)
    missing.push("Aucune matière première disponible (snapshot ou workspace).");
  if (products.length === 0)
    missing.push("Aucun produit vitrine avec prix et coût réels.");
  if (
    products.some(
      (x) => !(x.sellingPriceDa > 0) || !(x.unitCostDa > 0),
    )
  )
    missing.push("Un ou plusieurs produits ont un prix ou un coût manquant.");
  if (missing.length) return { input: null, missing, warnings: [] };

  const warnings: string[] = [];
  if (
    snapshotShowcase.length > 0 &&
    !snapshotShowcase.some(
      (value) =>
        value &&
        typeof value === "object" &&
        finiteNonNegative(
          (value as Record<string, unknown>).batch_yield,
        ) != null,
    )
  )
    warnings.push(
      "Le snapshot ne fournit pas les rendus de recette : le mix est calculé en unités vitrine.",
    );
  if (products.some((x) => x.consumptions.length === 0))
    warnings.push(
      "Aucune consommation de recette fournie : le mix ne consomme pas de matières.",
    );

  return {
    input: {
      targetDate: p.today,
      resources,
      products,
      ovenTrayCapacity: p.ovenTrayCapacity ?? 16,
      labMinuteCapacity: p.labMinuteCapacity ?? 480,
      maxNodes: 40000,
      strategyPreset: cfg.preset,
      minVarietyFloor: cfg.minVarietyFloor,
      maxBatchesPerProduct: cfg.maxBatchesPerProduct,
    },
    missing,
    warnings,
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
  isDemo?: boolean;
  snapshot?: Record<string, unknown> | null;
  unitCostsByArticleId?: Readonly<Record<string, number | null>>;
  leadTimeDays?: number;
}): StockRunwayIngredientInput[] {
  const isDemo = p.isDemo === true;
  const snapshot = p.snapshot ?? null;
  const snapshotRows = snapshotIngredientRows(snapshot);
  const firmDemand = firmOrderDemandByArticle(snapshot);
  const historyDays = finiteNonNegative(snapshot?.sales_history_days) ?? 30;
  const cutoff = plusJours(p.today, -30);
  const salesByArticle = new Map<
    string,
    { total: number; days: Set<string> }
  >();
  for (const sale of p.sales) {
    const day = sale.date.slice(0, 10);
    if (day < cutoff || day > p.today) continue;
    for (const line of sale.lignes) {
      if (!line.articleId || !(line.qty > 0)) continue;
      const entry =
        salesByArticle.get(line.articleId) ??
        { total: 0, days: new Set<string>() };
      entry.total += line.qty;
      entry.days.add(day);
      salesByArticle.set(line.articleId, entry);
    }
  }
  const demoCost = (a: StockArticle & { prixTTC?: number }) =>
    p.demoState?.lots
      .filter((l) => l.articleId === a.id)
      .at(-1)?.pu ?? 0;
  return p.articles
    .filter((a) => a.niveau !== "produit")
    .map((a) => {
      const row = snapshotRows.get(a.id);
      const snapshotBurn = finiteNonNegative(
        row?.avg_daily_burn ?? row?.avg_daily_showcase_burn,
      );
      const snapshotStock = finiteNonNegative(row?.usable_stock);
      const snapshotOnOrder = finiteNonNegative(row?.on_order_qty);
      const snapshotLead = finiteNonNegative(row?.lead_time_days);
      const snapshotOrders = finiteNonNegative(
        row?.confirmed_orders_need,
      );
      const sold = salesByArticle.get(a.id);
      const salesBurn = sold && sold.total > 0 ? sold.total / historyDays : 0;
      const burn =
        snapshotBurn != null && snapshotBurn > 0
          ? snapshotBurn
          : salesBurn > 0
            ? salesBurn
            : 0;
      const orders =
        snapshotOrders != null
          ? snapshotOrders
          : (firmDemand.get(a.id) ?? 0);
      const realCost = p.unitCostsByArticleId?.[a.id] ?? null;
      const unitCost =
        realCost != null && realCost > 0
          ? realCost
          : isDemo
            ? demoCost(a)
            : 0;
      const leadTime = snapshotLead ?? p.leadTimeDays ?? 2;
      const confidence =
        burn > 0
          ? historyDays >= 21 || (sold && sold.days.size >= 21)
            ? "reliable"
            : "cold_start"
          : "missing_data";
      const burnSource =
        burn > 0
          ? snapshotBurn != null && snapshotBurn === burn
            ? "snapshot"
            : "mouvements_30j"
          : isDemo
            ? "recettes_demo"
            : "missing_data";
      return {
        articleId: a.id,
        code: a.code,
        name: a.nom,
        unit: a.unite,
        usableStock: snapshotStock ?? p.lots
          .filter(
            (l) =>
              l.articleId === a.id && !l.bloque && (!l.dlc || l.dlc >= p.today),
          )
          .reduce((s, l) => s + l.qte, 0),
        onOrderQty: snapshotOnOrder ?? undefined,
        safetyStock: a.seuil,
        confirmedOrdersNeed: orders,
        avgDailyShowcaseBurn: burn,
        confidence,
        burnSource,
        leadTimeDays: leadTime,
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
        .reduce((n, l) => n + l.qty, 0);
      const row = p.dailyProduction?.rows.find((r) => r.articleId === a.id);
      const remaining =
        row?.keptRemaining ??
        p.lots
          .filter((l) => l.articleId === a.id && !l.bloque)
          .reduce((n, l) => n + l.qte, 0);
      const price = a.prixTTC ?? 0;
      const cost = p.unitCostsByArticleId[a.id] ?? 0;
      const unsoldStreak = consecutiveUnsoldStats(p.closings, p.today, a.id);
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
        consecutiveUnsoldDays: unsoldStreak.days,
        avgRecentUnsoldQty: unsoldStreak.avg,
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
  const rows = new Map<
    string,
    { stock: number; order: number; cost: number; complete: boolean }
  >();
  const rawIngredients = snapshot?.ingredients;
  if (Array.isArray(rawIngredients)) {
    for (const value of rawIngredients) {
      if (!value || typeof value !== "object" || Array.isArray(value)) continue;
      const item = value as Record<string, unknown>;
      if (typeof item.article_id !== "string") continue;
      const stock = finiteNonNegative(item.usable_stock);
      const order = finiteNonNegative(item.on_order_qty);
      const cost = finiteNonNegative(item.unit_cost_da);
      if (stock == null || order == null) continue;
      rows.set(item.article_id, {
        stock,
        order,
        cost: cost ?? 0,
        complete: cost != null && cost > 0,
      });
    }
  }
  return inputs.map((input) => {
    const row = rows.get(input.articleId);
    if (!row)
      return {
        ...input,
        usableStock: 0,
        onOrderQty: 0,
        unitCostDa: 0,
        confidence: "missing_data" as const,
        burnSource: "missing_data" as const,
      };
    return {
      ...input,
      usableStock: row.stock,
      onOrderQty: row.order,
      unitCostDa: row.cost,
      confidence: row.complete ? input.confidence : "missing_data",
      burnSource: row.complete ? input.burnSource : "missing_data",
    };
  });
}
