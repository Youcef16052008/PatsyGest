import test from "node:test";
import assert from "node:assert/strict";
import {
  buildCakeReminderWhatsAppText,
  buildMonthCalendarGrid,
  computeB2bRouteFinancials,
  computeBakersFormula,
  computeInventoryReconciliation,
  computeMixedBoxSummary,
  computePosMarkdown,
  convertBulkColisage,
  evaluateColdReading,
  evaluateStandDeposit,
  inferPosCategory,
  resolveSecondaryLabel,
  resolveTradePresets,
  sanitizeShopProfile,
  validateSplitPayment,
} from "./four-trades-engine";

test("adaptive shop profile resolves bakery presets & bills cleanly", () => {
  const boulOnly = resolveTradePresets(["boulangerie"]);
  assert.deepEqual(boulOnly.productionPresets, [50, 100, 200]);
  assert.ok(boulOnly.cashBills.includes(50));
  assert.ok(boulOnly.cashBills.includes(100));
  assert.ok(boulOnly.essentialHrefs.has("/production"));

  const patOnly = resolveTradePresets(["patisserie", "cake_shop"]);
  assert.deepEqual(patOnly.productionPresets, [6, 12, 20]);
  assert.ok(patOnly.essentialHrefs.has("/cake-design"));

  const sanitized = sanitizeShopProfile({ trades: ["unknown"], secondaryLabel: "ar" });
  assert.equal(sanitized.trades.length, 4);
  assert.equal(sanitized.secondaryLabel, "ar");
});

test("trilingual secondary label resolves Arabic & English subtitles", () => {
  assert.equal(resolveSecondaryLabel("Baguette traditionnelle", "fr", "ar"), "خبز باقيط");
  assert.equal(resolveSecondaryLabel("Croissant au beurre", "fr", "en"), "Butter croissant");
  assert.equal(resolveSecondaryLabel("Baklawa amandes", "fr", "fr"), null);
  assert.equal(resolveSecondaryLabel("Baklawa amandes", "fr", "none"), null);
});

test("POS category inference, markdowns & split payment validation", () => {
  assert.equal(inferPosCategory("Baguette traditionnelle"), "pains");
  assert.equal(inferPosCategory("Croissant au beurre"), "viennoiserie");
  assert.equal(inferPosCategory("Baklawa aux amandes"), "patisserie");
  assert.equal(inferPosCategory("Layer Cake anniversaire"), "cakes");
  assert.equal(inferPosCategory("Café espresso"), "boissons");

  const md = computePosMarkdown(1000, 30, 0);
  assert.equal(md.discountDa, 300);
  assert.equal(md.netTotalDa, 700);

  const badSplit = validateSplitPayment(3500, [
    { mode: "especes", amountDa: 2000 },
    { mode: "mobile", amountDa: 1000 },
  ]);
  assert.equal(badSplit.valid, false);
  assert.equal(badSplit.remainingDa, 500);

  const okSplit = validateSplitPayment(3500, [
    { mode: "especes", amountDa: 2000 },
    { mode: "mobile", amountDa: 1500 },
  ]);
  assert.equal(okSplit.valid, true);
});

test("Mixed Box Builder computes gram deductions, tare & packaging surcharge", () => {
  const box = computeMixedBoxSummary(
    [
      { articleId: "bak", label: "Baklawa", unit: "kg", unitPriceDa: 3200, grams: 300 },
      { articleId: "mak", label: "Makrout", unit: "kg", unitPriceDa: 2000, grams: 300 },
      { articleId: "tch", label: "Tcharek", unit: "kg", unitPriceDa: 3000, grams: 400 },
    ],
    "boite_1kg",
    null,
  );
  assert.equal(box.totalGrams, 1000);
  assert.equal(box.tareGrams, 80);
  assert.equal(box.grossWeightWithTareGrams, 1080);
  assert.equal(box.packagingDa, 140);
  assert.equal(box.componentsTotalDa, 2760);
  assert.equal(box.finalBoxPriceDa, 2900);
  assert.deepEqual(box.deductions, [
    { articleId: "bak", qty: 0.3 },
    { articleId: "mak", qty: 0.3 },
    { articleId: "tch", qty: 0.4 },
  ]);
});

test("Baker's percentages & pâtons divider math is exact", () => {
  const res = computeBakersFormula({
    flourKg: 50,
    hydrationPct: 65,
    saltPct: 2,
    yeastPct: 1.5,
    levainPct: 0,
    fatOrOilPct: 0,
    patonWeightGrams: 250,
    bakingLossPct: 12,
  });
  assert.equal(res.waterKg, 32.5);
  assert.equal(res.saltKg, 1);
  assert.equal(res.yeastKg, 0.75);
  assert.equal(res.totalDoughKg, 84.25);
  assert.equal(res.patonsCount, 337);
  assert.equal(res.remainderGrams, 0);
  assert.equal(res.bakedPieceWeightGrams, 220);
});

test("B2B bread route calculates net due & stale bread chapelure yield", () => {
  const fin = computeB2bRouteFinancials([
    { productName: "Baguette", qty: 100, unitPriceDa: 15, returnedQty: 10 },
    { productName: "Pain complet", qty: 20, unitPriceDa: 50, returnedQty: 0 },
  ]);
  assert.equal(fin.deliveredDa, 2500);
  assert.equal(fin.returnedDa, 150);
  assert.equal(fin.netDueDa, 2350);
  assert.equal(fin.chapelureYieldKg, 1.6);
});

test("Bulk sac colisage & physical inventory shrinkage reconciliation", () => {
  const sac = convertBulkColisage(12, 50, 2250);
  assert.equal(sac.totalBaseQty, 600);
  assert.equal(sac.unitCostDa, 45);

  const inv = computeInventoryReconciliation([
    { articleId: "a1", nom: "Amandes", unite: "kg", theoreticalQty: 10, countedQty: 9.2, unitCostDa: 2000 },
    { articleId: "a2", nom: "Sucre", unite: "kg", theoreticalQty: 20, countedQty: 20.5, unitCostDa: 110 },
  ]);
  assert.equal(inv.totalShrinkageDa, 1600);
  assert.equal(inv.totalSurplusDa, 55);
  assert.equal(inv.netVarianceDa, -1545);
  assert.equal(inv.discrepanciesCount, 2);
  const precise = computeInventoryReconciliation([{ articleId: "a3", nom: "Précision", unite: "kg", theoreticalQty: 0.3334, countedQty: 0.3335, unitCostDa: 0 }]);
  assert.equal(precise.lines[0].varianceQty, 0.0001);
});

test("HACCP cold reading & Cake Shop stand deposit, calendar & reminders", () => {
  assert.equal(evaluateColdReading(3.2, 0, 4).status, "ok");
  assert.equal(evaluateColdReading(6.5, 0, 4).status, "alert");
  assert.equal(evaluateColdReading(-15, -25, -18).status, "alert");

  const overdue = evaluateStandDeposit(
    { standDepositDa: 4000, standDueDate: "2026-12-01", standStatus: "en_cours" },
    "2026-12-04",
  );
  assert.equal(overdue.active, true);
  assert.equal(overdue.overdue, true);
  assert.equal(overdue.daysOverdue, 3);

  const cal = buildMonthCalendarGrid(
    2026,
    11,
    [
      { eventDate: "2026-12-05", portions: 40, status: "confirme" },
      { eventDate: "2026-12-05", portions: 30, status: "acompte" },
    ],
    2,
    80,
  );
  assert.equal(cal.length, 42);
  const dec5 = cal.find((c) => c.isoDate === "2026-12-05");
  assert.ok(dec5);
  assert.equal(dec5.ordersCount, 2);
  assert.equal(dec5.isFull, true);
  assert.equal(dec5.isWeekend, true);

  const msgAr = buildCakeReminderWhatsAppText({
    kind: "j2_balance",
    lang: "ar",
    client: "Yasmine",
    numero: "CK-012",
    eventDate: "2026-12-10",
    resteDa: 2500,
  });
  assert.ok(msgAr.includes("Yasmine"));
  assert.ok(msgAr.includes("CK-012"));
});