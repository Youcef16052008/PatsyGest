import test from "node:test";
import assert from "node:assert/strict";
import { createDemoWorkspace, demoLots } from "../src/lib/demo-workspace.ts";
import {
  buildUnitCostMapFromState,
  freeRecipesFromState,
  isManagedInStockInventory,
  isProducibleInLab,
  isSellableInCashier,
  removeFreeRecipeFromState,
  reconcileFreeRecipeSnapshot,
  syncFreeRecipeToState,
} from "../src/lib/recipe-linkage.ts";
import { computeDashboardExecutiveAnalytics } from "../src/lib/dashboard-analytics.ts";
import { buildProAdvisorReport } from "../src/lib/advisor-engine.ts";
import { serieVentes, stockParSite } from "../src/lib/workspace-data.ts";

const TODAY = "2026-11-30";

test("Dashboard Executive Analytics computes profitability %, revenue slices %, payment mix %, and stock health %", () => {
  const state = createDemoWorkspace(TODAY);
  const unitCosts = buildUnitCostMapFromState(state, [], TODAY);
  const articles = state.articles.map((a) => ({
    id: a.id,
    nom: a.nom,
    code: a.code,
    niveau: a.niveau,
    unite: a.unite,
    seuil: a.seuil,
    origine: a.origine,
    prixTTC: Math.round(a.prix * (1 + a.tva / 100) * 100) / 100,
  }));
  const sales = state.sales.map((s) => ({
    date: s.date,
    totalTTC: s.totalTTC,
    modePaiement: s.modePaiement ?? "especes",
    lignes:
      s.lines?.map((l) => ({ articleId: l.articleId, qty: l.qty, totalTTC: l.totalTTC })) ?? [
        { articleId: s.articleId, qty: s.qty, totalTTC: s.totalTTC },
      ],
  }));

  const analytics = computeDashboardExecutiveAnalytics({
    today: TODAY,
    series: serieVentes(state.sales, TODAY, 30),
    sales,
    articles,
    lots: demoLots(state),
    unitCostsByArticleId: unitCosts,
    openCreditsDa: 4500,
    cakeDepositsDa: 6000,
    cakeBalanceDa: 12500,
  });

  assert.ok(analytics.revenue7dDa > 0, "7d revenue must be positive");
  assert.ok(analytics.revenueSlices.length >= 3, "should compute product revenue slices");
  const totalSlicePct = analytics.revenueSlices.reduce((sum, s) => sum + s.pct, 0);
  assert.ok(totalSlicePct > 95 && totalSlicePct <= 101, `slice percentages should sum to ~100% (got ${totalSlicePct})`);
  assert.ok(analytics.weightedMarginPct !== null && analytics.weightedMarginPct > 0, "weighted margin % computed");
  assert.ok(analytics.profitability.some((p) => p.articleId === "demo-baklawa-revente" && p.origine === "revente"));
  assert.ok(analytics.paymentMix.cashPct > 0 && analytics.paymentMix.creditsDa === 4500);
  assert.ok(analytics.stockHealth.totalArticles === state.articles.length);
});

test("Pro Advisor Engine detects low-margin products and recommends exact price increase + monthly gain", () => {
  const articles = [
    { id: "p1", nom: "Mille-feuille vanille", code: "PF-01", niveau: "produit", unite: "pcs", seuil: 5, prixTTC: 130, origine: "recette" },
    { id: "p2", nom: "Éclair chocolat", code: "PF-02", niveau: "produit", unite: "pcs", seuil: 5, prixTTC: 300, origine: "recette" },
  ];
  const sales = [
    {
      date: TODAY,
      totalTTC: 130 * 40 + 300 * 10,
      modePaiement: "especes",
      lignes: [
        { articleId: "p1", qty: 40, totalTTC: 130 * 40 },
        { articleId: "p2", qty: 10, totalTTC: 300 * 10 },
      ],
    },
  ];
  const report = buildProAdvisorReport({
    today: TODAY,
    config: { monthlyRentDa: 45000, monthlyPayrollDa: 90000, monthlyUtilitiesDa: 15000, targetFoodCostPct: 35 },
    series: [{ day: TODAY, ttc: 8200, tickets: 12 }],
    sales,
    articles,
    lots: [{ id: "l1", articleId: "p1", siteId: "Boutique", numero: "L1", qte: 20, dlc: "2026-12-10", bloque: false, congele: false, recu: TODAY }],
    shopIds: ["Boutique"],
    unitCostsByArticleId: { p1: 95, p2: 100 }, // p1 margin = (130-95)/130 = 26.9% (critique!)
    openCreditsDa: 0,
    pendingPriceAlertsCount: 0,
    recipeCount: 2,
  });

  const raiseAdvice = report.advices.find((a) => a.id === "raise-price-p1");
  assert.ok(raiseAdvice, "should emit a specific price-raise advice for low-margin Mille-feuille");
  assert.equal(raiseAdvice.severity, "critique");
  assert.ok(raiseAdvice.title.includes("augmentez le prix"), "title should advise raising price");
  assert.ok((raiseAdvice.estimatedMonthlyGainDa ?? 0) > 0, "should quantify estimated monthly gain in DA");
  assert.equal(report.pillars.length, 5, "should expose 5 transparent scoring pillars");
  assert.ok(report.score >= 0 && report.score <= 100);
});

test("Pro Advisor Engine flags 0-recipe shops immediately", () => {
  const report = buildProAdvisorReport({
    today: TODAY,
    series: [],
    sales: [],
    articles: [],
    lots: [],
    shopIds: ["Boutique"],
    unitCostsByArticleId: {},
    openCreditsDa: 0,
    pendingPriceAlertsCount: 0,
    recipeCount: 0,
  });

  const noRecipeAdvice = report.advices.find((a) => a.id === "no-recipes-yet");
  assert.ok(noRecipeAdvice, "must warn when recipeCount === 0");
  assert.equal(noRecipeAdvice.actionHref, "/recettes");
});

test("Recipe linkage: creating/removing recipes syncs Production, Caisse, Commandes & respects Achat-revente Baklawa 20kg", () => {
  const initialState = createDemoWorkspace(TODAY);

  // 1. Baklawa 20kg resale item is managed in Stock, sellable in Caisse, and NEVER in Lab Production
  const initialRecipeProductIds = new Set(initialState.recipes.map((r) => r.productId));
  const baklawa = initialState.articles.find((a) => a.id === "demo-baklawa-revente");
  assert.ok(baklawa, "demo workspace should include 20kg Baklawa resale stock item");
  assert.equal(baklawa.origine, "revente");
  assert.equal(isProducibleInLab(baklawa, initialRecipeProductIds), false, "resale Baklawa must NOT appear in lab production");
  assert.equal(isManagedInStockInventory(baklawa, initialRecipeProductIds, false), true, "resale Baklawa MUST appear in Stocks for owner");
  const stockBySite = stockParSite(demoLots(initialState), TODAY);
  assert.equal(
    isSellableInCashier(baklawa, initialRecipeProductIds, stockBySite["Boutique"]?.[baklawa.id] ?? 0),
    true,
    "resale Baklawa with 20kg Boutique stock MUST be sellable in Caisse",
  );

  // 2. Syncing a brand-new recipe in Mes recettes & mes prix adds it to state.articles + state.recipes
  const newFree = {
    id: "free-paris-brest",
    nom: "Paris-Brest praliné",
    portions: 12,
    unitePortion: "parts",
    emballageDa: 120,
    cuissonMoDa: 300,
    prixVenteDa: 320,
    notes: "Crème mousseline praliné",
    updatedAt: TODAY,
    ingredients: [
      { id: "i1", nom: "Farine pâtissière", qty: 500, unite: "g", prix: 95, basePrix: "par_kg", stockArticleId: "farine" },
      { id: "i2", nom: "Praliné noisette", qty: 400, unite: "g", prix: 2200, basePrix: "par_kg" },
    ],
  };

  const synced = syncFreeRecipeToState(initialState, newFree);
  const nextRecipeProductIds = new Set(synced.state.recipes.map((r) => r.productId));
  const createdProduct = synced.state.articles.find((a) => a.id === synced.linkedArticleId);
  assert.ok(createdProduct, "new recipe must create a linked product article");
  assert.equal(createdProduct.origine, "recette");
  assert.equal(isProducibleInLab(createdProduct, nextRecipeProductIds), true, "new recipe must immediately appear in Production");
  assert.equal(isManagedInStockInventory(createdProduct, nextRecipeProductIds, false), false, "homemade recipe product stays out of raw-material Stock list");

  // 3. Removing ALL recipes blocks Production & homemade Caisse items, while keeping resale Baklawa sellable if in stock
  let emptyRecipeState = synced.state;
  for (const fr of freeRecipesFromState(emptyRecipeState)) {
    emptyRecipeState = removeFreeRecipeFromState(emptyRecipeState, fr);
  }
  // Remove sub-recipe too to verify 0 recipes
  emptyRecipeState = { ...emptyRecipeState, recipes: [] };
  const zeroRecipeIds = new Set();

  const producible = emptyRecipeState.articles.filter((a) => isProducibleInLab(a, zeroRecipeIds));
  assert.equal(producible.length, 0, "with 0 recipes, NOTHING is producible in lab");

  const homemadeSellable = emptyRecipeState.articles.filter(
    (a) => a.origine === "recette" && isSellableInCashier(a, zeroRecipeIds, 50),
  );
  assert.equal(homemadeSellable.length, 0, "with 0 recipes, NO homemade products are sellable in Caisse");

  const resaleSellable = emptyRecipeState.articles.filter(
    (a) => a.origine === "revente" && isSellableInCashier(a, zeroRecipeIds, 20),
  );
  assert.equal(resaleSellable.length, 1, "bought-ready Baklawa 20kg remains sellable in Caisse when in stock");
});


test("Recipe linkage never invents inventory for manually priced ingredients", () => {
  const state = createDemoWorkspace(TODAY);
  const synced = syncFreeRecipeToState(state, {
    id: "free-unlinked", nom: "Dessert spécial", portions: 10, unitePortion: "pièces",
    emballageDa: 0, cuissonMoDa: 0, prixVenteDa: 200, notes: "", updatedAt: TODAY,
    ingredients: [{id:"x",nom:"Ingrédient hors stock",qty:100,unite:"g",prix:1000,basePrix:"par_kg"}],
  });
  assert.deepEqual(synced.state.lots, state.lots);
  assert.equal(buildUnitCostMapFromState(synced.state, [], TODAY)[synced.linkedArticleId], 10);
});

test("Deleted homemade products never become resale inventory", () => {
  const article = {id:"deleted",niveau:"produit",origine:"recette"};
  assert.equal(isManagedInStockInventory(article, new Set(), false), false);
  assert.equal(isSellableInCashier(article, new Set(), 5), false);
});

test("Migration navigateur : une liste recettes vide ne ressuscite pas la production", () => {
 const initial=createDemoWorkspace(TODAY);
 const migrated=reconcileFreeRecipeSnapshot(initial,[]).state;
 const ids=new Set(migrated.recipes.map(r=>r.productId));
 assert.equal(migrated.articles.filter(a=>isProducibleInLab(a,ids)).length,0);
 assert.ok(migrated.articles.some(a=>a.origine==='revente'));
});
