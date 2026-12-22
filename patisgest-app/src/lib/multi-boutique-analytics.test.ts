import test from "node:test";
import assert from "node:assert/strict";
import {
  buildComparisonCsv,
  buildMultiBoutiqueAnalytics,
  type MultiShopCake,
  type MultiShopClosing,
  type MultiShopSale,
  type MultiShopTransfer,
} from "./multi-boutique-analytics.ts";
import type { StockArticle, StockLot, WorkspaceSite } from "./workspace-data.ts";

const SITES: WorkspaceSite[] = [
  { id: "b1", label: "Boutique Centre-Ville", type: "boutique" },
  { id: "b2", label: "Boutique Canastel", type: "boutique" },
  { id: "b3", label: "Boutique Es-Sénia", type: "boutique" },
  { id: "lab", label: "Laboratoire Central", type: "laboratoire" },
];

const ARTICLES: (StockArticle & { prixTTC?: number })[] = [
  { id: "a1", code: "PF-01", nom: "Croissant beurre", niveau: "produit", unite: "pcs", seuil: 10, prixTTC: 120 },
  { id: "a2", code: "PF-02", nom: "Éclair chocolat", niveau: "produit", unite: "pcs", seuil: 10, prixTTC: 300 },
];

const TODAY = "2026-11-30";

const SALES: MultiShopSale[] = [
  // Current 7-day window (2026-11-24 .. 2026-11-30)
  { siteId: "b1", date: "2026-11-30", totalTTC: 12000, modePaiement: "especes", lignes: [{ articleId: "a2", qty: 40, totalTTC: 12000 }] },
  { siteId: "b1", date: "2026-11-28", totalTTC: 6000, modePaiement: "cheque_virement", lignes: [{ articleId: "a1", qty: 50, totalTTC: 6000 }] },
  { siteId: "b2", date: "2026-11-30", totalTTC: 8400, modePaiement: "especes", lignes: [{ articleId: "a1", qty: 70, totalTTC: 8400 }] },
  { siteId: "b3", date: "2026-11-30", totalTTC: 3000, modePaiement: "especes", lignes: [{ articleId: "a2", qty: 10, totalTTC: 3000 }] },
  // Previous 7-day window (2026-11-17 .. 2026-11-23)
  { siteId: "b1", date: "2026-11-20", totalTTC: 15000, modePaiement: "especes", lignes: [{ articleId: "a2", qty: 50, totalTTC: 15000 }] },
  { siteId: "b2", date: "2026-11-20", totalTTC: 7000, modePaiement: "especes", lignes: [{ articleId: "a1", qty: 58, totalTTC: 7000 }] },
  { siteId: "b3", date: "2026-11-20", totalTTC: 5000, modePaiement: "especes", lignes: [{ articleId: "a2", qty: 16, totalTTC: 5000 }] },
];

const LOTS: StockLot[] = [
  // b1 has healthy croissant stock (20 pcs vs ~7.1/day = 2.8 days cover)
  { id: "l0", articleId: "a1", siteId: "b1", numero: "CR-B1", qte: 20, dlc: "2026-12-06", bloque: false, congele: false, recu: "2026-11-29" },
  // b2 sells 10 croissants/day -> stock 5 = 0.5 days cover (needy!)
  { id: "l1", articleId: "a1", siteId: "b2", numero: "CR-B2", qte: 5, dlc: "2026-12-06", bloque: false, congele: false, recu: "2026-11-29" },
  // b3 has zero croissant sales in 7d -> stock 40 = surplus donor!
  { id: "l2", articleId: "a1", siteId: "b3", numero: "CR-B3", qte: 40, dlc: "2026-12-06", bloque: false, congele: false, recu: "2026-11-29" },
  // b1 expiring soon lot (<= 3 days)
  { id: "l3", articleId: "a2", siteId: "b1", numero: "EC-B1", qte: 18, dlc: "2026-12-02", bloque: false, congele: false, recu: "2026-11-28" },
];

const CLOSINGS: MultiShopClosing[] = [
  {
    siteId: "b1",
    date: "2026-11-30",
    revision: 1,
    caisseBilan: { ecart: 0 },
    lignes: [{ articleId: "a2", produit: 50, vendu: 46, jete: 2, casse: 0, priceHT: 250 }],
  },
  {
    siteId: "b3",
    date: "2026-11-30",
    revision: 1,
    caisseBilan: { ecart: -450 },
    lignes: [{ articleId: "a2", produit: 20, vendu: 14, jete: 3, casse: 1, priceHT: 250 }],
  },
];

const TRANSFERS: MultiShopTransfer[] = [
  { id: "t1", date: "2026-11-29", fromSiteId: "lab", toSiteId: "b1", articleId: "a2", qty: 30 },
  { id: "t2", date: "2026-11-30", fromSiteId: "lab", toSiteId: "b2", articleId: "a1", qty: 24 },
];

const CAKES: MultiShopCake[] = [
  { id: "c1", numero: "DEV-01", siteId: "b1", client: "Client A", eventDate: "2026-12-02", portions: 20, prixTotalDa: 15000, acompteDa: 5000, resteDa: 10000, statut: "confirme" },
  { id: "c2", numero: "DEV-02", siteId: "b2", client: "Client B", eventDate: "2026-12-03", portions: 15, prixTotalDa: 12000, acompteDa: 4000, resteDa: 8000, statut: "acompte" },
];

test("all mode consolidates 3 boutiques, ranks by period CA, and computes SSSG + waste + variance", () => {
  const res = buildMultiBoutiqueAnalytics({
    sites: SITES,
    sales: SALES,
    articles: ARTICLES,
    lots: LOTS,
    closings: CLOSINGS,
    transfers: TRANSFERS,
    cakes: CAKES,
    today: TODAY,
    periodDays: 7,
    mode: "all",
    selectedSiteIds: [],
  });

  assert.equal(res.boutiques.length, 3);
  assert.equal(res.selectedSnapshots.length, 3);
  assert.equal(res.consolidated.revenuePeriodDa, 29400);
  assert.equal(res.consolidated.revenueTodayDa, 23400);
  assert.equal(res.consolidated.closedTodayCount, 2);
  assert.equal(res.consolidated.cashVariancePeriodDa, -450);

  const b1 = res.allSnapshots.find((s) => s.siteId === "b1")!;
  const b2 = res.allSnapshots.find((s) => s.siteId === "b2")!;
  const b3 = res.allSnapshots.find((s) => s.siteId === "b3")!;
  assert.equal(b1.rank, 1);
  assert.equal(b2.rank, 2);
  assert.equal(b3.rank, 3);
  assert.equal(b1.growthPct, 20);
  assert.equal(b2.growthPct, 20);
  assert.equal(b3.growthPct, -40);
  assert.equal(b3.wasteRatePct, 20);
  assert.equal(b1.wasteRatePct, 4);
});

test("single mode isolates one boutique and preserves network rank/share", () => {
  const res = buildMultiBoutiqueAnalytics({
    sites: SITES,
    sales: SALES,
    articles: ARTICLES,
    lots: LOTS,
    closings: CLOSINGS,
    transfers: TRANSFERS,
    cakes: CAKES,
    today: TODAY,
    periodDays: 7,
    mode: "single",
    selectedSiteIds: ["b2"],
  });

  assert.deepEqual(res.selectedIds, ["b2"]);
  assert.equal(res.selectedSnapshots.length, 1);
  assert.equal(res.consolidated.revenuePeriodDa, 8400);
  assert.equal(res.selectedSnapshots[0].rank, 2);
  assert.equal(res.selectedSnapshots[0].transfersReceivedUnits, 24);
  assert.equal(res.consolidated.cakesBalanceDa, 8000);
});

test("compare mode compares 2 chosen boutiques, computes gap insights, rebalancing, labo dispatch, and product matrix", () => {
  const res = buildMultiBoutiqueAnalytics({
    sites: SITES,
    sales: SALES,
    articles: ARTICLES,
    lots: LOTS,
    closings: CLOSINGS,
    transfers: TRANSFERS,
    cakes: CAKES,
    today: TODAY,
    periodDays: 7,
    mode: "compare",
    selectedSiteIds: ["b1", "b3"],
  });

  assert.deepEqual(res.selectedIds, ["b1", "b3"]);
  assert.equal(res.selectedSnapshots.length, 2);
  assert.ok(res.gapInsights.some((g) => g.label === "Chiffre d’affaires"));
  assert.ok(res.gapInsights.some((g) => g.label === "Maîtrise des pertes"));

  // Smart rebalancing detects b3 (40 croissants surplus) -> b2 (5 croissants, 10/day velocity)
  assert.equal(res.rebalanceSuggestions.length, 1);
  assert.equal(res.rebalanceSuggestions[0].fromSiteId, "b3");
  assert.equal(res.rebalanceSuggestions[0].toSiteId, "b2");
  assert.ok(res.rebalanceSuggestions[0].suggestedQty >= 10);

  // Exception radar flags b3 cash variance (-450), b3 waste (20%), b3 negative trend (-40%), b1 DLC expiring
  assert.ok(res.anomalies.some((a) => a.category === "caisse" && a.siteId === "b3"));
  assert.ok(res.anomalies.some((a) => a.category === "perte" && a.siteId === "b3"));
  assert.ok(res.anomalies.some((a) => a.category === "tendance" && a.siteId === "b3"));
  assert.ok(res.anomalies.some((a) => a.category === "stock" && a.siteId === "b1"));

  // Product matrix identifies leader boutique per product
  const eclairRow = res.productMatrix.find((r) => r.articleId === "a2");
  assert.ok(eclairRow);
  assert.equal(eclairRow.leaderSiteId, "b1");
  assert.ok(res.labDispatch.length >= 1);
});

test("buildComparisonCsv neutralizes CSV formula injection and formats semicolon-separated UTF-8 BOM output", () => {
  const res = buildMultiBoutiqueAnalytics({
    sites: [{ id: "b1", label: "=HYPERLINK(\"http://evil\")", type: "boutique" }],
    sales: [{ siteId: "b1", date: TODAY, totalTTC: 1000, modePaiement: "especes", lignes: [] }],
    articles: ARTICLES,
    lots: [],
    closings: [],
    transfers: [],
    cakes: [],
    today: TODAY,
    periodDays: 7,
    mode: "all",
    selectedSiteIds: [],
  });

  const csv = buildComparisonCsv(res.selectedSnapshots, 7, TODAY);
  assert.ok(csv.startsWith("\uFEFFBoutique;Rang;"));
  assert.ok(csv.includes("'=HYPERLINK("), "Formula-like cell must be prefixed with apostrophe");
});
