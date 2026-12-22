import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildQuickStatusSummary,
  computeDashboardBadgeCounts,
  DASHBOARD_WORKSPACE_TABS,
  resolveDashboardTabFromHash,
} from "./dashboard-organizer.ts";

test("DASHBOARD_WORKSPACE_TABS exposes four distinct ordered workspaces starting with jour", () => {
  assert.deepEqual(
    DASHBOARD_WORKSPACE_TABS.map((t) => t.id),
    ["jour", "operations", "reseau", "conseils"],
  );
  for (const tab of DASHBOARD_WORKSPACE_TABS) {
    assert.ok(tab.label.trim().length > 0);
    assert.ok(tab.shortLabel.trim().length > 0);
    assert.ok(tab.description.trim().length > 0);
  }
});

test("resolveDashboardTabFromHash routes operational, SIG, and advisor anchors accurately", () => {
  assert.deepEqual(resolveDashboardTabFromHash(""), {
    tab: "jour",
    openSigFinance: false,
    focusElementId: null,
  });
  assert.deepEqual(resolveDashboardTabFromHash(null), {
    tab: "jour",
    openSigFinance: false,
    focusElementId: null,
  });
  assert.deepEqual(resolveDashboardTabFromHash("#cloture-du-soir"), {
    tab: "operations",
    openSigFinance: false,
    focusElementId: "cloture-du-soir",
  });
  assert.deepEqual(resolveDashboardTabFromHash("#carnet-credits"), {
    tab: "operations",
    openSigFinance: false,
    focusElementId: "carnet-credits",
  });
  assert.deepEqual(resolveDashboardTabFromHash("#rentabilite-sig"), {
    tab: "reseau",
    openSigFinance: true,
    focusElementId: "intelligence-operationnelle",
  });
  assert.deepEqual(resolveDashboardTabFromHash("#pilotage-multi-boutiques"), {
    tab: "reseau",
    openSigFinance: false,
    focusElementId: "pilotage-multi-boutiques",
  });
  assert.deepEqual(resolveDashboardTabFromHash("#moteur-conseils"), {
    tab: "conseils",
    openSigFinance: false,
    focusElementId: "moteur-conseils",
  });
  assert.deepEqual(resolveDashboardTabFromHash("#unknown-anchor"), {
    tab: "jour",
    openSigFinance: false,
    focusElementId: null,
  });
});

test("computeDashboardBadgeCounts computes accurate non-negative counts and hides single-shop badge", () => {
  const singleShop = computeDashboardBadgeCounts({
    todayCakesCount: 2,
    closingPending: true,
    boutiquesCount: 1,
    lowMarginProductsCount: 3,
    pendingPriceAlertsCount: 1,
    lowStockCount: 4,
    openCreditsDa: 5000,
  });
  assert.deepEqual(singleShop, {
    jour: 4,
    operations: 3,
    reseau: 0,
    conseils: 4,
  });

  const multiShopQuiet = computeDashboardBadgeCounts({
    todayCakesCount: 0,
    closingPending: false,
    boutiquesCount: 3,
    lowMarginProductsCount: -2,
    pendingPriceAlertsCount: 0,
    lowStockCount: null,
    openCreditsDa: 0,
  });
  assert.deepEqual(multiShopQuiet, {
    jour: 0,
    operations: 0,
    reseau: 3,
    conseils: 0,
  });
});

test("buildQuickStatusSummary formats concise status without inventing missing stock alerts", () => {
  assert.equal(
    buildQuickStatusSummary({
      alreadyClosed: false,
      todayCakesCount: 2,
      lowStockCount: 1,
      openCreditsDa: 4500,
    }).replace(/ | /g, " "),
    "Caisse ouverte · 2 commandes à livrer aujourd’hui · 1 alerte stock · 4 500 DA de crédits",
  );

  assert.equal(
    buildQuickStatusSummary({
      alreadyClosed: true,
      todayCakesCount: 0,
      lowStockCount: null,
      openCreditsDa: 0,
    }),
    "Caisse clôturée",
  );
});