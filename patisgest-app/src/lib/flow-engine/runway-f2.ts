import type {
  StockRunwayIngredientInput,
  StockRunwayItem,
  StockRunwayReport,
  WholesalePackRounding,
} from "./types";
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
export function inferAlgerianWholesalePack(name: string, unit: string) {
  const n = name
      .replace(/œ/gi, "oe")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase(),
    u = unit.toLowerCase();
  if (/oeuf/.test(n))
    return { packLabel: "Plateau 30 œufs", packSize: 30, packUnit: "pcs" };
  if (["pcs", "u", "piece", "pieces"].includes(u))
    return {
      packLabel: /boite|caissette/.test(n) ? "Paquet 50 pcs" : "Lot 10 pcs",
      packSize: /boite|caissette/.test(n) ? 50 : 10,
      packUnit: u,
    };
  if (["l", "litre", "litres"].includes(u) || u === "ml")
    return {
      packLabel: "Bidon 5 L",
      packSize: u === "ml" ? 5000 : 5,
      packUnit: u === "ml" ? "ml" : "L",
    };
  if (u === "g" || u === "gr")
    return {
      packLabel: /farine|semoule|sucre/.test(n)
        ? "Sac 25 kg"
        : /beurre|margarine|chocolat/.test(n)
          ? "Carton 5 kg"
          : "Paquet 1 kg",
      packSize: /farine|semoule|sucre/.test(n)
        ? 25000
        : /beurre|margarine|chocolat/.test(n)
          ? 5000
          : 1000,
      packUnit: "g",
    };
  if (/farine|semoule|sucre/.test(n))
    return { packLabel: "Sac 25 kg", packSize: 25, packUnit: "kg" };
  if (/beurre|margarine/.test(n))
    return { packLabel: "Carton 10 kg", packSize: 10, packUnit: "kg" };
  if (/chocolat|amande|noisette|pistache|cacao/.test(n))
    return { packLabel: "Carton 5 kg", packSize: 5, packUnit: "kg" };
  return { packLabel: "Colis 5 kg", packSize: 5, packUnit: u || "kg" };
}
export function roundToWholesalePack(
  q: number,
  name: string,
  unit: string,
  cost: number,
): WholesalePackRounding {
  const p = inferAlgerianWholesalePack(name, unit),
    count = q > 0 ? Math.max(1, Math.ceil(q / p.packSize)) : 0,
    qty = r2(count * p.packSize);
  return {
    ...p,
    packCount: count,
    totalOrderQty: qty,
    estimatedCostDa: Math.round(qty * Math.max(0, cost || 0)),
  };
}
export function computeStockRunwayRadar(p: {
  ingredients: readonly StockRunwayIngredientInput[];
  horizonDays?: number;
  restockCoverDays?: number;
  shopName?: string;
}): StockRunwayReport {
  const h = Math.max(1, Math.min(14, Math.round(p.horizonDays ?? 3))),
    cover = Math.max(h, Math.round(p.restockCoverDays ?? 5));
  const items: StockRunwayItem[] = p.ingredients.map((i) => {
    const stock = Math.max(0, i.usableStock),
      on = Math.max(0, i.onOrderQty ?? 0),
      burn = Math.max(0, i.avgDailyShowcaseBurn),
      need = Math.max(0, i.confirmedOrdersNeed),
      safety = Math.max(0, i.safetyStock),
      proj = r2(stock + on - need - burn * h),
      rate = (need + burn * h) / h,
      days = rate ? r2(stock / rate) : null;
    // La commande en cours couvre la projection, sous réserve de sa livraison.
    const coveredByOnOrder = on > 0 && proj >= safety;
    let severity: StockRunwayItem["severity"] = "sain";
    if (!coveredByOnOrder && (stock <= 0 || proj < 0 || (days !== null && days <= i.leadTimeDays)))
      severity = "critique";
    else if (!coveredByOnOrder && (
      proj < safety ||
      stock < safety + burn * i.leadTimeDays ||
      (days !== null && days <= h + 1)
    ))
      severity = "urgent";
    const raw =
      severity === "sain"
        ? 0
        : Math.max(0, safety + rate * cover - (stock + on - need));
    const pack = roundToWholesalePack(raw, i.name, i.unit, i.unitCostDa);
    return {
      articleId: i.articleId,
      code: i.code,
      name: i.name,
      unit: i.unit,
      usableStock: r2(stock),
      onOrderQty: r2(on),
      safetyStock: r2(safety),
      confirmedOrdersNeed: r2(need),
      showcaseBurnHorizon: r2(burn * h),
      projectedStockAtHorizon: proj,
      coveredByOnOrder,
      daysOfRunway: days,
      leadTimeDays: i.leadTimeDays,
      severity,
      shortfallQty: r2(Math.max(0, safety - proj)),
      recommendedOrderQty: pack.totalOrderQty,
      wholesalePack: pack,
      reason:
        coveredByOnOrder
          ? `En attente de livraison (${on} ${i.unit}) : vérifier le délai`
          : severity === "sain"
          ? `Stock sain (${stock} ${i.unit})`
          : severity === "critique"
            ? `Rupture ou autonomie critique à J+${h}`
            : `Projection J+${h} sous le seuil de sécurité`,
    };
  });
  const rank = { critique: 0, urgent: 1, sain: 2 };
  items.sort(
    (a, b) =>
      rank[a.severity] - rank[b.severity] ||
      (a.daysOfRunway ?? 999) - (b.daysOfRunway ?? 999),
  );
  const urgentItems = items.filter(
      (i) => i.severity !== "sain" && i.wholesalePack.packCount > 0,
    ),
    totalEstimatedOrderDa = urgentItems.reduce(
      (s, i) => s + i.wholesalePack.estimatedCostDa,
      0,
    );
  const whatsappOrderText = urgentItems.length
    ? `${p.shopName ? `Salam, commande réapprovisionnement J+${h} — ${p.shopName} :` : `Salam, commande réapprovisionnement J+${h} :`}\n${urgentItems
        .slice(0, 12)
        .map(
          (i) =>
            `• ${i.name} : ${i.wholesalePack.packCount} × ${i.wholesalePack.packLabel} (${i.wholesalePack.totalOrderQty} ${i.wholesalePack.packUnit})`,
        )
        .join(
          "\n",
        )}\nMerci de confirmer la disponibilité et le délai de livraison.`
    : null;
  return {
    horizonDays: h,
    items,
    urgentItems,
    totalEstimatedOrderDa,
    whatsappOrderText,
  };
}
