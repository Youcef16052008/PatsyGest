import test from "node:test";
import assert from "node:assert/strict";

import {
  applyCloudStockContext,
  buildShowcaseRescueInputsFromWorkspace,
  buildStockRunwayInputsFromWorkspace,
} from "../src/lib/flow-engine/bakery-adapter.ts";
import { computeShowcaseRescueReport } from "../src/lib/flow-engine/showcase-rescue-f3.ts";
import { optimizeProductionMix } from "../src/lib/flow-engine/optimizer.ts";

const farine = {
  id: "farine",
  nom: "Farine",
  code: "F",
  niveau: "matiere",
  unite: "kg",
  seuil: 10,
};

const ingredient = {
  articleId: "farine",
  code: "F",
  name: "Farine",
  unit: "kg",
  usableStock: 100,
  safetyStock: 10,
  confirmedOrdersNeed: 0,
  avgDailyShowcaseBurn: 2,
  confidence: "reliable",
  burnSource: "mouvements_30j",
  leadTimeDays: 2,
  unitCostDa: 1,
};

test("F-001 — pas de brûlage fictif en production et données réelles du snapshot", () => {
  const cold = buildStockRunwayInputsFromWorkspace({
    today: "2026-12-10",
    articles: [farine],
    lots: [],
    sales: [],
    isDemo: false,
    snapshot: { sales_history_days: 0, ingredients: [] },
    unitCostsByArticleId: { farine: 2 },
  })[0];

  assert.equal(cold.avgDailyShowcaseBurn, 0);
  assert.equal(cold.burnSource, "missing_data");
  assert.equal(cold.confidence, "missing_data");
  assert.notEqual(cold.avgDailyShowcaseBurn, farine.seuil * 0.2);

  const real = buildStockRunwayInputsFromWorkspace({
    today: "2026-12-10",
    articles: [farine],
    lots: [],
    sales: [],
    isDemo: false,
    snapshot: {
      sales_history_days: 30,
      ingredients: [
        {
          article_id: "farine",
          usable_stock: 50,
          on_order_qty: 10,
          unit_cost_da: 2,
          avg_daily_burn: 4,
          confirmed_orders_need: 20,
          lead_time_days: 3,
        },
      ],
      firm_orders: {
        productions: [
          { besoins: [{ article_id: "sucre", qte: 5 }] },
        ],
      },
    },
    unitCostsByArticleId: { farine: 2 },
  })[0];

  assert.equal(real.avgDailyShowcaseBurn, 4);
  assert.equal(real.confirmedOrdersNeed, 20);
  assert.equal(real.leadTimeDays, 3);
  assert.equal(real.burnSource, "snapshot");
  assert.equal(real.confidence, "reliable");
  assert.equal(real.usableStock, 50);
  assert.equal(real.onOrderQty, 10);
});

test("F-002 — contexte cloud partiel/falsifié reste fail-closed", () => {
  const partial = applyCloudStockContext([ingredient, { ...ingredient, articleId: "sucre", name: "Sucre" }], {
    ingredients: [
      { article_id: "farine", usable_stock: 2, on_order_qty: 25, unit_cost_da: 90 },
      { article_id: "sucre", usable_stock: "invalid", on_order_qty: 1, unit_cost_da: 0 },
    ],
  });

  assert.equal(partial.length, 2);
  assert.equal(partial[0].usableStock, 2);
  assert.equal(partial[0].onOrderQty, 25);
  assert.equal(partial[0].unitCostDa, 90);
  assert.equal(partial[1].confidence, "missing_data");
  assert.equal(partial[1].usableStock, 0);
  assert.equal(partial[1].burnSource, "missing_data");

  const empty = applyCloudStockContext([ingredient], {});
  assert.equal(empty.length, 1);
  assert.equal(empty[0].confidence, "missing_data");
  assert.equal(empty[0].usableStock, 0);
  assert.equal(empty[0].burnSource, "missing_data");
});

test("F-003 — série réelle de invendus et rupture au premier zéro", () => {
  const closings = [
    {
      date: "2026-12-01",
      siteId: "b",
      revision: 1,
      lignes: [{ articleId: "p", jete: 4, reporte: 0 }],
    },
    {
      date: "2026-12-02",
      siteId: "b",
      revision: 1,
      lignes: [{ articleId: "p", jete: 6, reporte: 0 }],
    },
    {
      date: "2026-12-03",
      siteId: "b",
      revision: 1,
      lignes: [{ articleId: "p", jete: 5, reporte: 0 }],
    },
  ];

  const inputs = buildShowcaseRescueInputsFromWorkspace({
    today: "2026-12-03",
    articles: [
      { id: "p", nom: "Éclair", code: "E", niveau: "produit", unite: "pcs", seuil: 0, prixTTC: 100 },
    ],
    lots: [],
    sales: [],
    unitCostsByArticleId: { p: 10 },
    closings,
  });

  assert.equal(inputs[0].consecutiveUnsoldDays, 3);
  assert.equal(inputs[0].avgRecentUnsoldQty, 5);

  const broken = buildShowcaseRescueInputsFromWorkspace({
    today: "2026-12-04",
    articles: [
      { id: "p", nom: "Éclair", code: "E", niveau: "produit", unite: "pcs", seuil: 0, prixTTC: 100 },
    ],
    lots: [],
    sales: [],
    unitCostsByArticleId: { p: 10 },
    closings: [
      ...closings,
      {
        date: "2026-12-04",
        siteId: "b",
        revision: 1,
        lignes: [{ articleId: "p", jete: 0, reporte: 0 }],
      },
    ],
  });
  assert.equal(broken[0].consecutiveUnsoldDays, 0);
  assert.equal(broken[0].avgRecentUnsoldQty, 0);

  const middleZero = buildShowcaseRescueInputsFromWorkspace({
    today: "2026-12-04",
    articles: [
      { id: "p", nom: "Éclair", code: "E", niveau: "produit", unite: "pcs", seuil: 0, prixTTC: 100 },
    ],
    lots: [],
    sales: [],
    unitCostsByArticleId: { p: 10 },
    closings: [
      {
        date: "2026-12-01",
        siteId: "b",
        revision: 1,
        lignes: [{ articleId: "p", jete: 4, reporte: 0 }],
      },
      {
        date: "2026-12-02",
        siteId: "b",
        revision: 1,
        lignes: [{ articleId: "p", jete: 6, reporte: 0 }],
      },
      {
        date: "2026-12-03",
        siteId: "b",
        revision: 1,
        lignes: [{ articleId: "p", jete: 0, reporte: 0 }],
      },
      {
        date: "2026-12-04",
        siteId: "b",
        revision: 1,
        lignes: [{ articleId: "p", jete: 5, reporte: 0 }],
      },
    ],
  });
  assert.equal(middleZero[0].consecutiveUnsoldDays, 1);
  assert.equal(middleZero[0].avgRecentUnsoldQty, 5);
});

test("F-006 — zéro invendu n'invente jamais une promo de 20%", () => {
  const report = computeShowcaseRescueReport({
    products: [
      {
        articleId: "p",
        name: "Éclair",
        unit: "pcs",
        producedToday: 100,
        soldToday: 20,
        remainingToday: 0,
        sellingPriceDa: 100,
        unitCostDa: 40,
        avgDailySales: 20,
        consecutiveUnsoldDays: 3,
        avgRecentUnsoldQty: 5,
      },
    ],
    currentHour: 18,
    salesHistoryDays: 30,
  });
  const item = report.items[0];

  assert.ok(item);
  assert.equal(item.probableUnsoldQty, 0);
  assert.equal(item.autoTrimTomorrowPct, 15);
  assert.equal(item.recommendedDiscountPct, 0);
  assert.equal(item.recommendedPromoPriceDa, 100);
  assert.equal(item.estimatedRescueCashDa, 0);
});

test("F-008 — solveur exact, budget identique et propagation d'exactitude", () => {
  const base = {
    targetDate: "2026-12-10",
    ovenTrayCapacity: 16,
    labMinuteCapacity: 480,
    maxNodes: 20000,
    resources: [
      {
        id: "beurre",
        name: "Beurre",
        unit: "g",
        kind: "ingredient",
        available: 6000,
        packSize: 1000,
      },
    ],
    products: [
      {
        id: "cro",
        code: "C",
        name: "Croissant",
        unit: "pcs",
        batchYield: 20,
        sellingPriceDa: 120,
        unitCostDa: 50,
        marginPerBatchDa: 1400,
        firmOrderBatches: 2,
        showcaseTargetBatches: 6,
        existingShowcaseBatches: 0,
        ovenTraysPerBatch: 1,
        labMinutesPerBatch: 25,
        consumptions: [{ resourceId: "beurre", qtyPerBatch: 600 }],
      },
      {
        id: "mil",
        code: "M",
        name: "Mille-feuille",
        unit: "pcs",
        batchYield: 16,
        sellingPriceDa: 220,
        unitCostDa: 105,
        marginPerBatchDa: 1840,
        firmOrderBatches: 2,
        showcaseTargetBatches: 6,
        existingShowcaseBatches: 0,
        ovenTraysPerBatch: 1,
        labMinutesPerBatch: 25,
        consumptions: [{ resourceId: "beurre", qtyPerBatch: 550 }],
      },
      {
        id: "ecl",
        code: "E",
        name: "Éclair",
        unit: "pcs",
        batchYield: 20,
        sellingPriceDa: 170,
        unitCostDa: 70,
        marginPerBatchDa: 2000,
        firmOrderBatches: 1,
        showcaseTargetBatches: 5,
        existingShowcaseBatches: 0,
        ovenTraysPerBatch: 1,
        labMinutesPerBatch: 25,
        consumptions: [{ resourceId: "beurre", qtyPerBatch: 250 }],
      },
      {
        id: "tar",
        code: "T",
        name: "Tartelette",
        unit: "pcs",
        batchYield: 18,
        sellingPriceDa: 160,
        unitCostDa: 70,
        marginPerBatchDa: 1620,
        firmOrderBatches: 2,
        showcaseTargetBatches: 5,
        existingShowcaseBatches: 0,
        ovenTraysPerBatch: 1,
        labMinutesPerBatch: 20,
        consumptions: [{ resourceId: "beurre", qtyPerBatch: 350 }],
      },
    ],
  };

  const started = performance.now();
  const exact = optimizeProductionMix(base);
  const elapsed = performance.now() - started;

  assert.equal(exact.algorithm, "exact-branch-and-bound");
  assert.ok(exact.nodesExplored < 20000);
  assert.ok(exact.solveTimeMs < 50);
  assert.ok(elapsed < 50);
  assert.equal(exact.primaryBottleneck?.exact, true);
  assert.ok((exact.primaryBottleneck?.marginalUnlockGainDa ?? 0) > 0);

  const capped = optimizeProductionMix({
    ...base,
    maxNodes: 100,
    maxBatchesPerProduct: 10000,
    ovenTrayCapacity: 100000,
    labMinuteCapacity: 100000,
    products: [
      {
        id: "many",
        code: "M",
        name: "Beaucoup",
        unit: "pcs",
        batchYield: 1,
        sellingPriceDa: 10,
        unitCostDa: 1,
        marginPerBatchDa: 9,
        firmOrderBatches: 0,
        showcaseTargetBatches: 5000,
        existingShowcaseBatches: 0,
        ovenTraysPerBatch: 1,
        labMinutesPerBatch: 10,
        consumptions: [{ resourceId: "beurre", qtyPerBatch: 1 }],
      },
    ],
  });
  assert.equal(capped.algorithm, "budget-capped-branch-and-bound");
  assert.equal(capped.primaryBottleneck?.exact, false);
  assert.equal(capped.primaryBottleneck?.marginalUnlockGainDa, 0);
});
