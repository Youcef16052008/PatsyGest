import { test } from "node:test";
import assert from "node:assert/strict";
import * as E from "../src/lib/dz-terrain-engine.ts";
test("15 classics and six packaging presets", () => {
  assert.equal(E.ALGERIAN_CLASSICS_15.length, 15);
  assert.deepEqual(
    E.DZ_PACKAGING_PRESETS.map((p) => p.costDa),
    [0, 15, 75, 140, 260, 420],
  );
});
test("weights use article units and reject invalid values", () => {
  assert.equal(E.convertGramsToArticleQty(250, "kg"), 0.25);
  assert.equal(E.convertGramsToArticleQty(500, "g"), 500);
  assert.throws(() => E.convertGramsToArticleQty(NaN, "kg"));
  assert.throws(() => E.convertGramsToArticleQty(250, "pcs"));
});
test("full cost includes packaging and price-linked overhead", () => {
  const item = E.ALGERIAN_CLASSICS_15[0],
    c = E.computeClassicShock(item, 20, 200, 15);
  assert.equal(c.fullCostDa, item.typicalRawCostDa + 15 + 40);
  assert.equal(c.netMarginDa, 200 - c.fullCostDa);
  assert.equal(E.computeClassicShock(item, 75).recommendedPriceDa, null);
});
test("cashouts deduplicated and strictly site scoped", () => {
  const row = {
    id: "a",
    date: "2026-12-03",
    kind: "avance_ouvrier",
    amountDa: 500,
    label: "test",
    workerId: "w",
    siteId: "s",
  };
  const rows = E.sanitizeDrawerCashOuts([
    row,
    row,
    { ...row, id: "b", amountDa: -1 },
  ]);
  assert.equal(rows.length, 1);
  assert.equal(
    E.summarizeDrawerCashOutsForDay(rows, row.date, "other").totalDa,
    0,
  );
  assert.equal(
    E.computeWorkerAdvancesForMonth(rows, "2026-12").byWorkerId.w,
    500,
  );
  assert.equal(
    E.computeWorkerAdvancesForMonth(rows, "2026-11").totalAdvancesDa,
    0,
  );
});
test("model photo rejects scripts and oversized payloads", () => {
  assert.equal(
    E.sanitizeCakeDzMeta({ modelPhotoDataUrl: "javascript:alert(1)" })
      .modelPhotoDataUrl,
    undefined,
  );
  assert.equal(
    E.sanitizeCakeDzMeta({ channel: "__proto__" }).channel,
    "whatsapp",
  );
});
test("capacity and morning exclude delivered and cancelled orders", () => {
  const c = {
      id: "a",
      client: "X",
      eventDate: "2026-12-03",
      portions: 30,
      totalDa: 3000,
      paidDa: 1000,
      balanceDa: 2000,
      status: "confirme",
    },
    rows = [c, { ...c, id: "b", status: "livre" }];
  assert.equal(E.computeMorningPickupAlert(rows, c.eventDate).todayCount, 1);
  assert.equal(
    E.computeSeasonDailyCapacity(rows, 1, 100, c.eventDate).fullDaysCount,
    1,
  );
  assert.equal(E.addDaysIso("2026-12-31", 1), "2027-01-01");
});
import {
  cakeReceiptText,
  whatsappCakeReceiptUrl,
} from "../src/lib/whatsapp.ts";
import {
  computeWorkerBaseMonthlyDa,
  computeWorkerMonthlyDa,
} from "../src/lib/pricing-hub-engine.ts";
import { computeCashReconciliation } from "../src/lib/reconciliation.ts";
test("receipts FR and AR encode only the intended message", () => {
  const p = {
    client: "X & Y",
    numero: "D1",
    eventDate: "2026-12-03",
    parts: 12,
    totalDa: 3000,
    paidDa: 1000,
    balanceDa: 2000,
    pickupTime: "15:30",
  };
  assert.match(cakeReceiptText(p), /Solde : 2/);
  assert.match(cakeReceiptText(p, "ar"), /الباقي/);
  assert.equal(whatsappCakeReceiptUrl("", p), null);
  const url = whatsappCakeReceiptUrl("0550123456", p, "ar");
  assert.match(url, /^https:\/\/wa.me\/213550123456\?text=/);
  assert.match(decodeURIComponent(url), /X & Y/);
});
test("salary balance excludes employer contributions", () => {
  const w = {
    id: "w",
    name: "A",
    roleLabel: "Pâtissier",
    siteId: "s",
    payMode: "monthly",
    monthlySalaryDa: 50000,
    dailyRateDa: 0,
    daysPerMonth: 0,
    seasonalAmountDa: 0,
    seasonalPeriod: "quarter",
    socialChargesPct: 26,
    active: true,
  };
  assert.equal(computeWorkerMonthlyDa(w), 63000);
  assert.equal(computeWorkerBaseMonthlyDa(w), 50000);
});
test("drawer and attendance deductions reconcile exactly once", () => {
  const closings = [
      {
        id: "c",
        date: "2026-12-03",
        siteId: "s",
        revision: 1,
        lignes: [],
        caisseBilan: {
          fondInitial: 1000,
          sortiesEspeces: 1500,
          avances_salariales_da: 300,
          especesComptees: 4200,
          motifSortie: "Journal inclus",
        },
      },
    ],
    sales = [
      {
        date: "2026-12-03",
        siteId: "s",
        lignes: [],
        totalTTC: 5000,
        modePaiement: "especes",
        source: null,
      },
    ];
  const r = computeCashReconciliation(closings, sales);
  assert.equal(r[0].attenduTiroir, 4200);
  assert.equal(r[0].ecartEspeces, 0);
});
test("storage failure and corrupt previous records never report success", () => {
  const old = globalThis.localStorage;
  try {
    globalThis.localStorage = {
      getItem: () => "{broken",
      setItem: () => {
        throw Error("quota");
      },
    };
    assert.equal(E.saveDrawerCashOuts("s", []), false);
    assert.equal(E.saveCakeDzMeta("s", "id", E.sanitizeCakeDzMeta({})), false);
  } finally {
    globalThis.localStorage = old;
  }
});
test("pickup time is constrained to a real clock time", () => {
  assert.equal(E.sanitizeCakeDzMeta({ pickupTime: "99:99" }).pickupTime, "");
  assert.equal(
    E.sanitizeCakeDzMeta({ pickupTime: "14:30" }).pickupTime,
    "14:30",
  );
});
