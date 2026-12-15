"use client";

import { logIgnoredError } from "../../lib/safe-error.ts";
import type { ReactNode } from "react";
import {
  PRICING_HUB_EVENT,
  PRICING_HUB_STORAGE_PREFIX,
  buildSigBridgeFromHub,
  buildSyncedMonthlyFinanceConfig,
  computePricingHubSummary,
  type ChargeCategory,
  type ChargeFrequency,
  type PricingHorizon,
  type PricingHubConfig,
  type WorkerPayMode,
} from "@/lib/pricing-hub-engine";
import {
  DRAWER_CASHOUTS_EVENT,
  DRAWER_CASHOUTS_STORAGE_PREFIX,
  EXPRESS_ATTENDANCE_EVENT,
  EXPRESS_ATTENDANCE_STORAGE_PREFIX,
} from "@/lib/dz-terrain-engine";
import {
  LEGACY_MONTHLY_FINANCE_BRIDGE_PREFIX,
  MONTHLY_FINANCE_BRIDGE_EVENT,
  MONTHLY_FINANCE_BRIDGE_PREFIX,
  MONTHLY_FINANCE_EVENT,
  MONTHLY_FINANCE_STORAGE_PREFIX,
  createDefaultMonthlyFinanceConfig,
  parseMonthlyFinanceConfig,
} from "@/lib/monthly-finance";
import { dinars, jourLocal, type WorkspaceSite } from "@/lib/workspace-data";
import type { StockSuggestion } from "@/lib/free-recipes";
import type { ExpenseBillCategory, ExpenseBillEntry } from "@/lib/patisgest-store";

export type HubTab = "tarifs" | "charges" | "equipe" | "matieres";

export type PricingProductItem = {
  id: string;
  code: string;
  nom: string;
  unite: string;
  pvHt: number;
  tva: number;
  directCostDa: number;
  costSource?: string;
};

export type PricingMaterialItem = {
  id: string;
  code: string;
  nom: string;
  niveau: "matiere" | "sous_recette";
  unite: string;
  unitCostDa: number;
  stockQty: number;
  lastDate?: string;
  previousCostDa?: number | null;
};

export type PriceHikeItem = {
  articleId: string;
  articleNom: string;
  unite: string;
  oldPu: number;
  newPu: number;
  pct: number;
};

export type PricingHubProps = {
  mode: "supabase" | "demo";
  scopeKey: string;
  sites: WorkspaceSite[];
  products: PricingProductItem[];
  materials: PricingMaterialItem[];
  priceHikes?: PriceHikeItem[];
  liveMonthlyRevenueDa?: number;
  stockSuggestions?: StockSuggestion[];
  /** Callbacks utilisés uniquement en mode démo locale. */
  onDemoUpdateSellingPrice?: (articleId: string, prixTtc: number, tva: number) => void;
  onDemoUpdateMaterialPrice?: (articleId: string, pu: number) => void;
  demoExpenses?: ExpenseBillEntry[];
  onDemoAddExpense?: (entry: Omit<ExpenseBillEntry, "id">) => void;
  onDemoDeleteExpense?: (id: string) => void;
  /** Slots optionnels pour les modules serveur Supabase (factures OCR, fiche de coût FEFO, impact hausses). */
  chargesScannerSlot?: ReactNode;
  chargesHistorySlot?: ReactNode;
  fefoCostSheetSlot?: ReactNode;
  ingredientImpactSlot?: ReactNode;
};

export const HORIZONS: { id: PricingHorizon; label: string }[] = [
  { id: "1m", label: "1 mois" },
  { id: "3m", label: "3 mois (Trimestre)" },
  { id: "1y", label: "1 an (Annuel)" },
];

export const TABS: { id: HubTab; label: string; hint: string }[] = [
  { id: "tarifs", label: "Tarifs & Calcul Prix", hint: "Prix comptoir, marges & calculateur" },
  { id: "charges", label: "Charges & Factures", hint: "Sonelgaz, loyer, eau & factures" },
  { id: "equipe", label: "Équipe & Salaires", hint: "Par jour, par mois ou saisonnier" },
  { id: "matieres", label: "Matières & Hausses", hint: "Prix d’achat matières & alertes" },
];

export const CHARGE_CATEGORIES: ChargeCategory[] = [
  "loyer",
  "electricite",
  "gaz",
  "eau",
  "emballages",
  "entretien",
  "pertes",
  "autre",
];

export const FREQUENCIES: ChargeFrequency[] = ["monthly", "quarterly", "yearly"];
export const PAY_MODES: WorkerPayMode[] = ["daily", "monthly", "seasonal"];

export const ROLE_PRESETS = [
  "Chef pâtissier",
  "Pâtissier / Tourier",
  "Aide labo / Plonge",
  "Vendeuse comptoir",
  "Livreur",
  "Renfort Ramadan / Aïd",
];

export function makeId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function formatDa(n: number): string {
  return dinars(Math.round(n));
}

export function subscribeDrawerAdvances(cb: () => void) {
  window.addEventListener("storage", cb);
  window.addEventListener(DRAWER_CASHOUTS_EVENT, cb);
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener(DRAWER_CASHOUTS_EVENT, cb);
  };
}

export function subscribeExpressAttendance(cb: () => void) {
  window.addEventListener("storage", cb);
  window.addEventListener(EXPRESS_ATTENDANCE_EVENT, cb);
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener(EXPRESS_ATTENDANCE_EVENT, cb);
  };
}

export function readDrawerCashOutsRaw(scopeKey: string): string {
  try {
    return window.localStorage.getItem(`${DRAWER_CASHOUTS_STORAGE_PREFIX}${scopeKey}`) ?? "[]";
  } catch {
    return "[]";
  }
}

export function readExpressAttendanceRaw(scopeKey: string): string {
  try {
    return window.localStorage.getItem(`${EXPRESS_ATTENDANCE_STORAGE_PREFIX}${scopeKey}`) ?? "[]";
  } catch {
    return "[]";
  }
}

export function writeSyncedDashboardFinance(
  scopeKey: string,
  config: PricingHubConfig,
  sites: WorkspaceSite[],
  isDemo: boolean,
  summary: ReturnType<typeof computePricingHubSummary>,
): void {
  if (typeof window === "undefined" || !isDemo) return;
  try {
    const hubKey = `${PRICING_HUB_STORAGE_PREFIX}${scopeKey}`;
    window.localStorage.setItem(hubKey, JSON.stringify(config));
    window.dispatchEvent(new Event(PRICING_HUB_EVENT));

    const financeKey = `${MONTHLY_FINANCE_STORAGE_PREFIX}${scopeKey}`;
    const existingRaw = window.localStorage.getItem(financeKey);
    const baseFinance = existingRaw
      ? parseMonthlyFinanceConfig(existingRaw, sites, isDemo)
      : createDefaultMonthlyFinanceConfig(sites, isDemo);

    const syncedFinance = buildSyncedMonthlyFinanceConfig(baseFinance, config, sites);
    window.localStorage.setItem(financeKey, JSON.stringify(syncedFinance));
    window.dispatchEvent(new Event(MONTHLY_FINANCE_EVENT));

    const ratios = Object.values(syncedFinance.bySite).map(s => s.materialsRatioPct).filter(r => Number.isFinite(r) && r > 0 && r < 95);
    const avgMaterialsPct = ratios.length ? ratios.reduce((a,b) => a+b,0)/ratios.length : 28;
    const bridge = buildSigBridgeFromHub(summary, jourLocal(), 100-avgMaterialsPct);
    const serializedBridge = JSON.stringify(bridge);
    window.localStorage.setItem(`${MONTHLY_FINANCE_BRIDGE_PREFIX}${scopeKey}`, serializedBridge);
    window.localStorage.setItem(`${LEGACY_MONTHLY_FINANCE_BRIDGE_PREFIX}${scopeKey}`, serializedBridge);
    window.dispatchEvent(new Event(MONTHLY_FINANCE_BRIDGE_EVENT));
  } catch (ignoredErr) {
    // Stockage local indisponible (navigation privée stricte) — calcul conservé en mémoire.
    logIgnoredError("pricing-hub-workspace", ignoredErr);
  }
}
