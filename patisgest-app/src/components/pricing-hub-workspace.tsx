"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { logIgnoredError } from "@/lib/safe-error";
import {
  HORIZON_LABELS,
  PRICING_HUB_STORAGE_PREFIX,
  computePricingHubSummary,
  createAlgerianBakeryPresetConfig,
  createDefaultPricingHubConfig,
  horizonMonths,
  parsePricingHubConfig,
  sanitizePricingHubConfig,
  type PricingHubConfig,
  type PricingHorizon,
} from "@/lib/pricing-hub-engine";
import {
  computeMonthlyAttendanceSummary,
  computeWorkerAdvancesForMonth,
  loadDrawerCashOuts,
  loadExpressAttendance,
  mergeDrawerCashOuts,
  mergeExpressAttendance,
  sanitizeDrawerCashOuts,
  saveDrawerCashOuts,
  saveExpressAttendance,
} from "@/lib/dz-terrain-engine";
import {
  loadDzTerrainCloudAction,
  savePricingHubConfigCloudAction,
} from "@/lib/actions-dz-terrain";
import { jourLocal } from "@/lib/workspace-data";
import { PricingTarifsTab } from "./pricing/pricing-tarifs-tab";
import { PricingChargesTab } from "./pricing/pricing-charges-tab";
import { PricingEquipeTab } from "./pricing/pricing-equipe-tab";
import { PricingMatieresTab } from "./pricing/pricing-matieres-tab";
import {
  HORIZONS,
  TABS,
  formatDa,
  readDrawerCashOutsRaw,
  readExpressAttendanceRaw,
  subscribeDrawerAdvances,
  subscribeExpressAttendance,
  writeSyncedDashboardFinance,
  type HubTab,
  type PricingHubProps,
} from "./pricing/pricing-helpers";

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
}: PricingHubProps) {
  const isDemo = mode === "demo";
  const isolatedScopeKey = isDemo ? "demo" : `${scopeKey}:proprietaire`;
  const defaultSiteId = sites[0]?.id ?? "Labo";
  const [config, setConfig] = useState<PricingHubConfig>(() =>
    createDefaultPricingHubConfig(sites, isDemo),
  );
  const [hydrated, setHydrated] = useState(false);
  const [cloudAdvances, setCloudAdvances] = useState<ReturnType<typeof computeWorkerAdvancesForMonth> | null>(null);
  const [cloudAttendance, setCloudAttendance] = useState<ReturnType<typeof computeMonthlyAttendanceSummary> | null>(null);
  const [activeTab, setActiveTab] = useState<HubTab>("tarifs");
  useEffect(() => {
    const syncHash = () => {
      const hash = window.location.hash.slice(1);
      if (hash === "equipe") { setActiveTab("equipe"); window.requestAnimationFrame(() => document.getElementById("equipe")?.scrollIntoView({ block: "start" })); }
      else if (TABS.some(tab => tab.id === hash)) setActiveTab(hash as HubTab);
    };
    syncHash(); window.addEventListener("hashchange", syncHash);
    return () => window.removeEventListener("hashchange", syncHash);
  }, []);

  const rawDrawerCashOuts = useSyncExternalStore(
    subscribeDrawerAdvances,
    () => isDemo ? readDrawerCashOutsRaw(scopeKey) : "[]",
    () => "[]",
  );

  const rawExpressAttendance = useSyncExternalStore(
    subscribeExpressAttendance,
    () => isDemo ? readExpressAttendanceRaw(scopeKey) : "[]",
    () => "[]",
  );

  const monthPrefix = jourLocal().slice(0, 7);
  const monthlyAdvances = useMemo(() => {
    if (!isDemo) return cloudAdvances ?? { byWorkerId: {}, byWorkerName: {}, totalAdvancesDa: 0 };
    try {
      const parsed = sanitizeDrawerCashOuts(JSON.parse(rawDrawerCashOuts));
      return computeWorkerAdvancesForMonth(parsed, monthPrefix);
    } catch {
      return { byWorkerId: {}, byWorkerName: {}, totalAdvancesDa: 0 };
    }
  }, [rawDrawerCashOuts, monthPrefix, isDemo, cloudAdvances]);

  const monthlyAttendance = useMemo(() => {
    if (!isDemo) return cloudAttendance ?? computeMonthlyAttendanceSummary([], monthPrefix, jourLocal());
    try {
      const parsed = JSON.parse(rawExpressAttendance);
      return computeMonthlyAttendanceSummary(Array.isArray(parsed) ? parsed : [], monthPrefix, jourLocal());
    } catch {
      return computeMonthlyAttendanceSummary([], monthPrefix, jourLocal());
    }
  }, [rawExpressAttendance, monthPrefix, isDemo, cloudAttendance]);

  // Chargement localStorage + hydratation cloud Supabase (propriétaire uniquement).
  const loadedScopeRef = useRef<string | null>(null);
  const skipNextCloudSaveRef = useRef(false);
  useEffect(() => {
    if (loadedScopeRef.current === isolatedScopeKey) return;
    loadedScopeRef.current = isolatedScopeKey;
    let active = true;
    const timer = window.setTimeout(() => {
      if (isDemo) {
        try {
          const raw = window.localStorage.getItem(`${PRICING_HUB_STORAGE_PREFIX}${scopeKey}`);
          const parsed = parsePricingHubConfig(raw, sites, true);
          if (active) setConfig(parsed);
        } catch { if (active) setConfig(createDefaultPricingHubConfig(sites, true)); }
      } else {
        try { window.localStorage.removeItem(`${PRICING_HUB_STORAGE_PREFIX}${scopeKey}`); } catch (error) { logIgnoredError("pricing-hub:cleanup", error); }
        if (active) setConfig(createDefaultPricingHubConfig(sites, false));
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
          if (isDemo && snap.drawerCashOuts.length > 0) {
            const merged = mergeDrawerCashOuts(loadDrawerCashOuts(scopeKey), snap.drawerCashOuts);
            saveDrawerCashOuts(scopeKey, merged);
          }
          if (isDemo && snap.attendance.length > 0) {
            const mergedAtt = mergeExpressAttendance(loadExpressAttendance(scopeKey), snap.attendance);
            saveExpressAttendance(scopeKey, mergedAtt);
          }
          if (!isDemo) {
            setCloudAdvances(computeWorkerAdvancesForMonth(snap.drawerCashOuts, monthPrefix));
            setCloudAttendance(computeMonthlyAttendanceSummary(snap.attendance, monthPrefix, jourLocal()));
          }
        });
      }
    }, 0);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [isolatedScopeKey, scopeKey, sites, isDemo, monthPrefix]);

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
    if (isDemo) { writeSyncedDashboardFinance(scopeKey, config, sites, true, summary); return; }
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
              onClick={() => { setActiveTab(tab.id); window.history.replaceState(null, "", `#${tab.id}`); }}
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
        <PricingTarifsTab
          mode={mode}
          products={products}
          summary={summary}
          fefoCostSheetSlot={fefoCostSheetSlot}
          onDemoUpdateSellingPrice={onDemoUpdateSellingPrice}
        />
      )}

      {/* ONGLET 2 : CHARGES & FACTURES (1M / 3M / 1A) */}
      {activeTab === "charges" && (
        <PricingChargesTab
          mode={mode}
          sites={sites}
          config={config}
          updateConfig={updateConfig}
          horizonLabel={horizonLabel}
          summary={summary}
          defaultSiteId={defaultSiteId}
          siteLabel={siteLabel}
          chargesScannerSlot={chargesScannerSlot}
          chargesHistorySlot={chargesHistorySlot}
          demoExpenses={demoExpenses}
          onDemoAddExpense={onDemoAddExpense}
          onDemoDeleteExpense={onDemoDeleteExpense}
        />
      )}

      {/* ONGLET 3 : ÉQUIPE & SALAIRES FLEXIBLES (JOUR / MOIS / SAISONNIER) */}
      {activeTab === "equipe" && (
        <div id="equipe"><PricingEquipeTab
          sites={sites}
          config={config}
          updateConfig={updateConfig}
          horizonLabel={horizonLabel}
          summary={summary}
          workerCountByMode={workerCountByMode}
          defaultSiteId={defaultSiteId}
          siteLabel={siteLabel}
          monthPrefix={monthPrefix}
          monthlyAdvances={monthlyAdvances}
          monthlyAttendance={monthlyAttendance}
        /></div>
      )}

      {/* ONGLET 4 : MATIÈRES PREMIÈRES & ALERTES HAUSSES */}
      {activeTab === "matieres" && (
        <PricingMatieresTab
          mode={mode}
          materials={materials}
          priceHikes={priceHikes}
          ingredientImpactSlot={ingredientImpactSlot}
          onDemoUpdateMaterialPrice={onDemoUpdateMaterialPrice}
        />
      )}
    </div>
  );
}
