import {
  estLotEligible,
  plusJours,
  type StockArticle,
  type StockLot,
  type WorkspaceSite,
} from "./workspace-data.ts";

export type MultiShopSale = {
  siteId: string;
  date: string;
  totalTTC: number;
  modePaiement?: string | null;
  lignes: { articleId: string; qty: number; totalTTC?: number }[];
};

export type MultiShopClosingLine = {
  articleId?: string;
  produit?: number;
  vendu?: number;
  reporte?: number;
  jete?: number;
  casse?: number;
  offert?: number;
  priceHT?: number;
};

export type MultiShopClosing = {
  siteId: string;
  date: string;
  revision: number;
  caisseBilan?: {
    fond_ouverture?: number;
    especes_attendues?: number;
    especes_comptees?: number;
    ecart?: number;
  } | null;
  lignes?: MultiShopClosingLine[];
};

export type MultiShopTransfer = {
  id: string;
  date: string;
  fromSiteId: string;
  toSiteId: string;
  articleId: string;
  qty: number;
};

export type MultiShopCake = {
  id: string;
  numero: string;
  siteId?: string | null;
  client: string;
  eventDate: string;
  portions: number;
  prixTotalDa: number;
  acompteDa: number;
  resteDa: number;
  statut: string;
};

export type ScopeMode = "all" | "single" | "compare";
export type PeriodDays = 7 | 14 | 30;

export interface BoutiqueSnapshot {
  siteId: string;
  label: string;
  rank: number;
  revenueTodayDa: number;
  ticketsToday: number;
  revenuePeriodDa: number;
  revenuePrevPeriodDa: number;
  growthPct: number | null;
  networkSharePct: number;
  ticketsPeriod: number;
  avgBasketDa: number;
  cashDa: number;
  transferDa: number;
  cashSharePct: number;
  closedToday: boolean;
  cashVarianceTodayDa: number | null;
  cashVariancePeriodDa: number;
  wasteRatePct: number | null;
  sellThroughPct: number | null;
  wasteValueDa: number;
  stockUnits: number;
  stockValueDa: number;
  lowStockCount: number;
  expiringSoonCount: number;
  activeCakesCount: number;
  cakesBalanceDa: number;
  transfersReceivedUnits: number;
  dailySeries: { day: string; ttc: number; tickets: number }[];
  topProducts: { id: string; nom: string; unite: string; qty: number; revenueDa: number }[];
}

export interface ExecutiveAnomaly {
  id: string;
  severity: "danger" | "warning" | "info";
  category: "caisse" | "perte" | "tendance" | "stock" | "cloture";
  siteId: string;
  siteLabel: string;
  title: string;
  detail: string;
  href: string;
}

export interface RebalanceSuggestion {
  id: string;
  articleId: string;
  articleNom: string;
  unite: string;
  fromSiteId: string;
  fromSiteLabel: string;
  fromStock: number;
  fromDaysCover: number;
  toSiteId: string;
  toSiteLabel: string;
  toStock: number;
  toDaysCover: number;
  suggestedQty: number;
}

export interface LabDispatchRow {
  articleId: string;
  articleNom: string;
  unite: string;
  totalRecommendedQty: number;
  byBoutique: {
    siteId: string;
    label: string;
    sharePct: number;
    recommendedQty: number;
    currentStock: number;
    avgDailySold: number;
  }[];
}

export interface ProductBoutiqueMatrixRow {
  articleId: string;
  articleNom: string;
  unite: string;
  totalQty: number;
  totalRevenueDa: number;
  leaderSiteId: string | null;
  leaderSiteLabel: string | null;
  cells: Record<string, { qty: number; revenueDa: number; sharePct: number }>;
}

export interface ComparisonGapInsight {
  label: string;
  leaderLabel: string;
  trailingLabel: string;
  summary: string;
}

export interface MultiBoutiqueAnalyticsResult {
  boutiques: WorkspaceSite[];
  selectedIds: string[];
  allSnapshots: BoutiqueSnapshot[];
  selectedSnapshots: BoutiqueSnapshot[];
  consolidated: {
    revenueTodayDa: number;
    ticketsToday: number;
    revenuePeriodDa: number;
    revenuePrevPeriodDa: number;
    growthPct: number | null;
    ticketsPeriod: number;
    avgBasketDa: number;
    cashDa: number;
    transferDa: number;
    cashVariancePeriodDa: number;
    avgWasteRatePct: number | null;
    avgSellThroughPct: number | null;
    wasteValueDa: number;
    closedTodayCount: number;
    totalBoutiquesCount: number;
    lowStockAlertsCount: number;
    expiringSoonCount: number;
    activeCakesCount: number;
    cakesBalanceDa: number;
    transfersReceivedUnits: number;
  };
  days: string[];
  anomalies: ExecutiveAnomaly[];
  rebalanceSuggestions: RebalanceSuggestion[];
  labDispatch: LabDispatchRow[];
  productMatrix: ProductBoutiqueMatrixRow[];
  gapInsights: ComparisonGapInsight[];
}

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export function buildMultiBoutiqueAnalytics(params: {
  sites: readonly WorkspaceSite[];
  sales: readonly MultiShopSale[];
  articles: readonly (StockArticle & { prixTTC?: number })[];
  lots: readonly StockLot[];
  closings: readonly MultiShopClosing[];
  transfers: readonly MultiShopTransfer[];
  cakes: readonly MultiShopCake[];
  today: string;
  periodDays: PeriodDays;
  mode: ScopeMode;
  selectedSiteIds: readonly string[];
}): MultiBoutiqueAnalyticsResult {
  const boutiques = params.sites.filter((s) => s.type === "boutique");
  const effectiveBoutiques = boutiques.length > 0 ? boutiques : [...params.sites];
  const boutiqueIds = new Set(effectiveBoutiques.map((b) => b.id));
  const fallbackBoutiqueId = effectiveBoutiques[0]?.id ?? "";

  const periodDays = params.periodDays;
  const startDay = plusJours(params.today, -(periodDays - 1));
  const prevEndDay = plusJours(startDay, -1);
  const prevStartDay = plusJours(startDay, -periodDays);
  const days = Array.from({ length: periodDays }, (_, idx) => plusJours(startDay, idx));
  const artById = new Map(params.articles.map((a) => [a.id, a]));
  const productArticles = params.articles.filter((a) => a.niveau === "produit");
  const dlcLimit = plusJours(params.today, 3);

  // Resolve active selection safely
  let selectedIds: string[];
  if (params.mode === "all") {
    selectedIds = effectiveBoutiques.map((b) => b.id);
  } else if (params.mode === "single") {
    const valid = params.selectedSiteIds.find((id) => boutiqueIds.has(id));
    selectedIds = valid ? [valid] : fallbackBoutiqueId ? [fallbackBoutiqueId] : [];
  } else {
    const valid = params.selectedSiteIds.filter((id) => boutiqueIds.has(id));
    if (valid.length >= 2) selectedIds = valid;
    else if (effectiveBoutiques.length >= 2) selectedIds = effectiveBoutiques.slice(0, Math.min(3, effectiveBoutiques.length)).map((b) => b.id);
    else selectedIds = effectiveBoutiques.map((b) => b.id);
  }

  // Group sales by boutique
  const salesByShop = new Map<string, MultiShopSale[]>();
  for (const b of effectiveBoutiques) salesByShop.set(b.id, []);
  for (const sale of params.sales) {
    const targetId = boutiqueIds.has(sale.siteId) ? sale.siteId : fallbackBoutiqueId;
    if (targetId) salesByShop.get(targetId)?.push(sale);
  }

  // Group latest revision closings per (siteId, date)
  const latestClosings = new Map<string, MultiShopClosing>();
  for (const c of params.closings) {
    const key = `${c.siteId}::${c.date.slice(0, 10)}`;
    const prev = latestClosings.get(key);
    if (!prev || c.revision > prev.revision) latestClosings.set(key, c);
  }

  // Group lots by boutique
  const lotsByShop = new Map<string, StockLot[]>();
  for (const b of effectiveBoutiques) lotsByShop.set(b.id, []);
  for (const l of params.lots) {
    if (boutiqueIds.has(l.siteId)) lotsByShop.get(l.siteId)?.push(l);
  }

  // Group active cakes by boutique
  const cakesByShop = new Map<string, MultiShopCake[]>();
  for (const b of effectiveBoutiques) cakesByShop.set(b.id, []);
  for (const cake of params.cakes) {
    if (cake.statut === "livre" || cake.statut === "annule") continue;
    const targetId = cake.siteId && boutiqueIds.has(cake.siteId) ? cake.siteId : fallbackBoutiqueId;
    if (targetId) cakesByShop.get(targetId)?.push(cake);
  }

  // Group incoming transfers within period by destination boutique
  const transfersByShop = new Map<string, number>();
  for (const t of params.transfers) {
    const d = t.date.slice(0, 10);
    if (d < startDay || d > params.today) continue;
    if (boutiqueIds.has(t.toSiteId)) {
      transfersByShop.set(t.toSiteId, round2((transfersByShop.get(t.toSiteId) ?? 0) + Number(t.qty || 0)));
    }
  }

  // Compute raw snapshots per boutique
  const rawSnapshots: BoutiqueSnapshot[] = effectiveBoutiques.map((shop) => {
    const shopSales = salesByShop.get(shop.id) ?? [];
    const dayMap = new Map(days.map((day) => [day, { day, ttcCents: 0, tickets: 0 }]));

    let revTodayCents = 0;
    let ticketsToday = 0;
    let revPeriodCents = 0;
    let ticketsPeriod = 0;
    let revPrevCents = 0;
    let cashCents = 0;
    let transferCents = 0;

    const prodAgg = new Map<string, { qty: number; rev: number }>();

    for (const s of shopSales) {
      const d = s.date.slice(0, 10);
      const cents = Math.round((Number(s.totalTTC || 0) + Number.EPSILON) * 100);
      if (!Number.isFinite(cents) || cents < 0) continue;

      if (d === params.today) {
        revTodayCents += cents;
        ticketsToday += 1;
      }
      if (d >= startDay && d <= params.today) {
        revPeriodCents += cents;
        ticketsPeriod += 1;
        if (s.modePaiement === "cheque_virement" || s.modePaiement === "carte") {
          transferCents += cents;
        } else {
          cashCents += cents;
        }
        const slot = dayMap.get(d);
        if (slot) {
          slot.ttcCents += cents;
          slot.tickets += 1;
        }
        for (const line of s.lignes) {
          if (!Number.isFinite(line.qty) || line.qty <= 0) continue;
          const art = artById.get(line.articleId);
          const lineRev =
            line.totalTTC != null && Number.isFinite(line.totalTTC)
              ? line.totalTTC
              : (art?.prixTTC ?? 0) * line.qty;
          const cur = prodAgg.get(line.articleId) ?? { qty: 0, rev: 0 };
          prodAgg.set(line.articleId, {
            qty: cur.qty + line.qty,
            rev: cur.rev + lineRev,
          });
        }
      } else if (d >= prevStartDay && d <= prevEndDay) {
        revPrevCents += cents;
      }
    }

    // Closings, waste, sell-through & cash drawer variance
    let closedToday = false;
    let cashVarianceTodayDa: number | null = null;
    let cashVariancePeriodDa = 0;
    let sumProduced = 0;
    let sumSold = 0;
    let sumWasted = 0;
    let wasteValueDa = 0;

    for (const closing of latestClosings.values()) {
      if (closing.siteId !== shop.id) continue;
      const d = closing.date.slice(0, 10);
      if (d === params.today) {
        closedToday = true;
        if (closing.caisseBilan && typeof closing.caisseBilan.ecart === "number") {
          cashVarianceTodayDa = round2(closing.caisseBilan.ecart);
        }
      }
      if (d >= startDay && d <= params.today) {
        if (closing.caisseBilan && typeof closing.caisseBilan.ecart === "number") {
          cashVariancePeriodDa = round2(cashVariancePeriodDa + closing.caisseBilan.ecart);
        }
        for (const ln of closing.lignes ?? []) {
          const prod = Math.max(0, Number(ln.produit ?? 0));
          const vendu = Math.max(0, Number(ln.vendu ?? 0));
          const waste = Math.max(0, Number(ln.jete ?? 0)) + Math.max(0, Number(ln.casse ?? 0));
          const art = ln.articleId ? artById.get(ln.articleId) : undefined;
          const unitVal = Number(ln.priceHT ?? art?.prixTTC ?? 0);
          sumProduced += prod;
          sumSold += vendu;
          sumWasted += waste;
          wasteValueDa += waste * unitVal;
        }
      }
    }

    // Stock health in this boutique
    const shopLots = lotsByShop.get(shop.id) ?? [];
    const eligibleQtyByArticle = new Map<string, number>();
    let expiringSoonCount = 0;
    let stockUnits = 0;
    let stockValueDa = 0;

    for (const lot of shopLots) {
      if (!estLotEligible(lot, params.today)) continue;
      stockUnits += lot.qte;
      const art = artById.get(lot.articleId);
      stockValueDa += lot.qte * (art?.prixTTC ?? 0);
      eligibleQtyByArticle.set(lot.articleId, (eligibleQtyByArticle.get(lot.articleId) ?? 0) + lot.qte);
      if (lot.dlc && lot.dlc.slice(0, 10) <= dlcLimit) {
        expiringSoonCount += 1;
      }
    }

    let lowStockCount = 0;
    for (const prod of productArticles) {
      const q = eligibleQtyByArticle.get(prod.id) ?? 0;
      if (q <= Number(prod.seuil)) lowStockCount += 1;
    }

    const shopCakes = cakesByShop.get(shop.id) ?? [];
    const cakesBalanceDa = round2(shopCakes.reduce((s, c) => s + Math.max(0, c.resteDa), 0));

    const revenuePeriodDa = revPeriodCents / 100;
    const revenuePrevPeriodDa = revPrevCents / 100;
    const growthPct =
      revenuePrevPeriodDa > 0
        ? round2(((revenuePeriodDa - revenuePrevPeriodDa) / revenuePrevPeriodDa) * 100)
        : null;
    const avgBasketDa = ticketsPeriod > 0 ? round2(revenuePeriodDa / ticketsPeriod) : 0;
    const cashSharePct = revPeriodCents > 0 ? round2((cashCents / revPeriodCents) * 100) : 100;
    const wasteRatePct = sumProduced > 0 ? round2((sumWasted / sumProduced) * 100) : null;
    const sellThroughPct = sumProduced > 0 ? round2((sumSold / sumProduced) * 100) : null;

    const topProducts = [...prodAgg.entries()]
      .map(([id, agg]) => {
        const art = artById.get(id);
        return {
          id,
          nom: art?.nom ?? "Produit",
          unite: art?.unite ?? "pcs",
          qty: round2(agg.qty),
          revenueDa: round2(agg.rev),
        };
      })
      .sort((a, b) => b.revenueDa - a.revenueDa || b.qty - a.qty)
      .slice(0, 5);

    return {
      siteId: shop.id,
      label: shop.label,
      rank: 1,
      revenueTodayDa: revTodayCents / 100,
      ticketsToday,
      revenuePeriodDa,
      revenuePrevPeriodDa,
      growthPct,
      networkSharePct: 0,
      ticketsPeriod,
      avgBasketDa,
      cashDa: cashCents / 100,
      transferDa: transferCents / 100,
      cashSharePct,
      closedToday,
      cashVarianceTodayDa,
      cashVariancePeriodDa: round2(cashVariancePeriodDa),
      wasteRatePct,
      sellThroughPct,
      wasteValueDa: round2(wasteValueDa),
      stockUnits: round2(stockUnits),
      stockValueDa: round2(stockValueDa),
      lowStockCount,
      expiringSoonCount,
      activeCakesCount: shopCakes.length,
      cakesBalanceDa,
      transfersReceivedUnits: transfersByShop.get(shop.id) ?? 0,
      dailySeries: days.map((day) => {
        const slot = dayMap.get(day)!;
        return { day, ttc: slot.ttcCents / 100, tickets: slot.tickets };
      }),
      topProducts,
    };
  });

  // Compute network rank and share %
  const totalNetworkPeriodDa = rawSnapshots.reduce((sum, s) => sum + s.revenuePeriodDa, 0);
  const rankedOrder = rawSnapshots
    .slice()
    .sort((a, b) => b.revenuePeriodDa - a.revenuePeriodDa || a.label.localeCompare(b.label, "fr"));
  const rankById = new Map(rankedOrder.map((s, idx) => [s.siteId, idx + 1]));

  const allSnapshots: BoutiqueSnapshot[] = rawSnapshots.map((s) => ({
    ...s,
    rank: rankById.get(s.siteId) ?? 1,
    networkSharePct:
      totalNetworkPeriodDa > 0 ? round2((s.revenuePeriodDa / totalNetworkPeriodDa) * 100) : 0,
  }));

  const selectedSet = new Set(selectedIds);
  const selectedSnapshots = allSnapshots.filter((s) => selectedSet.has(s.siteId));

  // Consolidated metrics for the active selection
  const revenueTodayDa = round2(selectedSnapshots.reduce((s, b) => s + b.revenueTodayDa, 0));
  const ticketsToday = selectedSnapshots.reduce((s, b) => s + b.ticketsToday, 0);
  const revenuePeriodDa = round2(selectedSnapshots.reduce((s, b) => s + b.revenuePeriodDa, 0));
  const revenuePrevPeriodDa = round2(selectedSnapshots.reduce((s, b) => s + b.revenuePrevPeriodDa, 0));
  const growthPct =
    revenuePrevPeriodDa > 0
      ? round2(((revenuePeriodDa - revenuePrevPeriodDa) / revenuePrevPeriodDa) * 100)
      : null;
  const ticketsPeriod = selectedSnapshots.reduce((s, b) => s + b.ticketsPeriod, 0);
  const avgBasketDa = ticketsPeriod > 0 ? round2(revenuePeriodDa / ticketsPeriod) : 0;
  const cashDa = round2(selectedSnapshots.reduce((s, b) => s + b.cashDa, 0));
  const transferDa = round2(selectedSnapshots.reduce((s, b) => s + b.transferDa, 0));
  const cashVariancePeriodDa = round2(selectedSnapshots.reduce((s, b) => s + b.cashVariancePeriodDa, 0));
  const wasteSnapshots = selectedSnapshots.filter((b) => b.wasteRatePct !== null);
  const avgWasteRatePct =
    wasteSnapshots.length > 0
      ? round2(wasteSnapshots.reduce((s, b) => s + (b.wasteRatePct ?? 0), 0) / wasteSnapshots.length)
      : null;
  const stSnapshots = selectedSnapshots.filter((b) => b.sellThroughPct !== null);
  const avgSellThroughPct =
    stSnapshots.length > 0
      ? round2(stSnapshots.reduce((s, b) => s + (b.sellThroughPct ?? 0), 0) / stSnapshots.length)
      : null;
  const wasteValueDa = round2(selectedSnapshots.reduce((s, b) => s + b.wasteValueDa, 0));

  // Executive Anomaly & Exception Radar (scoped to selected boutiques)
  const anomalies: ExecutiveAnomaly[] = [];
  for (const snap of selectedSnapshots) {
    if (snap.cashVarianceTodayDa !== null && Math.abs(snap.cashVarianceTodayDa) >= 200) {
      anomalies.push({
        id: `cash-${snap.siteId}`,
        severity: snap.cashVarianceTodayDa < 0 ? "danger" : "warning",
        category: "caisse",
        siteId: snap.siteId,
        siteLabel: snap.label,
        title: `Écart de caisse aujourd’hui (${snap.cashVarianceTodayDa > 0 ? "+" : ""}${snap.cashVarianceTodayDa} DA)`,
        detail:
          snap.cashVarianceTodayDa < 0
            ? `Manque constaté au comptage du tiroir sur ${snap.label}. Vérifiez les tickets et avoirs du jour.`
            : `Surplus de tiroir constaté sur ${snap.label}. Contrôlez les rendus monnaie et acomptes.`,
        href: "/cloture",
      });
    }
    if (snap.wasteRatePct !== null && snap.wasteRatePct >= 8) {
      anomalies.push({
        id: `waste-${snap.siteId}`,
        severity: snap.wasteRatePct >= 14 ? "danger" : "warning",
        category: "perte",
        siteId: snap.siteId,
        siteLabel: snap.label,
        title: `Taux de perte élevé (${snap.wasteRatePct.toFixed(1)} %)`,
        detail: `${snap.wasteValueDa.toLocaleString("fr-FR")} DA de produits jetés ou cassés sur ${periodDays} j. Ajustez les quantités transférées depuis le labo.`,
        href: "/cloture",
      });
    }
    if (snap.growthPct !== null && snap.growthPct <= -15) {
      anomalies.push({
        id: `growth-${snap.siteId}`,
        severity: "warning",
        category: "tendance",
        siteId: snap.siteId,
        siteLabel: snap.label,
        title: `Baisse d’activité (${snap.growthPct.toFixed(1)} % vs période préc.)`,
        detail: `Le chiffre d’affaires recule sur ${snap.label}. Comparez le mix produit et les ruptures vitrine.`,
        href: "/caisse",
      });
    }
    if (snap.expiringSoonCount > 0) {
      anomalies.push({
        id: `dlc-${snap.siteId}`,
        severity: "warning",
        category: "stock",
        siteId: snap.siteId,
        siteLabel: snap.label,
        title: `${snap.expiringSoonCount} lot${snap.expiringSoonCount > 1 ? "s" : ""} DLC proche (<= 3 j)`,
        detail: `Mettez ces lots en priorité vitrine ou en offre fin de journée sur ${snap.label}.`,
        href: "/stocks?filtre=alerte",
      });
    }
    if (!snap.closedToday && snap.ticketsToday > 0) {
      anomalies.push({
        id: `close-${snap.siteId}`,
        severity: "info",
        category: "cloture",
        siteId: snap.siteId,
        siteLabel: snap.label,
        title: "Clôture du soir non encore validée",
        detail: `${snap.ticketsToday} ticket${snap.ticketsToday > 1 ? "s" : ""} encaissé${snap.ticketsToday > 1 ? "s" : ""} aujourd’hui sur ${snap.label} — comptage tiroir en attente.`,
        href: "/cloture",
      });
    }
  }
  const severityRank = { danger: 0, warning: 1, info: 2 };
  anomalies.sort((a, b) => severityRank[a.severity] - severityRank[b.severity]);

  // 7-day sales velocity per (article, boutique) for Smart Rebalancing & Labo Dispatch Split
  const velStart = plusJours(params.today, -6);
  const velByArtShop = new Map<string, Map<string, number>>();
  for (const s of params.sales) {
    const d = s.date.slice(0, 10);
    if (d < velStart || d > params.today) continue;
    const shopId = boutiqueIds.has(s.siteId) ? s.siteId : fallbackBoutiqueId;
    if (!shopId) continue;
    for (const l of s.lignes) {
      if (!Number.isFinite(l.qty) || l.qty <= 0) continue;
      let m = velByArtShop.get(l.articleId);
      if (!m) {
        m = new Map();
        velByArtShop.set(l.articleId, m);
      }
      m.set(shopId, (m.get(shopId) ?? 0) + l.qty);
    }
  }

  const stockByArtShop = new Map<string, Map<string, number>>();
  for (const lot of params.lots) {
    if (!boutiqueIds.has(lot.siteId) || !estLotEligible(lot, params.today)) continue;
    let m = stockByArtShop.get(lot.articleId);
    if (!m) {
      m = new Map();
      stockByArtShop.set(lot.articleId, m);
    }
    m.set(lot.siteId, (m.get(lot.siteId) ?? 0) + lot.qte);
  }

  // Brilliant Feature 1: Smart Inter-Boutique Stock Rebalancing Suggestions
  const rebalanceSuggestions: RebalanceSuggestion[] = [];
  if (effectiveBoutiques.length >= 2) {
    for (const art of productArticles) {
      const shopMetrics = effectiveBoutiques.map((b) => {
        const sold7d = velByArtShop.get(art.id)?.get(b.id) ?? 0;
        const avgDaily = sold7d / 7;
        const stock = stockByArtShop.get(art.id)?.get(b.id) ?? 0;
        const daysCover = avgDaily > 0 ? stock / avgDaily : stock > 0 ? 99 : 0;
        return { shop: b, avgDaily, stock, daysCover };
      });
      const needy = shopMetrics
        .filter((m) => m.avgDaily >= 0.5 && m.daysCover < 1.5)
        .sort((a, b) => a.daysCover - b.daysCover);
      const donors = shopMetrics
        .filter((m) => m.stock >= 6 && m.daysCover >= 3.5)
        .sort((a, b) => b.daysCover - a.daysCover);

      if (needy.length > 0 && donors.length > 0) {
        const to = needy[0];
        const from = donors[0];
        if (to.shop.id !== from.shop.id) {
          const targetNeed = Math.max(1, Math.ceil(to.avgDaily * 2 - to.stock));
          const maxSpare = Math.floor(from.stock - from.avgDaily * 2);
          const suggestedQty = Math.min(targetNeed, maxSpare);
          if (suggestedQty >= 2) {
            rebalanceSuggestions.push({
              id: `${art.id}-${from.shop.id}-${to.shop.id}`,
              articleId: art.id,
              articleNom: art.nom,
              unite: art.unite,
              fromSiteId: from.shop.id,
              fromSiteLabel: from.shop.label,
              fromStock: round2(from.stock),
              fromDaysCover: round2(from.daysCover),
              toSiteId: to.shop.id,
              toSiteLabel: to.shop.label,
              toStock: round2(to.stock),
              toDaysCover: round2(to.daysCover),
              suggestedQty,
            });
          }
        }
      }
    }
  }

  // Brilliant Feature 2: Central Labo Dispatch Split Recommendation per Boutique
  const labDispatch: LabDispatchRow[] = productArticles
    .map((art) => {
      const rows = selectedSnapshots.map((snap) => {
        const sold7d = velByArtShop.get(art.id)?.get(snap.siteId) ?? 0;
        const avgDailySold = round2(sold7d / 7);
        const currentStock = round2(stockByArtShop.get(art.id)?.get(snap.siteId) ?? 0);
        // Recommended morning batch: cover 1.5 days of demand minus current stock
        const rawNeed = Math.max(0, Math.ceil(avgDailySold * 1.5 - currentStock));
        return {
          siteId: snap.siteId,
          label: snap.label,
          avgDailySold,
          currentStock,
          recommendedQty: rawNeed,
        };
      });
      const totalSoldDaily = rows.reduce((s, r) => s + r.avgDailySold, 0);
      const totalRecommendedQty = rows.reduce((s, r) => s + r.recommendedQty, 0);
      return {
        articleId: art.id,
        articleNom: art.nom,
        unite: art.unite,
        totalRecommendedQty,
        totalSoldDaily,
        byBoutique: rows.map((r) => ({
          ...r,
          sharePct:
            totalRecommendedQty > 0
              ? Math.round((r.recommendedQty / totalRecommendedQty) * 100)
              : totalSoldDaily > 0
                ? Math.round((r.avgDailySold / totalSoldDaily) * 100)
                : 0,
        })),
      };
    })
    .filter((r) => r.totalSoldDaily > 0 || r.totalRecommendedQty > 0)
    .sort((a, b) => b.totalRecommendedQty - a.totalRecommendedQty || b.totalSoldDaily - a.totalSoldDaily)
    .slice(0, 6)
    .map(({ totalSoldDaily: _tsd, ...rest }) => rest);

  // Brilliant Feature 3: Product × Boutique Performance Matrix
  const matrixMap = new Map<string, Record<string, { qty: number; revenueDa: number }>>();
  for (const snap of selectedSnapshots) {
    const shopSales = salesByShop.get(snap.siteId) ?? [];
    for (const s of shopSales) {
      const d = s.date.slice(0, 10);
      if (d < startDay || d > params.today) continue;
      for (const l of s.lignes) {
        if (!Number.isFinite(l.qty) || l.qty <= 0) continue;
        const art = artById.get(l.articleId);
        const rev =
          l.totalTTC != null && Number.isFinite(l.totalTTC)
            ? l.totalTTC
            : (art?.prixTTC ?? 0) * l.qty;
        const row = matrixMap.get(l.articleId) ?? {};
        const cell = row[snap.siteId] ?? { qty: 0, revenueDa: 0 };
        row[snap.siteId] = { qty: cell.qty + l.qty, revenueDa: cell.revenueDa + rev };
        matrixMap.set(l.articleId, row);
      }
    }
  }

  const productMatrix: ProductBoutiqueMatrixRow[] = [...matrixMap.entries()]
    .map(([articleId, rawCells]) => {
      const art = artById.get(articleId);
      let totalQty = 0;
      let totalRevenueDa = 0;
      let leaderSiteId: string | null = null;
      let leaderRev = -1;

      for (const snap of selectedSnapshots) {
        const c = rawCells[snap.siteId];
        if (c) {
          totalQty += c.qty;
          totalRevenueDa += c.revenueDa;
          if (c.revenueDa > leaderRev) {
            leaderRev = c.revenueDa;
            leaderSiteId = snap.siteId;
          }
        }
      }

      const cells: Record<string, { qty: number; revenueDa: number; sharePct: number }> = {};
      for (const snap of selectedSnapshots) {
        const c = rawCells[snap.siteId] ?? { qty: 0, revenueDa: 0 };
        cells[snap.siteId] = {
          qty: round2(c.qty),
          revenueDa: round2(c.revenueDa),
          sharePct: totalRevenueDa > 0 ? Math.round((c.revenueDa / totalRevenueDa) * 100) : 0,
        };
      }

      return {
        articleId,
        articleNom: art?.nom ?? "Produit",
        unite: art?.unite ?? "pcs",
        totalQty: round2(totalQty),
        totalRevenueDa: round2(totalRevenueDa),
        leaderSiteId,
        leaderSiteLabel: selectedSnapshots.find((s) => s.siteId === leaderSiteId)?.label ?? null,
        cells,
      };
    })
    .sort((a, b) => b.totalRevenueDa - a.totalRevenueDa || b.totalQty - a.totalQty)
    .slice(0, 6);

  // Gap Insights when comparing 2+ boutiques
  const gapInsights: ComparisonGapInsight[] = [];
  if (selectedSnapshots.length >= 2) {
    const byRev = selectedSnapshots.slice().sort((a, b) => b.revenuePeriodDa - a.revenuePeriodDa);
    const topRev = byRev[0];
    const lowRev = byRev[byRev.length - 1];
    if (topRev.revenuePeriodDa > 0 && lowRev.revenuePeriodDa > 0 && topRev.siteId !== lowRev.siteId) {
      const pct = Math.round(((topRev.revenuePeriodDa - lowRev.revenuePeriodDa) / lowRev.revenuePeriodDa) * 100);
      gapInsights.push({
        label: "Chiffre d’affaires",
        leaderLabel: topRev.label,
        trailingLabel: lowRev.label,
        summary: `${topRev.label} génère +${pct} % de CA de plus que ${lowRev.label} sur ${periodDays} j.`,
      });
    }

    const withBasket = selectedSnapshots.filter((s) => s.avgBasketDa > 0).sort((a, b) => b.avgBasketDa - a.avgBasketDa);
    if (withBasket.length >= 2) {
      const topB = withBasket[0];
      const lowB = withBasket[withBasket.length - 1];
      const diffDa = Math.round(topB.avgBasketDa - lowB.avgBasketDa);
      if (diffDa > 0) {
        gapInsights.push({
          label: "Panier moyen",
          leaderLabel: topB.label,
          trailingLabel: lowB.label,
          summary: `Panier moyen supérieur de +${diffDa.toLocaleString("fr-FR")} DA sur ${topB.label} vs ${lowB.label}.`,
        });
      }
    }

    const withWaste = selectedSnapshots
      .filter((s) => s.wasteRatePct !== null)
      .sort((a, b) => (a.wasteRatePct ?? 0) - (b.wasteRatePct ?? 0));
    if (withWaste.length >= 2) {
      const bestW = withWaste[0];
      const worstW = withWaste[withWaste.length - 1];
      const diffPts = round2((worstW.wasteRatePct ?? 0) - (bestW.wasteRatePct ?? 0));
      if (diffPts >= 0.5) {
        gapInsights.push({
          label: "Maîtrise des pertes",
          leaderLabel: bestW.label,
          trailingLabel: worstW.label,
          summary: `${bestW.label} perd ${diffPts.toFixed(1)} pts de moins que ${worstW.label} (${bestW.wasteRatePct?.toFixed(1)} % vs ${worstW.wasteRatePct?.toFixed(1)} %).`,
        });
      }
    }
  }

  return {
    boutiques: effectiveBoutiques,
    selectedIds,
    allSnapshots,
    selectedSnapshots,
    consolidated: {
      revenueTodayDa,
      ticketsToday,
      revenuePeriodDa,
      revenuePrevPeriodDa,
      growthPct,
      ticketsPeriod,
      avgBasketDa,
      cashDa,
      transferDa,
      cashVariancePeriodDa,
      avgWasteRatePct,
      avgSellThroughPct,
      wasteValueDa,
      closedTodayCount: selectedSnapshots.filter((s) => s.closedToday).length,
      totalBoutiquesCount: selectedSnapshots.length,
      lowStockAlertsCount: selectedSnapshots.reduce((s, b) => s + b.lowStockCount, 0),
      expiringSoonCount: selectedSnapshots.reduce((s, b) => s + b.expiringSoonCount, 0),
      activeCakesCount: selectedSnapshots.reduce((s, b) => s + b.activeCakesCount, 0),
      cakesBalanceDa: round2(selectedSnapshots.reduce((s, b) => s + b.cakesBalanceDa, 0)),
      transfersReceivedUnits: round2(selectedSnapshots.reduce((s, b) => s + b.transfersReceivedUnits, 0)),
    },
    days,
    anomalies,
    rebalanceSuggestions,
    labDispatch,
    productMatrix,
    gapInsights,
  };
}

function escapeCsvCell(v: string | number | null): string {
  const s = v === null || v === undefined ? "" : String(v);
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[;"\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function buildComparisonCsv(
  snapshots: readonly BoutiqueSnapshot[],
  periodDays: PeriodDays,
  today: string,
): string {
  const headers = [
    "Boutique",
    "Rang",
    `CA Aujourd'hui (${today}) DA`,
    `CA ${periodDays}j DA`,
    "Part Reseau %",
    "Evolution %",
    `Tickets ${periodDays}j`,
    "Panier Moyen DA",
    "Especes DA",
    "Virement/Cheque DA",
    "Taux Perte %",
    "Taux Ecoulement %",
    "Ecart Caisse Periode DA",
    "Cloture Jour",
    "Alertes Stock",
    "Commandes Gateaux",
    "Reste Gateaux DA",
    "Transferts Recus",
  ];

  const rows = snapshots.map((s) =>
    [
      s.label,
      `#${s.rank}`,
      s.revenueTodayDa,
      s.revenuePeriodDa,
      s.networkSharePct,
      s.growthPct ?? "",
      s.ticketsPeriod,
      s.avgBasketDa,
      s.cashDa,
      s.transferDa,
      s.wasteRatePct ?? "",
      s.sellThroughPct ?? "",
      s.cashVariancePeriodDa,
      s.closedToday ? "Oui" : "Non",
      s.lowStockCount,
      s.activeCakesCount,
      s.cakesBalanceDa,
      s.transfersReceivedUnits,
    ]
      .map(escapeCsvCell)
      .join(";"),
  );

  return "\uFEFF" + [headers.map(escapeCsvCell).join(";"), ...rows].join("\n");
}
