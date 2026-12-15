/** Moteur pur, local et déterministe du centre Calcul & Prix. */
import {
  clampNum,
  computeRecipeNetAnalysis,
  emptySiteMonthlyCharges,
  type MonthlyFinanceConfig,
  type SigOverheadBridge,
} from "./monthly-finance.ts";
import type { WorkspaceSite } from "./workspace-data.ts";
export type PricingHorizon = "1m" | "3m" | "1y";
export type WorkerPayMode = "daily" | "monthly" | "seasonal";
export type SeasonalPeriod = "quarter" | "year";
export type ChargeFrequency = "monthly" | "quarterly" | "yearly";
export type ChargeCategory =
  | "loyer"
  | "electricite"
  | "gaz"
  | "eau"
  | "emballages"
  | "entretien"
  | "pertes"
  | "autre";
export type FlexibleWorkerEntry = {
  id: string;
  name: string;
  roleLabel: string;
  siteId: string;
  payMode: WorkerPayMode;
  dailyRateDa: number;
  daysPerMonth: number;
  monthlySalaryDa: number;
  seasonalAmountDa: number;
  seasonalPeriod: SeasonalPeriod;
  socialChargesPct: number;
  active: boolean;
};
export type MultiPeriodChargeEntry = {
  id: string;
  category: ChargeCategory;
  label: string;
  siteId: string;
  amountDa: number;
  frequency: ChargeFrequency;
  active: boolean;
};
export type PricingHubConfig = {
  version: 1;
  horizon: PricingHorizon;
  monthlyRevenueTargetDa: number;
  workers: FlexibleWorkerEntry[];
  charges: MultiPeriodChargeEntry[];
};
export const PRICING_HUB_STORAGE_PREFIX = "patisgest-pricing-hub-v1-";
export const PRICING_HUB_EVENT = "patisgest-pricing-hub-updated";
export const HORIZON_LABELS: Record<PricingHorizon, string> = {
  "1m": "1 mois",
  "3m": "3 mois (Trimestre)",
  "1y": "1 an (12 mois)",
};
export const FREQUENCY_LABELS: Record<ChargeFrequency, string> = {
  monthly: "Par mois",
  quarterly: "Tous les 3 mois (trimestre)",
  yearly: "Par an (12 mois)",
};
export const PAY_MODE_LABELS: Record<WorkerPayMode, string> = {
  daily: "Par jour (journalier)",
  monthly: "Par mois (fixe)",
  seasonal: "Saisonnier / Extra (Ramadan, Aïd…)",
};
export const CHARGE_CATEGORY_LABELS: Record<ChargeCategory, string> = {
  loyer: "Loyer local / labo",
  electricite: "Électricité (Sonelgaz)",
  gaz: "Gaz fours (Sonelgaz)",
  eau: "Eau (SEAAL / ADE)",
  emballages: "Boîtes & emballages",
  entretien: "Entretien & transport",
  pertes: "Pertes / invendus / casse",
  autre: "Autres charges (IFU, assurances, licences…)",
};
export const horizonMonths = (h: PricingHorizon) =>
  h === "1y" ? 12 : h === "3m" ? 3 : 1;
function workerMonthly(w: FlexibleWorkerEntry) {
  const base =
    w.payMode === "daily"
      ? clampNum(w.dailyRateDa, 0, 5e5, 0) * clampNum(w.daysPerMonth, 0, 31, 0)
      : w.payMode === "monthly"
        ? clampNum(w.monthlySalaryDa, 0, 1e7, 0)
        : clampNum(w.seasonalAmountDa, 0, 5e7, 0) /
          (w.seasonalPeriod === "quarter" ? 3 : 12);
  return w.active
    ? base * (1 + clampNum(w.socialChargesPct, 0, 100, 0) / 100)
    : 0;
}
function chargeMonthly(c: MultiPeriodChargeEntry) {
  return c.active
    ? clampNum(c.amountDa, 0, 5e8, 0) /
        (c.frequency === "yearly" ? 12 : c.frequency === "quarterly" ? 3 : 1)
    : 0;
}
export const computeWorkerMonthlyDa = (w: FlexibleWorkerEntry) =>
  Math.round(workerMonthly(w));
export const computeWorkerCostForHorizon = (
  w: FlexibleWorkerEntry,
  h: PricingHorizon,
) => Math.round(workerMonthly(w) * horizonMonths(h));
export const computeChargeMonthlyDa = (c: MultiPeriodChargeEntry) =>
  Math.round(chargeMonthly(c));
export const computeChargeCostForHorizon = (
  c: MultiPeriodChargeEntry,
  h: PricingHorizon,
) => Math.round(chargeMonthly(c) * horizonMonths(h));
export function computePricingHubSummary(
  c: PricingHubConfig,
  liveMonthlyRevenueDa = 0,
) {
  const months = horizonMonths(c.horizon),
    monthlyRevenueDa = Math.round(
      clampNum(c.monthlyRevenueTargetDa || liveMonthlyRevenueDa, 0, 1e9, 0),
    ),
    periodRevenueDa = monthlyRevenueDa * months;
  const chargesByCategory = Object.fromEntries(
      Object.keys(CHARGE_CATEGORY_LABELS).map((k) => [k, 0]),
    ) as Record<ChargeCategory, number>,
    payrollByMode: Record<WorkerPayMode, number> = {
      daily: 0,
      monthly: 0,
      seasonal: 0,
    };
  let totalChargesPeriodDa = 0,
    totalPayrollPeriodDa = 0,
    monthlyChargesDa = 0,
    monthlyPayrollDa = 0,
    activeWorkerCount = 0;
  for (const x of c.charges) {
    const n = computeChargeCostForHorizon(x, c.horizon);
    totalChargesPeriodDa += n;
    monthlyChargesDa += computeChargeMonthlyDa(x);
    chargesByCategory[x.category] += n;
  }
  for (const x of c.workers) {
    const n = computeWorkerCostForHorizon(x, c.horizon);
    totalPayrollPeriodDa += n;
    monthlyPayrollDa += computeWorkerMonthlyDa(x);
    payrollByMode[x.payMode] += n;
    if (x.active) activeWorkerCount++;
  }
  const totalOverheadPeriodDa = totalChargesPeriodDa + totalPayrollPeriodDa,
    monthlyOverheadDa = monthlyChargesDa + monthlyPayrollDa,
    rate = (n: number) =>
      periodRevenueDa ? Math.round((n / periodRevenueDa) * 1000) / 10 : 0;
  return {
    horizon: c.horizon,
    months,
    horizonLabel: HORIZON_LABELS[c.horizon],
    monthlyRevenueDa,
    periodRevenueDa,
    totalChargesPeriodDa,
    totalPayrollPeriodDa,
    totalOverheadPeriodDa,
    monthlyChargesDa,
    monthlyPayrollDa,
    monthlyOverheadDa,
    dailyOverheadDa: Math.round(monthlyOverheadDa / 30),
    rawOverheadRatePct: rate(totalOverheadPeriodDa),
    overheadRatePct: Math.min(75, rate(totalOverheadPeriodDa)),
    externalRatePct: rate(totalChargesPeriodDa),
    payrollRatePct: rate(totalPayrollPeriodDa),
    activeWorkerCount,
    chargesByCategory,
    payrollByMode,
  };
}
export type PricingHubSummary = ReturnType<typeof computePricingHubSummary>;
export function computeProductFullPricing(p: {
  directCostDa: number;
  currentSellingPriceDa: number;
  overheadRatePct: number;
}) {
  return computeRecipeNetAnalysis({
    directCostPerPortionDa: p.directCostDa,
    sellingPriceDa: p.currentSellingPriceDa,
    overheadRatePct: p.overheadRatePct,
  });
}
export function createDefaultPricingHubConfig(
  sites: readonly WorkspaceSite[],
  demo = false,
): PricingHubConfig {
  return demo
    ? createAlgerianBakeryPresetConfig(sites)
    : {
        version: 1,
        horizon: "3m",
        monthlyRevenueTargetDa: 0,
        charges: [],
        workers: [],
      };
}
export function createAlgerianBakeryPresetConfig(
  sites: readonly WorkspaceSite[] = [],
): PricingHubConfig {
  const lab =
      sites.find((s) => s.type === "laboratoire")?.id ?? sites[0]?.id ?? "Labo",
    shop = sites.find((s) => s.type === "boutique")?.id ?? lab;
  return {
    version: 1,
    horizon: "3m",
    monthlyRevenueTargetDa: 650000,
    workers: [
      ["Chef pâtissier", "monthly", 65000],
      ["Aide pâtissier", "daily", 2000],
      ["Vendeuse comptoir", "monthly", 36000],
      ["Renfort Ramadan & Aïd", "seasonal", 96000],
    ].map(([name, mode, n], i) => ({
      id: `w-${i}`,
      name: String(name),
      roleLabel: i === 2 ? "Boutique" : "Laboratoire",
      siteId: i === 2 ? shop : lab,
      payMode: mode as WorkerPayMode,
      dailyRateDa: mode === "daily" ? Number(n) : 2500,
      daysPerMonth: 26,
      monthlySalaryDa: mode === "monthly" ? Number(n) : 0,
      seasonalAmountDa: mode === "seasonal" ? Number(n) : 0,
      seasonalPeriod: "year",
      socialChargesPct: 0,
      active: true,
    })),
    charges: [
      ["loyer", "Loyer boutique & laboratoire", 45000, "monthly"],
      ["electricite", "Sonelgaz Électricité", 36000, "quarterly"],
      ["gaz", "Sonelgaz Gaz", 21000, "quarterly"],
      ["eau", "Eau SEAAL / ADE", 6000, "quarterly"],
      ["emballages", "Boîtes & sacs", 18000, "monthly"],
      ["entretien", "Entretien & transport", 9000, "monthly"],
      ["autre", "IFU / Assurance / Registre", 48000, "yearly"],
    ].map(([cat, label, n, freq], i) => ({
      id: `c-${i}`,
      category: cat as ChargeCategory,
      label: String(label),
      siteId: i < 2 ? shop : lab,
      amountDa: Number(n),
      frequency: freq as ChargeFrequency,
      active: true,
    })),
  };
}
export function sanitizePricingHubConfig(
  raw: unknown,
  sites: readonly WorkspaceSite[],
  demo = false,
): PricingHubConfig {
  const fallback = createDefaultPricingHubConfig(sites, demo);
  if (!raw || typeof raw !== "object") return fallback;
  const r = raw as Record<string, unknown>;
  const str = (v: unknown, d: string, n = 100) =>
      typeof v === "string" ? v.trim().slice(0, n) : d,
    site = (v: unknown) =>
      typeof v === "string" && (!sites.length || sites.some((s) => s.id === v))
        ? v
        : (sites[0]?.id ?? "Labo");
  const rows = (v: unknown, d: unknown[]) =>
    (Array.isArray(v) ? v : d).filter(
      (x): x is Record<string, unknown> => !!x && typeof x === "object",
    );
  return {
    version: 1,
    horizon: r.horizon === "1m" || r.horizon === "1y" ? r.horizon : "3m",
    monthlyRevenueTargetDa: Math.round(
      clampNum(r.monthlyRevenueTargetDa, 0, 1e9, 0),
    ),
    workers: rows(r.workers, fallback.workers)
      .slice(0, 100)
      .map((w, i) => ({
        id: str(w.id, `w-${i}`, 64),
        name: str(w.name, `Employé ${i + 1}`, 80),
        roleLabel: str(w.roleLabel, "Équipe", 60),
        siteId: site(w.siteId),
        payMode:
          w.payMode === "daily" || w.payMode === "seasonal"
            ? w.payMode
            : "monthly",
        dailyRateDa: clampNum(w.dailyRateDa, 0, 5e5, 0),
        daysPerMonth: Math.round(clampNum(w.daysPerMonth, 0, 31, 26)),
        monthlySalaryDa: clampNum(w.monthlySalaryDa, 0, 1e7, 0),
        seasonalAmountDa: clampNum(w.seasonalAmountDa, 0, 5e7, 0),
        seasonalPeriod: w.seasonalPeriod === "quarter" ? "quarter" : "year",
        socialChargesPct: clampNum(w.socialChargesPct, 0, 100, 0),
        active: w.active !== false,
      })),
    charges: rows(r.charges, fallback.charges)
      .slice(0, 120)
      .map((c, i) => ({
        id: str(c.id, `c-${i}`, 64),
        label: str(c.label, `Charge ${i + 1}`),
        category: Object.hasOwn(CHARGE_CATEGORY_LABELS, String(c.category))
          ? (c.category as ChargeCategory)
          : "autre",
        siteId: site(c.siteId),
        amountDa: clampNum(c.amountDa, 0, 5e8, 0),
        frequency:
          c.frequency === "quarterly" || c.frequency === "yearly"
            ? c.frequency
            : "monthly",
        active: c.active !== false,
      })),
  };
}
export function parsePricingHubConfig(
  raw: string | null,
  sites: readonly WorkspaceSite[],
  demo = false,
) {
  try {
    return raw
      ? sanitizePricingHubConfig(JSON.parse(raw), sites, demo)
      : createDefaultPricingHubConfig(sites, demo);
  } catch {
    return createDefaultPricingHubConfig(sites, demo);
  }
}
export function buildSyncedMonthlyFinanceConfig(
  base: MonthlyFinanceConfig,
  hub: PricingHubConfig,
  sites: readonly WorkspaceSite[],
): MonthlyFinanceConfig {
  const bySite = { ...base.bySite };
  for (const s of sites) {
    const matches = (id: string) =>
      id === s.id || (!sites.some((x) => x.id === id) && s.id === sites[0]?.id);
    const workers = hub.workers.filter((w) => matches(w.siteId) && w.active),
      sum = (cats: ChargeCategory[]) =>
        hub.charges
          .filter((c) => matches(c.siteId) && cats.includes(c.category))
          .reduce((n, c) => n + computeChargeMonthlyDa(c), 0);
    // Exact payroll amount, avoiding the rounded daily-wage approximation.
    bySite[s.id] = {
      ...(base.bySite[s.id] ?? emptySiteMonthlyCharges()),
      payrollSource: "hub",
      actualPayrollDa: workers.reduce(
        (n, w) => n + computeWorkerMonthlyDa(w),
        0,
      ),
      socialChargesPct: 0,
      staffCount: workers.length,
      rentDa: sum(["loyer"]),
      utilitiesDa: sum(["electricite", "gaz", "eau"]),
      otherFixedDa: sum(["emballages", "entretien", "pertes", "autre"]),
    };
  }
  return { ...base, bySite };
}
export function buildSigBridgeFromHub(
  s: PricingHubSummary,
  today: string,
  grossMarginPct = 72,
): SigOverheadBridge {
  const margin = Number.isFinite(grossMarginPct) && grossMarginPct > 0 && grossMarginPct <= 100 ? grossMarginPct : 72;
  return {
    overheadRatePct: s.overheadRatePct,
    externalRatePct: s.externalRatePct,
    payrollRatePct: s.payrollRatePct,
    grossMarginPct: margin,
    updatedAt: today,
    breakEvenDailyDa:
      s.dailyOverheadDa > 0 ? Math.round(s.dailyOverheadDa / (margin / 100)) : null,
  };
}

/** Salaire de base, hors charges patronales : seul ce montant sert au solde salarié. */
export function computeWorkerBaseMonthlyDa(w:FlexibleWorkerEntry){return Math.round(workerMonthly({...w,socialChargesPct:0}));}
