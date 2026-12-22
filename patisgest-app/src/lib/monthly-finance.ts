/**
 * Moteur de Pilotage Financier Mensuel (SIG, Point Mort & EBE) — Mode Terrain Algérie.
 *
 * Conçu d'après les référentiels INBP (Supplément technique n°104) et CNBPF (2022),
 * adapté au fonctionnement réel des pâtisseries algériennes :
 *  - Charges mensuelles simples en Dinars (DA) : Loyer, Sonelgaz (élec/gaz/eau),
 *    Équipe payée à la journée (effectif × salaire/jour × jours/mois + CNAS facultative),
 *    Entretien/transport/divers, Achats matières & emballages (taux ou factures réelles).
 *  - Ventilation du Laboratoire Central sur les boutiques (prorata du CA ou égalitaire).
 *  - Cascade SIG : CA → Marge Brute → Valeur Ajoutée → EBE (bénéfice net d'exploitation).
 *  - Point Mort (Seuil de Rentabilité) mensuel, journalier et jour du mois de couverture.
 *  - Passerelle Recettes & Coûts : taux réel de charges fixes + paliers de prix psychologiques en DA.
 *
 * Pur, déterministe, sans effet de bord, testable sous Node (`node --test`).
 */

import type { WorkspaceSite } from "./workspace-data.ts";

export type FinanceSiteRevenueInput = {
  siteId: string;
  label: string;
  revenuePeriodDa: number;
  /** ML-17 : encaissements nets gâteaux sur la période (acomptes + soldes − remboursements, par date de paiement). */
  cakesPaymentsPeriodDa?: number;
  /** ML-14 : avoirs remboursés sur la période (déduits du CA brut si `revenuePeriodDa` est brut). */
  avoirsPeriodDa?: number;
  /** ML-14 : sorties tiroir d'exploitation (hors retraits patron) sur la période. */
  drawerCashOutsExclOwnerDa?: number;
  /** ML-14 : pertes / invendus valorisés sur la période. */
  lossesDa?: number;
};

export type RevenueBasis = "projected_30d" | "manual_month";
export type LabAllocationMode = "revenue_share" | "equal";
export type MaterialsMode = "ratio" | "manual";
export type SigSpecialtyProfile = "mixte" | "boulangerie" | "patisserie_fr" | "patisserie_orientale";

export type SigBenchmarkProfile = {
  id: SigSpecialtyProfile;
  label: string;
  shortLabel: string;
  grossMarginDangerPct: number;
  grossMarginHealthyPct: number;
  payrollWarningPct: number;
  payrollDangerPct: number;
  note: string;
};

export const SIG_DZ_BENCHMARKS: Record<SigSpecialtyProfile, SigBenchmarkProfile> = {
  mixte: {
    id: "mixte",
    label: "Mixte DZ (Pâtisserie + Boulangerie)",
    shortLabel: "Mixte DZ",
    grossMarginDangerPct: 55,
    grossMarginHealthyPct: 62,
    payrollWarningPct: 28,
    payrollDangerPct: 35,
    note: "Repère terrain Algérie : marge brute ≥ 62 %, masse salariale ≤ 28 %.",
  },
  boulangerie: {
    id: "boulangerie",
    label: "Boulangerie & Viennoiserie DZ",
    shortLabel: "Boulangerie",
    grossMarginDangerPct: 52,
    grossMarginHealthyPct: 60,
    payrollWarningPct: 25,
    payrollDangerPct: 32,
    note: "Pain subventionné + pains spéciaux & viennoiserie : marge ≥ 60 %, paie ≤ 25 %.",
  },
  patisserie_fr: {
    id: "patisserie_fr",
    label: "Pâtisserie Française & Entremets",
    shortLabel: "Pâtisserie FR",
    grossMarginDangerPct: 62,
    grossMarginHealthyPct: 68,
    payrollWarningPct: 28,
    payrollDangerPct: 35,
    note: "Entremets, tartes, gâteaux d'événement : marge ≥ 68 %, paie ≤ 28 %.",
  },
  patisserie_orientale: {
    id: "patisserie_orientale",
    label: "Pâtisserie Orientale (Amandes / Miel)",
    shortLabel: "Orientale",
    grossMarginDangerPct: 42,
    grossMarginHealthyPct: 48,
    payrollWarningPct: 22,
    payrollDangerPct: 28,
    note: "Matières nobles (amandes, noix, pistaches, smen, miel) : marge ≥ 48 %, paie ≤ 22 %.",
  },
};

export function getSigBenchmarks(profile?: SigSpecialtyProfile): SigBenchmarkProfile {
  return (profile && SIG_DZ_BENCHMARKS[profile]) || SIG_DZ_BENCHMARKS.mixte;
}

export type SiteMonthlyCharges = {
  payrollSource?: "daily" | "attendance" | "hub";
  /** Calculé à partir du pointage, jamais multiplié par 26. */
  actualPayrollDa?: number;
  rentDa: number;
  utilitiesDa: number;
  staffCount: number;
  dailyWageDa: number;
  workDaysPerMonth: number;
  socialChargesPct: number;
  otherFixedDa: number;
  materialsMode: MaterialsMode;
  materialsRatioPct: number;
  manualMaterialsDa: number;
  manualMonthlyRevenueDa: number;
};

export type MonthlyFinanceConfig = {
  version: 1;
  daysOpenPerMonth: number;
  revenueBasis: RevenueBasis;
  labAllocationMode: LabAllocationMode;
  specialtyProfile?: SigSpecialtyProfile;
  bySite: Record<string, SiteMonthlyCharges>;
};

export type WhatIfDelta = {
  materialsDeltaPct: number;
  fixedChargesDeltaDa: number;
  extraStaffCount: number;
};

export type FinanceSeverity = "ok" | "warning" | "danger";

export type FinanceHealthFlag = {
  id: string;
  severity: FinanceSeverity;
  metric: string;
  statusLabel: string;
  detail: string;
};

export type SiteSigSnapshot = {
  siteId: string;
  label: string;
  monthlyRevenueDa: number;
  avgDailyRevenueDa: number;
  materialsCostDa: number;
  materialsRatePct: number;
  grossMarginDa: number;
  grossMarginPct: number;
  ownExternalDa: number;
  ownPayrollDa: number;
  labExternalShareDa: number;
  labPayrollShareDa: number;
  /** Achats matières du labo ventilés selon la même clé que ses charges. */
  labMaterialsShareDa: number;
  externalChargesDa: number;
  externalRatePct: number;
  valueAddedDa: number;
  valueAddedPct: number;
  payrollDa: number;
  payrollPct: number;
  totalFixedChargesDa: number;
  ebeDa: number;
  ebePct: number;
  breakEvenMonthlyDa: number | null;
  breakEvenDailyDa: number | null;
  breakEvenDayOfMonth: number | null;
  dailyGapToBreakEvenDa: number | null;
  staffCount: number;
  revenuePerStaffDa: number | null;
  overheadRatePct: number;
  /** ML-14 : part des sorties tiroir d'exploitation + pertes intégrée aux frais/marges. */
  avoirsDeductedDa?: number;
  drawerExpensesMonthlyDa?: number;
  lossesMonthlyDa?: number;
};

export type SigReport = {
  consolidated: SiteSigSnapshot;
  byBoutique: SiteSigSnapshot[];
  labSiteId: string | null;
  labLabel: string | null;
  labExternalDa: number;
  labPayrollDa: number;
  labMaterialsDa: number;
  labTotalMonthlyDa: number;
  labStaffCount: number;
  hasConfiguredCharges: boolean;
  healthFlags: FinanceHealthFlag[];
  overheadRatePct: number;
  externalRatePct: number;
  payrollRatePct: number;
  daysOpenPerMonth: number;
  revenueBasis: RevenueBasis;
  labAllocationMode: LabAllocationMode;
  netLeaderSiteId: string | null;
  revenueLeaderSiteId: string | null;
  netVsRevenueInsight: string | null;
};

export type SigOverheadBridge = {
  overheadRatePct: number;
  externalRatePct: number;
  payrollRatePct: number;
  grossMarginPct: number;
  updatedAt: string;
  breakEvenDailyDa?: number | null;
  siteIds?: string[];
};

export type PsychologicalPriceTier = {
  id: string;
  label: string;
  targetNetMarginPct: number;
  priceDa: number;
  fullCostDa: number;
  netMarginDa: number;
  netMarginPct: number;
};

export type RecipeNetAnalysis = {
  directCostPerPortionDa: number;
  overheadRatePct: number;
  overheadShareDa: number;
  fullCostPerPortionDa: number;
  sellingPriceDa: number;
  netMarginDa: number;
  netMarginPct: number | null;
  tiers: PsychologicalPriceTier[];
};

export const MONTHLY_FINANCE_STORAGE_PREFIX = "patisgest-monthly-finance-v1-";
export const MONTHLY_FINANCE_EVENT = "patisgest-monthly-finance-updated";
export const MONTHLY_FINANCE_BRIDGE_PREFIX = "patisgest.monthly_finance_bridge.v1.";
export const LEGACY_MONTHLY_FINANCE_BRIDGE_PREFIX = "patisgest-sig-overhead-bridge-v1-";
export const MONTHLY_FINANCE_BRIDGE_EVENT = "patisgest-monthly-finance-bridge";

export const DEFAULT_WHAT_IF: WhatIfDelta = {
  materialsDeltaPct: 0,
  fixedChargesDeltaDa: 0,
  extraStaffCount: 0,
};

const round1 = (n: number) => Math.round((n + Number.EPSILON) * 10) / 10;
const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export function clampNum(value: unknown, min: number, max: number, fallback = 0): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function emptySiteMonthlyCharges(): SiteMonthlyCharges {
  return {
    rentDa: 0,
    utilitiesDa: 0,
    staffCount: 0,
    dailyWageDa: 2200,
    workDaysPerMonth: 26,
    socialChargesPct: 0,
    otherFixedDa: 0,
    materialsMode: "ratio",
    materialsRatioPct: 28,
    manualMaterialsDa: 0,
    manualMonthlyRevenueDa: 0,
  };
}

/** Un site est un laboratoire s'il est déclaré `laboratoire` ou `labo` en base. */
export function estSiteLabo(site: Pick<WorkspaceSite, "type"> | null | undefined): boolean {
  const t = (site?.type ?? "").toLowerCase();
  return t === "laboratoire" || t === "labo";
}

/**
 * Pré-remplit des charges mensuelles algériennes réalistes en mode démo
 * (charges authentiques par type de site : Labo, boutique de quartier,
 * boutique à fort loyer) pour montrer des ratios SIG crédibles dès l'ouverture.
 * En mode réel (Supabase), initialise à 0 afin d'afficher l'état vide guidé.
 */
export function createDefaultMonthlyFinanceConfig(
  sites: readonly WorkspaceSite[],
  isDemo: boolean,
): MonthlyFinanceConfig {
  const bySite: Record<string, SiteMonthlyCharges> = {};

  const demoBoutique = (rentDa: number, utilitiesDa: number, otherFixedDa: number, ratio: number) => ({
    rentDa,
    utilitiesDa,
    staffCount: 1,
    dailyWageDa: 1200,
    workDaysPerMonth: 26,
    socialChargesPct: 0,
    otherFixedDa,
    materialsMode: "ratio" as MaterialsMode,
    materialsRatioPct: ratio,
  });

  // Presets par identifiant connu de la démo, puis par rang de boutique.
  const demoBoutiquePresets: Partial<SiteMonthlyCharges>[] = [
    demoBoutique(22000, 6500, 4000, 27),
    demoBoutique(34000, 7500, 5000, 29),
    demoBoutique(14000, 4500, 3000, 27),
  ];
  let boutiqueIdx = 0;

  for (const s of sites) {
    const base = emptySiteMonthlyCharges();
    if (!isDemo) {
      bySite[s.id] = base;
      continue;
    }
    if (estSiteLabo(s)) {
      bySite[s.id] = {
        ...base,
        rentDa: 18000,
        utilitiesDa: 14500,
        staffCount: 2,
        dailyWageDa: 1400,
        workDaysPerMonth: 26,
        socialChargesPct: 0,
        otherFixedDa: 6500,
        materialsMode: "ratio",
        materialsRatioPct: 28,
      };
      continue;
    }
    const preset = demoBoutiquePresets[boutiqueIdx % demoBoutiquePresets.length];
    boutiqueIdx += 1;
    bySite[s.id] = { ...base, ...preset };
  }

  return {
    version: 1,
    daysOpenPerMonth: 30,
    revenueBasis: "projected_30d",
    labAllocationMode: "revenue_share",
    specialtyProfile: "mixte",
    bySite,
  };
}

export function sanitizeSiteCharges(raw: unknown): SiteMonthlyCharges {
  const base = emptySiteMonthlyCharges();
  if (!raw || typeof raw !== "object") return base;
  const r = raw as Record<string, unknown>;
  return {
    payrollSource: r.payrollSource === "attendance" ? "attendance" : r.payrollSource === "hub" ? "hub" : "daily",
    actualPayrollDa: r.actualPayrollDa == null ? undefined : Math.round(clampNum(r.actualPayrollDa, 0, 100_000_000, 0)),
    rentDa: Math.round(clampNum(r.rentDa, 0, 100_000_000, 0)),
    utilitiesDa: Math.round(clampNum(r.utilitiesDa, 0, 100_000_000, 0)),
    staffCount: Math.round(clampNum(r.staffCount, 0, 200, 0) * 10) / 10,
    dailyWageDa: Math.round(clampNum(r.dailyWageDa, 0, 500_000, base.dailyWageDa)),
    workDaysPerMonth: Math.round(clampNum(r.workDaysPerMonth, 0, 31, base.workDaysPerMonth)),
    socialChargesPct: round1(clampNum(r.socialChargesPct, 0, 100, 0)),
    otherFixedDa: Math.round(clampNum(r.otherFixedDa, 0, 100_000_000, 0)),
    materialsMode: r.materialsMode === "manual" ? "manual" : "ratio",
    materialsRatioPct: round1(clampNum(r.materialsRatioPct, 0, 95, 28)),
    manualMaterialsDa: Math.round(clampNum(r.manualMaterialsDa, 0, 500_000_000, 0)),
    manualMonthlyRevenueDa: Math.round(clampNum(r.manualMonthlyRevenueDa, 0, 1_000_000_000, 0)),
  };
}

export function parseMonthlyFinanceConfig(
  rawJson: string | null,
  sites: readonly WorkspaceSite[],
  isDemo: boolean,
): MonthlyFinanceConfig {
  const fallback = createDefaultMonthlyFinanceConfig(sites, isDemo);
  if (!rawJson) return fallback;
  try {
    const parsed = JSON.parse(rawJson) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return fallback;
    const bySiteRaw =
      parsed.bySite && typeof parsed.bySite === "object"
        ? (parsed.bySite as Record<string, unknown>)
        : {};
    const bySite: Record<string, SiteMonthlyCharges> = {};
    for (const s of sites) {
      bySite[s.id] = bySiteRaw[s.id]
        ? sanitizeSiteCharges(bySiteRaw[s.id])
        : fallback.bySite[s.id] ?? emptySiteMonthlyCharges();
    }
    // Conserver aussi d'éventuels sites additionnels déjà présents
    for (const [key, val] of Object.entries(bySiteRaw)) {
      if (!bySite[key]) bySite[key] = sanitizeSiteCharges(val);
    }
    const validProfile: SigSpecialtyProfile =
      parsed.specialtyProfile === "boulangerie" ||
      parsed.specialtyProfile === "patisserie_fr" ||
      parsed.specialtyProfile === "patisserie_orientale" ||
      parsed.specialtyProfile === "mixte"
        ? parsed.specialtyProfile
        : "mixte";
    return {
      version: 1,
      daysOpenPerMonth: Math.round(clampNum(parsed.daysOpenPerMonth, 1, 31, 30)),
      revenueBasis: parsed.revenueBasis === "manual_month" ? "manual_month" : "projected_30d",
      labAllocationMode: parsed.labAllocationMode === "equal" ? "equal" : "revenue_share",
      specialtyProfile: validProfile,
      bySite,
    };
  } catch {
    return fallback;
  }
}

/**
 * Remplace (n'ajoute jamais) les achats/CA du réseau sur les mêmes 30 jours.
 * Les réceptions labo restent enregistrées sur le labo ; le rapport ventile
 * ensuite ce seul montant selon la clé explicite CA/égalitaire. Les transferts
 * internes ne sont pas des achats et doivent être exclus par la source.
 */
export function injectActualPurchases30Days(
  config: MonthlyFinanceConfig,
  sites: readonly WorkspaceSite[],
  purchasesBySite: Readonly<Record<string, number>>,
  revenueBySite: Readonly<Record<string, number>>,
): MonthlyFinanceConfig {
  const bySite = { ...config.bySite };
  for (const site of sites) {
    bySite[site.id] = {
      ...(bySite[site.id] ?? emptySiteMonthlyCharges()),
      materialsMode: "manual",
      manualMaterialsDa: Math.round(clampNum(purchasesBySite[site.id], 0, 1_000_000_000)),
      ...(!estSiteLabo(site) ? { manualMonthlyRevenueDa: Math.round(clampNum(revenueBySite[site.id], 0, 1_000_000_000)) } : {}),
    };
  }
  return { ...config, revenueBasis: "manual_month", bySite };
}

/** Masse salariale mensuelle d'un site = effectif × salaire/jour × jours × (1 + CNAS %). */
export function computeSitePayrollDa(c: SiteMonthlyCharges): number {
  if (c.payrollSource === "attendance" || c.payrollSource === "hub") return Math.round(Math.max(0, c.actualPayrollDa ?? 0) * (1 + c.socialChargesPct / 100));
  const raw = c.staffCount * c.dailyWageDa * c.workDaysPerMonth * (1 + c.socialChargesPct / 100);
  return Math.round(Math.max(0, raw));
}

/** Frais généraux externes mensuels (AACE) = Loyer + Sonelgaz/eau + Entretien/divers. */
export function computeSiteExternalDa(c: SiteMonthlyCharges): number {
  return Math.round(Math.max(0, c.rentDa + c.utilitiesDa + c.otherFixedDa));
}

export function hasAnyConfiguredCharges(
  config: MonthlyFinanceConfig,
  sites: readonly WorkspaceSite[],
): boolean {
  for (const s of sites) {
    const c = config.bySite[s.id];
    if (!c) continue;
    if (
      c.rentDa > 0 ||
      c.utilitiesDa > 0 ||
      c.otherFixedDa > 0 ||
      c.staffCount > 0 || (c.actualPayrollDa ?? 0) > 0 ||
      (c.materialsMode === "manual" && c.manualMaterialsDa > 0) ||
      (config.revenueBasis === "manual_month" && c.manualMonthlyRevenueDa > 0)
    ) {
      return true;
    }
  }
  return false;
}

function buildSnapshotMetrics(params: {
  siteId: string;
  label: string;
  monthlyRevenueDa: number;
  materialsCostDa: number;
  ownExternalDa: number;
  ownPayrollDa: number;
  labExternalShareDa: number;
  labPayrollShareDa: number;
  labMaterialsShareDa: number;
  staffCount: number;
  daysOpenPerMonth: number;
}): SiteSigSnapshot {
  const {
    siteId,
    label,
    monthlyRevenueDa,
    materialsCostDa,
    ownExternalDa,
    ownPayrollDa,
    labExternalShareDa,
    labPayrollShareDa,
    labMaterialsShareDa,
    staffCount,
    daysOpenPerMonth,
  } = params;

  const rev = Math.max(0, Math.round(monthlyRevenueDa));
  const mat = Math.max(0, Math.round(materialsCostDa));
  const externalChargesDa = Math.round(ownExternalDa + labExternalShareDa);
  const payrollDa = Math.round(ownPayrollDa + labPayrollShareDa);
  const totalFixedChargesDa = externalChargesDa + payrollDa;

  const grossMarginDa = rev - mat;
  const valueAddedDa = grossMarginDa - externalChargesDa;
  const ebeDa = valueAddedDa - payrollDa;

  const pct = (part: number) => (rev > 0 ? round1((part / rev) * 100) : 0);
  const grossMarginPct = pct(grossMarginDa);
  const materialsRatePct = pct(mat);
  const externalRatePct = pct(externalChargesDa);
  const valueAddedPct = pct(valueAddedDa);
  const payrollPct = pct(payrollDa);
  const ebePct = pct(ebeDa);
  const overheadRatePct = rev > 0 ? round1((totalFixedChargesDa / rev) * 100) : 0;

  const avgDailyRevenueDa = daysOpenPerMonth > 0 ? Math.round(rev / daysOpenPerMonth) : 0;
  const grossMarginRate = rev > 0 ? grossMarginDa / rev : 0;

  let breakEvenMonthlyDa: number | null = null;
  let breakEvenDailyDa: number | null = null;
  let breakEvenDayOfMonth: number | null = null;
  let dailyGapToBreakEvenDa: number | null = null;

  if (grossMarginRate > 0.0001 && totalFixedChargesDa > 0) {
    breakEvenMonthlyDa = Math.round(totalFixedChargesDa / grossMarginRate);
    breakEvenDailyDa = Math.round(breakEvenMonthlyDa / Math.max(1, daysOpenPerMonth));
    dailyGapToBreakEvenDa = avgDailyRevenueDa - breakEvenDailyDa;
    if (avgDailyRevenueDa > 0) {
      breakEvenDayOfMonth = round1(breakEvenMonthlyDa / avgDailyRevenueDa);
    }
  } else if (totalFixedChargesDa === 0 && rev > 0) {
    breakEvenMonthlyDa = 0;
    breakEvenDailyDa = 0;
    breakEvenDayOfMonth = 0;
    dailyGapToBreakEvenDa = avgDailyRevenueDa;
  }

  const revenuePerStaffDa = staffCount > 0 ? Math.round(rev / staffCount) : null;

  return {
    siteId,
    label,
    monthlyRevenueDa: rev,
    avgDailyRevenueDa,
    materialsCostDa: mat,
    materialsRatePct,
    grossMarginDa,
    grossMarginPct,
    ownExternalDa: Math.round(ownExternalDa),
    ownPayrollDa: Math.round(ownPayrollDa),
    labExternalShareDa: Math.round(labExternalShareDa),
    labPayrollShareDa: Math.round(labPayrollShareDa),
    labMaterialsShareDa: Math.round(labMaterialsShareDa),
    externalChargesDa,
    externalRatePct,
    valueAddedDa,
    valueAddedPct,
    payrollDa,
    payrollPct,
    totalFixedChargesDa,
    ebeDa,
    ebePct,
    breakEvenMonthlyDa,
    breakEvenDailyDa,
    breakEvenDayOfMonth,
    dailyGapToBreakEvenDa,
    staffCount: round1(staffCount),
    revenuePerStaffDa,
    overheadRatePct,
  };
}

/**
 * Calcule le rapport SIG mensuel complet pour les boutiques sélectionnées
 * (en intégrant la quote-part du Laboratoire Central et le simulateur "Et si...").
 */
export function buildMonthlySigReport(params: {
  sites: readonly WorkspaceSite[];
  allSnapshots: readonly FinanceSiteRevenueInput[];
  selectedSnapshots: readonly FinanceSiteRevenueInput[];
  periodDays: number;
  config: MonthlyFinanceConfig;
  whatIf?: WhatIfDelta;
}): SigReport {
  const {
    sites,
    allSnapshots,
    selectedSnapshots,
    periodDays,
    config,
    whatIf = DEFAULT_WHAT_IF,
  } = params;

  const daysOpen = Math.max(1, Math.min(31, config.daysOpenPerMonth || 30));
  const safePeriod = Math.max(1, periodDays || 7);

  const labSites = sites.filter((s) => estSiteLabo(s));
  const primaryLab = labSites[0] ?? null;

  let labExternalDa = 0;
  let labPayrollDa = 0;
  let labMaterialsDa = 0;
  let labStaffCount = 0;
  for (const lab of labSites) {
    const c = config.bySite[lab.id] ?? emptySiteMonthlyCharges();
    labExternalDa += computeSiteExternalDa(c);
    labPayrollDa += computeSitePayrollDa(c);
    // Un labo n’a pas de CA propre : seul un montant explicite est ventilé.
    labMaterialsDa += c.materialsMode === "manual" ? Math.max(0, Math.round(c.manualMaterialsDa)) : 0;
    labStaffCount += c.staffCount;
  }
  const labTotalMonthlyDa = labExternalDa + labPayrollDa + labMaterialsDa;

  // Calcul du CA mensuel NET de chaque boutique (déduction des avoirs ML-14)
  const revenueByBoutiqueAll = new Map<string, number>();
  const avoirsMonthlyBySite = new Map<string, number>();
  const drawerExpMonthlyBySite = new Map<string, number>();
  const lossesMonthlyBySite = new Map<string, number>();
  let totalNetworkMonthlyRevenueDa = 0;
  for (const snap of allSnapshots) {
    const c = config.bySite[snap.siteId] ?? emptySiteMonthlyCharges();
    const cakesPeriod = Number(snap.cakesPaymentsPeriodDa ?? 0) || 0;
    const avoirsPeriod = Math.max(0, Number(snap.avoirsPeriodDa ?? 0));
    const drawerPeriod = Math.max(0, Number(snap.drawerCashOutsExclOwnerDa ?? 0));
    const lossesPeriod = Math.max(0, Number(snap.lossesDa ?? 0));
    const netPeriodRev = Math.max(0, snap.revenuePeriodDa + cakesPeriod - avoirsPeriod);
    const scale = config.revenueBasis === "manual_month" ? 1 : daysOpen / safePeriod;
    const monthlyRev =
      config.revenueBasis === "manual_month"
        ? Math.max(0, c.manualMonthlyRevenueDa + cakesPeriod - avoirsPeriod)
        : Math.round(netPeriodRev * scale);
    revenueByBoutiqueAll.set(snap.siteId, monthlyRev);
    avoirsMonthlyBySite.set(snap.siteId, Math.round(avoirsPeriod * scale));
    drawerExpMonthlyBySite.set(snap.siteId, Math.round(drawerPeriod * scale));
    lossesMonthlyBySite.set(snap.siteId, Math.round(lossesPeriod * scale));
    totalNetworkMonthlyRevenueDa += monthlyRev;
  }

  const totalBoutiqueCount = Math.max(1, allSnapshots.length);
  const selectedCount = Math.max(1, selectedSnapshots.length);

  // Détermination du salaire journalier moyen pour le simulateur "Effectif ±"
  const activeWages: number[] = [];
  for (const s of sites) {
    const c = config.bySite[s.id];
    if (c && c.dailyWageDa > 0) activeWages.push(c.dailyWageDa);
  }
  const avgDailyWageDa =
    activeWages.length > 0
      ? Math.round(activeWages.reduce((a, b) => a + b, 0) / activeWages.length)
      : 1800;
  const extraStaffMonthlyCostDa = Math.round(whatIf.extraStaffCount * avgDailyWageDa * 26);

  const splitExactInt = (total: number, count: number, idx: number): number => {
    if (count <= 1) return Math.round(total);
    const roundedTotal = Math.round(total);
    const base = Math.trunc(roundedTotal / count);
    const rem = roundedTotal - base * count;
    const step = rem > 0 ? 1 : -1;
    return base + (idx < Math.abs(rem) ? step : 0);
  };

  /**
   * Ventilation au dinar exact d'un montant sur des parts proportionnelles.
   *
   * `Math.round(total × part)` appliqué part par part laisse filer 1 à 3 DA
   * sur le total consolidé (3 boutiques à 1/3 de 100 DA donnent 99 DA). Ici le
   * résidu entier est distribué aux plus forts restes (méthode du plus fort
   * reste), avec un départage stable par index : la somme des parts est
   * toujours exactement égale au total arrondi, et la somme en pourcentage des
   * parts reste 100 %.
   */
  const allocateExactInt = (total: number, weights: readonly number[]): number[] => {
    const n = weights.length;
    if (n === 0) return [];
    const roundedTotal = Math.round(total);
    if (n === 1) return [roundedTotal];
    const weightSum = weights.reduce((a, b) => a + b, 0);
    if (!Number.isFinite(weightSum) || weightSum <= 0) {
      return Array.from({ length: n }, (_, idx) => splitExactInt(roundedTotal, n, idx));
    }
    const exact = weights.map((w) => (Math.max(0, w) / weightSum) * roundedTotal);
    const floors = exact.map((v) => Math.floor(v));
    let remaining = roundedTotal - floors.reduce((a, b) => a + b, 0);
    // Résidu toujours positif et < n en arithmétique exacte ; la boucle protège
    // des cas limites de flottants (remaining négatif d'une unité).
    const order = exact
      .map((v, idx) => ({ idx, rest: v - Math.floor(v) }))
      .sort((a, b) => b.rest - a.rest || a.idx - b.idx);
    const parts = [...floors];
    let cursor = 0;
    while (remaining > 0 && cursor < n * 2) {
      parts[order[cursor % n].idx] += 1;
      remaining -= 1;
      cursor += 1;
    }
    return parts;
  };

  const weightFor = (snap: FinanceSiteRevenueInput): number => {
    if (config.labAllocationMode === "equal" || totalNetworkMonthlyRevenueDa <= 0) return 1;
    return Math.max(0, revenueByBoutiqueAll.get(snap.siteId) ?? 0);
  };
  // Quote-parts du Labo Central calculées pour TOUT le réseau (1 part par boutique),
  // au dinar exact : la somme des quotes-parts = charges du labo, sans fuite.
  const networkWeights = allSnapshots.map(weightFor);
  const labExternalParts = allocateExactInt(labExternalDa, networkWeights);
  const labPayrollParts = allocateExactInt(labPayrollDa, networkWeights);
  const labMaterialsParts = allocateExactInt(labMaterialsDa, networkWeights);
  const totalWeight = networkWeights.reduce((a, b) => a + b, 0);
  const labPartBySite = new Map<string, { external: number; payroll: number; materials: number; factor: number }>();
  allSnapshots.forEach((snap, idx) => {
    const factor =
      totalWeight > 0 ? networkWeights[idx] / totalWeight : 1 / Math.max(1, allSnapshots.length);
    labPartBySite.set(snap.siteId, {
      external: labExternalParts[idx] ?? 0,
      payroll: labPayrollParts[idx] ?? 0,
      materials: labMaterialsParts[idx] ?? 0,
      factor,
    });
  });

  const byBoutique: SiteSigSnapshot[] = selectedSnapshots.map((snap, idx) => {
    const c = config.bySite[snap.siteId] ?? emptySiteMonthlyCharges();
    const monthlyRev = revenueByBoutiqueAll.get(snap.siteId) ?? 0;

    // Quote-part du Labo Central sur cette boutique (dans l'ensemble du réseau)
    const labAlloc = labPartBySite.get(snap.siteId) ?? {
      external: 0,
      payroll: 0,
      materials: 0,
      factor: totalBoutiqueCount > 0 ? 1 / totalBoutiqueCount : 0,
    };

    const baseMaterialsDa =
      c.materialsMode === "manual"
        ? c.manualMaterialsDa
        : Math.round(monthlyRev * (c.materialsRatioPct / 100));

    const simulatedMaterialsDa = Math.max(
      0,
      Math.round((baseMaterialsDa + labAlloc.materials) * (1 + whatIf.materialsDeltaPct / 100)),
    );

    const drawerExpMonthly = drawerExpMonthlyBySite.get(snap.siteId) ?? 0;
    const lossesMonthly = lossesMonthlyBySite.get(snap.siteId) ?? 0;
    const avoirsMonthly = avoirsMonthlyBySite.get(snap.siteId) ?? 0;

    const ownExternalDa = computeSiteExternalDa(c) + drawerExpMonthly + lossesMonthly;
    const ownPayrollDa = computeSitePayrollDa(c);

    // Répartition exacte au dinar près des deltas "Et si..." sur les boutiques sélectionnées
    const fixedDeltaPart = splitExactInt(whatIf.fixedChargesDeltaDa, selectedCount, idx);
    const staffDeltaCountPart = whatIf.extraStaffCount / selectedCount;
    const staffDeltaCostPart = splitExactInt(extraStaffMonthlyCostDa, selectedCount, idx);

    const labExtPart = labAlloc.external;
    const labPayPart = labAlloc.payroll;
    const labStaffPart = labStaffCount * labAlloc.factor;

    const metrics = buildSnapshotMetrics({
      siteId: snap.siteId,
      label: snap.label,
      monthlyRevenueDa: monthlyRev,
      materialsCostDa: simulatedMaterialsDa,
      ownExternalDa: Math.max(0, ownExternalDa + fixedDeltaPart),
      ownPayrollDa: Math.max(0, ownPayrollDa + staffDeltaCostPart),
      labExternalShareDa: labExtPart,
      labPayrollShareDa: labPayPart,
      labMaterialsShareDa: Math.max(0, Math.round(labAlloc.materials * (1 + whatIf.materialsDeltaPct / 100))),
      staffCount: Math.max(0, c.staffCount + labStaffPart + staffDeltaCountPart),
      daysOpenPerMonth: daysOpen,
    });
    return {
      ...metrics,
      avoirsDeductedDa: avoirsMonthly,
      drawerExpensesMonthlyDa: drawerExpMonthly,
      lossesMonthlyDa: lossesMonthly,
    };
  });

  // Consolidation sur le périmètre sélectionné
  const sum = (fn: (s: SiteSigSnapshot) => number) => byBoutique.reduce((acc, s) => acc + fn(s), 0);

  const consolidatedBase = buildSnapshotMetrics({
    siteId: selectedSnapshots.length === 1 ? selectedSnapshots[0].siteId : "consolidated",
    label:
      selectedSnapshots.length === 1
        ? selectedSnapshots[0].label
        : `Consolidé (${selectedSnapshots.length} boutiques)`,
    monthlyRevenueDa: sum((s) => s.monthlyRevenueDa),
    materialsCostDa: sum((s) => s.materialsCostDa),
    ownExternalDa: sum((s) => s.ownExternalDa),
    ownPayrollDa: sum((s) => s.ownPayrollDa),
    labExternalShareDa: sum((s) => s.labExternalShareDa),
    labPayrollShareDa: sum((s) => s.labPayrollShareDa),
    labMaterialsShareDa: sum((s) => s.labMaterialsShareDa),
    staffCount: sum((s) => s.staffCount),
    daysOpenPerMonth: daysOpen,
  });
  const consolidated: SiteSigSnapshot = {
    ...consolidatedBase,
    avoirsDeductedDa: sum((s) => s.avoirsDeductedDa ?? 0),
    drawerExpensesMonthlyDa: sum((s) => s.drawerExpensesMonthlyDa ?? 0),
    lossesMonthlyDa: sum((s) => s.lossesMonthlyDa ?? 0),
  };

  // Alertes métier adaptées au profil terrain Algérie (Mixte, Boulangerie, Pâtisserie FR, Orientale)
  const bench = getSigBenchmarks(config.specialtyProfile);
  const healthFlags: FinanceHealthFlag[] = [];
  if (consolidated.monthlyRevenueDa > 0) {
    if (consolidated.grossMarginPct < bench.grossMarginDangerPct) {
      healthFlags.push({
        id: "gross-margin",
        severity: "danger",
        metric: "Marge brute",
        statusLabel: `Alerte · ${consolidated.grossMarginPct.toFixed(1).replace(".", ",")} %`,
        detail: `Sous le seuil critique de ${bench.grossMarginDangerPct} % (${bench.shortLabel} : objectif ≥ ${bench.grossMarginHealthyPct} %). Vérifiez vos prix, grammages et pertes.`,
      });
    } else if (consolidated.grossMarginPct < bench.grossMarginHealthyPct) {
      healthFlags.push({
        id: "gross-margin",
        severity: "warning",
        metric: "Marge brute",
        statusLabel: `Vigilance · ${consolidated.grossMarginPct.toFixed(1).replace(".", ",")} %`,
        detail: `Légèrement sous l’objectif ${bench.shortLabel} (≥ ${bench.grossMarginHealthyPct} %). Surveillez la hausse des matières premières.`,
      });
    } else {
      healthFlags.push({
        id: "gross-margin",
        severity: "ok",
        metric: "Marge brute",
        statusLabel: `Sain · ${consolidated.grossMarginPct.toFixed(1).replace(".", ",")} %`,
        detail: `Conforme au référentiel ${bench.shortLabel} (≥ ${bench.grossMarginHealthyPct} %).`,
      });
    }

    if (consolidated.payrollPct > bench.payrollDangerPct) {
      healthFlags.push({
        id: "payroll",
        severity: "danger",
        metric: "Masse salariale",
        statusLabel: `Alerte · ${consolidated.payrollPct.toFixed(1).replace(".", ",")} %`,
        detail: `Dépasse ${bench.payrollDangerPct} % du CA (${bench.shortLabel}) : la masse salariale pèse trop lourd par rapport aux ventes.`,
      });
    } else if (consolidated.payrollPct > bench.payrollWarningPct) {
      healthFlags.push({
        id: "payroll",
        severity: "warning",
        metric: "Masse salariale",
        statusLabel: `Vigilance · ${consolidated.payrollPct.toFixed(1).replace(".", ",")} %`,
        detail: `Entre ${bench.payrollWarningPct} % et ${bench.payrollDangerPct} % du CA (${bench.shortLabel}) : optimisez le planning ou le panier moyen.`,
      });
    } else if (consolidated.payrollDa > 0) {
      healthFlags.push({
        id: "payroll",
        severity: "ok",
        metric: "Masse salariale",
        statusLabel: `Sain · ${consolidated.payrollPct.toFixed(1).replace(".", ",")} %`,
        detail: `Bien maîtrisée (≤ ${bench.payrollWarningPct} % du CA pour ${bench.shortLabel}).`,
      });
    }

    if (consolidated.externalRatePct > 25) {
      healthFlags.push({
        id: "external",
        severity: "danger",
        metric: "Frais généraux",
        statusLabel: `Alerte · ${consolidated.externalRatePct.toFixed(1).replace(".", ",")} %`,
        detail: "Loyer, Sonelgaz et frais divers dépassent 25 % du CA (repère normal : 15–20 %).",
      });
    } else if (consolidated.externalRatePct > 20) {
      healthFlags.push({
        id: "external",
        severity: "warning",
        metric: "Frais généraux",
        statusLabel: `Vigilance · ${consolidated.externalRatePct.toFixed(1).replace(".", ",")} %`,
        detail: "Au-dessus des 20 % recommandés : surveillez les loyers et la consommation électrique/gaz.",
      });
    }

    if (consolidated.ebeDa < 0) {
      healthFlags.push({
        id: "ebe",
        severity: "danger",
        metric: "EBE net",
        statusLabel: "Déficitaire",
        detail: `Les charges dépassent la marge brute de ${Math.abs(consolidated.ebeDa).toLocaleString("fr-FR")} DA/mois.`,
      });
    } else if (consolidated.ebePct < 10 && consolidated.totalFixedChargesDa > 0) {
      healthFlags.push({
        id: "ebe",
        severity: "warning",
        metric: "EBE net",
        statusLabel: `Marge nette serrée · ${consolidated.ebePct.toFixed(1).replace(".", ",")} %`,
        detail: "Moins de 10 % de bénéfice net d’exploitation : peu de coussin en cas d’imprévu.",
      });
    }
  }

  // Comparaison leader CA vs leader rentabilité nette (multi-boutiques)
  let netLeaderSiteId: string | null = null;
  let revenueLeaderSiteId: string | null = null;
  let netVsRevenueInsight: string | null = null;

  const activeBoutiques = byBoutique.filter((b) => b.monthlyRevenueDa > 0);
  if (activeBoutiques.length >= 2) {
    const sortedByRev = [...activeBoutiques].sort((a, b) => b.monthlyRevenueDa - a.monthlyRevenueDa);
    const sortedByEbePct = [...activeBoutiques].sort(
      (a, b) => b.ebePct - a.ebePct || b.ebeDa - a.ebeDa,
    );
    const revLeader = sortedByRev[0];
    const netLeader = sortedByEbePct[0];
    revenueLeaderSiteId = revLeader.siteId;
    netLeaderSiteId = netLeader.siteId;

    if (revLeader.siteId !== netLeader.siteId) {
      netVsRevenueInsight = `${netLeader.label} est la plus rentable en net (${netLeader.ebePct.toFixed(1).replace(".", ",")} % d’EBE) devant ${revLeader.label} (${revLeader.ebePct.toFixed(1).replace(".", ",")} %), malgré un chiffre d’affaires inférieur.`;
    } else {
      const weakest = sortedByEbePct[sortedByEbePct.length - 1];
      const gapPts = round1(netLeader.ebePct - weakest.ebePct);
      if (gapPts >= 3) {
        netVsRevenueInsight = `Écart de rentabilité nette de ${gapPts.toFixed(1).replace(".", ",")} pts entre ${netLeader.label} (${netLeader.ebePct.toFixed(1).replace(".", ",")} %) et ${weakest.label} (${weakest.ebePct.toFixed(1).replace(".", ",")} %).`;
      }
    }
  }

  return {
    consolidated,
    byBoutique,
    labSiteId: primaryLab?.id ?? null,
    labLabel: primaryLab?.label ?? null,
    labExternalDa: Math.round(labExternalDa),
    labPayrollDa: Math.round(labPayrollDa),
    labMaterialsDa: Math.round(labMaterialsDa),
    labTotalMonthlyDa: Math.round(labTotalMonthlyDa),
    labStaffCount: round1(labStaffCount),
    hasConfiguredCharges: hasAnyConfiguredCharges(config, sites),
    healthFlags,
    overheadRatePct: consolidated.overheadRatePct,
    externalRatePct: consolidated.externalRatePct,
    payrollRatePct: consolidated.payrollPct,
    daysOpenPerMonth: daysOpen,
    revenueBasis: config.revenueBasis,
    labAllocationMode: config.labAllocationMode,
    netLeaderSiteId,
    revenueLeaderSiteId,
    netVsRevenueInsight,
  };
}

/**
 * Arrondit un prix théorique au palier psychologique réellement utilisé au comptoir en Algérie :
 *  - < 300 DA      → palier supérieur de 10 DA (ex. 142 → 150 DA)
 *  - 300..2 000 DA → palier supérieur de 50 DA (ex. 412 → 450 DA)
 *  - > 2 000 DA    → palier supérieur de 100 DA (ex. 2 430 → 2 500 DA)
 */
export function roundToAlgerianTierDa(rawPriceDa: number): number {
  if (!Number.isFinite(rawPriceDa) || rawPriceDa <= 0) return 0;
  if (rawPriceDa < 300) return Math.ceil(rawPriceDa / 10) * 10;
  if (rawPriceDa <= 2000) return Math.ceil(rawPriceDa / 50) * 50;
  return Math.ceil(rawPriceDa / 100) * 100;
}

/**
 * Calcule le coût complet réel d'une part/pièce en intégrant la quote-part de
 * charges de structure (taux SIG) ainsi que 3 paliers de prix psychologiques en DA.
 *
 * Logique : si les charges fixes représentent `r %` du PV (ex. 40 %), pour dégager
 * une marge nette cible `m %` (ex. 15 %), le coût direct ne doit pas dépasser
 * `(1 - r - m)` du prix de vente : PV = coûtDirect ÷ (1 - r - m).
 */
export function computeRecipeNetAnalysis(params: {
  directCostPerPortionDa: number;
  sellingPriceDa: number;
  overheadRatePct: number;
}): RecipeNetAnalysis {
  const direct = Math.max(0, Number(params.directCostPerPortionDa) || 0);
  const pv = Math.max(0, Number(params.sellingPriceDa) || 0);
  const overheadRatePct = clampNum(params.overheadRatePct, 0, 80, 0);
  const r = overheadRatePct / 100;

  const overheadShareDa = pv > 0 ? round2(pv * r) : round2(direct * (r / Math.max(0.2, 1 - r)));
  const fullCostPerPortionDa = round2(direct + overheadShareDa);
  const netMarginDa = round2(pv - fullCostPerPortionDa);
  const netMarginPct = pv > 0 ? round1((netMarginDa / pv) * 100) : null;

  const tierSpecs: { id: string; label: string; targetNetMarginPct: number }[] = [
    { id: "acces", label: "Équilibré", targetNetMarginPct: 12 },
    { id: "cible", label: "Recommandé", targetNetMarginPct: 20 },
    { id: "premium", label: "Confort", targetNetMarginPct: 28 },
  ];

  const tiers: PsychologicalPriceTier[] = [];
  let prevPrice = 0;
  for (const spec of tierSpecs) {
    const m = spec.targetNetMarginPct / 100;
    const denom = Math.max(0.15, 1 - r - m);
    let priceDa = direct > 0 ? roundToAlgerianTierDa(direct / denom) : 0;
    if (priceDa > 0 && priceDa <= prevPrice) {
      const step = prevPrice < 300 ? 10 : prevPrice <= 2000 ? 50 : 100;
      priceDa = prevPrice + step;
    }
    prevPrice = priceDa;
    const fullCostAtPrice = round2(direct + priceDa * r);
    const marginAtPrice = round2(priceDa - fullCostAtPrice);
    const marginPctAtPrice = priceDa > 0 ? round1((marginAtPrice / priceDa) * 100) : 0;
    tiers.push({
      id: spec.id,
      label: spec.label,
      targetNetMarginPct: spec.targetNetMarginPct,
      priceDa,
      fullCostDa: fullCostAtPrice,
      netMarginDa: marginAtPrice,
      netMarginPct: marginPctAtPrice,
    });
  }

  return {
    directCostPerPortionDa: round2(direct),
    overheadRatePct: round1(overheadRatePct),
    overheadShareDa,
    fullCostPerPortionDa,
    sellingPriceDa: round2(pv),
    netMarginDa,
    netMarginPct,
    tiers,
  };
}

function escapeCsvCell(value: string | number | null): string {
  if (value === null || value === undefined) return "";
  const str = String(value);
  // Neutralisation anti-injection de formules Excel (=, +, -, @, tab, CR)
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (/[;"\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

/** Exporte le bilan SIG mensuel au format CSV Excel FR (UTF-8 BOM, séparateur `;`). */
export function buildSigCsv(report: SigReport): string {
  const headers = [
    "Périmètre",
    "CA mensuel (DA)",
    "Coût matières (DA)",
    "Dont quote-part Labo matières (DA)",
    "Marge brute (DA)",
    "Marge brute (%)",
    "Frais généraux propres (DA)",
    "Quote-part Labo frais (DA)",
    "Valeur ajoutée (DA)",
    "Masse salariale totale (DA)",
    "Masse salariale (%)",
    "EBE net (DA)",
    "EBE net (%)",
    "Point mort / jour (DA)",
    "Jour de couverture",
    "CA / employé (DA)",
  ];

  const rows: SiteSigSnapshot[] =
    report.byBoutique.length > 1
      ? [report.consolidated, ...report.byBoutique]
      : [report.consolidated];

  const lines = [headers.map(escapeCsvCell).join(";")];
  for (const r of rows) {
    lines.push(
      [
        r.label,
        r.monthlyRevenueDa,
        r.materialsCostDa,
        r.labMaterialsShareDa,
        r.grossMarginDa,
        r.grossMarginPct,
        r.ownExternalDa,
        r.labExternalShareDa,
        r.valueAddedDa,
        r.payrollDa,
        r.payrollPct,
        r.ebeDa,
        r.ebePct,
        r.breakEvenDailyDa ?? "",
        r.breakEvenDayOfMonth ?? "",
        r.revenuePerStaffDa ?? "",
      ]
        .map(escapeCsvCell)
        .join(";"),
    );
  }
  return `\uFEFF${lines.join("\n")}`;
}
