import {
  estLotEligible,
  indexLots,
  plusJours,
  stockArticle,
  type StockArticle,
  type StockLot,
  type VentesJour,
} from "./workspace-data.ts";
import {
  computeCashSummary,
  dashboardInsights,
  topSellingProducts,
  type DashboardSale,
  type TopProduct,
} from "./dashboard-insights.ts";

export type ProductCostItem = {
  articleId: string;
  nom: string;
  unite: string;
  origine: "recette" | "revente";
  prixVenteTtcDa: number;
  coutUnitaireDa: number | null;
  margeDa: number | null;
  margePct: number | null;
  foodCostPct: number | null;
  sold7dQty: number;
  revenue7dDa: number;
  profit7dDa: number | null;
  status: "sain" | "vigilance" | "critique" | "prix_manquant" | "cout_inconnu";
  recommendedPriceDa: number | null;
  estimatedMonthlyGainDa: number | null;
};

export type RevenueSlice = {
  id: string;
  nom: string;
  revenueDa: number;
  qty: number;
  unite: string;
  pct: number;
  color: string;
};

export type PaymentMixBreakdown = {
  totalTrackedDa: number;
  cashDa: number;
  cashPct: number;
  transferDa: number;
  transferPct: number;
  cardDa: number;
  cardPct: number;
  creditsDa: number;
  creditsPct: number;
  cakeDepositsDa: number;
  cakeBalanceDa: number;
};

export type StockHealthSummary = {
  totalArticles: number;
  healthyCount: number;
  healthyPct: number;
  lowStockCount: number;
  outOfStockCount: number;
  expiringSoonCount: number;
  expiredCount: number;
};

export type DashboardExecutiveAnalytics = {
  todayRevenueDa: number;
  todayTickets: number;
  avgTicketTodayDa: number | null;
  revenue7dDa: number;
  prev7dRevenueDa: number;
  weekGrowthPct: number | null;
  revenue30dDa: number;
  weightedMarginPct: number | null;
  weightedFoodCostPct: number | null;
  estimatedProfit7dDa: number | null;
  profitability: ProductCostItem[];
  lowMarginProducts: ProductCostItem[];
  lossMakingProducts: ProductCostItem[];
  revenueSlices: RevenueSlice[];
  paymentMix: PaymentMixBreakdown;
  stockHealth: StockHealthSummary;
};

const CHART_PALETTE = [
  "#2f6b4f", // vert atelier
  "#2563eb", // bleu pilotage
  "#d97706", // ambre doré
  "#7c3aed", // violet pâtisserie
  "#dc2626", // cramoisi framboise
  "#0891b2", // cyan ardoise
];

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function computeProductProfitability(input: {
  articles: (StockArticle & { prixTTC?: number; origine?: "recette" | "revente" })[] | null;
  unitCostsByArticleId: Record<string, number | null>;
  sales: DashboardSale[] | null;
  today: string;
  targetFoodCostPct?: number;
}): ProductCostItem[] {
  const articles = input.articles ?? [];
  const products = articles.filter((a) => a.niveau === "produit");
  if (products.length === 0) return [];

  const start7d = plusJours(input.today, -6);
  const salesAgg = new Map<string, { qty: number; rev: number }>();
  for (const s of input.sales ?? []) {
    const d = s.date.slice(0, 10);
    if (d < start7d || d > input.today) continue;
    for (const l of s.lignes) {
      if (!Number.isFinite(l.qty) || l.qty <= 0) continue;
      const prev = salesAgg.get(l.articleId) ?? { qty: 0, rev: 0 };
      const art = products.find((p) => p.id === l.articleId);
      const rev =
        l.totalTTC != null && Number.isFinite(l.totalTTC)
          ? l.totalTTC
          : (art?.prixTTC ?? 0) * l.qty;
      salesAgg.set(l.articleId, {
        qty: prev.qty + l.qty,
        rev: prev.rev + rev,
      });
    }
  }

  const targetFc = Math.min(60, Math.max(20, input.targetFoodCostPct ?? 35));
  const targetRatio = targetFc / 100;

  return products
    .map((p): ProductCostItem => {
      const prix = Math.max(0, round2(p.prixTTC ?? 0));
      const rawCost = input.unitCostsByArticleId[p.id];
      const cout = rawCost != null && Number.isFinite(rawCost) && rawCost >= 0 ? round2(rawCost) : null;
      const agg = salesAgg.get(p.id) ?? { qty: 0, rev: 0 };
      const sold7dQty = round2(agg.qty);
      const revenue7dDa = round2(agg.rev);

      if (prix <= 0) {
        const recPrice = cout != null && cout > 0 ? Math.ceil((cout / targetRatio) / 10) * 10 : null;
        return {
          articleId: p.id,
          nom: p.nom,
          unite: p.unite,
          origine: p.origine === "revente" ? "revente" : "recette",
          prixVenteTtcDa: 0,
          coutUnitaireDa: cout,
          margeDa: cout != null ? round2(-cout) : null,
          margePct: null,
          foodCostPct: null,
          sold7dQty,
          revenue7dDa,
          profit7dDa: null,
          status: "prix_manquant",
          recommendedPriceDa: recPrice,
          estimatedMonthlyGainDa: null,
        };
      }

      if (cout === null) {
        return {
          articleId: p.id,
          nom: p.nom,
          unite: p.unite,
          origine: p.origine === "revente" ? "revente" : "recette",
          prixVenteTtcDa: prix,
          coutUnitaireDa: null,
          margeDa: null,
          margePct: null,
          foodCostPct: null,
          sold7dQty,
          revenue7dDa,
          profit7dDa: null,
          status: "cout_inconnu",
          recommendedPriceDa: null,
          estimatedMonthlyGainDa: null,
        };
      }

      const margeDa = round2(prix - cout);
      const margePct = Math.round(((prix - cout) / prix) * 1000) / 10;
      const foodCostPct = Math.round((cout / prix) * 1000) / 10;
      const profit7dDa = sold7dQty > 0 ? round2(margeDa * sold7dQty) : 0;

      // Recommandation de prix cible : au moins 55% de marge pour fabrication maison (ou 30% pour achat-revente)
      const isResale = p.origine === "revente";
      const minHealthyMargin = isResale ? 30 : 55;
      const criticalMargin = isResale ? 18 : 40;
      const desiredMultiplier = isResale ? 1 / 0.65 : 1 / targetRatio;

      let status: ProductCostItem["status"] = "sain";
      if (margeDa <= 0 || margePct < criticalMargin) status = "critique";
      else if (margePct < minHealthyMargin) status = "vigilance";

      const rawRecommended = cout > 0 ? Math.ceil((cout * desiredMultiplier) / 10) * 10 : null;
      const recommendedPriceDa =
        rawRecommended != null && rawRecommended > prix ? rawRecommended : null;
      const monthlyQty = sold7dQty > 0 ? (sold7dQty / 7) * 30 : 0;
      const estimatedMonthlyGainDa =
        recommendedPriceDa != null && status !== "sain"
          ? Math.round((recommendedPriceDa - prix) * monthlyQty)
          : null;

      return {
        articleId: p.id,
        nom: p.nom,
        unite: p.unite,
        origine: isResale ? "revente" : "recette",
        prixVenteTtcDa: prix,
        coutUnitaireDa: cout,
        margeDa,
        margePct,
        foodCostPct,
        sold7dQty,
        revenue7dDa,
        profit7dDa,
        status,
        recommendedPriceDa,
        estimatedMonthlyGainDa,
      };
    })
    .sort((a, b) => {
      // Priorité : ventes réalisées puis marges les plus critiques
      if (b.revenue7dDa !== a.revenue7dDa) return b.revenue7dDa - a.revenue7dDa;
      return (a.margePct ?? 999) - (b.margePct ?? 999);
    });
}

export function computeRevenueSlices(
  topProducts: TopProduct[] | null,
  totalRevenue7dDa: number,
): RevenueSlice[] {
  const list = (topProducts ?? []).filter((p) => p.revenueDa > 0);
  if (list.length === 0) return [];
  const sumTop = list.reduce((acc, p) => acc + p.revenueDa, 0);
  const denom = Math.max(totalRevenue7dDa, sumTop, 1);
  const slices: RevenueSlice[] = list.slice(0, 5).map((p, idx) => ({
    id: p.id,
    nom: p.nom,
    revenueDa: round2(p.revenueDa),
    qty: p.qty,
    unite: p.unite,
    pct: Math.round((p.revenueDa / denom) * 1000) / 10,
    color: CHART_PALETTE[idx % CHART_PALETTE.length],
  }));
  const remainder = round2(denom - slices.reduce((s, x) => s + x.revenueDa, 0));
  if (remainder > 0) {
    slices.push({
      id: "__autres__",
      nom: "Autres produits",
      revenueDa: remainder,
      qty: 0,
      unite: "pcs",
      pct: Math.round((remainder / denom) * 1000) / 10,
      color: CHART_PALETTE[5],
    });
  }
  return slices;
}

export function computePaymentMix(input: {
  sales: DashboardSale[] | null;
  openCreditsDa: number;
  cakeDepositsDa: number;
  cakeBalanceDa: number;
  today: string;
  days?: number;
}): PaymentMixBreakdown {
  const days = input.days ?? 30;
  const start = plusJours(input.today, -(days - 1));
  let cash = 0;
  let transfer = 0;
  let card = 0;

  for (const s of input.sales ?? []) {
    const d = s.date.slice(0, 10);
    if (d < start || d > input.today) continue;
    const t = Math.max(0, Number(s.totalTTC ?? 0));
    if (!Number.isFinite(t)) continue;
    if (s.modePaiement === "cheque_virement") transfer += t;
    else if (s.modePaiement === "carte") card += t;
    else cash += t;
  }

  const credits = Math.max(0, input.openCreditsDa);
  const totalTracked = Math.max(0, cash + transfer + card + credits);
  const pct = (val: number) =>
    totalTracked > 0 ? Math.round((val / totalTracked) * 1000) / 10 : 0;

  return {
    totalTrackedDa: round2(totalTracked),
    cashDa: round2(cash),
    cashPct: pct(cash),
    transferDa: round2(transfer),
    transferPct: pct(transfer),
    cardDa: round2(card),
    cardPct: pct(card),
    creditsDa: round2(credits),
    creditsPct: pct(credits),
    cakeDepositsDa: round2(Math.max(0, input.cakeDepositsDa)),
    cakeBalanceDa: round2(Math.max(0, input.cakeBalanceDa)),
  };
}

export function computeStockHealthSummary(
  articles: StockArticle[] | null,
  lots: StockLot[] | null,
  today: string,
): StockHealthSummary {
  const list = articles ?? [];
  if (list.length === 0) {
    return {
      totalArticles: 0,
      healthyCount: 0,
      healthyPct: 100,
      lowStockCount: 0,
      outOfStockCount: 0,
      expiringSoonCount: 0,
      expiredCount: 0,
    };
  }
  const byArt = indexLots(lots ?? []);
  let healthyCount = 0;
  let lowStockCount = 0;
  let outOfStockCount = 0;
  let expiringSoonCount = 0;
  let expiredCount = 0;

  for (const a of list) {
    const info = stockArticle(a, byArt.get(a.id) ?? [], today);
    const hasOut = info.signals.some((s) => s.label === "Rupture");
    const hasLow = info.signals.some((s) => s.label === "Stock bas");
    const hasExp = info.signals.some((s) => s.label === "DLC dépassée");
    const hasSoon = info.signals.some((s) => s.label === "DLC proche");

    if (hasOut) outOfStockCount++;
    else if (hasLow) lowStockCount++;
    if (hasExp) expiredCount++;
    else if (hasSoon) expiringSoonCount++;
    if (info.signals.length === 0) healthyCount++;
  }

  // Compter aussi les lots actifs qui expirent sous 2 jours même si l'article a un autre lot
  const soonLimit = plusJours(today, 2);
  const activeLots = (lots ?? []).filter((l) => l.qte > 0 && !l.bloque);
  const rawExpiring = activeLots.filter(
    (l) => l.dlc != null && l.dlc >= today && l.dlc <= soonLimit,
  ).length;
  const rawExpired = activeLots.filter((l) => l.dlc != null && l.dlc < today).length;

  return {
    totalArticles: list.length,
    healthyCount,
    healthyPct: Math.round((healthyCount / list.length) * 100),
    lowStockCount,
    outOfStockCount,
    expiringSoonCount: Math.max(expiringSoonCount, rawExpiring),
    expiredCount: Math.max(expiredCount, rawExpired),
  };
}

export function computeDashboardExecutiveAnalytics(input: {
  today: string;
  series: VentesJour[] | null;
  sales: DashboardSale[] | null;
  articles: (StockArticle & { prixTTC?: number; origine?: "recette" | "revente" })[] | null;
  lots: StockLot[] | null;
  unitCostsByArticleId: Record<string, number | null>;
  openCreditsDa: number;
  cakeDepositsDa: number;
  cakeBalanceDa: number;
  targetFoodCostPct?: number;
}): DashboardExecutiveAnalytics {
  const series = input.series ?? [];
  const todayEntry = series.find((d) => d.day === input.today) ?? series.at(-1);
  const cashSummary = computeCashSummary(input.sales, input.today);
  const todayRevenueDa = round2(todayEntry?.ttc ?? cashSummary?.totalDa ?? 0);
  const todayTickets = todayEntry?.tickets ?? cashSummary?.tickets ?? 0;
  const avgTicketTodayDa =
    todayTickets > 0 && todayRevenueDa > 0 ? Math.round(todayRevenueDa / todayTickets) : null;

  const insight = dashboardInsights(input.series, input.articles, input.lots, input.today);
  const revenue7dDa =
    insight.thisWeek ??
    round2(
      series
        .filter((d) => d.day >= plusJours(input.today, -6) && d.day <= input.today)
        .reduce((sum, d) => sum + d.ttc, 0),
    );
  const prev7dRevenueDa =
    insight.lastWeek ??
    round2(
      series
        .filter((d) => d.day >= plusJours(input.today, -13) && d.day <= plusJours(input.today, -7))
        .reduce((sum, d) => sum + d.ttc, 0),
    );
  const weekGrowthPct =
    prev7dRevenueDa > 0
      ? Math.round(((revenue7dDa - prev7dRevenueDa) / prev7dRevenueDa) * 1000) / 10
      : null;

  const revenue30dDa = round2(
    series
      .filter((d) => d.day >= plusJours(input.today, -29) && d.day <= input.today)
      .reduce((sum, d) => sum + d.ttc, 0),
  );

  const profitability = computeProductProfitability({
    articles: input.articles,
    unitCostsByArticleId: input.unitCostsByArticleId,
    sales: input.sales,
    today: input.today,
    targetFoodCostPct: input.targetFoodCostPct,
  });

  // Marge brute pondérée sur 7 jours (ou moyenne des produits tarifés si 0 vente)
  const soldWithCost = profitability.filter((p) => p.revenue7dDa > 0 && p.profit7dDa != null);
  let weightedMarginPct: number | null = null;
  let estimatedProfit7dDa: number | null = null;
  if (soldWithCost.length > 0) {
    const revSum = soldWithCost.reduce((s, p) => s + p.revenue7dDa, 0);
    const profSum = soldWithCost.reduce((s, p) => s + (p.profit7dDa ?? 0), 0);
    estimatedProfit7dDa = round2(profSum);
    weightedMarginPct = revSum > 0 ? Math.round((profSum / revSum) * 1000) / 10 : null;
  } else {
    const pricedWithCost = profitability.filter((p) => p.margePct != null);
    if (pricedWithCost.length > 0) {
      weightedMarginPct =
        Math.round(
          (pricedWithCost.reduce((s, p) => s + (p.margePct ?? 0), 0) / pricedWithCost.length) * 10,
        ) / 10;
    }
  }
  const weightedFoodCostPct =
    weightedMarginPct != null ? Math.round((100 - weightedMarginPct) * 10) / 10 : null;

  const lowMarginProducts = profitability.filter(
    (p) => p.status === "critique" || p.status === "vigilance",
  );
  const lossMakingProducts = profitability.filter(
    (p) => p.margeDa != null && p.margeDa <= 0,
  );

  const topProducts = topSellingProducts(input.sales, input.articles, input.today, 7);
  const revenueSlices = computeRevenueSlices(topProducts, revenue7dDa);
  const paymentMix = computePaymentMix({
    sales: input.sales,
    openCreditsDa: input.openCreditsDa,
    cakeDepositsDa: input.cakeDepositsDa,
    cakeBalanceDa: input.cakeBalanceDa,
    today: input.today,
    days: 30,
  });
  const stockHealth = computeStockHealthSummary(input.articles, input.lots, input.today);

  return {
    todayRevenueDa,
    todayTickets,
    avgTicketTodayDa,
    revenue7dDa,
    prev7dRevenueDa,
    weekGrowthPct,
    revenue30dDa,
    weightedMarginPct,
    weightedFoodCostPct,
    estimatedProfit7dDa,
    profitability,
    lowMarginProducts,
    lossMakingProducts,
    revenueSlices,
    paymentMix,
    stockHealth,
  };
}

export function hasEligibleStock(lots: readonly StockLot[], articleId: string, today: string): boolean {
  return lots.some((l) => l.articleId === articleId && estLotEligible(l, today));
}
