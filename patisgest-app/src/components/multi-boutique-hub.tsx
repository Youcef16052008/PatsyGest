"use client";

import { logIgnoredError } from "../lib/safe-error.ts";
import Link from "next/link";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import {
  buildComparisonCsv,
  buildMultiBoutiqueAnalytics,
  type BoutiqueSnapshot,
  type MultiShopCake,
  type MultiShopClosing,
  type MultiShopSale,
  type MultiShopTransfer,
  type PeriodDays,
  type ScopeMode,
} from "@/lib/multi-boutique-analytics";
import {
  dinars as rawDinars,
  quantite,
  type StockArticle,
  type StockLot,
  type WorkspaceSite,
} from "@/lib/workspace-data";
import MonthlyFinancePanel from "./monthly-finance-panel";
import FinanceTreasuryAdvancesPanel from "./finance-treasury-advances-panel";
import NetworkOpsSuitePanel from "./network-ops-suite-panel";
import SignedTransferSlipsPanel from "./signed-transfer-slips-panel";
import { useSuitePro } from "./suite-pro-provider";
import { plusJours } from "@/lib/workspace-data";

const SERIES_COLORS = [
  "#8A3B1E", // terracotta espresso
  "#1B6B5A", // deep emerald
  "#2B5B9C", // slate cobalt
  "#B46A1A", // amber ochre
  "#6D428B", // plum
  "#3E6B2C", // olive
];

type SortKey =
  | "rank"
  | "revenueTodayDa"
  | "revenuePeriodDa"
  | "growthPct"
  | "avgBasketDa"
  | "wasteRatePct"
  | "cashVariancePeriodDa";

type IntelTab = "radar" | "finance" | "dispatch" | "matrix";

function dinars(v: number, decimals = false): string {
  return rawDinars(decimals ? v : Math.round(v), decimals);
}

function formatSignedPct(v: number | null): string {
  if (v === null) return "—";
  const sign = v > 0 ? "+" : "";
  return `${sign}${v.toFixed(1).replace(".", ",")} %`;
}

function formatSignedDa(v: number): string {
  if (v === 0) return "0 DA";
  const sign = v > 0 ? "+" : "";
  return `${sign}${Math.round(v).toLocaleString("fr-FR")} DA`;
}

function shortDayLabel(iso: string): string {
  const parts = iso.split("-");
  if (parts.length !== 3) return iso;
  return `${parts[2]}/${parts[1]}`;
}

function MultiSeriesChart({
  snapshots,
  days,
  colorById,
  chartType,
}: {
  snapshots: BoutiqueSnapshot[];
  days: string[];
  colorById: Map<string, string>;
  chartType: "line" | "bar";
}) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const width = 680;
  const height = 228;
  const padL = 56;
  const padR = 16;
  const padT = 16;
  const padB = 30;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const maxVal = useMemo(() => {
    let m = 0;
    if (chartType === "bar" && snapshots.length > 1) {
      for (let i = 0; i < days.length; i++) {
        const sum = snapshots.reduce((acc, s) => acc + (s.dailySeries[i]?.ttc ?? 0), 0);
        if (sum > m) m = sum;
      }
    } else {
      for (const s of snapshots) {
        for (const pt of s.dailySeries) {
          if (pt.ttc > m) m = pt.ttc;
        }
      }
    }
    return m > 0 ? m * 1.12 : 1000;
  }, [snapshots, days, chartType]);

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((ratio) => ({
    value: Math.round(maxVal * ratio),
    y: padT + plotH - ratio * plotH,
  }));

  const xStep = days.length > 1 ? plotW / (days.length - 1) : plotW;
  const barSlotW = days.length > 0 ? plotW / days.length : plotW;
  const labelEvery = days.length <= 7 ? 1 : days.length <= 14 ? 2 : 5;

  const activeIdx = hoveredIdx !== null && hoveredIdx < days.length ? hoveredIdx : days.length - 1;
  const activeDay = days[activeIdx] ?? "";

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          {snapshots.map((s) => (
            <span key={s.siteId} className="inline-flex items-center gap-1.5 font-medium">
              <span
                className="inline-block h-2.5 w-2.5 rounded-sm shrink-0"
                style={{ background: colorById.get(s.siteId) ?? SERIES_COLORS[0] }}
                aria-hidden="true"
              />
              <span>{s.label}</span>
              <span className="pg-muted tabular-nums">({dinars(s.revenuePeriodDa, false)})</span>
            </span>
          ))}
        </div>
        {activeDay && (
          <div className="text-xs pg-muted tabular-nums">
            <strong style={{ color: "var(--pg-ink)" }}>{shortDayLabel(activeDay)}</strong> :{" "}
            {snapshots
              .map(
                (s) => `${s.label.replace(/^Boutique\s+/i, "")} ${dinars(s.dailySeries[activeIdx]?.ttc ?? 0, false)}`,
              )
              .join(" · ")}
          </div>
        )}
      </div>

      <div className="w-full overflow-x-auto">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full h-auto min-w-[320px]"
          role="img"
          aria-label="Évolution comparative du chiffre d’affaires par boutique"
          onMouseLeave={() => setHoveredIdx(null)}
        >
          {/* Grid lines */}
          {yTicks.map((t) => (
            <g key={t.y}>
              <line
                x1={padL}
                x2={width - padR}
                y1={t.y}
                y2={t.y}
                stroke="var(--pg-line)"
                strokeWidth={1}
                strokeDasharray={t.value === 0 ? undefined : "3 3"}
              />
              <text
                x={padL - 8}
                y={t.y + 4}
                textAnchor="end"
                fontSize="10"
                fill="var(--pg-muted)"
                style={{ fontVariantNumeric: "tabular-nums" }}
              >
                {t.value >= 1000 ? `${(t.value / 1000).toFixed(t.value >= 10000 ? 0 : 1)}k` : `${t.value}`}
              </text>
            </g>
          ))}

          {/* Series */}
          {chartType === "line" ? (
            <>
              {snapshots.map((snap) => {
                const color = colorById.get(snap.siteId) ?? SERIES_COLORS[0];
                const points = snap.dailySeries
                  .map((pt, i) => {
                    const x = days.length === 1 ? padL + plotW / 2 : padL + i * xStep;
                    const y = padT + plotH - (pt.ttc / maxVal) * plotH;
                    return `${x.toFixed(1)},${y.toFixed(1)}`;
                  })
                  .join(" ");
                return (
                  <g key={snap.siteId}>
                    <polyline
                      fill="none"
                      stroke={color}
                      strokeWidth={2.25}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      points={points}
                    />
                    {snap.dailySeries.map((pt, i) => {
                      const x = days.length === 1 ? padL + plotW / 2 : padL + i * xStep;
                      const y = padT + plotH - (pt.ttc / maxVal) * plotH;
                      const isFocus = i === activeIdx;
                      return (
                        <circle
                          key={`${snap.siteId}-${pt.day}`}
                          cx={x}
                          cy={y}
                          r={isFocus ? 4.5 : days.length <= 14 ? 2.5 : 1.5}
                          fill={color}
                          stroke="var(--pg-surface)"
                          strokeWidth={isFocus ? 1.5 : 0.75}
                        />
                      );
                    })}
                  </g>
                );
              })}
            </>
          ) : (
            <>
              {days.map((day, i) => {
                const x = padL + i * barSlotW + barSlotW * 0.16;
                const bw = Math.max(4, barSlotW * 0.68);
                let stackedY = padT + plotH;
                return (
                  <g key={day}>
                    {snapshots.map((snap) => {
                      const val = snap.dailySeries[i]?.ttc ?? 0;
                      const h = (val / maxVal) * plotH;
                      stackedY -= h;
                      return (
                        <rect
                          key={`${snap.siteId}-${day}`}
                          x={x}
                          y={stackedY}
                          width={bw}
                          height={Math.max(0, h)}
                          fill={colorById.get(snap.siteId) ?? SERIES_COLORS[0]}
                          opacity={hoveredIdx === null || hoveredIdx === i ? 0.92 : 0.45}
                          rx={1.5}
                        />
                      );
                    })}
                  </g>
                );
              })}
            </>
          )}

          {/* Hover capture columns & X labels */}
          {days.map((day, i) => {
            const xCenter =
              chartType === "line"
                ? days.length === 1
                  ? padL + plotW / 2
                  : padL + i * xStep
                : padL + i * barSlotW + barSlotW / 2;
            const showLabel = i === 0 || i === days.length - 1 || i % labelEvery === 0;
            return (
              <g key={`hit-${day}`}>
                {showLabel && (
                  <text
                    x={xCenter}
                    y={height - 8}
                    textAnchor="middle"
                    fontSize="10"
                    fill="var(--pg-muted)"
                    style={{ fontVariantNumeric: "tabular-nums" }}
                  >
                    {shortDayLabel(day)}
                  </text>
                )}
                <rect
                  x={Math.max(padL, xCenter - barSlotW / 2)}
                  y={padT}
                  width={barSlotW}
                  height={plotH}
                  fill="transparent"
                  onMouseEnter={() => setHoveredIdx(i)}
                  style={{ cursor: "crosshair" }}
                />
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}

export default function MultiBoutiqueHub({
  sites,
  sales,
  articles,
  lots,
  closings,
  transfers,
  cakes,
  today,
  scopeKey,
  salesTruncated = false,
  actualPurchasesBySite = null, unitCostsByArticleId = {}, materialUnitCostsByArticleId = {}, clientCreditsDa = 0, shopName = "Pâtisserie", ownerPhoneDefault = "",
  hideBottomTools = false,
}: {
  sites: WorkspaceSite[];
  sales: MultiShopSale[];
  articles: (StockArticle & { prixTTC?: number })[];
  lots: StockLot[];
  closings: MultiShopClosing[];
  transfers: MultiShopTransfer[];
  cakes: MultiShopCake[];
  today: string;
  scopeKey: string;
  salesTruncated?: boolean;
  actualPurchasesBySite?: Record<string, number> | null; unitCostsByArticleId?: Record<string, number | null>; materialUnitCostsByArticleId?: Record<string, number | null>; clientCreditsDa?: number; shopName?: string; ownerPhoneDefault?: string;
  hideBottomTools?: boolean;
}) {
  const suite = useSuitePro();
  const boutiques = useMemo(() => {
    const b = sites.filter((s) => s.type === "boutique");
    return b.length > 0 ? b : sites;
  }, [sites]);

  const [mode, setMode] = useState<ScopeMode>("all");
  const [periodDays, setPeriodDays] = useState<PeriodDays>(7);
  const [selectedSiteIds, setSelectedSiteIds] = useState<string[]>(() => boutiques.map((b) => b.id));
  const [chartType, setChartType] = useState<"line" | "bar">("line");
  const [sortKey, setSortKey] = useState<SortKey>("rank");
  const [sortAsc, setSortAsc] = useState<boolean>(true);
  const [userIntelTab, setUserIntelTab] = useState<IntelTab | null>(null);
  const [editingTargets, setEditingTargets] = useState(false);

  const locationHash = useSyncExternalStore(
    (cb) => {
      window.addEventListener("hashchange", cb);
      return () => window.removeEventListener("hashchange", cb);
    },
    () => window.location.hash,
    () => "",
  );
  const intelTab: IntelTab = userIntelTab ?? (locationHash === "#rentabilite-sig" ? "finance" : "radar");
  const setIntelTab = (next: IntelTab) => setUserIntelTab(next);

  useEffect(() => {
    const openSig = () => {
      setUserIntelTab("finance");
      window.requestAnimationFrame(() => {
        document.getElementById("intelligence-operationnelle")?.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    };
    window.addEventListener("patisgest-open-sig", openSig);
    return () => window.removeEventListener("patisgest-open-sig", openSig);
  }, []);

  const storageKey = `patisgest-shop-targets-${scopeKey}`;

  const rawTargets = useSyncExternalStore(
    (cb) => {
      window.addEventListener("storage", cb);
      window.addEventListener("patisgest-targets-updated", cb);
      return () => {
        window.removeEventListener("storage", cb);
        window.removeEventListener("patisgest-targets-updated", cb);
      };
    },
    () => {
      try {
        return window.localStorage.getItem(storageKey) ?? "{}";
      } catch {
        return "{}";
      }
    },
    () => "{}",
  );

  const dailyTargets = useMemo<Record<string, number>>(() => {
    try {
      const parsed = JSON.parse(rawTargets);
      return parsed && typeof parsed === "object" ? (parsed as Record<string, number>) : {};
    } catch {
      return {};
    }
  }, [rawTargets]);

  function updateTarget(siteId: string, raw: string) {
    const num = Math.max(0, Math.round(Number(raw) || 0));
    const next = { ...dailyTargets, [siteId]: num };
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(next));
      window.dispatchEvent(new Event("patisgest-targets-updated"));
    } catch (ignoredErr) {
      /* ignore */
      logIgnoredError("multi-boutique-hub", ignoredErr);
    }
  }

  // Le moteur ne garde déjà que la dernière révision par (site, jour) ; il le
  // refait ici avant l'appel pour que la mémoïsation ne recalcule rien quand
  // seul l'ordre des révisions change (mêmes données, tableau différent).
  const lastRevisionClosings = useMemo(() => {
    const latest = new Map<string, MultiShopClosing>();
    for (const c of closings) {
      const key = `${c.siteId}::${String(c.date).slice(0, 10)}`;
      const prev = latest.get(key);
      if (!prev || c.revision > prev.revision) latest.set(key, c);
    }
    return [...latest.values()];
  }, [closings]);

  const analytics = useMemo(
    () =>
      buildMultiBoutiqueAnalytics({
        sites,
        sales,
        articles,
        lots,
        closings: lastRevisionClosings,
        transfers,
        cakes,
        today,
        periodDays,
        mode,
        selectedSiteIds,
      }),
    [sites, sales, articles, lots, lastRevisionClosings, transfers, cakes, today, periodDays, mode, selectedSiteIds],
  );

  const theoreticalMaterialsBySite: Record<string, number> = {};
  const unknownMaterialsBySite: Record<string, Set<string>> = {};
  const revenue30BySite: Record<string, number> = {};
  for (const sale of sales) {
    if (sale.date.slice(0,10) < plusJours(today,-29) || sale.date.slice(0,10) > today) continue;
    revenue30BySite[sale.siteId] = (revenue30BySite[sale.siteId] ?? 0) + sale.totalTTC;
    for (const line of sale.lignes) {
      const cost = materialUnitCostsByArticleId[line.articleId];
      if (cost == null || !Number.isFinite(cost)) (unknownMaterialsBySite[sale.siteId] ??= new Set()).add(line.articleId);
      else theoreticalMaterialsBySite[sale.siteId] = (theoreticalMaterialsBySite[sale.siteId] ?? 0) + line.qty * cost;
    }
  }
  const countedToday = analytics.boutiques.map(b => lastRevisionClosings.find(c => c.siteId === b.id && c.date.slice(0,10) === today)?.caisseBilan?.especes_comptees);
  const cashOnHandDa = countedToday.length && countedToday.every(n => n !== undefined) ? countedToday.reduce<number>((s, n) => s + (n ?? 0), 0) : null;

  const colorById = useMemo(() => {
    const map = new Map<string, string>();
    analytics.boutiques.forEach((b, idx) => {
      map.set(b.id, SERIES_COLORS[idx % SERIES_COLORS.length]);
    });
    return map;
  }, [analytics.boutiques]);

  const sortedSnapshots = useMemo(() => {
    const list = analytics.selectedSnapshots.slice();
    list.sort((a, b) => {
      const val = (s: BoutiqueSnapshot) => {
        switch (sortKey) {
          case "rank":
            return s.rank;
          case "revenueTodayDa":
            return s.revenueTodayDa;
          case "revenuePeriodDa":
            return s.revenuePeriodDa;
          case "growthPct":
            return s.growthPct ?? -9999;
          case "avgBasketDa":
            return s.avgBasketDa;
          case "wasteRatePct":
            return s.wasteRatePct ?? 9999;
          case "cashVariancePeriodDa":
            return s.cashVariancePeriodDa;
        }
      };
      const diff = val(a) - val(b);
      return sortAsc ? diff : -diff;
    });
    return list;
  }, [analytics.selectedSnapshots, sortKey, sortAsc]);

  function handleModeSwitch(nextMode: ScopeMode) {
    setMode(nextMode);
    if (nextMode === "all") {
      setSelectedSiteIds(analytics.boutiques.map((b) => b.id));
    } else if (nextMode === "single") {
      setSelectedSiteIds([analytics.selectedIds[0] ?? analytics.boutiques[0]?.id ?? ""]);
    } else {
      const current = analytics.selectedIds.filter((id) => analytics.boutiques.some((b) => b.id === id));
      if (current.length >= 2) {
        setSelectedSiteIds(current);
      } else {
        setSelectedSiteIds(
          analytics.boutiques.slice(0, Math.min(3, analytics.boutiques.length)).map((b) => b.id),
        );
      }
    }
  }

  function handleBoutiqueClick(siteId: string) {
    if (mode === "all") {
      setMode("single");
      setSelectedSiteIds([siteId]);
    } else if (mode === "single") {
      setSelectedSiteIds([siteId]);
    } else {
      setSelectedSiteIds((prev) => {
        const exists = prev.includes(siteId);
        if (exists) {
          if (prev.length <= 2) return prev;
          return prev.filter((id) => id !== siteId);
        }
        return [...prev, siteId];
      });
    }
  }

  function toggleSort(key: SortKey) {
    if (sortKey === key) setSortAsc((v) => !v);
    else {
      setSortKey(key);
      setSortAsc(key === "rank" || key === "wasteRatePct");
    }
  }

  function exportCsv() {
    const csv = buildComparisonCsv(analytics.selectedSnapshots, periodDays, today);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `patisgest-multi-boutiques-${mode}-${periodDays}j-${today}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  if (analytics.boutiques.length === 0) return null;

  const c = analytics.consolidated;
  const singleShop = mode === "single" ? analytics.selectedSnapshots[0] : null;
  const totalPaymentDa = c.cashDa + c.cardDa + c.transferDa;
  const cashPct = totalPaymentDa > 0 ? Math.round((c.cashDa / totalPaymentDa) * 100) : 100;
  const cardPct = totalPaymentDa > 0 ? Math.round((c.cardDa / totalPaymentDa) * 100) : 0;
  const transferPct = totalPaymentDa > 0 ? Math.max(0, 100 - cashPct - cardPct) : 0;

  return (
    <section
      id="pilotage-multi-boutiques"
      className="pg-card pg-card-pad space-y-6"
      aria-labelledby="multi-boutique-heading"
    >
      {salesTruncated && (
        <div
          role="alert"
          className="rounded-xl border px-3.5 py-2.5 text-xs"
          style={{
            borderColor: "var(--pg-warn-ink)",
            background: "var(--pg-warn-bg)",
            color: "var(--pg-warn-ink)",
          }}
        >
          <strong>Volume élevé détecté :</strong> plus de 20 000 tickets enregistrés sur les 60 derniers jours. Les
          indicateurs agrégés sont suspendus pour éviter un chiffre partiel ; utilisez l’export comptable par période.
        </div>
      )}

      {/* Top Executive Header & Control Bar */}
      <div className="flex flex-col gap-4 border-b pb-5" style={{ borderColor: "var(--pg-line)" }}>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider pg-muted">
              Pilotage exécutif réseau · {analytics.boutiques.length} boutique
              {analytics.boutiques.length > 1 ? "s" : ""}
            </p>
            <h2 id="multi-boutique-heading" className="mt-1 text-xl font-bold tracking-tight">
              {mode === "all"
                ? "Vue consolidée de toutes les boutiques"
                : mode === "single" && singleShop
                  ? `Analyse approfondie — ${singleShop.label}`
                  : `Comparaison côte à côte (${analytics.selectedSnapshots.length} boutiques)`}
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setIntelTab("finance");
                document
                  .getElementById("intelligence-operationnelle")
                  ?.scrollIntoView({ behavior: "smooth", block: "start" });
              }}
              className="pg-button text-xs whitespace-nowrap shrink-0"
            >
              Rentabilité &amp; SIG
            </button>
            <button
              type="button"
              onClick={exportCsv}
              className="pg-button pg-button-secondary text-xs whitespace-nowrap shrink-0"
            >
              Exporter CSV
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="pg-button pg-button-secondary text-xs whitespace-nowrap shrink-0"
            >
              Imprimer
            </button>
            <Link href="/parametres" className="pg-button pg-button-secondary text-xs whitespace-nowrap shrink-0">
              + Boutiques &amp; Équipe
            </Link>
          </div>
        </div>

        {/* Mode + Period Segmented Controls */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div
            className="inline-flex flex-wrap rounded-xl border p-1 gap-1"
            role="group"
            aria-label="Périmètre d’analyse des boutiques"
            style={{ borderColor: "var(--pg-line)", background: "var(--pg-subtle)" }}
          >
            {(
              [
                { id: "all", label: `Toutes (${analytics.boutiques.length})` },
                { id: "single", label: "Une boutique" },
                { id: "compare", label: "Comparer (2+)", disabled: analytics.boutiques.length < 2 },
              ] as const
            ).map((opt) => {
              const active = mode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  disabled={"disabled" in opt && opt.disabled}
                  aria-pressed={active}
                  onClick={() => handleModeSwitch(opt.id)}
                  className="rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors disabled:opacity-40"
                  style={
                    active
                      ? { background: "var(--pg-accent)", color: "#fff" }
                      : { background: "transparent", color: "var(--pg-ink)" }
                  }
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <div
            className="inline-flex rounded-xl border p-1 gap-1"
            role="group"
            aria-label="Fenêtre temporelle"
            style={{ borderColor: "var(--pg-line)", background: "var(--pg-subtle)" }}
          >
            {([7, 14, 30] as PeriodDays[]).map((p) => {
              const active = periodDays === p;
              return (
                <button
                  key={p}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setPeriodDays(p)}
                  className="rounded-lg px-3 py-1.5 text-xs font-semibold tabular-nums transition-colors"
                  style={
                    active
                      ? { background: "var(--pg-ink)", color: "var(--pg-surface)" }
                      : { background: "transparent", color: "var(--pg-ink)" }
                  }
                >
                  {p} jours
                </button>
              );
            })}
          </div>
        </div>

        {/* Interactive Boutique Selector */}
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold pg-muted mr-1">
            {mode === "compare"
              ? "Sélectionnez 2, 3 ou plus :"
              : mode === "single"
                ? "Choisir une boutique :"
                : "Accès rapide par boutique :"}
          </span>
          {analytics.allSnapshots.map((snap) => {
            const isSelected = analytics.selectedIds.includes(snap.siteId);
            const color = colorById.get(snap.siteId) ?? SERIES_COLORS[0];
            return (
              <button
                key={snap.siteId}
                type="button"
                aria-pressed={isSelected}
                onClick={() => handleBoutiqueClick(snap.siteId)}
                className="inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors"
                style={
                  isSelected && mode !== "all"
                    ? {
                        borderColor: color,
                        background: "var(--pg-surface)",
                        color: "var(--pg-ink)",
                        boxShadow: `inset 0 0 0 1px ${color}`,
                      }
                    : {
                        borderColor: "var(--pg-line)",
                        background: "var(--pg-surface)",
                        color: "var(--pg-ink)",
                        opacity: mode === "compare" && !isSelected ? 0.58 : 1,
                      }
                }
              >
                <span
                  className="inline-block h-2 w-2 rounded-full shrink-0"
                  style={{ background: color }}
                  aria-hidden="true"
                />
                <span>{snap.label}</span>
                <span className="pg-muted tabular-nums font-normal">{dinars(snap.revenuePeriodDa, false)}</span>
                {mode === "compare" && (
                  <span className="font-mono text-[11px]" style={{ color: isSelected ? color : "var(--pg-muted)" }}>
                    {isSelected ? "✓" : "+"}
                  </span>
                )}
              </button>
            );
          })}

          {mode === "compare" && analytics.boutiques.length >= 2 && (
            <div className="flex items-center gap-2 ml-auto text-xs">
              <button
                type="button"
                onClick={() =>
                  setSelectedSiteIds(
                    analytics.allSnapshots
                      .slice()
                      .sort((a, b) => a.rank - b.rank)
                      .slice(0, 2)
                      .map((s) => s.siteId),
                  )
                }
                className="underline pg-muted hover:opacity-80"
              >
                Top 2
              </button>
              {analytics.boutiques.length >= 3 && (
                <button
                  type="button"
                  onClick={() => setSelectedSiteIds(analytics.boutiques.map((b) => b.id))}
                  className="underline pg-muted hover:opacity-80"
                >
                  Toutes ({analytics.boutiques.length})
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Executive KPI Strip */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5" aria-label="Indicateurs exécutifs de la sélection">
        <div
          className="rounded-xl border p-3.5 space-y-1"
          style={{ borderColor: "var(--pg-line)", background: "var(--pg-subtle)" }}
        >
          <p className="text-xs font-semibold pg-muted">CA Aujourd’hui</p>
          <p className="text-lg font-bold tabular-nums">{dinars(c.revenueTodayDa, false)}</p>
          <p className="text-xs pg-muted tabular-nums">
            {c.ticketsToday} ticket{c.ticketsToday > 1 ? "s" : ""} · {c.closedTodayCount}/{c.totalBoutiquesCount}{" "}
            clôturée{c.closedTodayCount > 1 ? "s" : ""}
          </p>
        </div>

        <div
          className="rounded-xl border p-3.5 space-y-1"
          style={{ borderColor: "var(--pg-line)", background: "var(--pg-subtle)" }}
        >
          <p className="text-xs font-semibold pg-muted">CA sur {periodDays} jours</p>
          <p className="text-lg font-bold tabular-nums">{dinars(c.revenuePeriodDa, false)}</p>
          <p
            className="text-xs font-semibold tabular-nums"
            style={{
              color:
                c.growthPct === null
                  ? "var(--pg-muted)"
                  : c.growthPct >= 0
                    ? "var(--pg-ok-ink)"
                    : "var(--pg-bad-ink)",
            }}
          >
            {c.growthPct === null
              ? `${c.ticketsPeriod} tickets`
              : `${formatSignedPct(c.growthPct)} vs ${periodDays} j préc.`}
          </p>
        </div>

        <div
          className="rounded-xl border p-3.5 space-y-1"
          style={{ borderColor: "var(--pg-line)", background: "var(--pg-subtle)" }}
        >
          <p className="text-xs font-semibold pg-muted">Panier moyen</p>
          <p className="text-lg font-bold tabular-nums">{dinars(c.avgBasketDa, false)}</p>
          <p className="text-xs pg-muted tabular-nums">
            {cardPct > 0
              ? `${cashPct} % esp. · ${cardPct} % carte · ${transferPct} % vir.`
              : `${cashPct} % espèces · ${transferPct} % virement`}
          </p>
        </div>

        <div
          className="rounded-xl border p-3.5 space-y-1"
          style={{ borderColor: "var(--pg-line)", background: "var(--pg-subtle)" }}
        >
          <p className="text-xs font-semibold pg-muted">Pertes &amp; Écoulement</p>
          <p
            className="text-lg font-bold tabular-nums"
            style={{
              color: c.avgWasteRatePct !== null && c.avgWasteRatePct >= 8 ? "var(--pg-bad-ink)" : "var(--pg-ink)",
            }}
          >
            {c.avgWasteRatePct !== null ? `${c.avgWasteRatePct.toFixed(1).replace(".", ",")} %` : "—"}
          </p>
          <p className="text-xs pg-muted tabular-nums">
            {c.avgSellThroughPct !== null
              ? `${c.avgSellThroughPct.toFixed(0)} % écoulé · ${dinars(c.wasteValueDa, false)} jeté`
              : "En attente de clôtures"}
          </p>
        </div>

        <div
          className="rounded-xl border p-3.5 space-y-1"
          style={{ borderColor: "var(--pg-line)", background: "var(--pg-subtle)" }}
        >
          <p className="text-xs font-semibold pg-muted">Écart caisse &amp; Gâteaux</p>
          <p
            className="text-lg font-bold tabular-nums"
            style={{
              color:
                c.cashVariancePeriodDa < -100
                  ? "var(--pg-bad-ink)"
                  : c.cashVariancePeriodDa > 100
                    ? "var(--pg-warn-ink)"
                    : "var(--pg-ok-ink)",
            }}
          >
            {formatSignedDa(c.cashVariancePeriodDa)}
          </p>
          <p className="text-xs pg-muted tabular-nums">
            {c.activeCakesCount} gâteau{c.activeCakesCount > 1 ? "x" : ""} · {dinars(c.cakesBalanceDa, false)} à encaisser
          </p>
        </div>
      </div>

      {/* Main Comparative Chart + Contextual Right Panel */}
      <div className="grid gap-5 lg:grid-cols-12">
        <div
          className="lg:col-span-7 rounded-xl border p-4 space-y-3"
          style={{ borderColor: "var(--pg-line)", background: "var(--pg-surface)" }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold">Courbe comparative du chiffre d’affaires ({periodDays} j)</h3>
              <p className="text-xs pg-muted">Survolez une journée pour comparer l’encaissement de chaque boutique.</p>
            </div>
            <div
              className="inline-flex rounded-lg border p-0.5 text-xs"
              style={{ borderColor: "var(--pg-line)", background: "var(--pg-subtle)" }}
            >
              <button
                type="button"
                aria-pressed={chartType === "line"}
                onClick={() => setChartType("line")}
                className="rounded-md px-2.5 py-1 font-semibold"
                style={
                  chartType === "line"
                    ? { background: "var(--pg-surface)", color: "var(--pg-ink)" }
                    : { color: "var(--pg-muted)" }
                }
              >
                Courbes
              </button>
              <button
                type="button"
                aria-pressed={chartType === "bar"}
                onClick={() => setChartType("bar")}
                className="rounded-md px-2.5 py-1 font-semibold"
                style={
                  chartType === "bar"
                    ? { background: "var(--pg-surface)", color: "var(--pg-ink)" }
                    : { color: "var(--pg-muted)" }
                }
              >
                Empilé
              </button>
            </div>
          </div>

          <MultiSeriesChart
            snapshots={analytics.selectedSnapshots}
            days={analytics.days}
            colorById={colorById}
            chartType={chartType}
          />
        </div>

        {/* Right Panel: Single Boutique Deep Dive OR Comparison Gaps & Daily Target Pace */}
        <div
          className="lg:col-span-5 rounded-xl border p-4 space-y-4"
          style={{ borderColor: "var(--pg-line)", background: "var(--pg-surface)" }}
        >
          {singleShop ? (
            <>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold">Fiche détaillée — {singleShop.label}</h3>
                  <p className="text-xs pg-muted tabular-nums">
                    Rang #{singleShop.rank}/{analytics.allSnapshots.length} du réseau ·{" "}
                    {singleShop.networkSharePct.toFixed(1).replace(".", ",")} % du CA total
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => { if (editingTargets) void suite.save("sig_config", { objectifs: dailyTargets }, "Objectifs quotidiens"); setEditingTargets(v => !v); }}
                  className="text-xs font-semibold underline"
                  style={{ color: "var(--pg-link)" }}
                >
                  {editingTargets ? "Fermer objectif" : "Objectif/j"}
                </button>
              </div>

              {(() => {
                const target =
                  dailyTargets[singleShop.siteId] ??
                  Math.max(5000, Math.round((singleShop.revenuePeriodDa / periodDays) * 1.1 / 500) * 500);
                const pct = target > 0 ? Math.min(150, Math.round((singleShop.revenueTodayDa / target) * 100)) : 0;
                return (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs tabular-nums">
                      <span className="font-semibold">Allure objectif du jour</span>
                      <span>
                        <strong>{dinars(singleShop.revenueTodayDa, false)}</strong> / {dinars(target, false)} ({pct} %)
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full" style={{ background: "var(--pg-subtle)" }}>
                      <div
                        className="h-full rounded-full transition-all"
                        style={{
                          width: `${Math.min(100, pct)}%`,
                          background: pct >= 100 ? "var(--pg-ok-ink)" : "var(--pg-accent)",
                        }}
                      />
                    </div>
                    {editingTargets && (
                      <label className="flex items-center gap-2 pt-1 text-xs">
                        <span className="pg-muted">Objectif/jour (DA) :</span>
                        <input
                          type="number"
                          min={0}
                          step={500}
                          value={dailyTargets[singleShop.siteId] ?? target}
                          onChange={(e) => updateTarget(singleShop.siteId, e.target.value)}
                          className="pg-input w-28 py-1 text-xs tabular-nums" style={{width:"7rem"}}
                        />
                      </label>
                    )}
                  </div>
                );
              })()}

              <div className="space-y-2 border-t pt-3" style={{ borderColor: "var(--pg-line)" }}>
                <h4 className="text-xs font-bold uppercase tracking-wider pg-muted">
                  Top produits sur {singleShop.label} ({periodDays} j)
                </h4>
                {singleShop.topProducts.length === 0 ? (
                  <p className="text-xs pg-muted">Aucune vente produit enregistrée sur cette période.</p>
                ) : (
                  <ul className="space-y-2 text-xs">
                    {singleShop.topProducts.map((p, idx) => (
                      <li key={p.id} className="flex items-center justify-between gap-2 tabular-nums">
                        <span>
                          <span className="pg-muted mr-1.5">#{idx + 1}</span>
                          <strong>{p.nom}</strong>
                        </span>
                        <span>
                          {quantite(p.qty, p.unite)} · <strong>{dinars(p.revenueDa, false)}</strong>
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div
                className="grid grid-cols-2 gap-2 border-t pt-3 text-xs tabular-nums"
                style={{ borderColor: "var(--pg-line)" }}
              >
                <div>
                  <span className="pg-muted block">Stock en vitrine</span>
                  <strong>{singleShop.stockUnits} u.</strong> ({dinars(singleShop.stockValueDa, false)})
                </div>
                <div>
                  <span className="pg-muted block">Transferts reçus ({periodDays} j)</span>
                  <strong>{singleShop.transfersReceivedUnits} u.</strong>
                </div>
              </div>
            </>
          ) : (
            <>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold">Écarts clés &amp; Objectifs du jour</h3>
                  <p className="text-xs pg-muted">
                    Synthèse instantanée des écarts entre vos boutiques sélectionnées.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => { if (editingTargets) void suite.save("sig_config", { objectifs: dailyTargets }, "Objectifs quotidiens"); setEditingTargets(v => !v); }}
                  className="text-xs font-semibold underline"
                  style={{ color: "var(--pg-link)" }}
                >
                  {editingTargets ? "Terminer" : "Régler objectifs"}
                </button>
              </div>

              {analytics.gapInsights.length > 0 && (
                <ul className="space-y-2 text-xs">
                  {analytics.gapInsights.map((g) => (
                    <li
                      key={g.label}
                      className="rounded-lg border px-3 py-2"
                      style={{ borderColor: "var(--pg-line)", background: "var(--pg-subtle)" }}
                    >
                      <span className="font-bold block">{g.label}</span>
                      <span className="pg-muted">{g.summary}</span>
                    </li>
                  ))}
                </ul>
              )}

              <div className="space-y-2.5 border-t pt-3" style={{ borderColor: "var(--pg-line)" }}>
                <h4 className="text-xs font-bold uppercase tracking-wider pg-muted">Allure CA aujourd’hui vs objectif</h4>
                {analytics.selectedSnapshots.map((s) => {
                  const defaultTarget = Math.max(
                    5000,
                    Math.round(((s.revenuePeriodDa / periodDays) * 1.1) / 500) * 500,
                  );
                  const target = dailyTargets[s.siteId] ?? defaultTarget;
                  const pct = target > 0 ? Math.min(140, Math.round((s.revenueTodayDa / target) * 100)) : 0;
                  const color = colorById.get(s.siteId) ?? SERIES_COLORS[0];
                  return (
                    <div key={s.siteId} className="space-y-1">
                      <div className="flex items-center justify-between gap-2 text-xs tabular-nums">
                        <span className="font-semibold truncate">{s.label}</span>
                        <span>
                          <strong>{dinars(s.revenueTodayDa, false)}</strong>{" "}
                          <span className="pg-muted">/ {dinars(target, false)} ({pct} %)</span>
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full" style={{ background: "var(--pg-subtle)" }}>
                        <div
                          className="h-full rounded-full"
                          style={{ width: `${Math.min(100, pct)}%`, background: color }}
                        />
                      </div>
                      {editingTargets && (
                        <input
                          type="number"
                          min={0}
                          step={500}
                          aria-label={`Objectif journalier ${s.label} en DA`}
                          value={dailyTargets[s.siteId] ?? defaultTarget}
                          onChange={(e) => updateTarget(s.siteId, e.target.value)}
                          className="pg-input mt-1 w-32 py-1 text-xs tabular-nums"
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Side-by-Side Comparison Matrix Table (when 2+ boutiques selected) */}
      {analytics.selectedSnapshots.length >= 2 && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold">Tableau comparatif des boutiques</h3>
              <p className="text-xs pg-muted">
                Cliquez sur un en-tête pour trier, ou cliquez sur une boutique pour ouvrir sa vue détaillée.
              </p>
            </div>
          </div>

          <div
            className="overflow-x-auto rounded-xl border"
            style={{ borderColor: "var(--pg-line)", background: "var(--pg-surface)" }}
          >
            <table className="w-full border-collapse text-left text-xs tabular-nums">
              <thead>
                <tr className="border-b" style={{ borderColor: "var(--pg-line)", background: "var(--pg-subtle)" }}>
                  <th className="py-2.5 px-3 font-semibold">
                    <button type="button" onClick={() => toggleSort("rank")} className="hover:underline">
                      Rang {sortKey === "rank" ? (sortAsc ? "↑" : "↓") : ""}
                    </button>
                  </th>
                  <th className="py-2.5 px-3 font-semibold">Boutique</th>
                  <th className="py-2.5 px-3 font-semibold text-right">
                    <button type="button" onClick={() => toggleSort("revenueTodayDa")} className="hover:underline">
                      CA Jour {sortKey === "revenueTodayDa" ? (sortAsc ? "↑" : "↓") : ""}
                    </button>
                  </th>
                  <th className="py-2.5 px-3 font-semibold text-right">
                    <button type="button" onClick={() => toggleSort("revenuePeriodDa")} className="hover:underline">
                      CA {periodDays} j {sortKey === "revenuePeriodDa" ? (sortAsc ? "↑" : "↓") : ""}
                    </button>
                  </th>
                  <th className="py-2.5 px-3 font-semibold text-right">Part réseau</th>
                  <th className="py-2.5 px-3 font-semibold text-right">
                    <button type="button" onClick={() => toggleSort("growthPct")} className="hover:underline">
                      Évolution {sortKey === "growthPct" ? (sortAsc ? "↑" : "↓") : ""}
                    </button>
                  </th>
                  <th className="py-2.5 px-3 font-semibold text-right">
                    <button type="button" onClick={() => toggleSort("avgBasketDa")} className="hover:underline">
                      Panier moy. {sortKey === "avgBasketDa" ? (sortAsc ? "↑" : "↓") : ""}
                    </button>
                  </th>
                  <th className="py-2.5 px-3 font-semibold text-right">
                    <button type="button" onClick={() => toggleSort("wasteRatePct")} className="hover:underline">
                      Pertes {sortKey === "wasteRatePct" ? (sortAsc ? "↑" : "↓") : ""}
                    </button>
                  </th>
                  <th className="py-2.5 px-3 font-semibold text-right">
                    <button
                      type="button"
                      onClick={() => toggleSort("cashVariancePeriodDa")}
                      className="hover:underline"
                    >
                      Écart caisse {sortKey === "cashVariancePeriodDa" ? (sortAsc ? "↑" : "↓") : ""}
                    </button>
                  </th>
                  <th className="py-2.5 px-3 font-semibold text-right">Clôture</th>
                </tr>
              </thead>
              <tbody>
                {sortedSnapshots.map((s) => {
                  const color = colorById.get(s.siteId) ?? SERIES_COLORS[0];
                  return (
                    <tr
                      key={s.siteId}
                      className="border-b last:border-b-0 hover:opacity-95 transition-opacity"
                      style={{ borderColor: "var(--pg-line)" }}
                    >
                      <td className="py-2.5 px-3 font-bold">#{s.rank}</td>
                      <td className="py-2.5 px-3">
                        <button
                          type="button"
                          onClick={() => {
                            setMode("single");
                            setSelectedSiteIds([s.siteId]);
                          }}
                          className="inline-flex items-center gap-2 font-semibold hover:underline text-left"
                        >
                          <span
                            className="inline-block h-2.5 w-2.5 rounded-full shrink-0"
                            style={{ background: color }}
                            aria-hidden="true"
                          />
                          <span>{s.label}</span>
                        </button>
                      </td>
                      <td className="py-2.5 px-3 text-right font-semibold">{dinars(s.revenueTodayDa, false)}</td>
                      <td className="py-2.5 px-3 text-right font-bold">{dinars(s.revenuePeriodDa, false)}</td>
                      <td className="py-2.5 px-3 text-right pg-muted">
                        {s.networkSharePct.toFixed(1).replace(".", ",")} %
                      </td>
                      <td
                        className="py-2.5 px-3 text-right font-semibold"
                        style={{
                          color:
                            s.growthPct === null
                              ? "var(--pg-muted)"
                              : s.growthPct >= 0
                                ? "var(--pg-ok-ink)"
                                : "var(--pg-bad-ink)",
                        }}
                      >
                        {formatSignedPct(s.growthPct)}
                      </td>
                      <td className="py-2.5 px-3 text-right">{dinars(s.avgBasketDa, false)}</td>
                      <td
                        className="py-2.5 px-3 text-right font-semibold"
                        style={{
                          color:
                            s.wasteRatePct === null
                              ? "var(--pg-muted)"
                              : s.wasteRatePct >= 8
                                ? "var(--pg-bad-ink)"
                                : "var(--pg-ok-ink)",
                        }}
                      >
                        {s.wasteRatePct !== null ? `${s.wasteRatePct.toFixed(1).replace(".", ",")} %` : "—"}
                      </td>
                      <td
                        className="py-2.5 px-3 text-right font-semibold"
                        style={{
                          color:
                            s.cashVariancePeriodDa < -100
                              ? "var(--pg-bad-ink)"
                              : s.cashVariancePeriodDa > 100
                                ? "var(--pg-warn-ink)"
                                : "var(--pg-muted)",
                        }}
                      >
                        {formatSignedDa(s.cashVariancePeriodDa)}
                      </td>
                      <td
                        className="py-2.5 px-3 text-right font-semibold"
                        style={{ color: s.closedToday ? "var(--pg-ok-ink)" : "var(--pg-warn-ink)" }}
                      >
                        {s.closedToday ? "Validée" : "En attente"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Brilliant Operational Intelligence Suite (Tabbed) */}
      <div
        id="intelligence-operationnelle"
        className="rounded-xl border p-4 space-y-4"
        style={{ borderColor: "var(--pg-line)", background: "var(--pg-subtle)" }}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold">Intelligence opérationnelle &amp; Rentabilité</h3>
            <p className="text-xs pg-muted">
              Anomalies prioritaires, pilotage financier SIG / Point Mort, répartition labo et matrice produits.
            </p>
          </div>
          <div
            className="inline-flex flex-wrap rounded-lg border p-0.5 text-xs"
            role="tablist"
            style={{ borderColor: "var(--pg-line)", background: "var(--pg-surface)" }}
          >
            {(
              [
                {
                  id: "radar",
                  label: `Radar & Rééquilibrage (${analytics.anomalies.length + analytics.rebalanceSuggestions.length})`,
                },
                { id: "finance", label: "Rentabilité & SIG" },
                { id: "dispatch", label: "Répartition Labo Central" },
                { id: "matrix", label: "Matrice Produits × Boutiques" },
              ] as const
            ).map((tab) => {
              const active = intelTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setIntelTab(tab.id)}
                  className="rounded-md px-3 py-1.5 font-semibold whitespace-nowrap shrink-0 transition-colors"
                  style={active ? { background: "var(--pg-accent)", color: "#fff" } : { color: "var(--pg-ink)" }}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        {intelTab === "radar" && (
          <div className="grid gap-4 lg:grid-cols-2">
            {/* Executive Exception Radar */}
            <div
              className="rounded-xl border p-3.5 space-y-3"
              style={{ borderColor: "var(--pg-line)", background: "var(--pg-surface)" }}
            >
              <h4 className="text-xs font-bold uppercase tracking-wider pg-muted">
                Radar d’anomalies ({analytics.anomalies.length})
              </h4>
              {analytics.anomalies.length === 0 ? (
                <p className="text-xs pg-muted">
                  Aucune anomalie détectée sur les boutiques sélectionnées (caisses équilibrées, pertes maîtrisées).
                </p>
              ) : (
                <ul className="space-y-2.5">
                  {analytics.anomalies.slice(0, 6).map((a) => (
                    <li
                      key={a.id}
                      className="flex items-start justify-between gap-3 border-b pb-2.5 last:border-b-0 last:pb-0 text-xs"
                      style={{ borderColor: "var(--pg-line)" }}
                    >
                      <div className="space-y-0.5">
                        <div className="font-bold">
                          <span
                            style={{
                              color:
                                a.severity === "danger"
                                  ? "var(--pg-bad-ink)"
                                  : a.severity === "warning"
                                    ? "var(--pg-warn-ink)"
                                    : "var(--pg-link)",
                            }}
                          >
                            {a.siteLabel}
                          </span>{" "}
                          · {a.title}
                        </div>
                        <p className="pg-muted">{a.detail}</p>
                      </div>
                      <Link href={a.href} className="shrink-0 font-semibold underline" style={{ color: "var(--pg-link)" }}>
                        Ouvrir
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* Smart Inter-Boutique Stock Rebalancing */}
            <div
              className="rounded-xl border p-3.5 space-y-3"
              style={{ borderColor: "var(--pg-line)", background: "var(--pg-surface)" }}
            >
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-xs font-bold uppercase tracking-wider pg-muted">
                  Rééquilibrage inter-boutiques ({analytics.rebalanceSuggestions.length})
                </h4>
                <Link href="/transferts" className="text-xs font-semibold underline" style={{ color: "var(--pg-link)" }}>
                  Créer un transfert →
                </Link>
              </div>
              {analytics.rebalanceSuggestions.length === 0 ? (
                <p className="text-xs pg-muted">
                  Les stocks vitrine sont bien répartis entre vos boutiques par rapport à leur rythme de vente sur 7
                  jours.
                </p>
              ) : (
                <ul className="space-y-2.5">
                  {analytics.rebalanceSuggestions.map((r) => (
                    <li
                      key={r.id}
                      className="rounded-lg border p-3 text-xs space-y-1"
                      style={{ borderColor: "var(--pg-line)", background: "var(--pg-subtle)" }}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <strong>{r.articleNom}</strong>
                        <span className="font-bold tabular-nums" style={{ color: "var(--pg-accent)" }}>
                          Transférer {quantite(r.suggestedQty, r.unite)}
                        </span>
                      </div>
                      <p className="pg-muted tabular-nums">
                        De <strong>{r.fromSiteLabel}</strong> ({r.fromStock} {r.unite} · ~{r.fromDaysCover} j) vers{" "}
                        <strong>{r.toSiteLabel}</strong> ({r.toStock} {r.unite} · ~{r.toDaysCover} j)
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}

        {intelTab === "finance" && (
          <MonthlyFinancePanel
            sites={sites}
            allSnapshots={analytics.allSnapshots}
            selectedSnapshots={analytics.selectedSnapshots}
            periodDays={periodDays}
            scopeKey={scopeKey} today={today} purchasesBySite={actualPurchasesBySite} theoreticalMaterialsBySite={theoreticalMaterialsBySite} unknownMaterialsBySite={Object.fromEntries(Object.entries(unknownMaterialsBySite).map(([id,ids])=>[id,ids.size]))} revenue30BySite={revenue30BySite}
            onSelectSingleBoutique={(siteId) => {
              setMode("single");
              setSelectedSiteIds([siteId]);
            }}
          />
        )}

        {intelTab === "dispatch" && (
          <div
            className="overflow-x-auto rounded-xl border"
            style={{ borderColor: "var(--pg-line)", background: "var(--pg-surface)" }}
          >
            {analytics.labDispatch.length === 0 ? (
              <p className="p-4 text-xs pg-muted">
                Pas assez d’historique de ventes sur 7 jours pour recommander une répartition matinale.
              </p>
            ) : (
              <table className="w-full border-collapse text-left text-xs tabular-nums">
                <thead>
                  <tr className="border-b" style={{ borderColor: "var(--pg-line)", background: "var(--pg-subtle)" }}>
                    <th className="py-2.5 px-3 font-semibold">Produit à répartir</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Besoin total matin</th>
                    {analytics.selectedSnapshots.map((s) => (
                      <th key={s.siteId} className="py-2.5 px-3 font-semibold text-right">
                        {s.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {analytics.labDispatch.map((row) => (
                    <tr
                      key={row.articleId}
                      className="border-b last:border-b-0"
                      style={{ borderColor: "var(--pg-line)" }}
                    >
                      <td className="py-2.5 px-3 font-semibold">{row.articleNom}</td>
                      <td className="py-2.5 px-3 text-right font-bold">
                        {quantite(row.totalRecommendedQty, row.unite)}
                      </td>
                      {row.byBoutique.map((cell) => (
                        <td key={cell.siteId} className="py-2.5 px-3 text-right">
                          <strong>{quantite(cell.recommendedQty, row.unite)}</strong>{" "}
                          <span className="pg-muted">({cell.sharePct} %)</span>
                          <span className="block text-[11px] pg-muted">
                            stock {cell.currentStock} · {cell.avgDailySold}/j
                          </span>
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {intelTab === "matrix" && (
          <div
            className="overflow-x-auto rounded-xl border"
            style={{ borderColor: "var(--pg-line)", background: "var(--pg-surface)" }}
          >
            {analytics.productMatrix.length === 0 ? (
              <p className="p-4 text-xs pg-muted">Aucune vente produit enregistrée sur la période sélectionnée.</p>
            ) : (
              <table className="w-full border-collapse text-left text-xs tabular-nums">
                <thead>
                  <tr className="border-b" style={{ borderColor: "var(--pg-line)", background: "var(--pg-subtle)" }}>
                    <th className="py-2.5 px-3 font-semibold">Produit</th>
                    {analytics.selectedSnapshots.map((s) => (
                      <th key={s.siteId} className="py-2.5 px-3 font-semibold text-right">
                        {s.label}
                      </th>
                    ))}
                    <th className="py-2.5 px-3 font-semibold text-right">Total ({periodDays} j)</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Leader</th>
                  </tr>
                </thead>
                <tbody>
                  {analytics.productMatrix.map((row) => (
                    <tr
                      key={row.articleId}
                      className="border-b last:border-b-0"
                      style={{ borderColor: "var(--pg-line)" }}
                    >
                      <td className="py-2.5 px-3 font-semibold">{row.articleNom}</td>
                      {analytics.selectedSnapshots.map((s) => {
                        const cell = row.cells[s.siteId] ?? { qty: 0, revenueDa: 0, sharePct: 0 };
                        const isLeader = row.leaderSiteId === s.siteId && cell.revenueDa > 0;
                        return (
                          <td
                            key={s.siteId}
                            className="py-2.5 px-3 text-right"
                            style={isLeader ? { background: "var(--pg-subtle)", fontWeight: 700 } : undefined}
                          >
                            <span>{dinars(cell.revenueDa, false)}</span>
                            <span className="block text-[11px] pg-muted font-normal">
                              {quantite(cell.qty, row.unite)} · {cell.sharePct} %
                            </span>
                          </td>
                        );
                      })}
                      <td className="py-2.5 px-3 text-right font-bold">{dinars(row.totalRevenueDa, false)}</td>
                      <td className="py-2.5 px-3 text-right font-semibold" style={{ color: "var(--pg-accent)" }}>
                        {row.leaderSiteLabel ?? "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
      </div>
      {intelTab === "finance" && <FinanceTreasuryAdvancesPanel sites={sites} selectedSiteIds={analytics.selectedIds} today={today} cashOnHandDa={cashOnHandDa} clientCreditsDa={clientCreditsDa} />}
      {intelTab === "dispatch" && <SignedTransferSlipsPanel sites={sites} articles={articles.map(a => ({ id:a.id,label:a.nom,unite:a.unite }))} />}
      <NetworkOpsSuitePanel sites={sites} selectedSiteIds={analytics.selectedIds} sales={sales} closings={lastRevisionClosings} articles={articles} today={today} shopName={shopName} ownerPhoneDefault={ownerPhoneDefault} hideBottomTools={hideBottomTools} scopeKey={scopeKey} />
    </section>
  );
}
