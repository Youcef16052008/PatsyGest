"use client";

import { logIgnoredError } from "../lib/safe-error.ts";
import { useActionState, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { ReactNode } from "react";
import {
  CHARGE_CATEGORY_LABELS,
  FREQUENCY_LABELS,
  HORIZON_LABELS,
  PAY_MODE_LABELS,
  PRICING_HUB_EVENT,
  PRICING_HUB_STORAGE_PREFIX,
  buildSigBridgeFromHub,
  buildSyncedMonthlyFinanceConfig,
  computeChargeCostForHorizon,
  computeChargeMonthlyDa,
  computePricingHubSummary,
  computeProductFullPricing,
  computeWorkerCostForHorizon,
  computeWorkerMonthlyDa,
  createAlgerianBakeryPresetConfig,
  createDefaultPricingHubConfig,
  horizonMonths,
  parsePricingHubConfig,
  sanitizePricingHubConfig,
  type ChargeCategory,
  type ChargeFrequency,
  type FlexibleWorkerEntry,
  type MultiPeriodChargeEntry,
  type PricingHorizon,
  type PricingHubConfig,
  type SeasonalPeriod,
  type WorkerPayMode,
} from "@/lib/pricing-hub-engine";
import {
  ALGERIAN_CLASSICS_15,
  buildWhatsAppPayrollSlipMessage,
  computeClassicShock,
  computeMonthlyAttendanceSummary,
  computeWorkerAdvancesForMonth,
  DRAWER_CASHOUTS_EVENT,
  DRAWER_CASHOUTS_STORAGE_PREFIX,
  DZ_PACKAGING_PRESETS,
  EXPRESS_ATTENDANCE_EVENT,
  EXPRESS_ATTENDANCE_STORAGE_PREFIX,
  loadDrawerCashOuts,
  loadExpressAttendance,
  mergeDrawerCashOuts,
  mergeExpressAttendance,
  normalizeWorkerKey,
  sanitizeDrawerCashOuts,
  saveDrawerCashOuts,
  saveExpressAttendance,
} from "@/lib/dz-terrain-engine";
import {
  loadDzTerrainCloudAction,
  savePricingHubConfigCloudAction,
} from "@/lib/actions-dz-terrain";
import { whatsappUrl } from "@/lib/whatsapp";
import {
  LEGACY_MONTHLY_FINANCE_BRIDGE_PREFIX,
  MONTHLY_FINANCE_BRIDGE_EVENT,
  MONTHLY_FINANCE_BRIDGE_PREFIX,
  MONTHLY_FINANCE_EVENT,
  MONTHLY_FINANCE_STORAGE_PREFIX,
  createDefaultMonthlyFinanceConfig,
  parseMonthlyFinanceConfig,
} from "@/lib/monthly-finance";
import {
  updateArticleSellingPriceAction,
  updateRawMaterialPurchasePriceAction,
  type PricingUpdateState,
} from "@/lib/actions-couts";
import { dinars, jourLocal, type WorkspaceSite } from "@/lib/workspace-data";
import type { StockSuggestion } from "@/lib/free-recipes";
import type { ExpenseBillCategory, ExpenseBillEntry } from "@/lib/patisgest-store";
import PortionEstimator from "./portion-estimator";

function subscribeDrawerAdvances(cb: () => void) {
  window.addEventListener("storage", cb);
  window.addEventListener(DRAWER_CASHOUTS_EVENT, cb);
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener(DRAWER_CASHOUTS_EVENT, cb);
  };
}

function subscribeExpressAttendance(cb: () => void) {
  window.addEventListener("storage", cb);
  window.addEventListener(EXPRESS_ATTENDANCE_EVENT, cb);
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener(EXPRESS_ATTENDANCE_EVENT, cb);
  };
}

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

type HubTab = "tarifs" | "charges" | "equipe" | "matieres";

type Props = {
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

const HORIZONS: { id: PricingHorizon; label: string }[] = [
  { id: "1m", label: "1 mois" },
  { id: "3m", label: "3 mois (Trimestre)" },
  { id: "1y", label: "1 an (Annuel)" },
];

const TABS: { id: HubTab; label: string; hint: string }[] = [
  { id: "tarifs", label: "Tarifs & Calcul Prix", hint: "Prix comptoir, marges & calculateur" },
  { id: "charges", label: "Charges & Factures", hint: "Sonelgaz, loyer, eau & factures" },
  { id: "equipe", label: "Équipe & Salaires", hint: "Par jour, par mois ou saisonnier" },
  { id: "matieres", label: "Matières & Hausses", hint: "Prix d’achat matières & alertes" },
];

const CHARGE_CATEGORIES: ChargeCategory[] = [
  "loyer",
  "electricite",
  "gaz",
  "eau",
  "emballages",
  "entretien",
  "pertes",
  "autre",
];

const FREQUENCIES: ChargeFrequency[] = ["monthly", "quarterly", "yearly"];
const PAY_MODES: WorkerPayMode[] = ["daily", "monthly", "seasonal"];

const ROLE_PRESETS = [
  "Chef pâtissier",
  "Pâtissier / Tourier",
  "Aide labo / Plonge",
  "Vendeuse comptoir",
  "Livreur",
  "Renfort Ramadan / Aïd",
];

function makeId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function formatDa(n: number): string {
  return dinars(Math.round(n));
}

function writeSyncedDashboardFinance(
  scopeKey: string,
  config: PricingHubConfig,
  sites: WorkspaceSite[],
  isDemo: boolean,
  summary: ReturnType<typeof computePricingHubSummary>,
): void {
  if (typeof window === "undefined") return;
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

    const bridge = buildSigBridgeFromHub(summary, jourLocal());
    const serializedBridge = JSON.stringify(bridge);
    window.localStorage.setItem(`${MONTHLY_FINANCE_BRIDGE_PREFIX}${scopeKey}`, serializedBridge);
    window.localStorage.setItem(`${LEGACY_MONTHLY_FINANCE_BRIDGE_PREFIX}${scopeKey}`, serializedBridge);
    window.dispatchEvent(new Event(MONTHLY_FINANCE_BRIDGE_EVENT));
  } catch (ignoredErr) {
    // Stockage local indisponible (navigation privée stricte) — calcul conservé en mémoire.
    logIgnoredError("pricing-hub-workspace", ignoredErr);
  }
}

/** Ligne produit autonome pour la mise à jour du prix de vente (Supabase ou Démo). */
function ProductPricingRow({
  mode,
  product,
  overheadPct,
  packagingExtraDa = 0,
  onDemoSave,
}: {
  mode: "supabase" | "demo";
  product: PricingProductItem;
  overheadPct: number;
  packagingExtraDa?: number;
  onDemoSave?: (articleId: string, prixTtc: number, tva: number) => void;
}) {
  const initialTtc = Math.round(product.pvHt * (1 + product.tva / 100));
  const [draftTtc, setDraftTtc] = useState<string>(String(initialTtc));
  const [draftTva, setDraftTva] = useState<number>(product.tva);
  const [demoNotice, setDemoNotice] = useState<string>("");
  const [state, formAction, pending] = useActionState<PricingUpdateState, FormData>(
    updateArticleSellingPriceAction,
    {},
  );

  const numericTtc = Math.max(0, Number(draftTtc) || 0);
  const effectivePvHt = round2(numericTtc / (1 + draftTva / 100));
  const effectiveDirectCostDa = product.directCostDa > 0 ? product.directCostDa + packagingExtraDa : 0;

  const calc = useMemo(
    () =>
      computeProductFullPricing({
        directCostDa: effectiveDirectCostDa,
        overheadRatePct: overheadPct,
        currentSellingPriceDa: numericTtc,
      }),
    [effectiveDirectCostDa, overheadPct, numericTtc],
  );

  const isDirty = Math.abs(numericTtc - initialTtc) >= 1 || Math.abs(draftTva - product.tva) >= 0.01;

  const health: "healthy" | "tight" | "loss" | "incomplete" =
    product.directCostDa <= 0 || numericTtc <= 0
      ? "incomplete"
      : calc.netMarginDa < 0
        ? "loss"
        : (calc.netMarginPct ?? 0) < 25
          ? "tight"
          : "healthy";

  const statusTone =
    health === "healthy"
      ? "text-emerald-700 dark:text-emerald-300"
      : health === "tight"
        ? "text-amber-700 dark:text-amber-300"
        : health === "loss"
          ? "text-rose-700 dark:text-rose-300"
          : "text-[var(--pg-text-muted)]";

  const statusLabel =
    health === "healthy"
      ? "Rentable"
      : health === "tight"
        ? "Marge serrée"
        : health === "loss"
          ? "Vente à perte"
          : "Coût à compléter";

  const applyTier = (priceDa: number) => {
    setDraftTtc(String(Math.round(priceDa)));
    setDemoNotice("");
  };

  const handleDemoSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!onDemoSave) return;
    onDemoSave(product.id, numericTtc, draftTva);
    setDemoNotice(`Appliqué en Caisse (${Math.round(numericTtc)} DA)`);
  };

  const innerContent = (
    <>
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-[var(--pg-text)]">
              {product.nom}
            </p>
            <p className="text-xs text-[var(--pg-text-muted)]">
              {product.code} · /{product.unite}
              {product.costSource ? ` · ${product.costSource}` : ""}
            </p>
          </div>
          <span className={`text-xs font-semibold ${statusTone}`}>
            {statusLabel}
            {calc.netMarginPct !== null && product.directCostDa > 0 ? ` · ${calc.netMarginPct}%` : ""}
          </span>
        </div>

        <div className="grid grid-cols-3 gap-2 rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg-soft)] px-3 py-2 text-xs">
          <div>
            <span className="block text-[11px] text-[var(--pg-text-muted)]">Matières / direct</span>
            <span className="font-semibold tabular-nums text-[var(--pg-text)]">
              {product.directCostDa > 0 ? formatDa(product.directCostDa) : "—"}
            </span>
          </div>
          <div>
            <span className="block text-[11px] text-[var(--pg-text-muted)]">
              Part charges ({overheadPct}%)
            </span>
            <span className="font-semibold tabular-nums text-[var(--pg-text)]">
              {product.directCostDa > 0 ? formatDa(calc.overheadShareDa) : "—"}
            </span>
          </div>
          <div>
            <span className="block text-[11px] text-[var(--pg-text-muted)]">Coût complet</span>
            <span className="font-semibold tabular-nums text-[var(--pg-text)]">
              {calc.fullCostPerPortionDa > 0 ? formatDa(calc.fullCostPerPortionDa) : "—"}
            </span>
          </div>
        </div>

        {calc.fullCostPerPortionDa > 0 && calc.tiers.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            <span className="text-[11px] text-[var(--pg-text-muted)]">Paliers DZ :</span>
            {calc.tiers.map((tier, idx) => (
              <button
                key={tier.id}
                type="button"
                onClick={() => applyTier(tier.priceDa)}
                className={
                  idx === 1
                    ? "rounded-md border border-[var(--pg-accent)]/40 bg-[var(--pg-accent-soft)] px-2 py-1 text-[11px] font-semibold tabular-nums text-[var(--pg-accent)] hover:border-[var(--pg-accent)]"
                    : "rounded-md border border-[var(--pg-border)] bg-[var(--pg-bg-card)] px-2 py-1 text-[11px] font-medium tabular-nums text-[var(--pg-text)] hover:border-[var(--pg-accent)]"
                }
              >
                {tier.label} {formatDa(tier.priceDa)}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="flex flex-col gap-2 sm:w-64 sm:shrink-0 sm:border-l sm:border-[var(--pg-border)] sm:pl-4">
        <input type="hidden" name="articleId" value={product.id} />
        <div className="grid grid-cols-[1fr_84px] gap-2">
          <label className="block">
            <span className="mb-1 block text-[11px] font-medium text-[var(--pg-text-muted)]">
              Prix Caisse (DA TTC)
            </span>
            <input
              name="prixTtc"
              type="number"
              min="0"
              step="1"
              value={draftTtc}
              onChange={(e) => {
                setDraftTtc(e.target.value);
                setDemoNotice("");
              }}
              className="min-h-[44px] w-full rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg-card)] px-3 text-right text-sm font-semibold tabular-nums text-[var(--pg-text)] focus:border-[var(--pg-accent)] focus:outline-none"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-[11px] font-medium text-[var(--pg-text-muted)]">
              TVA %
            </span>
            <select
              name="tva"
              value={draftTva}
              onChange={(e) => {
                setDraftTva(Number(e.target.value));
                setDemoNotice("");
              }}
              className="min-h-[44px] w-full rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg-card)] px-2 text-sm tabular-nums text-[var(--pg-text)] focus:border-[var(--pg-accent)] focus:outline-none"
            >
              <option value={0}>0 %</option>
              <option value={9}>9 %</option>
              <option value={19}>19 %</option>
            </select>
          </label>
        </div>

        <div className="flex items-center justify-between text-[11px] text-[var(--pg-text-muted)]">
          <span className="tabular-nums">HT : {dinars(effectivePvHt)}</span>
          {product.directCostDa > 0 && numericTtc > 0 && (
            <span className={`font-semibold tabular-nums ${statusTone}`}>
              Marge : {calc.netMarginDa >= 0 ? "+" : ""}
              {formatDa(calc.netMarginDa)}
            </span>
          )}
        </div>

        <button
          type="submit"
          disabled={pending || (!isDirty && mode === "supabase" && !state.erreur)}
          className={`min-h-[40px] w-full rounded-lg px-3 text-xs font-semibold transition-colors ${
            isDirty
              ? "bg-[var(--pg-accent)] text-white hover:opacity-95"
              : "border border-[var(--pg-border)] bg-[var(--pg-bg-soft)] text-[var(--pg-text-muted)]"
          } disabled:opacity-60`}
        >
          {pending ? "Enregistrement..." : isDirty ? "Appliquer en Caisse" : "Synchronisé Caisse"}
        </button>

        {state.erreur && (
          <p className="text-[11px] font-medium text-rose-700 dark:text-rose-300">{state.erreur}</p>
        )}
        {state.succes && (
          <p className="text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
            {state.succes}
          </p>
        )}
        {demoNotice && (
          <p className="text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
            {demoNotice}
          </p>
        )}
      </div>
    </>
  );

  if (mode === "supabase") {
    return (
      <form
        action={formAction}
        className="flex flex-col gap-3 rounded-xl border border-[var(--pg-border)] bg-[var(--pg-bg-card)] p-4 sm:flex-row sm:items-start"
      >
        {innerContent}
      </form>
    );
  }

  return (
    <form
      onSubmit={handleDemoSubmit}
      className="flex flex-col gap-3 rounded-xl border border-[var(--pg-border)] bg-[var(--pg-bg-card)] p-4 sm:flex-row sm:items-start"
    >
      {innerContent}
    </form>
  );
}

/** Ligne matière première pour mise à jour rapide du coût unitaire d'achat. */
function MaterialCostRow({
  mode,
  material,
  onDemoSave,
}: {
  mode: "supabase" | "demo";
  material: PricingMaterialItem;
  onDemoSave?: (articleId: string, pu: number) => void;
}) {
  const [draftPu, setDraftPu] = useState<string>(String(material.unitCostDa || 0));
  const [demoNotice, setDemoNotice] = useState<string>("");
  const [state, formAction, pending] = useActionState<PricingUpdateState, FormData>(
    updateRawMaterialPurchasePriceAction,
    {},
  );

  const numericPu = Math.max(0, Number(draftPu) || 0);
  const isDirty = Math.abs(numericPu - (material.unitCostDa || 0)) >= 0.01;
  const deltaPct =
    material.previousCostDa && material.previousCostDa > 0
      ? Math.round(((material.unitCostDa - material.previousCostDa) / material.previousCostDa) * 100)
      : null;

  const handleDemoSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!onDemoSave) return;
    onDemoSave(material.id, numericPu);
    setDemoNotice("Coût matière mis à jour");
  };

  const inner = (
    <>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold text-[var(--pg-text)]">{material.nom}</p>
        <p className="text-xs text-[var(--pg-text-muted)]">
          {material.code} · {material.niveau === "sous_recette" ? "Sous-recette" : "Matière première"} ·
          Stock : <span className="tabular-nums">{material.stockQty} {material.unite}</span>
          {deltaPct !== null && Math.abs(deltaPct) >= 5 && (
            <span
              className={
                deltaPct > 0
                  ? " font-semibold text-rose-700 dark:text-rose-300"
                  : " font-semibold text-emerald-700 dark:text-emerald-300"
              }
            >
              {" "}
              · {deltaPct > 0 ? `+${deltaPct}%` : `${deltaPct}%`} vs précédent
            </span>
          )}
        </p>
        {state.erreur && (
          <p className="mt-1 text-[11px] font-medium text-rose-700 dark:text-rose-300">{state.erreur}</p>
        )}
        {state.succes && (
          <p className="mt-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
            {state.succes}
          </p>
        )}
        {demoNotice && (
          <p className="mt-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
            {demoNotice}
          </p>
        )}
      </div>
      <div className="flex items-center gap-2 sm:shrink-0">
        <input type="hidden" name="articleId" value={material.id} />
        <div className="relative w-36">
          <input
            name="pu"
            type="number"
            min="0"
            step="0.5"
            aria-label={`Prix d’achat ${material.nom}`}
            value={draftPu}
            onChange={(e) => {
              setDraftPu(e.target.value);
              setDemoNotice("");
            }}
            className="min-h-[44px] w-full rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg-card)] pl-3 pr-14 text-right text-sm font-semibold tabular-nums text-[var(--pg-text)] focus:border-[var(--pg-accent)] focus:outline-none"
          />
          <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px] text-[var(--pg-text-muted)]">
            DA/{material.unite}
          </span>
        </div>
        <button
          type="submit"
          disabled={pending || (!isDirty && mode === "supabase" && !state.erreur)}
          className={`min-h-[44px] rounded-lg px-3.5 text-xs font-semibold transition-colors ${
            isDirty
              ? "bg-[var(--pg-accent)] text-white hover:opacity-95"
              : "border border-[var(--pg-border)] bg-[var(--pg-bg-soft)] text-[var(--pg-text-muted)]"
          } disabled:opacity-60`}
        >
          {pending ? "..." : "Mettre à jour"}
        </button>
      </div>
    </>
  );

  if (mode === "supabase") {
    return (
      <form
        action={formAction}
        className="flex flex-col gap-3 rounded-xl border border-[var(--pg-border)] bg-[var(--pg-bg-card)] p-3.5 sm:flex-row sm:items-center"
      >
        {inner}
      </form>
    );
  }

  return (
    <form
      onSubmit={handleDemoSubmit}
      className="flex flex-col gap-3 rounded-xl border border-[var(--pg-border)] bg-[var(--pg-bg-card)] p-3.5 sm:flex-row sm:items-center"
    >
      {inner}
    </form>
  );
}

export function PricingHubWorkspace({
  mode,
  scopeKey,
  sites,
  products,
  materials,
  priceHikes = [],
  liveMonthlyRevenueDa = 0,
  stockSuggestions = [],
  onDemoUpdateSellingPrice,
  onDemoUpdateMaterialPrice,
  demoExpenses = [],
  onDemoAddExpense,
  onDemoDeleteExpense,
  chargesScannerSlot,
  chargesHistorySlot,
  fefoCostSheetSlot,
  ingredientImpactSlot,
}: Props) {
  const isDemo = mode === "demo";
  const defaultSiteId = sites[0]?.id ?? "Labo";
  const [config, setConfig] = useState<PricingHubConfig>(() =>
    createDefaultPricingHubConfig(sites, isDemo),
  );
  const [hydrated, setHydrated] = useState(false);
  const [activeTab, setActiveTab] = useState<HubTab>("tarifs");
  const [productQuery, setProductQuery] = useState("");
  const [materialQuery, setMaterialQuery] = useState("");
  const [showPortionEstimator, setShowPortionEstimator] = useState(false);
  const [showFefoTools, setShowFefoTools] = useState(false);
  const [packagingPresetId, setPackagingPresetId] = useState<string>("none");
  const [showClassicsShock, setShowClassicsShock] = useState(true);
  const [classicPriceOverrides, setClassicPriceOverrides] = useState<Record<string, number>>({});

  const rawDrawerCashOuts = useSyncExternalStore(
    subscribeDrawerAdvances,
    () => {
      try {
        return window.localStorage.getItem(`${DRAWER_CASHOUTS_STORAGE_PREFIX}${scopeKey}`) ?? "[]";
      } catch {
        return "[]";
      }
    },
    () => "[]",
  );

  const rawExpressAttendance = useSyncExternalStore(
    subscribeExpressAttendance,
    () => {
      try {
        return window.localStorage.getItem(`${EXPRESS_ATTENDANCE_STORAGE_PREFIX}${scopeKey}`) ?? "[]";
      } catch {
        return "[]";
      }
    },
    () => "[]",
  );

  const monthPrefix = jourLocal().slice(0, 7);
  const monthlyAdvances = useMemo(() => {
    try {
      const parsed = sanitizeDrawerCashOuts(JSON.parse(rawDrawerCashOuts));
      return computeWorkerAdvancesForMonth(parsed, monthPrefix);
    } catch {
      return { byWorkerId: {}, byWorkerName: {}, totalAdvancesDa: 0 };
    }
  }, [rawDrawerCashOuts, monthPrefix]);

  const monthlyAttendance = useMemo(() => {
    try {
      const parsed = JSON.parse(rawExpressAttendance);
      return computeMonthlyAttendanceSummary(Array.isArray(parsed) ? parsed : [], monthPrefix, jourLocal());
    } catch {
      return computeMonthlyAttendanceSummary([], monthPrefix, jourLocal());
    }
  }, [rawExpressAttendance, monthPrefix]);

  const activePackaging =
    DZ_PACKAGING_PRESETS.find((p) => p.id === packagingPresetId) ?? DZ_PACKAGING_PRESETS[0];

  // Formulaire d'ajout de charge récurrente
  const [newChargeLabel, setNewChargeLabel] = useState("");
  const [newChargeCat, setNewChargeCat] = useState<ChargeCategory>("electricite");
  const [newChargeFreq, setNewChargeFreq] = useState<ChargeFrequency>("quarterly");
  const [newChargeAmount, setNewChargeAmount] = useState("");
  const [newChargeSite, setNewChargeSite] = useState(defaultSiteId);

  // Formulaire d'ajout d'employé flexible
  const [newWorkerName, setNewWorkerName] = useState("");
  const [newWorkerRole, setNewWorkerRole] = useState("Pâtissier / Tourier");
  const [newWorkerSite, setNewWorkerSite] = useState(defaultSiteId);
  const [newWorkerMode, setNewWorkerMode] = useState<WorkerPayMode>("daily");
  const [newWorkerDailyRate, setNewWorkerDailyRate] = useState("2500");
  const [newWorkerDaysMonth, setNewWorkerDaysMonth] = useState("26");
  const [newWorkerMonthlySalary, setNewWorkerMonthlySalary] = useState("55000");
  const [newWorkerSeasonalAmount, setNewWorkerSeasonalAmount] = useState("70000");
  const [newWorkerSeasonalPeriod, setNewWorkerSeasonalPeriod] = useState<SeasonalPeriod>("quarter");
  const [newWorkerCnasPct, setNewWorkerCnasPct] = useState("0");

  // Formulaire facture démo
  const [demoBillCategory, setDemoBillCategory] = useState<ExpenseBillCategory>("electricite");
  const [demoBillProvider, setDemoBillProvider] = useState("Sonelgaz");
  const [demoBillPeriod, setDemoBillPeriod] = useState("Trimestre en cours");
  const [demoBillAmount, setDemoBillAmount] = useState("");

  // Chargement localStorage + hydratation cloud Supabase (propriétaire uniquement).
  const loadedScopeRef = useRef<string | null>(null);
  const skipNextCloudSaveRef = useRef(false);
  useEffect(() => {
    if (loadedScopeRef.current === scopeKey) return;
    loadedScopeRef.current = scopeKey;
    let active = true;
    const timer = window.setTimeout(() => {
      try {
        const raw = window.localStorage.getItem(`${PRICING_HUB_STORAGE_PREFIX}${scopeKey}`);
        const parsed = parsePricingHubConfig(raw, sites, isDemo);
        if (active) setConfig(parsed);
      } catch {
        if (active) setConfig(createDefaultPricingHubConfig(sites, isDemo));
      }
      if (active) setHydrated(true);

      if (!isDemo) {
        void loadDzTerrainCloudAction().then((snap) => {
          if (!active || !snap.ok || !snap.tableAvailable) return;
          if (snap.pricingConfig && typeof snap.pricingConfig === "object") {
            const sanitized = sanitizePricingHubConfig(
              snap.pricingConfig as PricingHubConfig,
              sites,
              false,
            );
            skipNextCloudSaveRef.current = true;
            setConfig(sanitized);
          }
          if (snap.drawerCashOuts.length > 0) {
            const merged = mergeDrawerCashOuts(loadDrawerCashOuts(scopeKey), snap.drawerCashOuts);
            saveDrawerCashOuts(scopeKey, merged);
          }
          if (snap.attendance.length > 0) {
            const mergedAtt = mergeExpressAttendance(loadExpressAttendance(scopeKey), snap.attendance);
            saveExpressAttendance(scopeKey, mergedAtt);
          }
        });
      }
    }, 0);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [scopeKey, sites, isDemo]);

  const summary = useMemo(
    () => computePricingHubSummary(config, liveMonthlyRevenueDa),
    [config, liveMonthlyRevenueDa],
  );

  const workerCountByMode = useMemo(() => {
    const counts = { daily: 0, monthly: 0, seasonal: 0 };
    for (const w of config.workers) {
      if (w.active) counts[w.payMode] += 1;
    }
    return counts;
  }, [config.workers]);

  // Synchronisation automatique vers localStorage + panneau Finance + cloud Supabase (debounced).
  useEffect(() => {
    if (!hydrated) return;
    writeSyncedDashboardFinance(scopeKey, config, sites, isDemo, summary);
    if (isDemo) return;
    if (skipNextCloudSaveRef.current) {
      skipNextCloudSaveRef.current = false;
      return;
    }
    const timer = window.setTimeout(() => {
      void savePricingHubConfigCloudAction({ payload: config });
    }, 900);
    return () => window.clearTimeout(timer);
  }, [hydrated, scopeKey, config, sites, isDemo, summary]);

  const updateConfig = (updater: (prev: PricingHubConfig) => PricingHubConfig) => {
    setConfig((prev) => sanitizePricingHubConfig(updater(prev), sites, isDemo));
  };

  const setHorizon = (horizon: PricingHorizon) => {
    updateConfig((prev) => ({ ...prev, horizon }));
  };

  const loadAlgerianPreset = () => {
    const preset = createAlgerianBakeryPresetConfig(sites);
    preset.horizon = config.horizon;
    if (liveMonthlyRevenueDa > 0) {
      preset.monthlyRevenueTargetDa = Math.round(liveMonthlyRevenueDa);
    }
    setConfig(preset);
  };

  const handleAddCharge = (e: React.FormEvent) => {
    e.preventDefault();
    const amount = Number(newChargeAmount);
    if (!newChargeLabel.trim() || !Number.isFinite(amount) || amount < 0) return;
    const item: MultiPeriodChargeEntry = {
      id: makeId("chg"),
      label: newChargeLabel.trim().slice(0, 100),
      category: newChargeCat,
      siteId: newChargeSite || defaultSiteId,
      amountDa: Math.round(amount),
      frequency: newChargeFreq,
      active: true,
    };
    updateConfig((prev) => ({ ...prev, charges: [...prev.charges, item] }));
    setNewChargeLabel("");
    setNewChargeAmount("");
  };

  const handleUpdateCharge = (id: string, patch: Partial<MultiPeriodChargeEntry>) => {
    updateConfig((prev) => ({
      ...prev,
      charges: prev.charges.map((c) => (c.id === id ? { ...c, ...patch } : c)),
    }));
  };

  const handleDeleteCharge = (id: string) => {
    updateConfig((prev) => ({
      ...prev,
      charges: prev.charges.filter((c) => c.id !== id),
    }));
  };

  const handleAddWorker = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newWorkerName.trim()) return;
    const worker: FlexibleWorkerEntry = {
      id: makeId("wrk"),
      name: newWorkerName.trim().slice(0, 80),
      roleLabel: newWorkerRole.trim().slice(0, 60) || "Équipe",
      siteId: newWorkerSite || defaultSiteId,
      payMode: newWorkerMode,
      dailyRateDa: Math.max(0, Number(newWorkerDailyRate) || 0),
      daysPerMonth: Math.max(1, Math.min(31, Number(newWorkerDaysMonth) || 26)),
      monthlySalaryDa: Math.max(0, Number(newWorkerMonthlySalary) || 0),
      seasonalAmountDa: Math.max(0, Number(newWorkerSeasonalAmount) || 0),
      seasonalPeriod: newWorkerSeasonalPeriod,
      socialChargesPct: Math.max(0, Math.min(100, Number(newWorkerCnasPct) || 0)),
      active: true,
    };
    updateConfig((prev) => ({ ...prev, workers: [...prev.workers, worker] }));
    setNewWorkerName("");
  };

  const handleUpdateWorker = (id: string, patch: Partial<FlexibleWorkerEntry>) => {
    updateConfig((prev) => ({
      ...prev,
      workers: prev.workers.map((w) => (w.id === id ? { ...w, ...patch } : w)),
    }));
  };

  const handleDeleteWorker = (id: string) => {
    updateConfig((prev) => ({
      ...prev,
      workers: prev.workers.filter((w) => w.id !== id),
    }));
  };

  const handleAddDemoBill = (e: React.FormEvent) => {
    e.preventDefault();
    const amount = Number(demoBillAmount);
    if (!onDemoAddExpense || !Number.isFinite(amount) || amount <= 0) return;
    onDemoAddExpense({
      date: jourLocal(),
      category: demoBillCategory,
      label: demoBillProvider.trim() || "Fournisseur",
      provider: demoBillProvider.trim() || "Fournisseur",
      period: demoBillPeriod.trim() || "Période en cours",
      amountDa: Math.round(amount),
      source: "saisie",
      recordedAt: new Date().toISOString(),
    });
    setDemoBillAmount("");
  };

  const filteredProducts = useMemo(() => {
    const q = productQuery.trim().toLowerCase();
    if (!q) return products;
    return products.filter(
      (p) => p.nom.toLowerCase().includes(q) || p.code.toLowerCase().includes(q),
    );
  }, [products, productQuery]);

  const filteredMaterials = useMemo(() => {
    const q = materialQuery.trim().toLowerCase();
    if (!q) return materials;
    return materials.filter(
      (m) => m.nom.toLowerCase().includes(q) || m.code.toLowerCase().includes(q),
    );
  }, [materials, materialQuery]);

  const siteLabel = (siteId: string): string => {
    return sites.find((s) => s.id === siteId)?.label ?? siteId;
  };

  const isEmptySetup = config.charges.length === 0 && config.workers.length === 0;
  const horizonLabel = HORIZON_LABELS[config.horizon];
  const monthsCount = horizonMonths(config.horizon);

  return (
    <div className="space-y-6">
      {/* Bandeau de pilotage : Horizon 1M / 3M / 1A + CA de référence + Synchronisation Tableau de bord */}
      <section className="rounded-xl border border-[var(--pg-border)] bg-[var(--pg-bg-card)] p-4 sm:p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-1">
            <p className="text-xs font-semibold uppercase tracking-wider text-[var(--pg-accent)]">
              Centre Propriétaire · Prix, Charges &amp; Salaires
            </p>
            <h2 className="text-lg font-semibold text-[var(--pg-text)]">
              Calcul de structure sur {horizonLabel}
            </h2>
            <p className="text-xs text-[var(--pg-text-muted)]">
              Toutes vos charges, factures et salaires se synchronisent automatiquement avec le panneau Finance du Tableau de bord et vos prix Caisse.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Sélecteur d'horizon 1M / 3M / 1A */}
            <div
              role="group"
              aria-label="Choisir la période de calcul"
              className="inline-flex rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg-soft)] p-1"
            >
              {HORIZONS.map((h) => {
                const active = config.horizon === h.id;
                return (
                  <button
                    key={h.id}
                    type="button"
                    onClick={() => setHorizon(h.id)}
                    aria-pressed={active}
                    className={`min-h-[38px] rounded-md px-3 text-xs font-semibold transition-colors ${
                      active
                        ? "bg-[var(--pg-bg-card)] text-[var(--pg-text)] shadow-xs"
                        : "text-[var(--pg-text-muted)] hover:text-[var(--pg-text)]"
                    }`}
                  >
                    {h.label}
                  </button>
                );
              })}
            </div>

            {isEmptySetup && (
              <button
                type="button"
                onClick={loadAlgerianPreset}
                className="min-h-[40px] rounded-lg border border-[var(--pg-accent)]/40 bg-[var(--pg-accent-soft)] px-3.5 text-xs font-semibold text-[var(--pg-accent)] hover:border-[var(--pg-accent)]"
              >
                Charger modèle pâtisserie DZ
              </button>
            )}
          </div>
        </div>

        {/* 4 KPI financiers clés sur l'horizon sélectionné */}
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <div className="rounded-xl border border-[var(--pg-border)] bg-[var(--pg-bg-soft)] p-3.5">
            <p className="text-xs text-[var(--pg-text-muted)]">Charges fixes ({horizonLabel})</p>
            <p className="mt-1 text-xl font-bold tabular-nums text-[var(--pg-text)]">
              {formatDa(summary.totalChargesPeriodDa)}
            </p>
            <p className="mt-1 text-[11px] tabular-nums text-[var(--pg-text-muted)]">
              Soit {formatDa(summary.monthlyChargesDa)} / mois · {config.charges.filter((c) => c.active).length} poste(s)
            </p>
          </div>

          <div className="rounded-xl border border-[var(--pg-border)] bg-[var(--pg-bg-soft)] p-3.5">
            <p className="text-xs text-[var(--pg-text-muted)]">Équipe &amp; salaires ({horizonLabel})</p>
            <p className="mt-1 text-xl font-bold tabular-nums text-[var(--pg-text)]">
              {formatDa(summary.totalPayrollPeriodDa)}
            </p>
            <p className="mt-1 text-[11px] tabular-nums text-[var(--pg-text-muted)]">
              {summary.activeWorkerCount} actif(s) · {workerCountByMode.daily} jour ·{" "}
              {workerCountByMode.monthly} mois · {workerCountByMode.seasonal} sais.
            </p>
          </div>

          <div className="rounded-xl border border-[var(--pg-border)] bg-[var(--pg-bg-soft)] p-3.5">
            <p className="text-xs text-[var(--pg-text-muted)]">Structure totale ({horizonLabel})</p>
            <p className="mt-1 text-xl font-bold tabular-nums text-[var(--pg-text)]">
              {formatDa(summary.totalOverheadPeriodDa)}
            </p>
            <p className="mt-1 text-[11px] tabular-nums text-[var(--pg-text-muted)]">
              ≈ {formatDa(summary.dailyOverheadDa)} / jour · {formatDa(summary.monthlyOverheadDa)} / mois
            </p>
          </div>

          <div className="rounded-xl border border-[var(--pg-accent)]/30 bg-[var(--pg-accent-soft)]/50 p-3.5">
            <p className="text-xs text-[var(--pg-text-muted)]">Taux injecté dans les prix</p>
            <p className="mt-1 text-xl font-bold tabular-nums text-[var(--pg-accent)]">
              {summary.overheadRatePct} %
            </p>
            <p className="mt-1 text-[11px] tabular-nums text-[var(--pg-text-muted)]">
              Base CA : {formatDa(summary.monthlyRevenueDa)} / mois ({monthsCount}× ={" "}
              {formatDa(summary.periodRevenueDa)})
            </p>
          </div>
        </div>

        {/* Réglages rapides : CA mensuel de référence */}
        <div className="mt-4 flex flex-wrap items-end gap-4 border-t border-[var(--pg-border)] pt-3.5">
          <label className="block">
            <span className="mb-1 block text-[11px] font-medium text-[var(--pg-text-muted)]">
              CA mensuel de référence (DA / mois){" "}
              {liveMonthlyRevenueDa > 0 ? `· Caisse 30j : ${formatDa(liveMonthlyRevenueDa)}` : ""}
            </span>
            <input
              type="number"
              min="0"
              step="10000"
              value={config.monthlyRevenueTargetDa || ""}
              placeholder={liveMonthlyRevenueDa > 0 ? String(Math.round(liveMonthlyRevenueDa)) : "Ex: 650000"}
              onChange={(e) =>
                updateConfig((prev) => ({
                  ...prev,
                  monthlyRevenueTargetDa: Math.max(0, Number(e.target.value) || 0),
                }))
              }
              className="min-h-[40px] w-56 rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg-card)] px-3 text-right text-sm font-semibold tabular-nums text-[var(--pg-text)] focus:border-[var(--pg-accent)] focus:outline-none"
            />
          </label>

          {!isEmptySetup && (
            <button
              type="button"
              onClick={loadAlgerianPreset}
              className="ml-auto min-h-[40px] rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg-card)] px-3 text-xs font-medium text-[var(--pg-text-muted)] hover:border-[var(--pg-accent)] hover:text-[var(--pg-text)]"
            >
              Réinitialiser avec exemple DZ
            </button>
          )}
        </div>
      </section>

      {/* Navigation des 4 onglets du module Calcul & Prix */}
      <nav
        aria-label="Sections Calcul et Prix"
        className="grid grid-cols-2 gap-2 rounded-xl border border-[var(--pg-border)] bg-[var(--pg-bg-soft)] p-1.5 sm:grid-cols-4"
      >
        {TABS.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              aria-label={tab.label}
              aria-current={active ? "page" : undefined}
              className={`min-h-[48px] rounded-lg px-3 py-2 text-left transition-colors ${
                active
                  ? "bg-[var(--pg-bg-card)] text-[var(--pg-text)] shadow-xs"
                  : "text-[var(--pg-text-muted)] hover:text-[var(--pg-text)]"
              }`}
            >
              <span className="block text-xs font-semibold sm:text-sm">{tab.label}</span>
              <span className="hidden text-[11px] text-[var(--pg-text-muted)] sm:block">
                {tab.hint}
              </span>
            </button>
          );
        })}
      </nav>

      {/* ONGLET 1 : TARIFS & CALCUL PRIX */}
      {activeTab === "tarifs" && (
        <div className="space-y-5">
          <section className="space-y-3 rounded-xl border border-[var(--pg-border)] bg-[var(--pg-bg-card)] p-4 sm:p-5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h3 className="text-base font-semibold text-[var(--pg-text)]">
                  Fixation des prix de vente comptoir ({products.length} produit{products.length > 1 ? "s" : ""})
                </h3>
                <p className="text-xs text-[var(--pg-text-muted)]">
                  Chaque prix inclut votre taux réel de charges + salaires ({summary.overheadRatePct}%). Un clic sur « Appliquer en Caisse » met à jour le tarif immédiatement.
                </p>
              </div>
              <input
                type="search"
                value={productQuery}
                onChange={(e) => setProductQuery(e.target.value)}
                placeholder="Rechercher un gâteau ou produit..."
                className="min-h-[42px] w-full rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg-soft)] px-3 text-sm text-[var(--pg-text)] sm:w-64 focus:border-[var(--pg-accent)] focus:outline-none"
              />
            </div>

            {/* Sélecteur boîte / emballage DZ inclus dans le coût complet */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg-soft)] px-3.5 py-2.5 text-xs">
              <div>
                <strong className="text-[var(--pg-text)]">Emballage / Boîte inclus dans le calcul :</strong>{" "}
                <span className="text-[var(--pg-text-muted)]">
                  {activePackaging.label} ({activePackaging.costDa > 0 ? `+${activePackaging.costDa} DA` : "0 DA"})
                </span>
              </div>
              <select
                aria-label="Choisir une boîte ou emballage DZ"
                value={packagingPresetId}
                onChange={(e) => setPackagingPresetId(e.target.value)}
                className="min-h-[36px] rounded-md border border-[var(--pg-border)] bg-[var(--pg-bg-card)] px-2.5 text-xs font-medium text-[var(--pg-text)]"
              >
                {DZ_PACKAGING_PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label} (+{p.costDa} DA)
                  </option>
                ))}
              </select>
            </div>

            {filteredProducts.length === 0 ? (
              <div className="rounded-lg border border-dashed border-[var(--pg-border)] p-6 text-center text-sm text-[var(--pg-text-muted)]">
                Aucun produit fini trouvé. Créez d’abord vos produits dans Stocks ou Mes recettes, ou utilisez les 15 classiques algériens ci-dessous.
              </div>
            ) : (
              <div className="space-y-3">
                {filteredProducts.map((product) => (
                  <ProductPricingRow
                    key={product.id}
                    mode={mode}
                    product={product}
                    overheadPct={summary.overheadRatePct}
                    packagingExtraDa={activePackaging.costDa}
                    onDemoSave={onDemoUpdateSellingPrice}
                  />
                ))}
              </div>
            )}
          </section>

          {/* Déclic Rentabilité : 15 Classiques Algériens pré-calibrés */}
          <section className="rounded-xl border border-[var(--pg-border)] bg-[var(--pg-bg-card)] p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-[var(--pg-text)]">
                  Déclic rentabilité · 15 classiques algériens (avec vos charges réelles {summary.overheadRatePct} %)
                </h3>
                <p className="text-xs text-[var(--pg-text-muted)]">
                  Testez immédiatement si votre éclair, baklawa, kalb el louz, makrout ou layer cake gagne vraiment de l’argent une fois Sonelgaz, loyer, boîte et équipe comptés.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowClassicsShock((v) => !v)}
                className="min-h-[38px] rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg-soft)] px-3 text-xs font-semibold text-[var(--pg-text)]"
              >
                {showClassicsShock ? "Masquer les 15 classiques" : "Afficher les 15 classiques DZ"}
              </button>
            </div>

            {showClassicsShock && (
              <div className="mt-4 overflow-x-auto">
                <table className="w-full text-left text-xs sm:text-sm">
                  <thead>
                    <tr className="border-b border-[var(--pg-border)] text-[11px] text-[var(--pg-text-muted)]">
                      <th className="py-2 pr-2">Classique DZ</th>
                      <th className="py-2 px-2 text-right">Matières + Boîte</th>
                      <th className="py-2 px-2 text-right">Coût complet réel</th>
                      <th className="py-2 px-2 text-right">Votre prix (DA)</th>
                      <th className="py-2 px-2 text-right">Marge nette</th>
                      <th className="py-2 pl-2 text-right">Prix conseillé</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--pg-border)] tabular-nums">
                    {ALGERIAN_CLASSICS_15.map((classic) => {
                      const customPrice = classicPriceOverrides[classic.id];
                      const res = computeClassicShock(classic, summary.overheadRatePct, customPrice);
                      const tone =
                        res.status === "perte"
                          ? "text-rose-700 dark:text-rose-300"
                          : res.status === "serre"
                            ? "text-amber-700 dark:text-amber-300"
                            : "text-emerald-700 dark:text-emerald-300";
                      return (
                        <tr key={classic.id}>
                          <td className="py-2 pr-2">
                            <span className="font-semibold text-[var(--pg-text)] block">{classic.name}</span>
                            <span className="text-[11px] text-[var(--pg-text-muted)]">{classic.note}</span>
                          </td>
                          <td className="py-2 px-2 text-right text-[var(--pg-text-muted)]">
                            {formatDa(classic.typicalRawCostDa + res.packagingDa)}
                          </td>
                          <td className="py-2 px-2 text-right font-semibold text-[var(--pg-text)]">
                            {formatDa(res.fullCostDa)}
                          </td>
                          <td className="py-2 px-2 text-right">
                            <input
                              type="number"
                              min={0}
                              step={10}
                              aria-label={`Prix de vente ${classic.name}`}
                              value={customPrice ?? classic.typicalSellingPriceDa}
                              onChange={(e) =>
                                setClassicPriceOverrides((prev) => ({
                                  ...prev,
                                  [classic.id]: Math.max(0, Number(e.target.value) || 0),
                                }))
                              }
                              className="w-24 rounded-md border border-[var(--pg-border)] bg-[var(--pg-bg-soft)] px-2 py-1 text-right text-xs font-semibold tabular-nums text-[var(--pg-text)]"
                            />
                          </td>
                          <td className={`py-2 px-2 text-right font-semibold ${tone}`}>
                            {res.netMarginDa >= 0 ? "+" : ""}
                            {formatDa(res.netMarginDa)} ({res.netMarginPct}%)
                          </td>
                          <td className="py-2 pl-2 text-right font-bold text-[var(--pg-text)]">
                            {formatDa(res.recommendedPriceDa)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Calculateur parts, moules & gâteaux sur-mesure (déplacé depuis Mes recettes) */}
          <section className="rounded-xl border border-[var(--pg-border)] bg-[var(--pg-bg-card)] p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-[var(--pg-text)]">
                  Calculateur de moules, parts &amp; coût complet (gâteaux sur-mesure)
                </h3>
                <p className="text-xs text-[var(--pg-text-muted)]">
                  Calculez le coût exact au moule (rond, carré, cœur, pièce montée) et les paliers de vente en DA.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowPortionEstimator((v) => !v)}
                className="min-h-[40px] rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg-soft)] px-3.5 text-xs font-semibold text-[var(--pg-text)] hover:border-[var(--pg-accent)]"
              >
                {showPortionEstimator ? "Masquer le calculateur" : "Ouvrir le calculateur de moules"}
              </button>
            </div>
            {showPortionEstimator && (
              <div className="mt-4 border-t border-[var(--pg-border)] pt-4">
                <PortionEstimator
                  sessionMode={mode}
                  canReadCosts={true}
                />
              </div>
            )}
          </section>

          {/* Fiche de coût FEFO & Simulateur avancé (Supabase ou Démo) */}
          {fefoCostSheetSlot && (
            <section className="rounded-xl border border-[var(--pg-border)] bg-[var(--pg-bg-card)] p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-base font-semibold text-[var(--pg-text)]">
                    Fiche de coût FEFO &amp; simulateur de marge détaillé
                  </h3>
                  <p className="text-xs text-[var(--pg-text-muted)]">
                    Valorisation par lots réels FEFO, pertes de cuisson et simulation de prix HT/TTC.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowFefoTools((v) => !v)}
                  className="min-h-[40px] rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg-soft)] px-3.5 text-xs font-semibold text-[var(--pg-text)] hover:border-[var(--pg-accent)]"
                >
                  {showFefoTools ? "Masquer la fiche FEFO" : "Ouvrir la fiche FEFO"}
                </button>
              </div>
              {showFefoTools && (
                <div className="mt-4 space-y-5 border-t border-[var(--pg-border)] pt-4">
                  {fefoCostSheetSlot}
                </div>
              )}
            </section>
          )}
        </div>
      )}

      {/* ONGLET 2 : CHARGES & FACTURES (1M / 3M / 1A) */}
      {activeTab === "charges" && (
        <div className="space-y-5">
          <section className="space-y-4 rounded-xl border border-[var(--pg-border)] bg-[var(--pg-bg-card)] p-4 sm:p-5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div>
                <h3 className="text-base font-semibold text-[var(--pg-text)]">
                  Charges récurrentes (Sonelgaz, loyer, eau, emballages, taxes…)
                </h3>
                <p className="text-xs text-[var(--pg-text-muted)]">
                  Choisissez la fréquence réelle de chaque facture (mensuelle, trimestrielle Sonelgaz, annuelle IFU) : le calcul s’ajuste automatiquement sur {horizonLabel}.
                </p>
              </div>
              <p className="text-sm font-bold tabular-nums text-[var(--pg-text)]">
                Total {horizonLabel} : {formatDa(summary.totalChargesPeriodDa)}
              </p>
            </div>

            {/* Formulaire d'ajout rapide */}
            <form
              onSubmit={handleAddCharge}
              className="grid grid-cols-1 gap-2.5 rounded-xl border border-[var(--pg-border)] bg-[var(--pg-bg-soft)] p-3.5 sm:grid-cols-2 lg:grid-cols-6"
            >
              <label className="lg:col-span-2">
                <span className="mb-1 block text-[11px] font-medium text-[var(--pg-text-muted)]">
                  Libellé de la charge
                </span>
                <input
                  type="text"
                  required
                  value={newChargeLabel}
                  onChange={(e) => setNewChargeLabel(e.target.value)}
                  placeholder="Ex: Sonelgaz Électricité Labo"
                  className="min-h-[42px] w-full rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg-card)] px-3 text-sm text-[var(--pg-text)] focus:border-[var(--pg-accent)] focus:outline-none"
                />
              </label>

              <label>
                <span className="mb-1 block text-[11px] font-medium text-[var(--pg-text-muted)]">
                  Catégorie
                </span>
                <select
                  value={newChargeCat}
                  onChange={(e) => setNewChargeCat(e.target.value as ChargeCategory)}
                  className="min-h-[42px] w-full rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg-card)] px-2.5 text-sm text-[var(--pg-text)] focus:border-[var(--pg-accent)] focus:outline-none"
                >
                  {CHARGE_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {CHARGE_CATEGORY_LABELS[cat]}
                    </option>
                  ))}
                </select>
              </label>

              <label>
                <span className="mb-1 block text-[11px] font-medium text-[var(--pg-text-muted)]">
                  Fréquence facture
                </span>
                <select
                  value={newChargeFreq}
                  onChange={(e) => setNewChargeFreq(e.target.value as ChargeFrequency)}
                  className="min-h-[42px] w-full rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg-card)] px-2.5 text-sm text-[var(--pg-text)] focus:border-[var(--pg-accent)] focus:outline-none"
                >
                  {FREQUENCIES.map((f) => (
                    <option key={f} value={f}>
                      {FREQUENCY_LABELS[f]}
                    </option>
                  ))}
                </select>
              </label>

              <label>
                <span className="mb-1 block text-[11px] font-medium text-[var(--pg-text-muted)]">
                  Montant (DA)
                </span>
                <input
                  type="number"
                  required
                  min="0"
                  step="100"
                  value={newChargeAmount}
                  onChange={(e) => setNewChargeAmount(e.target.value)}
                  placeholder="Ex: 42000"
                  className="min-h-[42px] w-full rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg-card)] px-3 text-right text-sm font-semibold tabular-nums text-[var(--pg-text)] focus:border-[var(--pg-accent)] focus:outline-none"
                />
              </label>

              <div className="flex flex-col justify-end">
                <button
                  type="submit"
                  className="min-h-[42px] w-full rounded-lg bg-[var(--pg-accent)] px-3 text-xs font-semibold text-white hover:opacity-95"
                >
                  + Ajouter la charge
                </button>
              </div>

              {sites.length > 1 && (
                <label className="sm:col-span-2 lg:col-span-2">
                  <span className="mb-1 block text-[11px] font-medium text-[var(--pg-text-muted)]">
                    Site concerné
                  </span>
                  <select
                    value={newChargeSite}
                    onChange={(e) => setNewChargeSite(e.target.value)}
                    className="min-h-[40px] w-full rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg-card)] px-2.5 text-xs text-[var(--pg-text)]"
                  >
                    {sites.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </form>

            {/* Liste des charges */}
            {config.charges.length === 0 ? (
              <div className="rounded-lg border border-dashed border-[var(--pg-border)] p-6 text-center text-sm text-[var(--pg-text-muted)]">
                Aucune charge saisie. Ajoutez votre loyer, vos factures Sonelgaz (gaz / électricité) et vos charges ci-dessus, ou cliquez sur « Charger modèle pâtisserie DZ ».
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[680px] border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-[var(--pg-border)] text-left text-[11px] uppercase tracking-wide text-[var(--pg-text-muted)]">
                      <th className="py-2 pr-3 font-medium">Poste &amp; site</th>
                      <th className="px-2 py-2 font-medium">Fréquence</th>
                      <th className="px-2 py-2 text-right font-medium">Montant saisi</th>
                      <th className="px-2 py-2 text-right font-medium">Éq. / mois</th>
                      <th className="px-2 py-2 text-right font-medium">Coût ({horizonLabel})</th>
                      <th className="py-2 pl-2 text-right font-medium">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--pg-border)]">
                    {config.charges.map((line) => {
                      const eqMonth = computeChargeMonthlyDa(line);
                      const horizonCost = computeChargeCostForHorizon(line, config.horizon);
                      return (
                        <tr
                          key={line.id}
                          className={line.active ? "" : "opacity-50"}
                        >
                          <td className="py-2.5 pr-3">
                            <p className="font-medium text-[var(--pg-text)]">{line.label}</p>
                            <p className="text-[11px] text-[var(--pg-text-muted)]">
                              {CHARGE_CATEGORY_LABELS[line.category]} · {siteLabel(line.siteId)}
                            </p>
                          </td>
                          <td className="px-2 py-2.5">
                            <select
                              aria-label={`Fréquence ${line.label}`}
                              value={line.frequency}
                              onChange={(e) =>
                                handleUpdateCharge(line.id, {
                                  frequency: e.target.value as ChargeFrequency,
                                })
                              }
                              className="min-h-[36px] rounded-md border border-[var(--pg-border)] bg-[var(--pg-bg-soft)] px-2 text-xs text-[var(--pg-text)]"
                            >
                              {FREQUENCIES.map((f) => (
                                <option key={f} value={f}>
                                  {FREQUENCY_LABELS[f]}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="px-2 py-2.5 text-right">
                            <input
                              type="number"
                              min="0"
                              step="100"
                              aria-label={`Montant ${line.label}`}
                              value={line.amountDa}
                              onChange={(e) =>
                                handleUpdateCharge(line.id, {
                                  amountDa: Math.max(0, Number(e.target.value) || 0),
                                })
                              }
                              className="min-h-[36px] w-28 rounded-md border border-[var(--pg-border)] bg-[var(--pg-bg-card)] px-2 text-right text-xs font-semibold tabular-nums text-[var(--pg-text)]"
                            />
                          </td>
                          <td className="px-2 py-2.5 text-right text-xs tabular-nums text-[var(--pg-text-muted)]">
                            {formatDa(eqMonth)}
                          </td>
                          <td className="px-2 py-2.5 text-right text-xs font-semibold tabular-nums text-[var(--pg-text)]">
                            {formatDa(horizonCost)}
                          </td>
                          <td className="py-2.5 pl-2 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleUpdateCharge(line.id, { active: !line.active })}
                                className="rounded-md border border-[var(--pg-border)] px-2 py-1 text-[11px] font-medium text-[var(--pg-text-muted)] hover:text-[var(--pg-text)]"
                              >
                                {line.active ? "Actif" : "En pause"}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteCharge(line.id)}
                                className="rounded-md border border-rose-200 px-2 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-50 dark:border-rose-900/50 dark:text-rose-300 dark:hover:bg-rose-950/30"
                              >
                                Suppr.
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Scanner OCR & archive des factures réelles (Sonelgaz, SEAAL/ADE, loyer) déplacés depuis Stocks */}
          {mode === "supabase" ? (
            <section className="space-y-4 rounded-xl border border-[var(--pg-border)] bg-[var(--pg-bg-card)] p-4 sm:p-5">
              <div>
                <h3 className="text-base font-semibold text-[var(--pg-text)]">
                  Factures enregistrées &amp; lecture OCR locale (Gaz, Électricité, Eau, Loyer)
                </h3>
                <p className="text-xs text-[var(--pg-text-muted)]">
                  Scannez ou saisissez vos factures Sonelgaz / SEAAL ici : elles ne sont plus dispersées dans Stocks.
                </p>
              </div>
              {chargesScannerSlot}
              {chargesHistorySlot}
            </section>
          ) : (
            <section className="space-y-4 rounded-xl border border-[var(--pg-border)] bg-[var(--pg-bg-card)] p-4 sm:p-5">
              <div>
                <h3 className="text-base font-semibold text-[var(--pg-text)]">
                  Journal des factures payées (Sonelgaz, eau, loyer)
                </h3>
                <p className="text-xs text-[var(--pg-text-muted)]">
                  Archivez vos quittances payées directement dans Calcul &amp; Prix.
                </p>
              </div>
              {onDemoAddExpense && (
                <form
                  onSubmit={handleAddDemoBill}
                  className="grid grid-cols-1 gap-2.5 rounded-xl border border-[var(--pg-border)] bg-[var(--pg-bg-soft)] p-3.5 sm:grid-cols-5"
                >
                  <select
                    value={demoBillCategory}
                    onChange={(e) => setDemoBillCategory(e.target.value as ExpenseBillCategory)}
                    className="min-h-[42px] rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg-card)] px-2.5 text-sm text-[var(--pg-text)]"
                  >
                    <option value="electricite">Électricité</option>
                    <option value="gaz">Gaz</option>
                    <option value="eau">Eau</option>
                    <option value="loyer">Loyer</option>
                    <option value="autre">Autre facture</option>
                  </select>
                  <input
                    type="text"
                    value={demoBillProvider}
                    onChange={(e) => setDemoBillProvider(e.target.value)}
                    placeholder="Fournisseur (Sonelgaz...)"
                    className="min-h-[42px] rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg-card)] px-3 text-sm text-[var(--pg-text)]"
                  />
                  <input
                    type="text"
                    value={demoBillPeriod}
                    onChange={(e) => setDemoBillPeriod(e.target.value)}
                    placeholder="Période (T1 2026...)"
                    className="min-h-[42px] rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg-card)] px-3 text-sm text-[var(--pg-text)]"
                  />
                  <input
                    type="number"
                    min="1"
                    step="100"
                    required
                    value={demoBillAmount}
                    onChange={(e) => setDemoBillAmount(e.target.value)}
                    placeholder="Montant DA"
                    className="min-h-[42px] rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg-card)] px-3 text-right text-sm font-semibold tabular-nums text-[var(--pg-text)]"
                  />
                  <button
                    type="submit"
                    className="min-h-[42px] rounded-lg bg-[var(--pg-accent)] px-3 text-xs font-semibold text-white"
                  >
                    Enregistrer la facture
                  </button>
                </form>
              )}
              {demoExpenses.length > 0 && (
                <div className="divide-y divide-[var(--pg-border)] rounded-lg border border-[var(--pg-border)]">
                  {demoExpenses.map((bill) => (
                    <div
                      key={bill.id}
                      className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-sm"
                    >
                      <div>
                        <p className="font-medium text-[var(--pg-text)]">
                          {bill.provider} · {bill.period}
                        </p>
                        <p className="text-xs text-[var(--pg-text-muted)]">
                          {bill.date} · {bill.category}
                        </p>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="font-semibold tabular-nums text-[var(--pg-text)]">
                          {formatDa(bill.amountDa)}
                        </span>
                        {onDemoDeleteExpense && (
                          <button
                            type="button"
                            onClick={() => onDemoDeleteExpense(bill.id)}
                            className="text-xs font-medium text-rose-700 hover:underline dark:text-rose-300"
                          >
                            Suppr.
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}
        </div>
      )}

      {/* ONGLET 3 : ÉQUIPE & SALAIRES FLEXIBLES (JOUR / MOIS / SAISONNIER) */}
      {activeTab === "equipe" && (
        <div className="space-y-5">
          <section className="space-y-4 rounded-xl border border-[var(--pg-border)] bg-[var(--pg-bg-card)] p-4 sm:p-5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div>
                <h3 className="text-base font-semibold text-[var(--pg-text)]">
                  Équipe &amp; rémunérations à la carte (vous choisissez par personne)
                </h3>
                <p className="text-xs text-[var(--pg-text-muted)]">
                  Payez certains employés à la journée, d’autres au mois fixe, et vos renforts Ramadan / Aïd / mariages au trimestre ou à l’année.
                </p>
              </div>
              <p className="text-sm font-bold tabular-nums text-[var(--pg-text)]">
                Total équipe ({horizonLabel}) : {formatDa(summary.totalPayrollPeriodDa)}
              </p>
            </div>

            {/* Sous-totaux par mode de rémunération */}
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <div className="rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg-soft)] px-3.5 py-2.5">
                <p className="text-[11px] text-[var(--pg-text-muted)]">
                  Journaliers ({workerCountByMode.daily})
                </p>
                <p className="text-base font-semibold tabular-nums text-[var(--pg-text)]">
                  {formatDa(summary.payrollByMode.daily)}
                </p>
              </div>
              <div className="rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg-soft)] px-3.5 py-2.5">
                <p className="text-[11px] text-[var(--pg-text-muted)]">
                  Salariés au mois ({workerCountByMode.monthly})
                </p>
                <p className="text-base font-semibold tabular-nums text-[var(--pg-text)]">
                  {formatDa(summary.payrollByMode.monthly)}
                </p>
              </div>
              <div className="rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg-soft)] px-3.5 py-2.5">
                <p className="text-[11px] text-[var(--pg-text-muted)]">
                  Saisonniers / Extras ({workerCountByMode.seasonal})
                </p>
                <p className="text-base font-semibold tabular-nums text-[var(--pg-text)]">
                  {formatDa(summary.payrollByMode.seasonal)}
                </p>
              </div>
            </div>

            {/* Formulaire d'ajout d'employé */}
            <form
              onSubmit={handleAddWorker}
              className="space-y-3 rounded-xl border border-[var(--pg-border)] bg-[var(--pg-bg-soft)] p-4"
            >
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                <label>
                  <span className="mb-1 block text-[11px] font-medium text-[var(--pg-text-muted)]">
                    Prénom / Poste
                  </span>
                  <input
                    type="text"
                    required
                    value={newWorkerName}
                    onChange={(e) => setNewWorkerName(e.target.value)}
                    placeholder="Ex: Karim (Chef)"
                    className="min-h-[42px] w-full rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg-card)] px-3 text-sm text-[var(--pg-text)] focus:border-[var(--pg-accent)] focus:outline-none"
                  />
                </label>

                <label>
                  <span className="mb-1 block text-[11px] font-medium text-[var(--pg-text-muted)]">
                    Rôle
                  </span>
                  <input
                    type="text"
                    list="pricing-worker-roles"
                    value={newWorkerRole}
                    onChange={(e) => setNewWorkerRole(e.target.value)}
                    className="min-h-[42px] w-full rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg-card)] px-3 text-sm text-[var(--pg-text)] focus:border-[var(--pg-accent)] focus:outline-none"
                  />
                  <datalist id="pricing-worker-roles">
                    {ROLE_PRESETS.map((r) => (
                      <option key={r} value={r} />
                    ))}
                  </datalist>
                </label>

                <label>
                  <span className="mb-1 block text-[11px] font-medium text-[var(--pg-text-muted)]">
                    Mode de paiement choisi
                  </span>
                  <select
                    value={newWorkerMode}
                    onChange={(e) => setNewWorkerMode(e.target.value as WorkerPayMode)}
                    className="min-h-[42px] w-full rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg-card)] px-2.5 text-sm font-medium text-[var(--pg-text)] focus:border-[var(--pg-accent)] focus:outline-none"
                  >
                    {PAY_MODES.map((m) => (
                      <option key={m} value={m}>
                        {PAY_MODE_LABELS[m]}
                      </option>
                    ))}
                  </select>
                </label>

                <label>
                  <span className="mb-1 block text-[11px] font-medium text-[var(--pg-text-muted)]">
                    Site
                  </span>
                  <select
                    value={newWorkerSite}
                    onChange={(e) => setNewWorkerSite(e.target.value)}
                    className="min-h-[42px] w-full rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg-card)] px-2.5 text-sm text-[var(--pg-text)]"
                  >
                    {sites.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {/* Champs dynamiques selon le mode choisi par le propriétaire */}
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-4">
                {newWorkerMode === "daily" && (
                  <>
                    <label>
                      <span className="mb-1 block text-[11px] font-medium text-[var(--pg-text-muted)]">
                        Tarif / jour (DA)
                      </span>
                      <input
                        type="number"
                        min="0"
                        step="100"
                        value={newWorkerDailyRate}
                        onChange={(e) => setNewWorkerDailyRate(e.target.value)}
                        className="min-h-[42px] w-full rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg-card)] px-3 text-right text-sm font-semibold tabular-nums text-[var(--pg-text)]"
                      />
                    </label>
                    <label>
                      <span className="mb-1 block text-[11px] font-medium text-[var(--pg-text-muted)]">
                        Jours travaillés / mois
                      </span>
                      <input
                        type="number"
                        min="1"
                        max="31"
                        value={newWorkerDaysMonth}
                        onChange={(e) => setNewWorkerDaysMonth(e.target.value)}
                        className="min-h-[42px] w-full rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg-card)] px-3 text-right text-sm font-semibold tabular-nums text-[var(--pg-text)]"
                      />
                    </label>
                  </>
                )}

                {newWorkerMode === "monthly" && (
                  <label className="sm:col-span-2">
                    <span className="mb-1 block text-[11px] font-medium text-[var(--pg-text-muted)]">
                      Salaire mensuel fixe (DA / mois)
                    </span>
                    <input
                      type="number"
                      min="0"
                      step="1000"
                      value={newWorkerMonthlySalary}
                      onChange={(e) => setNewWorkerMonthlySalary(e.target.value)}
                      className="min-h-[42px] w-full rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg-card)] px-3 text-right text-sm font-semibold tabular-nums text-[var(--pg-text)]"
                    />
                  </label>
                )}

                {newWorkerMode === "seasonal" && (
                  <>
                    <label>
                      <span className="mb-1 block text-[11px] font-medium text-[var(--pg-text-muted)]">
                        Forfait saison / extra (DA)
                      </span>
                      <input
                        type="number"
                        min="0"
                        step="1000"
                        value={newWorkerSeasonalAmount}
                        onChange={(e) => setNewWorkerSeasonalAmount(e.target.value)}
                        className="min-h-[42px] w-full rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg-card)] px-3 text-right text-sm font-semibold tabular-nums text-[var(--pg-text)]"
                      />
                    </label>
                    <label>
                      <span className="mb-1 block text-[11px] font-medium text-[var(--pg-text-muted)]">
                        Période du forfait
                      </span>
                      <select
                        value={newWorkerSeasonalPeriod}
                        onChange={(e) => setNewWorkerSeasonalPeriod(e.target.value as SeasonalPeriod)}
                        className="min-h-[42px] w-full rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg-card)] px-2.5 text-sm text-[var(--pg-text)]"
                      >
                        <option value="quarter">Par trimestre (3 mois)</option>
                        <option value="year">Par an (12 mois)</option>
                      </select>
                    </label>
                  </>
                )}

                <label>
                  <span className="mb-1 block text-[11px] font-medium text-[var(--pg-text-muted)]">
                    CNAS / charges (%)
                  </span>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="1"
                    value={newWorkerCnasPct}
                    onChange={(e) => setNewWorkerCnasPct(e.target.value)}
                    className="min-h-[42px] w-full rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg-card)] px-3 text-right text-sm font-semibold tabular-nums text-[var(--pg-text)]"
                  />
                </label>

                <div className="flex flex-col justify-end">
                  <button
                    type="submit"
                    className="min-h-[42px] w-full rounded-lg bg-[var(--pg-accent)] px-3 text-xs font-semibold text-white hover:opacity-95"
                  >
                    + Ajouter à l’équipe
                  </button>
                </div>
              </div>
            </form>

            {monthlyAdvances.totalAdvancesDa > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300/60 bg-amber-50/70 px-3.5 py-2.5 text-xs dark:border-amber-800/50 dark:bg-amber-950/20">
                <span className="text-amber-900 dark:text-amber-200">
                  <strong>Avances ouvriers prises au tiroir ({monthPrefix}) :</strong>{" "}
                  déduites automatiquement du reste à payer de chaque employé ci-dessous.
                </span>
                <strong className="tabular-nums text-amber-900 dark:text-amber-200">
                  −{formatDa(monthlyAdvances.totalAdvancesDa)}
                </strong>
              </div>
            )}

            {/* Liste de l'équipe */}
            {config.workers.length === 0 ? (
              <div className="rounded-lg border border-dashed border-[var(--pg-border)] p-6 text-center text-sm text-[var(--pg-text-muted)]">
                Aucun membre d’équipe saisi. Ajoutez votre chef pâtissier, vos vendeuses ou vos extras ci-dessus, ou chargez le modèle pâtisserie DZ.
              </div>
            ) : (
              <div className="space-y-2.5">
                {config.workers.map((w) => {
                  const monthlyDa = computeWorkerMonthlyDa(w);
                  const horizonDa = computeWorkerCostForHorizon(w, config.horizon);
                  const advanceDa =
                    (monthlyAdvances.byWorkerId[w.id] ?? 0) ||
                    (monthlyAdvances.byWorkerName[w.name.trim().toLowerCase()] ?? 0);
                  const netRemainingDa = Math.max(0, monthlyDa - advanceDa);
                  const attStat =
                    monthlyAttendance.byWorkerKey[normalizeWorkerKey(w.id)] ??
                    monthlyAttendance.byWorkerKey[normalizeWorkerKey(w.name)] ??
                    monthlyAttendance.byWorkerName[w.name.trim().toLowerCase()] ??
                    null;
                  const workedDays = attStat?.workedDays ?? 0;
                  const paySlipFr = buildWhatsAppPayrollSlipMessage({
                    shopName: siteLabel(w.siteId),
                    workerName: w.name,
                    monthLabel: monthPrefix,
                    workedDays: workedDays > 0 ? workedDays : w.payMode === "daily" ? w.daysPerMonth : null,
                    grossDa: monthlyDa,
                    advancesDa: advanceDa,
                    netToPayDa: netRemainingDa,
                    lang: "fr",
                  });
                  const paySlipAr = buildWhatsAppPayrollSlipMessage({
                    shopName: siteLabel(w.siteId),
                    workerName: w.name,
                    monthLabel: monthPrefix,
                    workedDays: workedDays > 0 ? workedDays : w.payMode === "daily" ? w.daysPerMonth : null,
                    grossDa: monthlyDa,
                    advancesDa: advanceDa,
                    netToPayDa: netRemainingDa,
                    lang: "ar",
                  });
                  return (
                    <div
                      key={w.id}
                      className={`rounded-xl border border-[var(--pg-border)] bg-[var(--pg-bg-card)] p-3.5 ${
                        w.active ? "" : "opacity-55"
                      }`}
                    >
                      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-[var(--pg-text)]">
                            {w.name}
                            <span className="font-normal text-[var(--pg-text-muted)]">
                              {" "}
                              · {w.roleLabel} · {siteLabel(w.siteId)}
                            </span>
                          </p>
                          <p className="mt-0.5 text-xs tabular-nums text-[var(--pg-text-muted)]">
                            Éq. mensuel : {formatDa(monthlyDa)} · Coût sur {horizonLabel} :{" "}
                            <strong className="text-[var(--pg-text)]">{formatDa(horizonDa)}</strong>
                            {w.socialChargesPct > 0 ? ` (CNAS +${w.socialChargesPct}% incl.)` : ""}
                            {workedDays > 0 && (
                              <span className="text-emerald-700 dark:text-emerald-300">
                                {" · "}Pointé ({monthPrefix}) : <strong>{workedDays} j</strong>
                              </span>
                            )}
                            {advanceDa > 0 && (
                              <span className="text-amber-700 dark:text-amber-300">
                                {" · "}Avances tiroir : −{formatDa(advanceDa)} ·{" "}
                                <strong>Reste net ce mois : {formatDa(netRemainingDa)}</strong>
                              </span>
                            )}
                          </p>
                          <div className="mt-2 flex flex-wrap items-center gap-2">
                            {w.payMode === "daily" && workedDays > 0 && workedDays !== w.daysPerMonth && (
                              <button
                                type="button"
                                onClick={() =>
                                  handleUpdateWorker(w.id, {
                                    daysPerMonth: Math.max(1, Math.min(31, Math.round(workedDays * 2) / 2)),
                                  })
                                }
                                className="min-h-[32px] rounded-md border border-emerald-300 bg-emerald-50 px-2.5 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200"
                              >
                                Appliquer {workedDays} j pointés
                              </button>
                            )}
                            <a
                              href={whatsappUrl("", paySlipFr)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex min-h-[32px] items-center rounded-md border border-[var(--pg-border)] bg-[var(--pg-bg-soft)] px-2.5 text-[11px] font-semibold text-[var(--pg-text)] hover:border-[var(--pg-accent)]"
                            >
                              Reçu paie WhatsApp (FR)
                            </a>
                            <a
                              href={whatsappUrl("", paySlipAr)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex min-h-[32px] items-center rounded-md border border-[var(--pg-border)] bg-[var(--pg-bg-soft)] px-2.5 text-[11px] font-semibold text-[var(--pg-text)] hover:border-[var(--pg-accent)]"
                              dir="rtl"
                            >
                              وصل الأجرة (عربي)
                            </a>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <select
                            aria-label={`Mode de paiement ${w.name}`}
                            value={w.payMode}
                            onChange={(e) =>
                              handleUpdateWorker(w.id, { payMode: e.target.value as WorkerPayMode })
                            }
                            className="min-h-[38px] rounded-md border border-[var(--pg-border)] bg-[var(--pg-bg-soft)] px-2 text-xs font-medium text-[var(--pg-text)]"
                          >
                            {PAY_MODES.map((m) => (
                              <option key={m} value={m}>
                                {PAY_MODE_LABELS[m]}
                              </option>
                            ))}
                          </select>

                          {w.payMode === "daily" && (
                            <>
                              <input
                                type="number"
                                min="0"
                                step="100"
                                aria-label={`Tarif journalier ${w.name}`}
                                value={w.dailyRateDa}
                                onChange={(e) =>
                                  handleUpdateWorker(w.id, {
                                    dailyRateDa: Math.max(0, Number(e.target.value) || 0),
                                  })
                                }
                                className="min-h-[38px] w-24 rounded-md border border-[var(--pg-border)] bg-[var(--pg-bg-card)] px-2 text-right text-xs font-semibold tabular-nums text-[var(--pg-text)]"
                              />
                              <span className="text-[11px] text-[var(--pg-text-muted)]">DA/j ×</span>
                              <input
                                type="number"
                                min="1"
                                max="31"
                                aria-label={`Jours par mois ${w.name}`}
                                value={w.daysPerMonth}
                                onChange={(e) =>
                                  handleUpdateWorker(w.id, {
                                    daysPerMonth: Math.max(
                                      1,
                                      Math.min(31, Number(e.target.value) || 26),
                                    ),
                                  })
                                }
                                className="min-h-[38px] w-14 rounded-md border border-[var(--pg-border)] bg-[var(--pg-bg-card)] px-2 text-right text-xs font-semibold tabular-nums text-[var(--pg-text)]"
                              />
                              <span className="text-[11px] text-[var(--pg-text-muted)]">j</span>
                            </>
                          )}

                          {w.payMode === "monthly" && (
                            <>
                              <input
                                type="number"
                                min="0"
                                step="1000"
                                aria-label={`Salaire mensuel ${w.name}`}
                                value={w.monthlySalaryDa}
                                onChange={(e) =>
                                  handleUpdateWorker(w.id, {
                                    monthlySalaryDa: Math.max(0, Number(e.target.value) || 0),
                                  })
                                }
                                className="min-h-[38px] w-28 rounded-md border border-[var(--pg-border)] bg-[var(--pg-bg-card)] px-2 text-right text-xs font-semibold tabular-nums text-[var(--pg-text)]"
                              />
                              <span className="text-[11px] text-[var(--pg-text-muted)]">DA/mois</span>
                            </>
                          )}

                          {w.payMode === "seasonal" && (
                            <>
                              <input
                                type="number"
                                min="0"
                                step="1000"
                                aria-label={`Forfait saisonnier ${w.name}`}
                                value={w.seasonalAmountDa}
                                onChange={(e) =>
                                  handleUpdateWorker(w.id, {
                                    seasonalAmountDa: Math.max(0, Number(e.target.value) || 0),
                                  })
                                }
                                className="min-h-[38px] w-28 rounded-md border border-[var(--pg-border)] bg-[var(--pg-bg-card)] px-2 text-right text-xs font-semibold tabular-nums text-[var(--pg-text)]"
                              />
                              <select
                                aria-label={`Période saisonnière ${w.name}`}
                                value={w.seasonalPeriod}
                                onChange={(e) =>
                                  handleUpdateWorker(w.id, {
                                    seasonalPeriod: e.target.value as SeasonalPeriod,
                                  })
                                }
                                className="min-h-[38px] rounded-md border border-[var(--pg-border)] bg-[var(--pg-bg-soft)] px-2 text-xs text-[var(--pg-text)]"
                              >
                                <option value="quarter">/ trimestre</option>
                                <option value="year">/ an</option>
                              </select>
                            </>
                          )}

                          <button
                            type="button"
                            onClick={() => handleUpdateWorker(w.id, { active: !w.active })}
                            className="min-h-[38px] rounded-md border border-[var(--pg-border)] px-2.5 text-[11px] font-medium text-[var(--pg-text-muted)] hover:text-[var(--pg-text)]"
                          >
                            {w.active ? "Actif" : "En pause"}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteWorker(w.id)}
                            className="min-h-[38px] rounded-md border border-rose-200 px-2.5 text-[11px] font-medium text-rose-700 hover:bg-rose-50 dark:border-rose-900/50 dark:text-rose-300"
                          >
                            Suppr.
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}

      {/* ONGLET 4 : MATIÈRES PREMIÈRES & ALERTES HAUSSES */}
      {activeTab === "matieres" && (
        <div className="space-y-5">
          {priceHikes.length > 0 && (
            <section className="rounded-xl border border-amber-300/60 bg-amber-50/70 p-4 dark:border-amber-800/50 dark:bg-amber-950/20">
              <h3 className="text-sm font-semibold text-amber-900 dark:text-amber-200">
                Alertes hausse matières (+10 % ou plus)
              </h3>
              <p className="mt-0.5 text-xs text-amber-800/80 dark:text-amber-300/80">
                Ces matières premières ont augmenté récemment : vérifiez vos prix de vente dans l’onglet « Tarifs &amp; Calcul Prix ».
              </p>
              <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {priceHikes.map((h) => (
                  <div
                    key={h.articleId}
                    className="rounded-lg border border-amber-300/50 bg-[var(--pg-bg-card)] px-3 py-2 text-xs"
                  >
                    <p className="font-semibold text-[var(--pg-text)]">{h.articleNom}</p>
                    <p className="mt-0.5 tabular-nums text-[var(--pg-text-muted)]">
                      {formatDa(h.oldPu)} → <strong className="text-[var(--pg-text)]">{formatDa(h.newPu)}</strong> /{h.unite}
                      <span className="font-semibold text-rose-700 dark:text-rose-300">
                        {" "}
                        · +{Math.round(h.pct)}%
                      </span>
                    </p>
                  </div>
                ))}
              </div>
            </section>
          )}

          <section className="space-y-3 rounded-xl border border-[var(--pg-border)] bg-[var(--pg-bg-card)] p-4 sm:p-5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h3 className="text-base font-semibold text-[var(--pg-text)]">
                  Prix d’achat des matières premières ({materials.length})
                </h3>
                <p className="text-xs text-[var(--pg-text-muted)]">
                  Saisissez ou ajustez ici le prix d’achat unitaire de chaque ingrédient (farine, beurre, chocolat, amandes…). Stocks et Achats restent sans prix pour l’équipe.
                </p>
              </div>
              <input
                type="search"
                value={materialQuery}
                onChange={(e) => setMaterialQuery(e.target.value)}
                placeholder="Rechercher une matière..."
                className="min-h-[42px] w-full rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg-soft)] px-3 text-sm text-[var(--pg-text)] sm:w-64 focus:border-[var(--pg-accent)] focus:outline-none"
              />
            </div>

            {filteredMaterials.length === 0 ? (
              <div className="rounded-lg border border-dashed border-[var(--pg-border)] p-6 text-center text-sm text-[var(--pg-text-muted)]">
                Aucune matière première trouvée.
              </div>
            ) : (
              <div className="space-y-2.5">
                {filteredMaterials.map((mat) => (
                  <MaterialCostRow
                    key={mat.id}
                    mode={mode}
                    material={mat}
                    onDemoSave={onDemoUpdateMaterialPrice}
                  />
                ))}
              </div>
            )}
          </section>

          {ingredientImpactSlot && (
            <section className="rounded-xl border border-[var(--pg-border)] bg-[var(--pg-bg-card)] p-4 sm:p-5">
              <div className="mb-3">
                <h3 className="text-base font-semibold text-[var(--pg-text)]">
                  Impact d’une hausse matière sur toutes vos recettes
                </h3>
                <p className="text-xs text-[var(--pg-text-muted)]">
                  Simulez une hausse de prix fournisseur (ex. beurre ou chocolat) avant de réviser vos tarifs comptoir.
                </p>
              </div>
              {ingredientImpactSlot}
            </section>
          )}
        </div>
      )}
    </div>
  );
}
