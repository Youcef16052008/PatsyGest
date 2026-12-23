"use client";
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import Link from "next/link";
import {
  applyStrategyPreset,
  buildFlowOptimizationInputFromDemo,
  buildFlowOptimizationInputFromTomorrowPlan,
  DEFAULT_FLOW_STRATEGY_CONFIG,
  FLOW_STRATEGY_EVENT,
  FLOW_STRATEGY_PRESETS,
  FLOW_STRATEGY_STORAGE_PREFIX,
  optimizeProductionMix,
  recordFlowDecision,
  resolveCalendarProfile,
  sanitizeFlowStrategyConfig,
  saveFlowStrategyConfig,
  type FlowCalendarMode,
  type FlowStrategyConfig,
  type FlowStrategyPreset,
} from "@/lib/flow-engine";
import { createProduction, type State } from "@/lib/patisgest-store";
import {
  loadFlowStrategyCloud,
  saveFlowStrategyCloud,
  upsertFlowDecisionCloud,
} from "@/lib/actions-flow-audit";
import type { TomorrowLabPlan } from "@/lib/tomorrow-lab";
import {
  dateLisible,
  dinars,
  jourLocal,
  plusJours,
} from "@/lib/workspace-data";
export interface FlowPlanningOptimizerProps {
  mode: "demo" | "supabase";
  scopeKey: string;
  demoState?: State | null;
  tomorrowPlan?: TomorrowLabPlan | null;
  pricesByArticleId?: Readonly<Record<string, number>>;
  unitCostsByArticleId?: Readonly<Record<string, number | null>>;
  targetDate?: string;
  canViewMoney: boolean;
  canEdit: boolean;
  onDemoSaveState?: (next: State) => boolean;
  onNotify?: (message: string) => void;
  embeddedInDashboard?: boolean;
}
const fmt = (n: number) =>
  new Intl.NumberFormat("fr-DZ", { maximumFractionDigits: 2 }).format(n);
function subscribe(cb: () => void) {
  window.addEventListener("storage", cb);
  window.addEventListener(FLOW_STRATEGY_EVENT, cb);
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener(FLOW_STRATEGY_EVENT, cb);
  };
}
export default function FlowPlanningOptimizer(p: FlowPlanningOptimizerProps) {
  const date =
      p.targetDate ?? p.tomorrowPlan?.targetDate ?? plusJours(jourLocal(), 1),
    [tab, setTab] = useState<"mix" | "waves">("mix"),
    [oven, setOven] = useState<number | null>(null),
    [lab, setLab] = useState<number | null>(null),
    [notice, setNotice] = useState("");
  const key = FLOW_STRATEGY_STORAGE_PREFIX + p.scopeKey,
    getRaw = useCallback(() => {
      try {
        return window.localStorage.getItem(key) ?? "";
      } catch {
        return "";
      }
    }, [key]);
  const raw = useSyncExternalStore(subscribe, getRaw, () => "");
  const config = useMemo<FlowStrategyConfig>(() => {
    try {
      return raw
        ? sanitizeFlowStrategyConfig(JSON.parse(raw))
        : DEFAULT_FLOW_STRATEGY_CONFIG;
    } catch {
      return DEFAULT_FLOW_STRATEGY_CONFIG;
    }
  }, [raw]);
  useEffect(() => {
    if (p.mode !== "supabase" || !p.canViewMoney) return;
    let active = true;
    void loadFlowStrategyCloud().then((r) => {
      if (active && r.ok && r.config)
        saveFlowStrategyConfig(p.scopeKey, r.config);
    });
    return () => {
      active = false;
    };
  }, [p.mode, p.canViewMoney, p.scopeKey]);
  const cal = resolveCalendarProfile(date, config.calendarMode);
  const input = useMemo(
    () =>
      p.mode === "demo" && p.demoState
        ? buildFlowOptimizationInputFromDemo({
            state: p.demoState,
            targetDate: date,
            strategyConfig: config,
          })
        : p.tomorrowPlan
          ? buildFlowOptimizationInputFromTomorrowPlan({
              plan: p.tomorrowPlan,
              pricesByArticleId: p.pricesByArticleId,
              unitCostsByArticleId: p.unitCostsByArticleId,
              strategyConfig: config,
            })
          : null,
    [
      p.mode,
      p.demoState,
      p.tomorrowPlan,
      p.pricesByArticleId,
      p.unitCostsByArticleId,
      date,
      config,
    ],
  );
  const active = input
    ? {
        ...input,
        ovenTrayCapacity: oven ?? input.ovenTrayCapacity,
        labMinuteCapacity: lab ?? input.labMinuteCapacity,
      }
    : null;
  // Un coût absent ne doit pas être interprété comme une marge de 100 % ou
  // comme une vraie marge nulle dans la comparaison des produits.
  const missingPricing = Boolean(active?.products.some((item) =>
    !Number.isFinite(item.unitCostDa) || item.unitCostDa <= 0 ||
    !Number.isFinite(item.sellingPriceDa) || item.sellingPriceDa <= 0,
  ));
  const result =
    active && active.products.length && !missingPricing ? optimizeProductionMix(active) : null;
  const update = (next: FlowStrategyConfig) => {
    const clean = saveFlowStrategyConfig(p.scopeKey, next);
    if (p.mode === "supabase" && p.canViewMoney)
      void saveFlowStrategyCloud(clean);
  };
  const apply = () => {
    if (!result) return;
    let msg = "Plan simulé.";
    if (p.mode === "demo" && p.demoState && p.onDemoSaveState) {
      let next = p.demoState,
        created = 0,
        failed = 0;
      for (const r of result.rows) {
        if (r.totalUnits <= 0 || !r.recipeId) continue;
        try {
          next = createProduction(
            next,
            r.totalUnits,
            r.recipeId,
            result.targetDate,
            `flow-opt-${result.targetDate}-${r.productId}`,
          );
          created++;
        } catch {
          failed++;
        }
      }
      if (created) p.onDemoSaveState(next);
      msg = `${created} ordre(s) de fabrication créé(s).${failed ? ` ${failed} ligne(s) ignorée(s) car invalide(s).` : ""}`;
    }
    if (p.canViewMoney) {
      const entry = {
        decisionId: `flow-opt-${jourLocal()}`,
        date: jourLocal(),
        recordedAt: new Date().toISOString(),
        source: "optimizer" as const,
        title: `Plan optimal · ${FLOW_STRATEGY_PRESETS[config.preset].label}`,
        impactDa: Math.max(0, Math.round(result.gainVsEqualInstinctDa)),
        status: "valide" as const,
      };
      recordFlowDecision(p.scopeKey, entry);
      if (p.mode === "supabase") void upsertFlowDecisionCloud(entry);
    }
    setNotice(msg);
    p.onNotify?.(msg);
  };
  if (!result || !input)
    return (
      <section
        id="flow-optimizer"
        className="rounded-xl border border-[var(--pg-border)] bg-[var(--pg-surface)] p-4"
      >
        <h2 className="font-bold">Qodra Flow · Optimisation de production</h2>
        <p className="mt-2 text-sm text-[var(--pg-muted)]">
          {missingPricing
            ? "Renseignez le prix et le coût réel de chaque produit avant de calculer le mix."
            : "Ajoutez une recette active liée à un produit pour calculer le mix de fournées."}
        </p>
      </section>
    );
  const waves = result.waveSchedule;
  return (
    <section
      id="flow-optimizer"
      aria-label="Optimiseur Qodra Flow"
      className="min-w-0 space-y-4 rounded-xl border border-[var(--pg-border)] bg-[var(--pg-surface)] p-4 sm:p-5"
    >
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--pg-border)] pb-3">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--pg-muted)]">
            Qodra Flow · {dateLisible(result.targetDate, "full")} · {cal.label}
          </p>
          <h2 className="mt-1 text-lg font-bold text-[var(--pg-ink)]">
            Arbitrage des fournées &amp; vagues four
          </h2>
          <p className="mt-1 text-xs text-[var(--pg-muted)]">
            Commandes fermes, contraintes de production, séquençage température
            et préparation J-1.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {p.canEdit && (p.mode === "demo" || p.canViewMoney) && (
            <button type="button" onClick={apply} className="pg-button text-xs">
              {p.mode === "demo"
                ? "Appliquer le plan optimal"
                : "Valider le plan"}
            </button>
          )}
          {p.embeddedInDashboard && (
            <Link
              href="/planning#flow-optimizer"
              className="rounded-lg border px-3 py-2 text-xs font-semibold"
            >
              Ouvrir Planning →
            </Link>
          )}
        </div>
      </header>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          role="tablist"
          aria-label="Vue optimisation"
          className="flex gap-2"
        >
          <button
            type="button"
            role="tab"
            aria-selected={tab === "mix"}
            onClick={() => setTab("mix")}
            className={`rounded-lg px-3 py-2 text-xs font-bold ${tab === "mix" ? "bg-[var(--pg-ink)] text-white" : "border"}`}
          >
            Mix &amp; Contraintes
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "waves"}
            onClick={() => setTab("waves")}
            className={`rounded-lg px-3 py-2 text-xs font-bold ${tab === "waves" ? "bg-[var(--pg-ink)] text-white" : "border"}`}
          >
            Vagues Four &amp; Prépa J-1
          </button>
        </div>
        {p.canViewMoney && (
          <div className="flex flex-wrap gap-1">
            {(Object.keys(FLOW_STRATEGY_PRESETS) as FlowStrategyPreset[]).map(
              (id) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => update(applyStrategyPreset(config, id))}
                  className="rounded-lg border px-2 py-1.5 text-xs"
                >
                  {FLOW_STRATEGY_PRESETS[id].label}
                </button>
              ),
            )}
            <select
              aria-label="Calendrier DZ"
              value={config.calendarMode}
              onChange={(e) =>
                update({
                  ...config,
                  calendarMode: e.target.value as FlowCalendarMode,
                })
              }
              className="max-w-full rounded-lg border bg-transparent px-2 text-xs"
            >
              <option value="auto">Calendrier Auto</option>
              <option value="normal">Standard</option>
              <option value="weekend_dz">Week-end DZ</option>
              <option value="ramadan">Ramadan (+45 %)</option>
              <option value="aid">Aïd (+80 %)</option>
            </select>
          </div>
        )}
      </div>
      {notice && (
        <p
          role="status"
          className="rounded-lg bg-emerald-50 p-2 text-sm text-emerald-800"
        >
          {notice}
        </p>
      )}
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi
          label={p.canViewMoney ? "Marge vitrine Flow" : "Fournées planifiées"}
          value={
            p.canViewMoney
              ? dinars(result.optimalShowcaseMarginDa, false)
              : `${result.rows.reduce((s, r) => s + r.totalBatches, 0)} fournées`
          }
          sub={
            p.canViewMoney
              ? `+${dinars(result.gainVsEqualInstinctDa, false)} vs instinct`
              : `${fmt(result.rows.reduce((s, r) => s + r.totalUnits, 0))} unités au total`
          }
        />
        <Kpi
          label="Commandes fermes"
          value={
            result.feasibleForFirmOrders ? "Toutes couvertes" : "Manque matière"
          }
          sub={`${result.rows.reduce((s, r) => s + r.firmOrderBatches - r.firmOrderUnmetBatches, 0)} fournées verrouillées`}
        />
        <Kpi
          label="Charge four"
          value={`${result.ovenTraysUsed} / ${result.ovenTrayCapacity} plaques`}
          sub={`Labo : ${result.labMinutesUsed} / ${result.labMinuteCapacity} min`}
        />
        <Kpi
          label="Goulot prioritaire"
          value={result.primaryBottleneck?.resourceName ?? "Équilibré"}
          sub={
            result.primaryBottleneck
              ? p.canViewMoney
                ? result.primaryBottleneck.ownerUnlockHint
                : result.primaryBottleneck.compromiseHint
              : "Aucune saturation bloquante"
          }
        />
      </div>
      {tab === "mix" ? (
        <div className="space-y-4">
          <div className="grid gap-3 rounded-lg border bg-[var(--pg-bg)]/40 p-3 sm:grid-cols-2">
            <label className="text-xs font-semibold">
              Capacité four · {active?.ovenTrayCapacity}
              <input
                aria-label="Capacité four"
                type="range"
                min={4}
                max={32}
                value={active?.ovenTrayCapacity}
                onChange={(e) => setOven(Number(e.target.value))}
                className="mt-2 w-full"
              />
            </label>
            <label className="text-xs font-semibold">
              Temps laboratoire · {active?.labMinuteCapacity} min
              <input
                aria-label="Temps labo"
                type="range"
                min={120}
                max={960}
                step={30}
                value={active?.labMinuteCapacity}
                onChange={(e) => setLab(Number(e.target.value))}
                className="mt-2 w-full"
              />
            </label>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[620px] text-start text-sm">
              <thead>
                <tr className="border-b text-xs text-[var(--pg-muted)]">
                  <th className="p-2">Produit</th>
                  <th className="p-2 text-end">Fermes</th>
                  <th className="p-2 text-end">Vitrine Flow</th>
                  <th className="p-2 text-end">Total à lancer</th>
                  {p.canViewMoney && (
                    <th className="p-2 text-end">Marge nette</th>
                  )}
                </tr>
              </thead>
              <tbody>
                {result.rows.map((r) => (
                  <tr key={r.productId} className="border-b">
                    <td className="p-2 font-semibold">
                      {r.name}
                      <div className="text-xs font-normal text-[var(--pg-muted)]">
                        {r.code} · objectif {r.showcaseCapBatches}
                        {r.autoTrimPct ? ` · auto-trim -${r.autoTrimPct}%` : ""}
                      </div>
                      {r.demandExplanation && (
                        <div className="text-xs text-[var(--pg-muted)]">
                          {r.demandExplanation}
                        </div>
                      )}
                    </td>
                    <td className="p-2 text-end">
                      {r.firmOrderBatches
                        ? `${r.firmOrderBatches - r.firmOrderUnmetBatches}/${r.firmOrderBatches}`
                        : "—"}
                    </td>
                    <td className="p-2 text-end font-bold">
                      {r.optimalShowcaseBatches}/{r.showcaseCapBatches}
                    </td>
                    <td className="p-2 text-end">
                      {fmt(r.totalUnits)} {r.unit}
                      <div className="text-xs text-[var(--pg-muted)]">
                        {r.totalBatches} fournées
                      </div>
                    </td>
                    {p.canViewMoney && (
                      <td dir="ltr" className="p-2 text-end font-bold">
                        {dinars(r.totalMarginDa, false)}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {result.sharedBases.length > 0 && (
            <div className="rounded-lg border p-3">
              <h3 className="text-sm font-bold">Bases partagées à préparer</h3>
              {result.sharedBases.map((b) => (
                <p key={b.baseId} className="mt-1 text-sm">
                  {b.baseName} · {fmt(b.totalQty)} {b.unit} —{" "}
                  {b.products.join(" · ")}
                </p>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          <p className="rounded-lg border p-3 text-sm">
            Séquençage par température · {waves.totalTraysScheduled} plaque(s) ·{" "}
            {waves.changeoverMinutesOptimized} min de changement ·{" "}
            {waves.deadlineRisksCount} délai(s) à risque
          </p>
          <div className="grid gap-3 md:grid-cols-2">
            {waves.waves.map((w) => (
              <article key={w.id} className="min-w-0 rounded-lg border p-3">
                <h3 className="font-bold">{w.label}</h3>
                <p className="text-xs text-[var(--pg-muted)]">
                  {w.timeWindow} · {w.targetTempCelsius} °C · {w.traysUsed}/
                  {w.trayCapacity} plaques
                </p>
                {w.batches.map((b, i) => (
                  <p
                    key={`${b.productId}-${i}`}
                    className="mt-2 break-words text-sm"
                  >
                    {b.name} · {b.batches} fournées · {b.tempCelsius} °C{" "}
                    {b.isFirmOrder
                      ? `· Commande ferme${b.pickupDeadlineHour ? ` avant ${b.pickupDeadlineHour}h` : ""}`
                      : "· Vitrine"}
                    {b.deadlineRisk ? " · délai serré" : ""}
                  </p>
                ))}
                {!w.batches.length && (
                  <p className="mt-2 text-xs text-[var(--pg-muted)]">
                    Aucune fournée.
                  </p>
                )}
              </article>
            ))}
          </div>
          <section className="rounded-lg border p-3">
            <h3 className="font-bold">Feuille de préparation J-1</h3>
            {waves.overnightPrep.length ? (
              waves.overnightPrep.map((x) => (
                <p key={x.productId} className="mt-2 text-sm">
                  {x.productName} · {x.stepLabel} ({x.restingHours} h) ·{" "}
                  {fmt(x.totalUnits)} {x.unit} · {x.recommendedStartJMinus1}
                </p>
              ))
            ) : (
              <p className="mt-2 text-sm text-[var(--pg-muted)]">
                Aucune préparation la veille requise.
              </p>
            )}
          </section>
        </div>
      )}
    </section>
  );
}
function Kpi({
  label,
  value,
  sub,
}: {
  label: string;
  value: string;
  sub: string;
}) {
  return (
    <div className="min-w-0 rounded-lg border bg-[var(--pg-bg)]/40 p-3">
      <p className="text-xs text-[var(--pg-muted)]">{label}</p>
      <p className="break-words font-bold">{value}</p>
      <p className="break-words text-xs text-[var(--pg-muted)]">{sub}</p>
    </div>
  );
}
