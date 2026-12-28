import test from "node:test";
import assert from "node:assert/strict";
import { optimizeProductionMix } from "./optimizer";
import { computeStockRunwayRadar, roundToWholesalePack } from "./runway-f2";
import { computeShowcaseRescueReport } from "./showcase-rescue-f3";
import { evaluateMarginSentinel } from "./margin-sentinel-f1";
import {
  buildFlowDecisionCards,
  computeMonthlyRoiSummary,
} from "./decision-audit";
import {
  buildFlowOptimizationInputFromDemo,
  buildFlowOptimizationInputFromTomorrowPlan,
  applyCloudStockContext,
  buildShowcaseRescueInputsFromWorkspace,
  buildStockRunwayInputsFromWorkspace,
} from "./bakery-adapter";
import { buildWaveSchedule } from "./wave-scheduler";
import { computeSmartDemandForecast } from "./demand-forecast";
import {
  allocateProductionAcrossShops,
  optimizeCashConstrainedPurchasing,
} from "./cash-and-network";
import { reconcileFlowDecisionsWithActuals } from "./roi-verifier";
import { createDemoWorkspace, demoLots, demoTomorrowPlan } from "../demo-workspace";
import { recipeCost } from "../patisgest-store";
import { jourLocal, plusJours } from "../workspace-data";
import type { FlowDecisionAuditEntry, FlowOptimizationInput } from "./types";
const ZERO = 0;
const base = (
  patch: Partial<FlowOptimizationInput> = {},
): FlowOptimizationInput => ({
  targetDate: "2026-12-10",
  ovenTrayCapacity: 8,
  labMinuteCapacity: 480,
  resources: [],
  products: [],
  ...patch,
});
test("1 optimizer exact, scarce butter, positive bottleneck unlock", () => {
  const x = optimizeProductionMix(
    base({
      ovenTrayCapacity: 16,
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
    }),
  );
  assert.equal(x.feasibleForFirmOrders, true);
  assert.equal(x.algorithm, "exact-branch-and-bound");
  assert.equal(
    x.rows.find((r) => r.productId === "ecl")?.optimalShowcaseBatches,
    5,
  );
  assert.ok(x.optimalShowcaseMarginDa > x.instinctEqualShare.showcaseMarginDa);
  assert.ok(x.optimalShowcaseMarginDa > x.instinctPriceGreedy.showcaseMarginDa);
  assert.equal(x.primaryBottleneck?.resourceId, "beurre");
  assert.ok((x.primaryBottleneck?.marginalUnlockGainDa ?? 0) > 0);
});
test("2 IIS reports firm order deficit", () => {
  const x = optimizeProductionMix(
    base({
      resources: [
        {
          id: "alm",
          name: "Amandes",
          unit: "kg",
          kind: "ingredient",
          available: 2,
        },
      ],
      products: [
        {
          id: "p",
          code: "P",
          name: "Baklawa",
          unit: "pcs",
          batchYield: 40,
          sellingPriceDa: 150,
          unitCostDa: 70,
          marginPerBatchDa: 3200,
          firmOrderBatches: 3,
          showcaseTargetBatches: 2,
          existingShowcaseBatches: 0,
          ovenTraysPerBatch: 1,
          labMinutesPerBatch: 45,
          consumptions: [{ resourceId: "alm", qtyPerBatch: 1.5 }],
        },
      ],
    }),
  );
  assert.equal(x.feasibleForFirmOrders, false);
  assert.equal(x.primaryBottleneck?.firmOrderDeficit, 2.5);
  assert.equal(x.rows[0].firmOrderUnmetBatches, 2);
});
test("3 shared semi-finished bases roll up", () => {
  const x = optimizeProductionMix(
    base({
      products: [
        {
          id: "a",
          code: "A",
          name: "Éclair",
          unit: "pcs",
          batchYield: 2,
          sellingPriceDa: 180,
          unitCostDa: 70,
          marginPerBatchDa: 2200,
          firmOrderBatches: 1,
          showcaseTargetBatches: 2,
          existingShowcaseBatches: 0,
          ovenTraysPerBatch: 1,
          labMinutesPerBatch: 20,
          consumptions: [],
          sharedBases: [
            {
              baseId: "creme",
              baseName: "Crème",
              unit: "kg",
              qtyPerBatch: 1.2,
            },
          ],
        },
        {
          id: "b",
          code: "B",
          name: "Mille-feuille",
          unit: "pcs",
          batchYield: 2,
          sellingPriceDa: 200,
          unitCostDa: 80,
          marginPerBatchDa: 1920,
          firmOrderBatches: 0,
          showcaseTargetBatches: 2,
          existingShowcaseBatches: 0,
          ovenTraysPerBatch: 1,
          labMinutesPerBatch: 20,
          consumptions: [],
          sharedBases: [
            {
              baseId: "creme",
              baseName: "Crème",
              unit: "kg",
              qtyPerBatch: 1.5,
            },
          ],
        },
      ],
    }),
  );
  assert.equal(x.sharedBases[0].totalQty, 6.6);
});
test("4 wholesale rounding and runway", () => {
  assert.equal(roundToWholesalePack(32, "Farine", "kg", 90).packCount, 2);
  assert.equal(roundToWholesalePack(45, "Œufs", "pcs", 22).totalOrderQty, 60);
  const r = computeStockRunwayRadar({
    horizonDays: 3,
    ingredients: [
      {
        articleId: "b",
        code: "B",
        name: "Beurre",
        unit: "kg",
        usableStock: 6,
        safetyStock: 5,
        confirmedOrdersNeed: 4,
        avgDailyShowcaseBurn: 2.5,
        leadTimeDays: 2,
        unitCostDa: 900,
      },
    ],
  });
  assert.equal(r.urgentItems[0].severity, "critique");
});
test("les commandes en cours ne déclenchent pas de réapprovisionnement en double", () => {
  const ingredient = {
    articleId: "b", code: "B", name: "Beurre", unit: "kg",
    usableStock: 0, safetyStock: 5, confirmedOrdersNeed: 4,
    avgDailyShowcaseBurn: 2, leadTimeDays: 2, unitCostDa: 900,
  };
  const covered = computeStockRunwayRadar({ ingredients: [{ ...ingredient, onOrderQty: 15 }] });
  assert.equal(covered.items[0].coveredByOnOrder, true);
  assert.equal(covered.items[0].severity, "sain");
  assert.match(covered.items[0].reason, /attente de livraison/);
  assert.equal(covered.items[0].recommendedOrderQty, 0);
  assert.equal(covered.urgentItems.length, 0);
  const insufficient = computeStockRunwayRadar({ ingredients: [{ ...ingredient, onOrderQty: 14 }] });
  assert.equal(insufficient.items[0].coveredByOnOrder, false);
  assert.equal(insufficient.items[0].severity, "critique");
});
test("5 rescue protects cost floor and trims after consecutive waste", () => {
  const r = computeShowcaseRescueReport({
    currentHour: 17,
    products: [
      {
        articleId: "e",
        name: "Éclair",
        unit: "pcs",
        producedToday: 30,
        soldToday: 14,
        remainingToday: 16,
        sellingPriceDa: 200,
        unitCostDa: 90,
        avgDailySales: 25,
        consecutiveUnsoldDays: 3,
        avgRecentUnsoldQty: 8,
      },
    ],
  });
  assert.equal(r.items[0].costFloorPriceDa, 100);
  assert.ok(r.items[0].recommendedPromoPriceDa >= 100);
  assert.equal(r.items[0].autoTrimTomorrowPct, 15);
});
test("un coût absent ne produit ni marge fictive ni promotion à perte", () => {
  const product = {
    articleId: "e", name: "Éclair", unit: "pcs", producedToday: 30,
    soldToday: 5, remainingToday: 25, sellingPriceDa: 200, unitCostDa: 0,
    avgDailySales: 10, consecutiveUnsoldDays: ZERO, avgRecentUnsoldQty: 0,
  };
  const report = computeShowcaseRescueReport({ currentHour: 17, products: [product] });
  assert.equal(report.items[0].missingPricingData, true);
  assert.equal(report.items[0].recommendedDiscountPct, 0);
  assert.equal(report.items[0].estimatedRescueCashDa, 0);
  const [card] = buildFlowDecisionCards({ today: "2026-12-10", optimization: null, runway: null, rescue: report });
  assert.equal(card.impactDa, 0);
  assert.match(card.primaryActionLabel, /Compléter/);
  const loss = computeShowcaseRescueReport({ currentHour: 17, products: [{ ...product, unitCostDa: 210 }] });
  assert.equal(loss.items[0].recommendedDiscountPct, 0);
  assert.equal(loss.items[0].estimatedRescueCashDa, 0);
  assert.equal(loss.items[0].marginPerPromoUnitDa, 0);

  const state = createDemoWorkspace();
  const plan = demoTomorrowPlan(state, plusJours(jourLocal(), 1));
  const result = buildFlowOptimizationInputFromTomorrowPlan({ plan, pricesByArticleId: Object.fromEntries(plan.lignes.map((l) => [l.articleId, 200])) });
  assert.ok(result.products.length > 0);
  assert.ok(result.products.every((p) => p.unitCostDa === 0 && p.marginPerBatchDa === 0));
});
test("6 decision cards & monthly ROI summary", () => {
  const es: FlowDecisionAuditEntry[] = [
    {
      decisionId: "a",
      date: "2026-12-09",
      recordedAt: "x",
      source: "optimizer",
      title: "Plan",
      impactDa: 2400,
      status: "valide",
    },
    {
      decisionId: "b",
      date: "2026-12-08",
      recordedAt: "x",
      source: "rescue_f3",
      title: "Rescue",
      impactDa: 1600,
      status: "ajuste",
    },
  ];
  const s = computeMonthlyRoiSummary(es, "2026-12-09");
  assert.equal(s.validatedGainDa, 4000);
  assert.equal(
    buildFlowDecisionCards({
      today: "2026-12-09",
      optimization: null,
      runway: null,
      rescue: null,
      marginAlerts: [
        {
          articleId: "e",
          name: "Éclair",
          sellingPriceDa: 150,
          unitCostDa: 105,
          marginPct: 30,
          recommendedPriceDa: 220,
          estimatedMonthlyGainDa: 18000,
        },
      ],
    }).length,
    1,
  );
});
test("7 demo adapter produces candidates and resource inputs", () => {
  const demo = createDemoWorkspace(),
    input = buildFlowOptimizationInputFromDemo({
      state: demo,
      targetDate: plusJours(jourLocal(), 1),
    });
  assert.ok(input.products.length > 0);
  assert.ok(input.resources.length > 0);
  assert.ok(optimizeProductionMix(input).rows.length === input.products.length);
});
test("8 wave schedule has four waves and J-1 prep", () => {
  const i = base({
    products: [
      {
        id: "c",
        code: "C",
        name: "Croissant",
        unit: "pcs",
        batchYield: 20,
        sellingPriceDa: 120,
        unitCostDa: 50,
        marginPerBatchDa: 1400,
        firmOrderBatches: 1,
        firmOrderDeadlineHour: 8,
        showcaseTargetBatches: 2,
        existingShowcaseBatches: 0,
        ovenTraysPerBatch: 1,
        labMinutesPerBatch: 25,
        consumptions: [],
      },
    ],
  });
  const o = optimizeProductionMix(i);
  const w = buildWaveSchedule({
    targetDate: i.targetDate,
    rows: o.rows,
    candidates: i.products,
    ovenTrayCapacity: 12,
  });
  assert.equal(w.waves.length, 4);
  assert.ok(w.overnightPrep.length);
  assert.equal(w.deadlineRisksCount, 0);
});
test("9 variety floor reserves active products", () => {
  const p = [
    {
      id: "e",
      code: "E",
      name: "Éclair",
      unit: "pcs",
      batchYield: 1,
      sellingPriceDa: 200,
      unitCostDa: 60,
      marginPerBatchDa: 2800,
      firmOrderBatches: 0,
      showcaseTargetBatches: 5,
      existingShowcaseBatches: 0,
      ovenTraysPerBatch: 1,
      labMinutesPerBatch: 20,
      consumptions: [],
    },
    {
      id: "t",
      code: "T",
      name: "Tarte",
      unit: "pcs",
      batchYield: 1,
      sellingPriceDa: 150,
      unitCostDa: 70,
      marginPerBatchDa: 1440,
      firmOrderBatches: 0,
      showcaseTargetBatches: 5,
      existingShowcaseBatches: 0,
      ovenTraysPerBatch: 1,
      labMinutesPerBatch: 20,
      consumptions: [],
    },
  ];
  const x = optimizeProductionMix(
    base({
      ovenTrayCapacity: 5,
      products: p,
      strategyPreset: "vitrine_equilibree",
      minVarietyFloor: 1,
      maxBatchesPerProduct: 4,
    }),
  );
  assert.equal(
    x.rows.find((r) => r.productId === "t")?.optimalShowcaseBatches,
    1,
  );
});
test("10 smart DZ forecast and unsold trim", () => {
  const f = computeSmartDemandForecast({
    targetDate: "2026-12-11",
    productIds: ["e", "m"],
    sales: [
      { date: "2026-12-09", articleId: "e", qty: 20 },
      { date: "2026-12-09", articleId: "m", qty: 20 },
    ],
    consecutiveUnsoldDaysByProductId: { m: 3 },
    calendarMode: "auto",
    enableAutoTrimFeedback: true,
  });
  assert.equal(f.weekdayLabel, "Vendredi");
  assert.equal(f.byProductId.m.autoTrimPct, 15);
  assert.ok(f.byProductId.e.forecastUnits > 20);
});
test("11 cash knapsack respects ceiling and boutique allocator conservation", () => {
  const runway = computeStockRunwayRadar({
    ingredients: [
      {
        articleId: "b",
        code: "B",
        name: "Beurre",
        unit: "kg",
        usableStock: 1,
        safetyStock: 5,
        confirmedOrdersNeed: 2,
        avgDailyShowcaseBurn: 1,
        leadTimeDays: 2,
        unitCostDa: 900,
      },
      {
        articleId: "f",
        code: "F",
        name: "Farine",
        unit: "kg",
        usableStock: 1,
        safetyStock: 5,
        confirmedOrdersNeed: 2,
        avgDailyShowcaseBurn: 1,
        leadTimeDays: 2,
        unitCostDa: 90,
      },
    ],
  });
  const cash = optimizeCashConstrainedPurchasing({
    runway,
    cashBudgetDa: 14000,
  });
  assert.ok(cash.budgetUsedDa <= 14000);
  const row = {
    productId: "e",
    code: "E",
    name: "Éclair",
    unit: "pcs",
    recipeId: null,
    batchYield: 20,
    firmOrderBatches: 0,
    firmOrderUnmetBatches: 0,
    showcaseCapBatches: 3,
    optimalShowcaseBatches: 3,
    totalBatches: 3,
    totalUnits: 60,
    showcaseMarginDa: 6000,
    totalMarginDa: 6000,
    instinctShowcaseBatches: 3,
    deltaBatchesVsInstinct: 0,
  };
  const net = allocateProductionAcrossShops({
    rows: [row],
    boutiques: [
      {
        siteId: "fast",
        siteLabel: "Fast",
        avgDailySalesByProductId: { e: 40 },
        shelfStockByProductId: {},
      },
      {
        siteId: "slow",
        siteLabel: "Slow",
        avgDailySalesByProductId: { e: 10 },
        shelfStockByProductId: {},
      },
    ],
  });
  assert.equal(net.totalUnitsBySiteId.fast + net.totalUnitsBySiteId.slow, 60);
  assert.ok(net.totalUnitsBySiteId.fast > net.totalUnitsBySiteId.slow);
});
test("12 planned vs actual ROI reconciliation", () => {
  const x = reconcileFlowDecisionsWithActuals({
    todayIso: "2026-12-10",
    entries: [
      {
        decisionId: "a",
        date: "2026-12-09",
        recordedAt: "x",
        source: "optimizer",
        title: "Plan",
        impactDa: 2000,
        status: "valide",
      },
      {
        decisionId: "b",
        date: "2026-12-10",
        recordedAt: "x",
        source: "rescue_f3",
        title: "Rescue",
        impactDa: 1500,
        status: "valide",
      },
    ],
    sales: [
      {
        date: "2026-12-09",
        totalTTC: 10000,
        lignes: [{ articleId: "e", qty: 90 }],
      },
    ],
    closings: [
      {
        date: "2026-12-09",
        siteId: "b",
        revision: 1,
        lignes: [{ articleId: "e", vendu: 90, jete: 0 }],
      },
    ],
  });
  assert.equal(x.verifiedCount, 0);
  assert.equal(x.pendingVerificationCount, 2);
  assert.equal(x.realizedTotalDa, 0);
  assert.equal(x.overallRealizationPct, null);
});

test("Flow : démarrage prudent, données financières et stock vérifié", () => {
  const ingredient = { articleId: "farine", code: "F", name: "Farine", unit: "kg", usableStock: 100,
    safetyStock: 5, confirmedOrdersNeed: 0, avgDailyShowcaseBurn: 1, leadTimeDays: 2, unitCostDa: 0 };
  const enriched = applyCloudStockContext([ingredient], { ingredients: [{ article_id: "farine", usable_stock: 2, on_order_qty: 25, unit_cost_da: 90 }] });
  assert.equal(enriched[0].usableStock, 2);
  assert.equal(enriched[0].onOrderQty, 25);
  assert.equal(enriched[0].unitCostDa, 90);
  const partial = applyCloudStockContext(
    [ingredient],
    { ingredients: [{ article_id: "farine", usable_stock: "invalid", on_order_qty: 1, unit_cost_da: 0 }] },
  );
  assert.equal(partial.length, 1);
  assert.equal(partial[0].confidence, "missing_data");
  assert.equal(partial[0].usableStock, 0);
  assert.equal(partial[0].burnSource, "missing_data");

  const unmatched = applyCloudStockContext([ingredient], {
    ingredients: [{ article_id: "autre", usable_stock: 3, on_order_qty: 0, unit_cost_da: 4 }],
  });
  assert.equal(unmatched.length, 1);
  assert.equal(unmatched[0].confidence, "missing_data");
  assert.equal(unmatched[0].usableStock, 0);

  const product = { articleId: "e", name: "Éclair", unit: "pcs", producedToday: 100, soldToday: 40,
    remainingToday: 60, sellingPriceDa: 200, unitCostDa: 90, avgDailySales: 50, consecutiveUnsoldDays: ZERO, avgRecentUnsoldQty: 0 };
  assert.equal(computeShowcaseRescueReport({ currentHour: 16, products: [product], salesHistoryDays: 20 }).items.length, 0);
  const cold = computeShowcaseRescueReport({ currentHour: 17, products: [product], salesHistoryDays: 20 });
  assert.equal(cold.items[0].confidence, "cold_start");
  assert.equal(computeShowcaseRescueReport({ currentHour: 17, products: [product], salesHistoryDays: 21 }).items[0].confidence, "reliable");
  assert.equal(computeShowcaseRescueReport({ currentHour: 17, products: [{ ...product, unitCostDa: 0 }], salesHistoryDays: 21 }).items[0].confidence, "missing_data");
});


test("Flow : marge manquante et impact chiffré sans ventes inventées", () => {
  const result = evaluateMarginSentinel({ products: [
    { articleId: "p", name: "Croissant", sellingPriceDa: 120, unitCostDa: 85, previousUnitCostDa: 58 },
    { articleId: "q", name: "Sans coût", sellingPriceDa: 400, unitCostDa: 0 },
    { articleId: "r", name: "Sans prix", sellingPriceDa: 0, unitCostDa: 20 },
  ] });
  assert.equal(result.alerts[0].driftSeverity, "alerte");
  assert.equal(result.alerts[0].estimatedMonthlyGainDa, 0);
  assert.equal(result.missingDataItems.length, 2);
  const cards = buildFlowDecisionCards({ today: "2026-12-10", optimization: null, runway: null, rescue: null, marginAlerts: result.missingDataItems });
  assert.equal(cards[0].confidence, "missing_data");
  assert.equal(cards[0].impactDa, 0);
  assert.match(cards[0].title, /Données manquantes/);
});

test("13 buildShowcaseRescueInputsFromWorkspace dérive consecutiveUnsoldDays des clôtures (pas de 0 hardcodé)", () => {
  // Anti-truc : F3 classait les sauvetages et calculait l'auto-trim du lendemain
  // sur un `consecutiveUnsoldDays` fixé à 0. Les jours d'invendus doivent être
  // dérivés des clôtures réelles passées en paramètre.
  const today = "2026-12-26";
  const closings = ["2026-12-25", "2026-12-24", "2026-12-23", "2026-12-22"].map(
    (date) => ({
      date,
      siteId: "boutique",
      revision: 1,
      lignes: [{ articleId: "p1", jete: 5, reporte: 0 }],
    }),
  );
  const products = buildShowcaseRescueInputsFromWorkspace({
    today,
    articles: [
      {
        id: "p1",
        nom: "Produit 1",
        code: "P1",
        unite: "pièce",
        niveau: "produit",
        seuil: 24,
        prixTTC: 100,
      },
    ],
    lots: [],
    sales: [],
    unitCostsByArticleId: { p1: 40 },
    closings,
  });
  assert.equal(products.length, 1);
  // 4 clôtures récentes consécutives avec invendus → 4 jours d'invendus.
  assert.equal(products[0].consecutiveUnsoldDays, 4);
  assert.ok(products[0].avgRecentUnsoldQty > 0, "quantité invendue récente dérivée");
});
