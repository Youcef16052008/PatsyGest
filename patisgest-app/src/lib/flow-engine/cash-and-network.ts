import type {
  FlowBottleneckDiagnosis,
  FlowProductPlanRow,
  StockRunwayReport,
} from "./types";
export interface CashPurchaseSelection {
  articleId: string;
  name: string;
  packLabel: string;
  packUnit: string;
  packSize: number;
  recommendedPacks: number;
  selectedPacks: number;
  deferredPacks: number;
  totalSelectedQty: number;
  selectedCostDa: number;
  estimatedProtectedValueDa: number;
  priorityReason: string;
}
export interface CashConstrainedPurchasePlan {
  cashBudgetDa: number | null;
  totalRequiredDa: number;
  isCashConstrained: boolean;
  budgetUsedDa: number;
  budgetRemainingDa: number;
  protectedValueDa: number;
  selectedItems: CashPurchaseSelection[];
  deferredItems: CashPurchaseSelection[];
  whatsappOrderText: string | null;
}
export function optimizeCashConstrainedPurchasing(p: {
  runway: StockRunwayReport;
  cashBudgetDa: number | null;
  bottlenecks?: readonly FlowBottleneckDiagnosis[];
  shopName?: string;
}): CashConstrainedPurchasePlan {
  const items = p.runway.urgentItems
    .filter((x) => x.wholesalePack.packCount > 0)
    .map((x) => {
      const cost = Math.max(
          1,
          Math.round(
            x.wholesalePack.estimatedCostDa / x.wholesalePack.packCount,
          ),
        ),
        bn = p.bottlenecks?.find((b) => b.resourceId === x.articleId),
        mult = x.severity === "critique" ? 2.6 : 1.6,
        value = Math.round(
          cost * mult * (x.confirmedOrdersNeed ? 1.35 : 1) +
            (bn?.marginalUnlockGainDa ?? 0),
        );
      return {
        item: x,
        cost,
        value,
        max: x.wholesalePack.packCount,
        reason: bn?.firmOrderDeficit
          ? "Débloque des commandes fermes"
          : x.severity === "critique"
            ? "Rupture critique"
            : "Sécurité J+" + p.runway.horizonDays,
      };
    });
  const required = p.runway.totalEstimatedOrderDa,
    budget = p.cashBudgetDa;
  let counts = items.map((x) => x.max);
  if (budget !== null && budget < required) {
    const cap = Math.max(0, Math.floor(budget)),
      n = items.length,
      cur = items.map(() => 0);
    let bestVal = -1,
      best = cur.slice(),
      nodes = 0;
    const dfs = (i: number, cash: number, val: number) => {
      if (++nodes > 20000) return;
      if (i === n) {
        if (val > bestVal) {
          bestVal = val;
          best = cur.slice();
        }
        return;
      }
      const x = items[i];
      for (
        let q = Math.min(x.max, Math.floor((cap - cash) / x.cost));
        q >= 0;
        q--
      ) {
        cur[i] = q;
        dfs(i + 1, cash + q * x.cost, val + q * x.value);
      }
    };
    dfs(0, 0, 0);
    counts = best;
  }
  const selectedItems: CashPurchaseSelection[] = [],
    deferredItems: CashPurchaseSelection[] = [];
  let used = 0,
    protectedValue = 0;
  items.forEach((x, i) => {
    const chosen = counts[i] ?? 0,
      deferred = x.max - chosen,
      cost = chosen * x.cost;
    used += cost;
    protectedValue += chosen * x.value;
    if (chosen)
      selectedItems.push({
        articleId: x.item.articleId,
        name: x.item.name,
        packLabel: x.item.wholesalePack.packLabel,
        packUnit: x.item.wholesalePack.packUnit,
        packSize: x.item.wholesalePack.packSize,
        recommendedPacks: x.max,
        selectedPacks: chosen,
        deferredPacks: deferred,
        totalSelectedQty: chosen * x.item.wholesalePack.packSize,
        selectedCostDa: cost,
        estimatedProtectedValueDa: chosen * x.value,
        priorityReason: x.reason,
      });
    if (deferred)
      deferredItems.push({
        articleId: x.item.articleId,
        name: x.item.name,
        packLabel: x.item.wholesalePack.packLabel,
        packUnit: x.item.wholesalePack.packUnit,
        packSize: x.item.wholesalePack.packSize,
        recommendedPacks: x.max,
        selectedPacks: 0,
        deferredPacks: deferred,
        totalSelectedQty: deferred * x.item.wholesalePack.packSize,
        selectedCostDa: deferred * x.cost,
        estimatedProtectedValueDa: deferred * x.value,
        priorityReason: x.reason,
      });
  });
  const constrained = budget !== null && budget < required;
  const text = selectedItems.length
    ? `${constrained ? `Salam, commande prioritaire (budget ${budget} DA)` : "Salam, commande réapprovisionnement"}${p.shopName ? ` — ${p.shopName}` : ""} :\n${selectedItems.map((x) => `• ${x.name} : ${x.selectedPacks} × ${x.packLabel} (${x.totalSelectedQty} ${x.packUnit})`).join("\n")}\nMerci de confirmer la livraison rapide.`
    : null;
  return {
    cashBudgetDa: budget,
    totalRequiredDa: required,
    isCashConstrained: constrained,
    budgetUsedDa: used,
    budgetRemainingDa: budget === null ? 0 : Math.max(0, budget - used),
    protectedValueDa: protectedValue,
    selectedItems,
    deferredItems,
    whatsappOrderText: text,
  };
}
export interface BoutiqueVelocityInput {
  siteId: string;
  siteLabel: string;
  avgDailySalesByProductId: Readonly<Record<string, number>>;
  shelfStockByProductId: Readonly<Record<string, number>>;
  confirmedOrdersByProductId?: Readonly<Record<string, number>>;
}
export interface BoutiqueProductSplit {
  siteId: string;
  siteLabel: string;
  allocatedUnits: number;
  confirmedUnits: number;
  showcaseUnits: number;
  sharePct: number;
}
export interface MultiBoutiqueAllocationRow {
  productId: string;
  productName: string;
  unit: string;
  totalUnitsToDistribute: number;
  splits: BoutiqueProductSplit[];
}
export interface MultiBoutiqueAllocationReport {
  boutiqueCount: number;
  rows: MultiBoutiqueAllocationRow[];
  totalUnitsBySiteId: Record<string, number>;
}
export function allocateProductionAcrossShops(p: {
  rows: readonly FlowProductPlanRow[];
  boutiques: readonly BoutiqueVelocityInput[];
}): MultiBoutiqueAllocationReport {
  const totals: Record<string, number> = {};
  for (const b of p.boutiques) totals[b.siteId] = 0;
  const rows: MultiBoutiqueAllocationRow[] = [];
  for (const r of p.rows) {
    const total = Math.max(0, Math.round(r.totalUnits));
    if (!total) continue;
    let remain = total;
    const confirmed = p.boutiques.map((b) => {
      const n = Math.min(
        remain,
        Math.max(
          0,
          Math.round(b.confirmedOrdersByProductId?.[r.productId] ?? 0),
        ),
      );
      remain -= n;
      return n;
    });
    const weights = p.boutiques.map((b) =>
        Math.max(
          0.25,
          (b.avgDailySalesByProductId[r.productId] ?? 0) * 1.15 -
            (b.shelfStockByProductId[r.productId] ?? 0) * 0.7,
        ),
      ),
      sum = weights.reduce((a, x) => a + x, 0) || 1,
      raw = weights.map((x) => (remain * x) / sum),
      show = raw.map(Math.floor);
    let left = remain - show.reduce((a, x) => a + x, 0);
    raw
      .map((x, i) => ({ i, frac: x - show[i] }))
      .sort((a, b) => b.frac - a.frac)
      .slice(0, left)
      .forEach((x) => show[x.i]++);
    const splits = p.boutiques.map((b, i) => {
      const allocatedUnits = confirmed[i] + show[i];
      totals[b.siteId] += allocatedUnits;
      return {
        siteId: b.siteId,
        siteLabel: b.siteLabel,
        allocatedUnits,
        confirmedUnits: confirmed[i],
        showcaseUnits: show[i],
        sharePct: Math.round((allocatedUnits / total) * 100),
      };
    });
    rows.push({
      productId: r.productId,
      productName: r.name,
      unit: r.unit,
      totalUnitsToDistribute: total,
      splits,
    });
  }
  return {
    boutiqueCount: p.boutiques.length,
    rows,
    totalUnitsBySiteId: totals,
  };
}
