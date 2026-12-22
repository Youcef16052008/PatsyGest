import test from "node:test";
import assert from "node:assert/strict";
import { buildMonthlySigReport, computeSitePayrollDa, createDefaultMonthlyFinanceConfig, emptySiteMonthlyCharges, parseMonthlyFinanceConfig } from "./monthly-finance.ts";
const sites = [{ id: "l", label: "Labo", type: "laboratoire" }, { id: "b1", label: "Centre", type: "boutique" }, { id: "b2", label: "Canastel", type: "boutique" }];
const snapshots = [{ siteId: "b1", label: "Centre", revenuePeriodDa: 70000 }, { siteId: "b2", label: "Canastel", revenuePeriodDa: 35000 }];
test("SIG : cascade et ventilation du labo sans double comptage", () => {
  const config = createDefaultMonthlyFinanceConfig(sites, false);
  config.bySite.l.rentDa = 30000;
  config.bySite.b1.rentDa = 40000;
  config.bySite.b2.rentDa = 50000;
  const report = buildMonthlySigReport({ sites, allSnapshots: snapshots, selectedSnapshots: snapshots, periodDays: 7, config });
  assert.equal(report.consolidated.monthlyRevenueDa, 450000);
  assert.equal(report.byBoutique.reduce((s, r) => s + r.labExternalShareDa, 0), 30000);
  assert.equal(report.consolidated.ebeDa, report.consolidated.monthlyRevenueDa - report.consolidated.materialsCostDa - report.consolidated.externalChargesDa - report.consolidated.payrollDa);
});
test("SIG : salaire acquis remplacé au forfait, sans x26 ni déduction d’avance en charge", () => {
  assert.equal(computeSitePayrollDa({ ...emptySiteMonthlyCharges(), staffCount: 2, dailyWageDa: 2000, workDaysPerMonth: 26 }), 104000);
  assert.equal(computeSitePayrollDa({ ...emptySiteMonthlyCharges(), payrollSource: "attendance", actualPayrollDa: 3500, socialChargesPct: 26, dailyWageDa: 2000, workDaysPerMonth: 26 }), 4410);
});
test("SIG : achats manuels par site, sélection n’injecte pas le réseau sur une boutique", () => {
  const config = createDefaultMonthlyFinanceConfig(sites, false);
  config.bySite.b1 = { ...config.bySite.b1, materialsMode: "manual", manualMaterialsDa: 10000 };
  config.bySite.b2 = { ...config.bySite.b2, materialsMode: "manual", manualMaterialsDa: 40000 };
  const report = buildMonthlySigReport({ sites, allSnapshots: snapshots, selectedSnapshots: [snapshots[1]], periodDays: 30, config });
  assert.equal(report.consolidated.materialsCostDa, 40000);
});
test("SIG : JSON corrompu, charges négatives et source de paie sont normalisés", () => {
  assert.equal(parseMonthlyFinanceConfig("{", sites, false).bySite.b1.rentDa, 0);
  const config = parseMonthlyFinanceConfig(JSON.stringify({ bySite: { b1: { rentDa: -100, payrollSource: "attendance", staffCount: 1 } } }), sites, false);
  assert.equal(config.bySite.b1.rentDa, 0); assert.equal(config.bySite.b1.payrollSource, "attendance");
});
