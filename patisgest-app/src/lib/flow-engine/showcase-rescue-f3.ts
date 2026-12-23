import type {
  ShowcaseRescueProductInput,
  ShowcaseRescueReport,
  ShowcaseRescueItem,
} from "./types";
const ceil10 = (n: number) => Math.ceil(n / 10) * 10,
  floor10 = (n: number) => Math.floor(n / 10) * 10;
export const COLD_START_MIN_HISTORY_DAYS = 21;
export function remainingSalesFractionForHour(hour: number) {
  const h = Math.max(6, Math.min(22, hour));
  return h < 11
    ? 0.72
    : h < 14
      ? 0.48
      : h < 16
        ? 0.3
        : h < 17
          ? 0.22
          : h < 18
            ? 0.16
            : h < 19
              ? 0.1
              : h < 20
                ? 0.05
                : 0.02;
}
export function computeShowcaseRescueReport(p: {
  products: readonly ShowcaseRescueProductInput[];
  currentHour: number;
  costFloorMultiplier?: number;
  salesHistoryDays?: number;
}): ShowcaseRescueReport {
  const hour = Math.max(0, Math.min(23, Math.floor(p.currentHour))),
    floor = Math.max(1, p.costFloorMultiplier ?? 1.1),
    historyDays = Number.isFinite(p.salesHistoryDays) ? Math.max(0, Math.floor(p.salesHistoryDays!)) : 0,
    coldStart = historyDays < COLD_START_MIN_HISTORY_DAYS,
    active = hour >= (coldStart ? 17 : 16),
    items: ShowcaseRescueItem[] = [];
  for (const x of p.products) {
    const remaining = Math.max(0, Math.round(x.remainingToday)),
      produced = Math.max(0, Math.round(x.producedToday)),
      price = Number.isFinite(x.sellingPriceDa) ? Math.max(0, x.sellingPriceDa) : 0,
      cost = Number.isFinite(x.unitCostDa) ? Math.max(0, x.unitCostDa) : 0,
      missingPricingData = price <= 0 || cost <= 0,
      days = x.consecutiveUnsoldDays || 0,
      coldAlert = active && produced > 0 && remaining / produced > 0.4,
      expected = coldStart
        ? (coldAlert ? Math.round(Math.max(0, x.soldToday) * remainingSalesFractionForHour(hour)) : remaining)
        : Math.round((x.avgDailySales > 0 ? x.avgDailySales : Math.max(x.soldToday * 1.25, produced * 0.75)) * remainingSalesFractionForHour(hour)),
      unsold = Math.max(0, remaining - expected),
      trim = days >= 4 ? 20 : days >= 3 ? 15 : 0;
    if (!unsold && !trim) continue;
    const zeroUnsold = unsold <= 0;
    const ratio = produced ? unsold / produced : 0;
    const discount = zeroUnsold
      ? 0
      : ratio >= 0.45
        ? 35
        : ratio >= 0.25
          ? 25
          : 20;
    const costFloor = cost ? ceil10(cost * floor) : 0;
    const target = zeroUnsold || !price ? price : floor10(price * (1 - discount / 100));
    const promo = zeroUnsold
      ? price
      : !missingPricingData && costFloor <= price
        ? Math.min(price, Math.max(costFloor, target))
        : 0;
    const actual =
      zeroUnsold || promo <= 0 || promo >= price
        ? 0
        : Math.round(((price - promo) / price) * 100);
    const estimatedCash = zeroUnsold ? 0 : actual > 0 ? Math.round(unsold * promo) : 0;
    items.push({
      articleId: x.articleId,
      name: x.name,
      unit: x.unit,
      remainingToday: remaining,
      expectedLateSales: expected,
      probableUnsoldQty: unsold,
      sellingPriceDa: price,
      unitCostDa: cost,
      costFloorPriceDa: costFloor,
      recommendedDiscountPct: actual,
      recommendedPromoPriceDa: promo,
      estimatedRescueCashDa: estimatedCash,
      missingPricingData,
      confidence: missingPricingData ? "missing_data" : coldStart ? "cold_start" : "reliable",
      marginPerPromoUnitDa: promo > 0 ? Math.round(promo - cost) : 0,
      autoTrimTomorrowPct: trim,
      consecutiveUnsoldDays: days,
      reason: `${unsold} invendu(s) probable(s)${zeroUnsold ? " · aucun invendu : pas de réduction" : ""}${missingPricingData ? " · prix ou coût manquant : renseigner la fiche" : costFloor > price ? " · coût trop élevé pour proposer une réduction" : ""}${trim ? ` · invendus ${days} jours → -${trim}% demain` : ""}`,
    });
  }
  items.sort(
    (a, b) =>
      b.estimatedRescueCashDa - a.estimatedRescueCashDa ||
      b.consecutiveUnsoldDays - a.consecutiveUnsoldDays,
  );
  return {
    currentHour: hour,
    isRescueWindowActive: active,
    items,
    totalProbableUnsoldUnits: items.reduce(
      (s, i) => s + i.probableUnsoldQty,
      0,
    ),
    totalRescuableCashDa: items.reduce(
      (s, i) => s + i.estimatedRescueCashDa,
      0,
    ),
    autoTrimCandidates: items.filter((i) => i.autoTrimTomorrowPct > 0),
  };
}
