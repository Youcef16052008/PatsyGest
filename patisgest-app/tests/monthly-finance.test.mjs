import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildMonthlySigReport,
  buildSigCsv,
  computeRecipeNetAnalysis,
  computeSiteExternalDa,
  computeSitePayrollDa,
  createDefaultMonthlyFinanceConfig,
  emptySiteMonthlyCharges,
  estSiteLabo,
  parseMonthlyFinanceConfig,
  roundToAlgerianTierDa,
} from "../src/lib/monthly-finance.ts";

/** Site tel que renvoyé par Supabase (`laboratoire`) et par la démo (`labo`). */
const SITES = [
  { id: "Labo", label: "Laboratoire Central", type: "laboratoire" },
  { id: "Boutique", label: "Boutique Centre-Ville", type: "boutique" },
  { id: "Boutique-2", label: "Boutique Canastel", type: "boutique" },
];

const makeSnap = (siteId, label, revenuePeriodDa) => ({ siteId, label, revenuePeriodDa });

describe("monthly-finance engine (Mode terrain DZ)", () => {
  it("reconnaît le labo quel que soit le libellé de type (laboratoire / labo)", () => {
    assert.equal(estSiteLabo({ type: "laboratoire" }), true);
    assert.equal(estSiteLabo({ type: "labo" }), true);
    assert.equal(estSiteLabo({ type: "boutique" }), false);
    assert.equal(estSiteLabo({ type: undefined }), false);
    assert.equal(estSiteLabo(null), false);
  });

  it("calcule correctement la masse salariale journalière avec ou sans CNAS", () => {
    const base = {
      ...emptySiteMonthlyCharges(),
      staffCount: 2,
      dailyWageDa: 2500,
      workDaysPerMonth: 26,
      socialChargesPct: 0,
    };
    assert.equal(computeSitePayrollDa(base), 130_000);

    const withCnas = { ...base, socialChargesPct: 26 };
    assert.equal(computeSitePayrollDa(withCnas), 163_800);
  });

  it("calcule la cascade SIG, le point mort et la répartition du Labo Central au prorata du CA", () => {
    const snaps = [
      makeSnap("Boutique", "Boutique Centre-Ville", 70_000), // 10 000/j -> 300 000 DA/mois
      makeSnap("Boutique-2", "Boutique Canastel", 35_000), // 5 000/j -> 150 000 DA/mois
    ];
    const config = {
      version: 1,
      daysOpenPerMonth: 30,
      revenueBasis: "projected_30d",
      labAllocationMode: "revenue_share",
      bySite: {
        Labo: {
          ...emptySiteMonthlyCharges(),
          rentDa: 30_000,
          utilitiesDa: 15_000,
          otherFixedDa: 0,
          staffCount: 2,
          dailyWageDa: 1500,
          workDaysPerMonth: 26, // 78 000 DA
        },
        Boutique: {
          ...emptySiteMonthlyCharges(),
          rentDa: 40_000,
          utilitiesDa: 10_000,
          staffCount: 1,
          dailyWageDa: 1500,
          workDaysPerMonth: 26, // 39 000 DA
          materialsMode: "ratio",
          materialsRatioPct: 25, // 75 000 DA -> MB 225 000 (75%)
        },
        "Boutique-2": {
          ...emptySiteMonthlyCharges(),
          rentDa: 50_000,
          utilitiesDa: 10_000,
          staffCount: 1,
          dailyWageDa: 1500,
          workDaysPerMonth: 26, // 39 000 DA
          materialsMode: "ratio",
          materialsRatioPct: 30, // 45 000 DA -> MB 105 000 (70%)
        },
      },
    };

    const report = buildMonthlySigReport({
      sites: SITES,
      allSnapshots: snaps,
      selectedSnapshots: snaps,
      periodDays: 7,
      config,
    });

    assert.equal(report.consolidated.monthlyRevenueDa, 450_000);
    assert.equal(report.consolidated.materialsCostDa, 120_000);
    assert.equal(report.consolidated.grossMarginDa, 330_000);
    assert.equal(report.labExternalDa, 45_000);
    assert.equal(report.labPayrollDa, 78_000);

    // Centre-Ville représente 2/3 du CA -> doit recevoir 2/3 du Labo (30 000 ext + 52 000 salaires)
    const cv = report.byBoutique.find((b) => b.siteId === "Boutique");
    assert.equal(cv.labExternalShareDa, 30_000);
    assert.equal(cv.labPayrollShareDa, 52_000);
    assert.equal(cv.externalChargesDa, 80_000);
    assert.equal(cv.payrollDa, 91_000);
    assert.equal(cv.ebeDa, 225_000 - 80_000 - 91_000); // 54 000 DA

    // Point mort Centre-Ville = 171 000 / 0.75 = 228 000 DA/mois = 7 600 DA/j -> jour 22.8
    assert.equal(cv.breakEvenMonthlyDa, 228_000);
    assert.equal(cv.breakEvenDailyDa, 7_600);
    assert.equal(cv.breakEvenDayOfMonth, 22.8);

    // Canastel est déficitaire (loyer élevé + 1/3 labo) -> alerte netVsRevenueInsight présente
    const can = report.byBoutique.find((b) => b.siteId === "Boutique-2");
    assert.equal(can.labExternalShareDa, 15_000);
    assert.ok(can.ebeDa < cv.ebeDa);
    assert.ok(report.netVsRevenueInsight !== null);
    assert.ok(report.healthFlags.some((f) => f.severity === "ok" || f.severity === "warning"));
  });

  it("gère proprement la répartition égalitaire du Labo et le simulateur Et si", () => {
    const snaps = [makeSnap("Boutique", "Centre-Ville", 70_000), makeSnap("Boutique-2", "Canastel", 35_000)];
    const config = createDefaultMonthlyFinanceConfig(SITES, true);
    config.labAllocationMode = "equal";

    const base = buildMonthlySigReport({
      sites: SITES,
      allSnapshots: snaps,
      selectedSnapshots: snaps,
      periodDays: 7,
      config,
    });
    assert.equal(base.byBoutique[0].labExternalShareDa, base.byBoutique[1].labExternalShareDa);

    const stress = buildMonthlySigReport({
      sites: SITES,
      allSnapshots: snaps,
      selectedSnapshots: snaps,
      periodDays: 7,
      config,
      whatIf: { materialsDeltaPct: 10, fixedChargesDeltaDa: 20_000, extraStaffCount: 1 },
    });
    assert.ok(stress.consolidated.materialsCostDa > base.consolidated.materialsCostDa);
    assert.ok(stress.consolidated.ebeDa < base.consolidated.ebeDa);
  });

  it("gère sans crash une marge brute nulle ou négative (pas de division par zéro)", () => {
    const snaps = [makeSnap("Boutique", "Centre-Ville", 7_000)];
    const config = {
      version: 1,
      daysOpenPerMonth: 30,
      revenueBasis: "projected_30d",
      labAllocationMode: "revenue_share",
      bySite: {
        Boutique: {
          ...emptySiteMonthlyCharges(),
          rentDa: 20_000,
          materialsMode: "manual",
          manualMaterialsDa: 50_000, // > CA 30 000 -> marge brute négative
        },
      },
    };

    const report = buildMonthlySigReport({
      sites: [SITES[1]],
      allSnapshots: snaps,
      selectedSnapshots: snaps,
      periodDays: 7,
      config,
    });
    assert.equal(report.consolidated.breakEvenMonthlyDa, null);
    assert.equal(report.consolidated.breakEvenDailyDa, null);
    assert.ok(report.consolidated.ebeDa < 0);
  });

  it("arrondit les prix psychologiques en paliers algériens (10 / 50 / 100 DA) et calcule la marge nette recette", () => {
    assert.equal(roundToAlgerianTierDa(142), 150);
    assert.equal(roundToAlgerianTierDa(295), 300);
    assert.equal(roundToAlgerianTierDa(412), 450);
    assert.equal(roundToAlgerianTierDa(2430), 2500);
    assert.equal(roundToAlgerianTierDa(0), 0);

    const analysis = computeRecipeNetAnalysis({
      directCostPerPortionDa: 65,
      sellingPriceDa: 180,
      overheadRatePct: 40,
    });
    assert.equal(analysis.overheadShareDa, 72);
    assert.equal(analysis.fullCostPerPortionDa, 137);
    assert.equal(analysis.netMarginDa, 43);
    assert.equal(analysis.tiers.length, 3);
    assert.ok(analysis.tiers[0].priceDa < analysis.tiers[1].priceDa);
    assert.ok(analysis.tiers[1].priceDa < analysis.tiers[2].priceDa);
    assert.equal(analysis.tiers[1].priceDa % 10, 0);
  });

  it("neutralise les formules Excel malveillantes dans l'export CSV SIG", () => {
    const evilSite = { id: "Boutique", label: "=CMD|' /C calc'!A0", type: "boutique" };
    const evilSnap = makeSnap("Boutique", "=CMD|' /C calc'!A0", 70_000);
    const config = createDefaultMonthlyFinanceConfig([evilSite], true);
    const report = buildMonthlySigReport({
      sites: [evilSite],
      allSnapshots: [evilSnap],
      selectedSnapshots: [evilSnap],
      periodDays: 7,
      config,
    });
    const csv = buildSigCsv(report);
    assert.ok(csv.startsWith("\uFEFF"));
    assert.ok(csv.includes("'=CMD"));
    assert.ok(!csv.includes("\n=CMD"));
  });

  it("valide et borne les données corrompues lors de la désérialisation", () => {
    const parsed = parseMonthlyFinanceConfig(
      JSON.stringify({
        daysOpenPerMonth: 999,
        revenueBasis: "invalid",
        bySite: { Boutique: { rentDa: -500, utilitiesDa: "NaN", staffCount: 3 } },
      }),
      SITES,
      false,
    );
    assert.equal(parsed.daysOpenPerMonth, 31);
    assert.equal(parsed.revenueBasis, "projected_30d");
    assert.equal(computeSiteExternalDa(parsed.bySite.Boutique), 0);
    assert.equal(parsed.bySite.Boutique.staffCount, 3);
    assert.equal(parseMonthlyFinanceConfig("{pas du json", SITES, false).bySite.Labo.rentDa, 0);
  });

  it("répartit les deltas du simulateur Et si au dinar exact sur 3 boutiques et exclut les sites à 0 DA du classement leader", () => {
    const threeSites = [
      { id: "b1", label: "Centre-Ville", type: "boutique" },
      { id: "b2", label: "Canastel", type: "boutique" },
      { id: "b3", label: "Es-Sénia", type: "boutique" },
    ];
    const snaps = [
      makeSnap("b1", "Centre-Ville", 70_000),
      makeSnap("b2", "Canastel", 35_000),
      makeSnap("b3", "Es-Sénia", 0),
    ];
    const config = createDefaultMonthlyFinanceConfig(threeSites, true);

    const base = buildMonthlySigReport({
      sites: threeSites,
      allSnapshots: snaps,
      selectedSnapshots: snaps,
      periodDays: 7,
      config,
    });
    const stress = buildMonthlySigReport({
      sites: threeSites,
      allSnapshots: snaps,
      selectedSnapshots: snaps,
      periodDays: 7,
      config,
      whatIf: { materialsDeltaPct: 0, fixedChargesDeltaDa: 10_000, extraStaffCount: 0 },
    });

    // +10 000 DA répartis sur 3 boutiques = 3334 + 3333 + 3333 = 10 000 DA exactement (0 DA de fuite d'arrondi)
    assert.equal(stress.consolidated.externalChargesDa - base.consolidated.externalChargesDa, 10_000);
    // La boutique à 0 DA ne doit jamais prendre la place de leader rentabilité nette
    assert.notEqual(base.netLeaderSiteId, "b3");
  });

  it("ventile le Labo Central au dinar exact : la somme des quotes-parts égale les charges du labo", () => {
    // Charges de labo volontairement « laides » pour provoquer des résidus :
    // 100 001 DA de frais externes sur 3 boutiques ne se divisent pas en entiers.
    const threeSites = [
      { id: "Labo", label: "Laboratoire Central", type: "laboratoire" },
      { id: "b1", label: "Centre-Ville", type: "boutique" },
      { id: "b2", label: "Canastel", type: "boutique" },
      { id: "b3", label: "Es-Sénia", type: "boutique" },
    ];
    const snaps = [
      makeSnap("b1", "Centre-Ville", 70_000),
      makeSnap("b2", "Canastel", 20_000),
      makeSnap("b3", "Es-Sénia", 10_000),
    ];
    const config = {
      version: 1,
      daysOpenPerMonth: 30,
      revenueBasis: "projected_30d",
      labAllocationMode: "equal",
      bySite: {
        Labo: {
          ...emptySiteMonthlyCharges(),
          rentDa: 60_001,
          utilitiesDa: 40_000, // 100 001 DA de frais externes
          staffCount: 1,
          dailyWageDa: 1500,
          workDaysPerMonth: 26, // 39 000 DA de salaires
        },
        b1: emptySiteMonthlyCharges(),
        b2: emptySiteMonthlyCharges(),
        b3: emptySiteMonthlyCharges(),
      },
    };

    const report = buildMonthlySigReport({
      sites: threeSites,
      allSnapshots: snaps,
      selectedSnapshots: snaps,
      periodDays: 7,
      config,
    });

    const extSum = report.byBoutique.reduce((s, b) => s + b.labExternalShareDa, 0);
    const paySum = report.byBoutique.reduce((s, b) => s + b.labPayrollShareDa, 0);
    // Zéro fuite : 100 001 DA et 39 000 DA intégralement ventilés (avant correction : 99 999 / 39 000).
    assert.equal(extSum, report.labExternalDa);
    assert.equal(paySum, report.labPayrollDa);
    assert.equal(extSum, 100_001);
    assert.equal(paySum, 39_000);
    // Répartition égalitaire : l'écart entre quotes-parts ne peut pas dépasser 1 DA.
    const extParts = report.byBoutique.map((b) => b.labExternalShareDa).sort((a, b) => a - b);
    assert.ok(extParts[extParts.length - 1] - extParts[0] <= 1);

    // Et le consolidé ne réinvente pas le total.
    assert.equal(report.consolidated.labExternalShareDa, 100_001);
    assert.equal(report.consolidated.labPayrollShareDa, 39_000);
  });

  it("ventile le labo au prorata du CA sans perdre de dinar ni dépasser 100 % des parts", () => {
    const threeSites = [
      { id: "Labo", label: "Laboratoire Central", type: "laboratoire" },
      { id: "b1", label: "Centre-Ville", type: "boutique" },
      { id: "b2", label: "Canastel", type: "boutique" },
      { id: "b3", label: "Es-Sénia", type: "boutique" },
    ];
    const snaps = [
      makeSnap("b1", "Centre-Ville", 70_003),
      makeSnap("b2", "Canastel", 20_011),
      makeSnap("b3", "Es-Sénia", 10_007),
    ];
    const config = createDefaultMonthlyFinanceConfig(threeSites, false);
    config.labAllocationMode = "revenue_share";
    config.bySite.Labo = {
      ...emptySiteMonthlyCharges(),
      rentDa: 33_333,
      utilitiesDa: 6_667,
      otherFixedDa: 100_000,
    };

    const report = buildMonthlySigReport({
      sites: threeSites,
      allSnapshots: snaps,
      selectedSnapshots: snaps,
      periodDays: 7,
      config,
    });

    const extSum = report.byBoutique.reduce((s, b) => s + b.labExternalShareDa, 0);
    assert.equal(extSum, 140_000);
    // Ordre du prorata respecté : la plus forte boutique reçoit la plus grosse part.
    const byShare = [...report.byBoutique].sort((a, b) => b.labExternalShareDa - a.labExternalShareDa);
    assert.equal(byShare[0].siteId, "b1");
    assert.equal(byShare[2].siteId, "b3");
  });

  it("respecte le mode de CA mensuel saisi manuellement", () => {
    const snap = makeSnap("Boutique", "Centre-Ville", 700);
    const config = createDefaultMonthlyFinanceConfig([SITES[1]], false);
    config.revenueBasis = "manual_month";
    config.bySite.Boutique = { ...config.bySite.Boutique, manualMonthlyRevenueDa: 900_000, rentDa: 100_000 };
    const report = buildMonthlySigReport({
      sites: [SITES[1]],
      allSnapshots: [snap],
      selectedSnapshots: [snap],
      periodDays: 7,
      config,
    });
    assert.equal(report.consolidated.monthlyRevenueDa, 900_000);
    assert.equal(report.revenueBasis, "manual_month");
  });
});
