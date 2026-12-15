import {
  estLotEligible,
  plusJours,
  type StockArticle,
  type StockLot,
  type WorkspaceSite,
} from "./workspace-data.ts";
import { extractSalePaymentBreakdown } from "./daily-cash-truth.ts";

export type MultiShopSale = {
  /** Nombre réel de tickets pour une ligne agrégée SQL ; 0 pour les lignes produits. */
  ticketCount?: number;
  shift?: "matin" | "soir" | null;
  siteId: string;
  date: string;
  totalTTC: number;
  modePaiement?: string | null;
  paiementsDetail?: unknown;
  venteACredit?: boolean;
  lignes: { articleId: string; qty: number; totalTTC?: number }[];
};

export type MultiShopAvoir = {
  siteId: string;
  date: string;
  totalTTC: number;
  modeRetour?: string | null;
};

export type MultiShopDrawerOut = {
  siteId?: string | null;
  date: string;
  amountDa: number;
  kind?: string | null;
  category?: string | null;
};

export type MultiShopLoss = {
  siteId?: string | null;
  date: string;
  amountDa: number;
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
  shift?: "matin" | "soir" | null;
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

/** Un site de type laboratoire : `laboratoire` en base Supabase, `labo` en démo / fixtures. */
const estSiteLaboratoire = (site: WorkspaceSite): boolean => {
  const t = (site.type ?? "").toLowerCase();
  return t === "laboratoire" || t === "labo";
};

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
  cardDa: number;
  mobileDa: number;
  transferDa: number;
  creditDa: number;
  avoirsPeriodDa: number;
  drawerExpensesDa: number;
  lossesDa: number;
  cashSharePct: number;
  closedToday: boolean;
  cashVarianceTodayDa: number | null;
  cashVariancePeriodDa: number;
  producedUnits: number;
  soldUnits: number;
  wastedUnits: number;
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
    cardDa: number;
    mobileDa: number;
    transferDa: number;
    creditDa: number;
    avoirsPeriodDa: number;
    drawerExpensesDa: number;
    lossesDa: number;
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
/** Conversion Dinars → centimes entiers : supprime toute dérive IEEE-754. */
const cents = (n: number) => Math.round((Number(n) + Number.EPSILON) * 100);

export function buildMultiBoutiqueAnalytics(params: {
  sites: readonly WorkspaceSite[];
  sales: readonly MultiShopSale[];
  articles: readonly (StockArticle & { prixTTC?: number })[];
  lots: readonly StockLot[];
  closings: readonly MultiShopClosing[];
  transfers: readonly MultiShopTransfer[];
  cakes: readonly MultiShopCake[];
  avoirs?: readonly MultiShopAvoir[];
  drawerCashOuts?: readonly MultiShopDrawerOut[];
  losses?: readonly MultiShopLoss[];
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
    else if (effectiveBoutiques.length >= 2)
      selectedIds = effectiveBoutiques.slice(0, Math.min(3, effectiveBoutiques.length)).map((b) => b.id);
    else selectedIds = effectiveBoutiques.map((b) => b.id);
  }

  // Single-pass O(N) aggregation over all sales (period KPIs + daily series + product mix + 7-day velocity)
  const velStart = plusJours(params.today, -6);
  const velByArtShop = new Map<string, Map<string, number>>();
  const shopLabelById = new Map(effectiveBoutiques.map((b) => [b.id, b.label]));

  type ShopSalesAcc = {
    revTodayCents: number;
    ticketsToday: number;
    revPeriodCents: number;
    ticketsPeriod: number;
    revPrevCents: number;
    cashCents: number;
    cardCents: number;
    mobileCents: number;
    transferCents: number;
    creditCents: number;
    avoirsPeriodCents: number;
    drawerExpensesCents: number;
    lossesCents: number;
    dayMap: Map<string, { day: string; ttcCents: number; tickets: number }>;
    prodAgg: Map<string, { qty: number; revCents: number }>;
  };

  const accByShop = new Map<string, ShopSalesAcc>();
  for (const b of effectiveBoutiques) {
    accByShop.set(b.id, {
      revTodayCents: 0,
      ticketsToday: 0,
      revPeriodCents: 0,
      ticketsPeriod: 0,
      revPrevCents: 0,
      cashCents: 0,
      cardCents: 0,
      mobileCents: 0,
      transferCents: 0,
      creditCents: 0,
      avoirsPeriodCents: 0,
      drawerExpensesCents: 0,
      lossesCents: 0,
      dayMap: new Map(days.map((day) => [day, { day, ttcCents: 0, tickets: 0 }])),
      prodAgg: new Map(),
    });
  }

  for (const sale of params.sales) {
    const targetId = boutiqueIds.has(sale.siteId) ? sale.siteId : fallbackBoutiqueId;
    if (!targetId) continue;
    const acc = accByShop.get(targetId);
    if (!acc) continue;

    const d = sale.date.slice(0, 10);
    const amountCents = cents(sale.totalTTC || 0);
    const inPeriod = d >= startDay && d <= params.today;
    const inVel7d = d >= velStart && d <= params.today;

    if (Number.isFinite(amountCents) && amountCents >= 0) {
      if (d === params.today) {
        acc.revTodayCents += amountCents;
        acc.ticketsToday += sale.ticketCount ?? 1;
      }
      if (inPeriod) {
        acc.revPeriodCents += amountCents;
        acc.ticketsPeriod += sale.ticketCount ?? 1;
        const breakdown = extractSalePaymentBreakdown({
          totalTtc: sale.totalTTC || 0,
          modePaiement: sale.modePaiement,
          paiementsDetail: sale.paiementsDetail,
          venteACredit: sale.venteACredit,
        });
        acc.cashCents += cents(breakdown.especes);
        acc.cardCents += cents(breakdown.carte);
        acc.mobileCents += cents(breakdown.mobile);
        acc.transferCents += cents(breakdown.chequeVirement);
        acc.creditCents += cents(breakdown.credit);
        const slot = acc.dayMap.get(d);
        if (slot) {
          slot.ttcCents += amountCents;
          slot.tickets += sale.ticketCount ?? 1;
        }
      } else if (d >= prevStartDay && d <= prevEndDay) {
        acc.revPrevCents += amountCents;
      }
    }

    if (inPeriod || inVel7d) {
      for (const line of sale.lignes) {
        if (!Number.isFinite(line.qty) || line.qty <= 0) continue;
        if (inPeriod) {
          const art = artById.get(line.articleId);
          const lineRev =
            line.totalTTC != null && Number.isFinite(line.totalTTC)
              ? line.totalTTC
              : (art?.prixTTC ?? 0) * line.qty;
          const lineRevCents = cents(lineRev);
          const cur = acc.prodAgg.get(line.articleId);
          if (cur) {
            cur.qty += line.qty;
            cur.revCents += Number.isFinite(lineRevCents) ? lineRevCents : 0;
          } else {
            acc.prodAgg.set(line.articleId, {
              qty: line.qty,
              revCents: Number.isFinite(lineRevCents) ? lineRevCents : 0,
            });
          }
        }
        if (inVel7d) {
          let m = velByArtShop.get(line.articleId);
          if (!m) {
            m = new Map();
            velByArtShop.set(line.articleId, m);
          }
          m.set(targetId, (m.get(targetId) ?? 0) + line.qty);
        }
      }
    }
  }

  // ML-14 : déduire les avoirs (hors échanges neutres) du CA net & série journalière
  for (const avoir of params.avoirs ?? []) {
    if ((avoir.modeRetour ?? "").trim().toLowerCase() === "echange") continue;
    const targetId = boutiqueIds.has(avoir.siteId) ? avoir.siteId : fallbackBoutiqueId;
    if (!targetId) continue;
    const acc = accByShop.get(targetId);
    if (!acc) continue;
    const d = avoir.date.slice(0, 10);
    const amountCents = cents(Math.max(0, Number(avoir.totalTTC) || 0));
    if (!Number.isFinite(amountCents) || amountCents <= 0) continue;
    if (d === params.today) {
      acc.revTodayCents = Math.max(0, acc.revTodayCents - amountCents);
    }
    if (d >= startDay && d <= params.today) {
      acc.revPeriodCents = Math.max(0, acc.revPeriodCents - amountCents);
      acc.avoirsPeriodCents += amountCents;
      const slot = acc.dayMap.get(d);
      if (slot) {
        slot.ttcCents = Math.max(0, slot.ttcCents - amountCents);
      }
    } else if (d >= prevStartDay && d <= prevEndDay) {
      acc.revPrevCents = Math.max(0, acc.revPrevCents - amountCents);
    }
  }

  // ML-14 : intégrer les sorties tiroir hors retraits patron (dépenses réelles)
  for (const out of params.drawerCashOuts ?? []) {
    const kind = (out.kind ?? out.category ?? "").trim().toLowerCase();
    if (kind === "retrait_patron") continue;
    const targetId = out.siteId && boutiqueIds.has(out.siteId) ? out.siteId : fallbackBoutiqueId;
    if (!targetId) continue;
    const acc = accByShop.get(targetId);
    if (!acc) continue;
    const d = out.date.slice(0, 10);
    if (d < startDay || d > params.today) continue;
    const amountCents = cents(Math.max(0, Number(out.amountDa) || 0));
    if (Number.isFinite(amountCents) && amountCents > 0) {
      acc.drawerExpensesCents += amountCents;
    }
  }

  // ML-14 : intégrer les pertes valorisées
  for (const loss of params.losses ?? []) {
    const targetId = loss.siteId && boutiqueIds.has(loss.siteId) ? loss.siteId : fallbackBoutiqueId;
    if (!targetId) continue;
    const acc = accByShop.get(targetId);
    if (!acc) continue;
    const d = loss.date.slice(0, 10);
    if (d < startDay || d > params.today) continue;
    const amountCents = cents(Math.max(0, Number(loss.amountDa) || 0));
    if (Number.isFinite(amountCents) && amountCents > 0) {
      acc.lossesCents += amountCents;
    }
  }

  // Group latest revision closings per (siteId, date), then index by siteId in O(C)
  const latestClosings = new Map<string, MultiShopClosing>();
  for (const c of params.closings) {
    const key = `${c.siteId}::${c.date.slice(0, 10)}`;
    const prev = latestClosings.get(key);
    if (!prev || c.revision > prev.revision) latestClosings.set(key, c);
  }
  const closingsByShop = new Map<string, MultiShopClosing[]>();
  for (const closing of latestClosings.values()) {
    const list = closingsByShop.get(closing.siteId);
    if (list) list.push(closing);
    else closingsByShop.set(closing.siteId, [closing]);
  }

  // Group lots by boutique & compute eligible stock map in a single O(L) pass
  const lotsByShop = new Map<string, StockLot[]>();
  const stockByArtShop = new Map<string, Map<string, number>>();
  for (const b of effectiveBoutiques) lotsByShop.set(b.id, []);
  for (const l of params.lots) {
    if (!boutiqueIds.has(l.siteId)) continue;
    lotsByShop.get(l.siteId)?.push(l);
    if (estLotEligible(l, params.today)) {
      let m = stockByArtShop.get(l.articleId);
      if (!m) {
        m = new Map();
        stockByArtShop.set(l.articleId, m);
      }
      m.set(l.siteId, (m.get(l.siteId) ?? 0) + l.qte);
    }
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
    const acc = accByShop.get(shop.id)!;

    // Closings, waste, sell-through & cash drawer variance (O(closings for this shop))
    let closedToday = false;
    let cashVarianceTodayDa: number | null = null;
    let cashVariancePeriodCents = 0;
    let sumProduced = 0;
    let sumSold = 0;
    let sumWasted = 0;
    let wasteValueCents = 0;

    for (const closing of closingsByShop.get(shop.id) ?? []) {
      const d = closing.date.slice(0, 10);
      if (d === params.today) {
        closedToday = true;
        if (
          closing.caisseBilan &&
          typeof closing.caisseBilan.ecart === "number" &&
          Number.isFinite(closing.caisseBilan.ecart)
        ) {
          cashVarianceTodayDa = round2(closing.caisseBilan.ecart);
        }
      }
      if (d >= startDay && d <= params.today) {
        if (
          closing.caisseBilan &&
          typeof closing.caisseBilan.ecart === "number" &&
          Number.isFinite(closing.caisseBilan.ecart)
        ) {
          cashVariancePeriodCents += cents(closing.caisseBilan.ecart);
        }
        for (const ln of closing.lignes ?? []) {
          const prod = Math.max(0, Number(ln.produit ?? 0) || 0);
          const vendu = Math.max(0, Number(ln.vendu ?? 0) || 0);
          const waste =
            Math.max(0, Number(ln.jete ?? 0) || 0) + Math.max(0, Number(ln.casse ?? 0) || 0);
          const art = ln.articleId ? artById.get(ln.articleId) : undefined;
          const rawUnit =
            ln.priceHT != null && Number.isFinite(Number(ln.priceHT))
              ? Number(ln.priceHT)
              : Number(art?.prixTTC ?? 0);
          const unitVal = Number.isFinite(rawUnit) && rawUnit > 0 ? rawUnit : 0;
          sumProduced += prod;
          sumSold += vendu;
          sumWasted += waste;
          wasteValueCents += cents(waste * unitVal);
        }
      }
    }

    // Stock health in this boutique
    const shopLots = lotsByShop.get(shop.id) ?? [];
    const eligibleQtyByArticle = new Map<string, number>();
    let expiringSoonCount = 0;
    let stockUnits = 0;
    let stockValueCents = 0;

    for (const lot of shopLots) {
      if (!estLotEligible(lot, params.today)) continue;
      stockUnits += lot.qte;
      const art = artById.get(lot.articleId);
      const unitPrice = Number(art?.prixTTC ?? 0);
      if (Number.isFinite(unitPrice) && unitPrice > 0) {
        stockValueCents += cents(lot.qte * unitPrice);
      }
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
    const cakesBalanceCents = shopCakes.reduce(
      (s, c) => s + cents(Math.max(0, Number(c.resteDa) || 0)),
      0,
    );

    const revenuePeriodDa = acc.revPeriodCents / 100;
    const revenuePrevPeriodDa = acc.revPrevCents / 100;
    const growthPct =
      revenuePrevPeriodDa > 0
        ? round2(((revenuePeriodDa - revenuePrevPeriodDa) / revenuePrevPeriodDa) * 100)
        : null;
    const avgBasketDa = acc.ticketsPeriod > 0 ? round2(revenuePeriodDa / acc.ticketsPeriod) : 0;
    const cashSharePct = acc.revPeriodCents > 0 ? round2((acc.cashCents / acc.revPeriodCents) * 100) : 100;
    const wasteRatePct = sumProduced > 0 ? round2((sumWasted / sumProduced) * 100) : null;
    const sellThroughPct = sumProduced > 0 ? round2((sumSold / sumProduced) * 100) : null;

    const topProducts = [...acc.prodAgg.entries()]
      .map(([id, agg]) => {
        const art = artById.get(id);
        return {
          id,
          nom: art?.nom ?? "Produit",
          unite: art?.unite ?? "pcs",
          qty: round2(agg.qty),
          revenueDa: agg.revCents / 100,
        };
      })
      .sort((a, b) => b.revenueDa - a.revenueDa || b.qty - a.qty)
      .slice(0, 5);

    return {
      siteId: shop.id,
      label: shop.label,
      rank: 1,
      revenueTodayDa: acc.revTodayCents / 100,
      ticketsToday: acc.ticketsToday,
      revenuePeriodDa,
      revenuePrevPeriodDa,
      growthPct,
      networkSharePct: 0,
      ticketsPeriod: acc.ticketsPeriod,
      avgBasketDa,
      cashDa: acc.cashCents / 100,
      cardDa: acc.cardCents / 100,
      mobileDa: acc.mobileCents / 100,
      transferDa: acc.transferCents / 100,
      creditDa: acc.creditCents / 100,
      avoirsPeriodDa: acc.avoirsPeriodCents / 100,
      drawerExpensesDa: acc.drawerExpensesCents / 100,
      lossesDa: round2((acc.lossesCents + wasteValueCents) / 100),
      cashSharePct,
      closedToday,
      cashVarianceTodayDa,
      cashVariancePeriodDa: cashVariancePeriodCents / 100,
      producedUnits: round2(sumProduced),
      soldUnits: round2(sumSold),
      wastedUnits: round2(sumWasted),
      wasteRatePct,
      sellThroughPct,
      wasteValueDa: wasteValueCents / 100,
      stockUnits: round2(stockUnits),
      stockValueDa: stockValueCents / 100,
      lowStockCount,
      expiringSoonCount,
      activeCakesCount: shopCakes.length,
      cakesBalanceDa: cakesBalanceCents / 100,
      transfersReceivedUnits: transfersByShop.get(shop.id) ?? 0,
      dailySeries: days.map((day) => {
        const slot = acc.dayMap.get(day)!;
        return { day, ttc: slot.ttcCents / 100, tickets: slot.tickets };
      }),
      topProducts,
    };
  });

  // Compute network rank and share %
  const totalNetworkPeriodCents = rawSnapshots.reduce(
    (sum, s) => sum + cents(s.revenuePeriodDa),
    0,
  );
  const rankedOrder = rawSnapshots
    .slice()
    .sort((a, b) => b.revenuePeriodDa - a.revenuePeriodDa || a.label.localeCompare(b.label, "fr"));
  const rankById = new Map(rankedOrder.map((s, idx) => [s.siteId, idx + 1]));

  const allSnapshots: BoutiqueSnapshot[] = rawSnapshots.map((s) => ({
    ...s,
    rank: rankById.get(s.siteId) ?? 1,
    networkSharePct:
      totalNetworkPeriodCents > 0
        ? round2((cents(s.revenuePeriodDa) / totalNetworkPeriodCents) * 100)
        : 0,
  }));

  const selectedSet = new Set(selectedIds);
  const selectedSnapshots = allSnapshots.filter((s) => selectedSet.has(s.siteId));

  // Consolidated metrics for the active selection (centime-exact & volume-weighted rates)
  const sumCents = (fn: (b: BoutiqueSnapshot) => number) =>
    selectedSnapshots.reduce((s, b) => s + cents(fn(b)), 0) / 100;

  const revenueTodayDa = sumCents((b) => b.revenueTodayDa);
  const ticketsToday = selectedSnapshots.reduce((s, b) => s + b.ticketsToday, 0);
  const revenuePeriodDa = sumCents((b) => b.revenuePeriodDa);
  const revenuePrevPeriodDa = sumCents((b) => b.revenuePrevPeriodDa);
  const growthPct =
    revenuePrevPeriodDa > 0
      ? round2(((revenuePeriodDa - revenuePrevPeriodDa) / revenuePrevPeriodDa) * 100)
      : null;
  const ticketsPeriod = selectedSnapshots.reduce((s, b) => s + b.ticketsPeriod, 0);
  const avgBasketDa = ticketsPeriod > 0 ? round2(revenuePeriodDa / ticketsPeriod) : 0;
  const cashDa = sumCents((b) => b.cashDa);
  const cardDa = sumCents((b) => b.cardDa);
  const mobileDa = sumCents((b) => b.mobileDa);
  const transferDa = sumCents((b) => b.transferDa);
  const creditDa = sumCents((b) => b.creditDa);
  const avoirsPeriodDa = sumCents((b) => b.avoirsPeriodDa);
  const drawerExpensesDa = sumCents((b) => b.drawerExpensesDa);
  const lossesDa = sumCents((b) => b.lossesDa);
  const cashVariancePeriodDa = sumCents((b) => b.cashVariancePeriodDa);

  // Taux de pertes & d'écoulement pondérés par les volumes réels (anti paradoxe de Simpson)
  const totalProduced = selectedSnapshots.reduce((s, b) => s + b.producedUnits, 0);
  const totalSold = selectedSnapshots.reduce((s, b) => s + b.soldUnits, 0);
  const totalWasted = selectedSnapshots.reduce((s, b) => s + b.wastedUnits, 0);
  const avgWasteRatePct = totalProduced > 0 ? round2((totalWasted / totalProduced) * 100) : null;
  const avgSellThroughPct = totalProduced > 0 ? round2((totalSold / totalProduced) * 100) : null;
  const wasteValueDa = sumCents((b) => b.wasteValueDa);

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

  // Smart Inter-Boutique Stock Rebalancing Suggestions
  // (reuses single-pass velByArtShop and stockByArtShop computed above)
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

  // Central Labo Dispatch Split Recommendation per Boutique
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

  // Product × Boutique Performance Matrix (reuses single-pass prodAgg)
  const matrixMap = new Map<string, Record<string, { qty: number; revCents: number }>>();
  for (const snap of selectedSnapshots) {
    const acc = accByShop.get(snap.siteId);
    if (!acc) continue;
    for (const [articleId, agg] of acc.prodAgg.entries()) {
      let row = matrixMap.get(articleId);
      if (!row) {
        row = {};
        matrixMap.set(articleId, row);
      }
      row[snap.siteId] = agg;
    }
  }

  const productMatrix: ProductBoutiqueMatrixRow[] = [...matrixMap.entries()]
    .map(([articleId, rawCells]) => {
      const art = artById.get(articleId);
      let totalQty = 0;
      let totalRevCents = 0;
      let leaderSiteId: string | null = null;
      let leaderRevCents = -1;

      for (const snap of selectedSnapshots) {
        const c = rawCells[snap.siteId];
        if (c) {
          totalQty += c.qty;
          totalRevCents += c.revCents;
          if (c.revCents > leaderRevCents) {
            leaderRevCents = c.revCents;
            leaderSiteId = snap.siteId;
          }
        }
      }

      const cells: Record<string, { qty: number; revenueDa: number; sharePct: number }> = {};
      for (const snap of selectedSnapshots) {
        const c = rawCells[snap.siteId] ?? { qty: 0, revCents: 0 };
        cells[snap.siteId] = {
          qty: round2(c.qty),
          revenueDa: c.revCents / 100,
          sharePct: totalRevCents > 0 ? Math.round((c.revCents / totalRevCents) * 100) : 0,
        };
      }

      return {
        articleId,
        articleNom: art?.nom ?? "Produit",
        unite: art?.unite ?? "pcs",
        totalQty: round2(totalQty),
        totalRevenueDa: totalRevCents / 100,
        leaderSiteId,
        leaderSiteLabel: leaderSiteId ? (shopLabelById.get(leaderSiteId) ?? null) : null,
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
      const pct = Math.round(
        ((topRev.revenuePeriodDa - lowRev.revenuePeriodDa) / lowRev.revenuePeriodDa) * 100,
      );
      gapInsights.push({
        label: "Chiffre d’affaires",
        leaderLabel: topRev.label,
        trailingLabel: lowRev.label,
        summary: `${topRev.label} génère +${pct} % de CA de plus que ${lowRev.label} sur ${periodDays} j.`,
      });
    }

    const withBasket = selectedSnapshots
      .filter((s) => s.avgBasketDa > 0)
      .sort((a, b) => b.avgBasketDa - a.avgBasketDa);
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
      cardDa,
      mobileDa,
      transferDa,
      creditDa,
      avoirsPeriodDa,
      drawerExpensesDa,
      lossesDa,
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
      transfersReceivedUnits: round2(
        selectedSnapshots.reduce((s, b) => s + b.transfersReceivedUnits, 0),
      ),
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
    "Carte DA",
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
      s.cardDa,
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

/** Exposé pour les tests : le moteur ne doit jamais dépendre du libellé du type de site. */
export { estSiteLaboratoire };
