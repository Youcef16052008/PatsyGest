"use client";

import { logIgnoredError } from "../lib/safe-error.ts";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import {
  buildProAdvisorReport,
  type EngineCategory,
  type EngineSeverity,
  type ProAdvisorReport,
} from "@/lib/advisor-engine";
import {
  DEFAULT_OVERHEAD_CONFIG,
  OVERHEAD_STORAGE_KEY_PREFIX,
  sanitizeOverheadConfig,
  type ShopOverheadConfig,
} from "@/lib/shop-advisor";
import type { DashboardSale } from "@/lib/dashboard-insights";
import type { DailyProductionSummary } from "@/lib/daily-production";
import { dinars, type StockArticle, type StockLot, type VentesJour } from "@/lib/workspace-data";
import { navigateDashboardTab } from "./dashboard-shell-tabs";

const da = (n: number) => dinars(Math.round(n), false);

const CATEGORY_TABS: { id: "tous" | EngineCategory; label: string }[] = [
  { id: "tous", label: "Tous" },
  { id: "marges", label: "Marges & Prix" },
  { id: "ventes", label: "Ventes" },
  { id: "production", label: "Production" },
  { id: "stock", label: "Stock" },
  { id: "tresorerie", label: "Trésorerie" },
];

function severityMeta(sev: EngineSeverity): { label: string; color: string; bg: string } {
  switch (sev) {
    case "critique":
      return { label: "Priorité haute", color: "#dc2626", bg: "rgba(220, 38, 38, 0.1)" };
    case "urgent":
      return { label: "Action conseillée", color: "#d97706", bg: "rgba(217, 119, 6, 0.1)" };
    case "conseil":
      return { label: "Optimisation", color: "#2563eb", bg: "rgba(37, 99, 235, 0.1)" };
    case "opportunite":
      return { label: "Opportunité", color: "#7c3aed", bg: "rgba(124, 58, 237, 0.1)" };
    case "bravo":
      return { label: "Point fort", color: "#16a34a", bg: "rgba(22, 163, 74, 0.1)" };
  }
}

function scoreColor(score: number): string {
  if (score >= 78) return "#16a34a";
  if (score >= 55) return "#d97706";
  return "#dc2626";
}

export function AdvisorEnginePanel({
  scopeKey,
  today,
  series,
  sales,
  articles,
  lots,
  shopIds,
  unitCostsByArticleId,
  openCreditsDa,
  cakeDepositsDa = 0,
  cakeBalanceDa = 0,
  pendingPriceAlertsCount,
  estimatedMarginPct,
  dailyProduction,
  recipeCount,
  onReportComputed,
  compact = false,
}: {
  compact?: boolean;
  scopeKey: string;
  today: string;
  series: VentesJour[] | null;
  sales: DashboardSale[] | null;
  articles: (StockArticle & { prixTTC?: number; origine?: "recette" | "revente" })[] | null;
  lots: StockLot[] | null;
  shopIds: string[] | null;
  unitCostsByArticleId: Record<string, number | null>;
  openCreditsDa: number;
  cakeDepositsDa?: number;
  cakeBalanceDa?: number;
  pendingPriceAlertsCount: number;
  estimatedMarginPct?: number | null;
  dailyProduction?: DailyProductionSummary | null;
  recipeCount?: number;
  onReportComputed?: (report: ProAdvisorReport) => void;
}) {
  const storageKey = `${OVERHEAD_STORAGE_KEY_PREFIX}${scopeKey}`;
  const subscribeOverhead = useCallback((onStoreChange: () => void) => {
    const handler = () => onStoreChange();
    window.addEventListener("storage", handler);
    window.addEventListener("patisgest-overhead-updated", handler);
    return () => {
      window.removeEventListener("storage", handler);
      window.removeEventListener("patisgest-overhead-updated", handler);
    };
  }, []);
  const getClientSnapshot = useCallback(() => {
    try {
      return window.localStorage.getItem(storageKey);
    } catch {
      return null;
    }
  }, [storageKey]);
  const rawStoredConfig = useSyncExternalStore(
    subscribeOverhead,
    getClientSnapshot,
    () => null,
  );
  const config = useMemo<ShopOverheadConfig>(() => {
    if (!rawStoredConfig) return DEFAULT_OVERHEAD_CONFIG;
    try {
      return sanitizeOverheadConfig(JSON.parse(rawStoredConfig));
    } catch {
      return DEFAULT_OVERHEAD_CONFIG;
    }
  }, [rawStoredConfig]);

  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<ShopOverheadConfig>(DEFAULT_OVERHEAD_CONFIG);
  const [activeCat, setActiveCat] = useState<"tous" | EngineCategory>("tous");

  const report = useMemo(
    () =>
      buildProAdvisorReport({
        today,
        config,
        series,
        sales,
        articles,
        lots,
        shopIds,
        unitCostsByArticleId,
        openCreditsDa,
        cakeDepositsDa,
        cakeBalanceDa,
        pendingPriceAlertsCount,
        estimatedMarginPct,
        dailyProduction,
        recipeCount,
      }),
    [
      today,
      config,
      series,
      sales,
      articles,
      lots,
      shopIds,
      unitCostsByArticleId,
      openCreditsDa,
      cakeDepositsDa,
      cakeBalanceDa,
      pendingPriceAlertsCount,
      estimatedMarginPct,
      dailyProduction,
      recipeCount,
    ],
  );

  useEffect(() => {
    onReportComputed?.(report);
  }, [report, onReportComputed]);

  const filteredAdvices =
    activeCat === "tous"
      ? report.advices
      : report.advices.filter((a) => a.category === activeCat);

  const saveConfig = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = sanitizeOverheadConfig(draft);
    setDraft(clean);
    setEditing(false);
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(clean));
      window.dispatchEvent(new Event("patisgest-overhead-updated"));
    } catch (ignoredErr) {
      /* ignore */
      logIgnoredError("advisor-engine-panel", ignoredErr);
    }
  };

  // Jauge SVG circulaire du score santé (0..100)
  const gaugeRadius = 42;
  const gaugeCirc = 2 * Math.PI * gaugeRadius;
  const gaugeOffset = gaugeCirc * (1 - report.score / 100);
  const mainColor = scoreColor(report.score);

  if (compact) return (
    <section aria-label="Diagnostic exécutif" className="rounded-2xl border border-[var(--pg-border)] bg-[var(--pg-surface)] p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3.5 min-w-0">
          <div className="flex h-12 w-12 shrink-0 flex-col items-center justify-center rounded-xl border border-[var(--pg-border)] bg-[var(--pg-subtle)]">
            <strong className="text-lg font-extrabold leading-none tabular-nums" style={{ color: mainColor }}>
              {report.score}
            </strong>
            <span className="text-[10px] font-semibold text-[var(--pg-muted)]">/100</span>
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-[var(--pg-ink)]">Diagnostic Pro · {report.headline}</h2>
            <p className="mt-0.5 text-xs tabular-nums text-[var(--pg-muted)]">
              Point mort : <strong className="text-[var(--pg-ink)]">{da(report.health.dailyBreakEvenDa)} / jour</strong>
              {report.potentialMonthlyGainDa > 0 ? (
                <> · Gain potentiel : <strong className="text-[#16a34a]">+{da(report.potentialMonthlyGainDa)} / mois</strong></>
              ) : null}
            </p>
          </div>
        </div>
        <a
          href="#moteur-conseils"
          onClick={(e) => {
            e.preventDefault();
            navigateDashboardTab({ tab: "conseils", focusElementId: "moteur-conseils" });
          }}
          className="pg-button pg-button-secondary !min-h-[38px] !py-1.5 text-xs shrink-0"
        >
          Ouvrir l’analyse complète →
        </a>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-5">
        {report.pillars.map((p) => (
          <a
            key={p.id}
            href="#moteur-conseils"
            onClick={(e) => {
              e.preventDefault();
              navigateDashboardTab({ tab: "conseils", focusElementId: "moteur-conseils" });
            }}
            className="min-w-0 rounded-lg border border-transparent px-1.5 py-1 transition-colors hover:border-[var(--pg-border)] hover:bg-[var(--pg-subtle)]"
          >
            <span className="flex items-center justify-between gap-1 text-[11px]">
              <span className="truncate font-medium text-[var(--pg-muted)]">{p.label}</span>
              <b className="tabular-nums text-[var(--pg-ink)]">{p.score}%</b>
            </span>
            <span className="mt-1.5 block h-1.5 overflow-hidden rounded-full bg-[var(--pg-border)]/60">
              <span className="block h-full rounded-full" style={{ width: `${p.score}%`, background: scoreColor(p.score) }} />
            </span>
          </a>
        ))}
      </div>
    </section>
  );

  return (
    <section
      id="moteur-conseils"
      className="rounded-2xl border border-[var(--pg-border)] bg-[var(--pg-surface)] p-5 md:p-6"
      aria-label="Moteur de conseils et diagnostic professionnel"
    >
      {/* En-tête : Jauge + Diagnostic principal + Actions */}
      <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-center gap-4">
          <div className="relative flex h-[104px] w-[104px] shrink-0 items-center justify-center">
            <svg
              viewBox="0 0 100 100"
              className="h-full w-full -rotate-90"
              role="img"
              aria-label={`Indice de santé boutique ${report.score} sur 100`}
            >
              <circle
                cx="50"
                cy="50"
                r={gaugeRadius}
                fill="none"
                stroke="var(--pg-border)"
                strokeWidth="9"
                opacity={0.4}
              />
              <circle
                cx="50"
                cy="50"
                r={gaugeRadius}
                fill="none"
                stroke={mainColor}
                strokeWidth="9"
                strokeDasharray={gaugeCirc}
                strokeDashoffset={gaugeOffset}
                strokeLinecap="round"
                className="transition-all duration-500"
              />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center">
              <span className="text-2xl font-extrabold tabular-nums leading-none text-[var(--pg-ink)]">
                {report.score}
              </span>
              <span className="mt-0.5 text-[10px] font-medium uppercase tracking-wider text-[var(--pg-muted)]">
                / 100
              </span>
            </div>
          </div>

          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
              <span className="uppercase tracking-wider text-[var(--pg-muted)]">
                Moteur de Conseils Pro
              </span>
              <span className="text-[var(--pg-border)]">·</span>
              <span style={{ color: mainColor }}>{report.statusLabel}</span>
            </div>
            <h2 className="text-lg font-bold leading-snug text-[var(--pg-ink)] md:text-xl">
              {report.headline}
            </h2>
            <p className="text-xs text-[var(--pg-muted)]">
              Analyse automatique de vos marges recettes, ventes 7j/30j, point mort, production du jour et stocks.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 lg:shrink-0">
          {report.potentialMonthlyGainDa > 0 && (
            <div className="rounded-xl border border-[var(--pg-border)] bg-[var(--pg-bg)]/60 px-3.5 py-2 text-right">
              <span className="block text-[11px] font-medium text-[var(--pg-muted)]">
                Gain mensuel estimé
              </span>
              <span className="text-base font-extrabold tabular-nums text-[#16a34a]">
                +{da(report.potentialMonthlyGainDa)}
              </span>
            </div>
          )}
          <button
            type="button"
            onClick={() => {
              if (!editing) setDraft(config);
              setEditing((v) => !v);
            }}
            className="rounded-xl border border-[var(--pg-border)] bg-[var(--pg-bg)] px-3.5 py-2.5 text-xs font-semibold text-[var(--pg-ink)] transition-colors hover:border-[var(--pg-accent)]"
          >
            {editing ? "Fermer charges" : "Régler mes charges"}
          </button>
        </div>
      </div>

      {/* Formulaire inline de réglage des charges fixes pour le point mort */}
      {editing && (
        <form
          onSubmit={saveConfig}
          className="mt-5 grid gap-3 rounded-xl border border-[var(--pg-border)] bg-[var(--pg-bg)]/70 p-4 sm:grid-cols-2 lg:grid-cols-5"
        >
          <label className="flex flex-col gap-1 text-xs font-medium text-[var(--pg-muted)]">
            Loyer mensuel (DA)
            <input
              type="number"
              min={0}
              step={1000}
              value={draft.monthlyRentDa}
              onChange={(e) => setDraft((d) => ({ ...d, monthlyRentDa: Number(e.target.value) || 0 }))}
              className="rounded-lg border border-[var(--pg-border)] bg-[var(--pg-surface)] px-2.5 py-1.5 text-sm font-semibold tabular-nums text-[var(--pg-ink)]"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs font-medium text-[var(--pg-muted)]">
            Salaires / mois (DA)
            <input
              type="number"
              min={0}
              step={1000}
              value={draft.monthlyPayrollDa}
              onChange={(e) => setDraft((d) => ({ ...d, monthlyPayrollDa: Number(e.target.value) || 0 }))}
              className="rounded-lg border border-[var(--pg-border)] bg-[var(--pg-surface)] px-2.5 py-1.5 text-sm font-semibold tabular-nums text-[var(--pg-ink)]"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs font-medium text-[var(--pg-muted)]">
            Électricité / Gaz / Divers (DA)
            <input
              type="number"
              min={0}
              step={500}
              value={draft.monthlyUtilitiesDa}
              onChange={(e) => setDraft((d) => ({ ...d, monthlyUtilitiesDa: Number(e.target.value) || 0 }))}
              className="rounded-lg border border-[var(--pg-border)] bg-[var(--pg-surface)] px-2.5 py-1.5 text-sm font-semibold tabular-nums text-[var(--pg-ink)]"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs font-medium text-[var(--pg-muted)]">
            Coût matières cible (%)
            <input
              type="number"
              min={20}
              max={60}
              step={1}
              value={draft.targetFoodCostPct}
              onChange={(e) => setDraft((d) => ({ ...d, targetFoodCostPct: Number(e.target.value) || 35 }))}
              className="rounded-lg border border-[var(--pg-border)] bg-[var(--pg-surface)] px-2.5 py-1.5 text-sm font-semibold tabular-nums text-[var(--pg-ink)]"
            />
          </label>
          <div className="flex items-end">
            <button
              type="submit"
              className="w-full rounded-lg bg-[var(--pg-accent)] px-3.5 py-2 text-xs font-semibold text-white"
            >
              Enregistrer & recalculer
            </button>
          </div>
        </form>
      )}

      {/* 5 Piliers transparents avec barres de score colorées */}
      <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {report.pillars.map((pillar) => {
          const col = scoreColor(pillar.score);
          return (
            <button
              key={pillar.id}
              type="button"
              onClick={() => setActiveCat((prev) => (prev === pillar.id ? "tous" : pillar.id))}
              className={`rounded-xl border p-3 text-left transition-colors ${
                activeCat === pillar.id
                  ? "border-[var(--pg-accent)] bg-[var(--pg-bg)]"
                  : "border-[var(--pg-border)]/80 bg-[var(--pg-bg)]/45 hover:border-[var(--pg-accent)]/60"
              }`}
            >
              <div className="flex items-baseline justify-between gap-2">
                <span className="truncate text-xs font-semibold text-[var(--pg-ink)]">
                  {pillar.label}
                </span>
                <span className="text-xs font-extrabold tabular-nums" style={{ color: col }}>
                  {pillar.score}%
                </span>
              </div>
              <div className="my-2 h-1.5 w-full overflow-hidden rounded-full bg-[var(--pg-border)]/50">
                <div
                  className="h-full rounded-full transition-all duration-300"
                  style={{ width: `${pillar.score}%`, backgroundColor: col }}
                />
              </div>
              <p className="truncate text-[11px] text-[var(--pg-muted)]">{pillar.summary}</p>
            </button>
          );
        })}
      </div>

      {/* Barre de progression Point Mort du jour */}
      {report.health.dailyBreakEvenDa > 0 && (
        <div className="mt-4 rounded-xl border border-[var(--pg-border)]/80 bg-[var(--pg-bg)]/45 px-4 py-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
            <span className="font-semibold text-[var(--pg-ink)]">
              Point mort du jour :{" "}
              <span className="tabular-nums">{da(report.health.todayRevenueDa)}</span> /{" "}
              <span className="tabular-nums">{da(report.health.dailyBreakEvenDa)}</span>
            </span>
            <span className="tabular-nums text-[var(--pg-muted)]">
              {report.health.remainingToBreakEvenTodayDa > 0
                ? `Reste ${da(report.health.remainingToBreakEvenTodayDa)} pour couvrir ${da(report.health.dailyFixedCostsDa)} de charges/j`
                : `Seuil dépassé · +${da(Math.max(0, report.health.todayNetResultDa))} net estimé`}
            </span>
          </div>
          <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[var(--pg-border)]/50">
            <div
              className="h-full rounded-full transition-all duration-500"
              style={{
                width: `${Math.min(100, report.health.todayProgressPct)}%`,
                backgroundColor:
                  report.health.todayProgressPct >= 100
                    ? "#16a34a"
                    : report.health.todayProgressPct >= 60
                      ? "#2563eb"
                      : "#d97706",
              }}
            />
          </div>
        </div>
      )}

      {/* Filtres catégories */}
      <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--pg-border)]/70 pb-3">
        <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Filtrer les conseils">
          {CATEGORY_TABS.map((tab) => {
            const count =
              tab.id === "tous"
                ? report.advices.length
                : report.advices.filter((a) => a.category === tab.id).length;
            const active = activeCat === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveCat(tab.id)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                  active
                    ? "bg-[var(--pg-accent)] text-white"
                    : "text-[var(--pg-muted)] hover:bg-[var(--pg-bg)] hover:text-[var(--pg-ink)]"
                }`}
              >
                {tab.label} ({count})
              </button>
            );
          })}
        </div>
        <span className="text-[11px] text-[var(--pg-muted)]">
          {filteredAdvices.length} recommandation{filteredAdvices.length > 1 ? "s" : ""} active
          {filteredAdvices.length > 1 ? "s" : ""}
        </span>
      </div>

      {/* Cartes de conseils actionnables */}
      <div className="mt-4 grid gap-3 md:grid-cols-2">
        {filteredAdvices.length === 0 ? (
          <p className="col-span-full py-4 text-center text-sm text-[var(--pg-muted)]">
            Aucune alerte dans cette catégorie — tous vos indicateurs sont bons.
          </p>
        ) : (
          filteredAdvices.slice(0, 6).map((advice) => {
            const meta = severityMeta(advice.severity);
            return (
              <article
                key={advice.id}
                className="flex flex-col justify-between gap-3 rounded-xl border border-[var(--pg-border)] bg-[var(--pg-bg)]/45 p-4"
              >
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="inline-flex items-center gap-1.5 font-semibold" style={{ color: meta.color }}>
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: meta.color }}
                      />
                      {meta.label}
                    </span>
                    <span
                      className="rounded-md px-2 py-0.5 font-bold tabular-nums"
                      style={{ color: meta.color, backgroundColor: meta.bg }}
                    >
                      {advice.metricBadge}
                    </span>
                  </div>

                  <h3 className="text-sm font-bold leading-snug text-[var(--pg-ink)]">
                    {advice.title}
                  </h3>
                  <p className="text-xs leading-relaxed text-[var(--pg-muted)]">
                    {advice.diagnosis}
                  </p>
                  <p className="text-xs leading-relaxed text-[var(--pg-ink)]">
                    <strong className="font-semibold">Conseil :</strong> {advice.recommendation}
                  </p>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--pg-border)]/60 pt-2.5 text-xs">
                  {advice.estimatedMonthlyGainDa != null && advice.estimatedMonthlyGainDa > 0 ? (
                    <span className="font-semibold tabular-nums text-[#16a34a]">
                      Impact estimé : +{da(advice.estimatedMonthlyGainDa)}/mois
                    </span>
                  ) : (
                    <span className="text-[var(--pg-muted)]">Diagnostic temps réel</span>
                  )}
                  <Link
                    href={advice.actionHref}
                    className="font-semibold text-[var(--pg-accent)] hover:underline"
                  >
                    {advice.actionLabel} →
                  </Link>
                </div>
              </article>
            );
          })
        )}
      </div>
    </section>
  );
}
