import type {
  ShowcaseRescueProductInput,
  ShowcaseRescueReport,
  ShowcaseRescueItem,
} from "./types";
const ceil10 = (n: number) => Math.ceil(n / 10) * 10,
  round10 = (n: number) => Math.round(n / 10) * 10;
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
}): ShowcaseRescueReport {
  const hour = Math.max(0, Math.min(23, Math.floor(p.currentHour))),
    floor = Math.max(1, p.costFloorMultiplier ?? 1.1),
    items: ShowcaseRescueItem[] = [];
  for (const x of p.products) {
    const remaining = Math.max(0, Math.round(x.remainingToday)),
      produced = Math.max(0, Math.round(x.producedToday)),
      price = Math.max(0, x.sellingPriceDa),
      cost = Math.max(0, x.unitCostDa),
      days = x.consecutiveUnsoldDays || 0,
      expected = Math.round(
        (x.avgDailySales > 0
          ? x.avgDailySales
          : Math.max(x.soldToday * 1.25, produced * 0.75)) *
          remainingSalesFractionForHour(hour),
      ),
      unsold = Math.max(0, remaining - expected),
      trim = days >= 4 ? 20 : days >= 3 ? 15 : 0;
    if (!unsold && !trim) continue;
    const ratio = produced ? unsold / produced : 0,
      discount = ratio >= 0.45 ? 35 : ratio >= 0.25 ? 25 : 20,
      costFloor = cost ? ceil10(cost * floor) : 0,
      target = price ? round10(price * (1 - discount / 100)) : 0,
      promo = price ? Math.min(price, Math.max(costFloor, target)) : 0,
      actual =
        price && promo < price
          ? Math.round(((price - promo) / price) * 100)
          : 0;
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
      estimatedRescueCashDa: Math.round(unsold * promo),
      marginPerPromoUnitDa: Math.round(promo - cost),
      autoTrimTomorrowPct: trim,
      consecutiveUnsoldDays: days,
      reason: `${unsold} invendu(s) probable(s)${trim ? ` · invendus ${days} jours → -${trim}% demain` : ""}`,
    });
  }
  items.sort(
    (a, b) =>
      b.estimatedRescueCashDa - a.estimatedRescueCashDa ||
      b.consecutiveUnsoldDays - a.consecutiveUnsoldDays,
  );
  return {
    currentHour: hour,
    isRescueWindowActive: hour >= 16,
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
