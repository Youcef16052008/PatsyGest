"use client";
/* eslint-disable react-hooks/preserve-manual-memoization -- JSON snapshots are parsed immutably for React 19 external-store safety. */
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import Link from "next/link";
import type { DailyProductionSummary } from "@/lib/daily-production";
import type { DashboardSale } from "@/lib/dashboard-insights";
import type {
  MultiShopClosing,
  MultiShopSale,
} from "@/lib/multi-boutique-analytics";
import {
  allocateProductionAcrossShops,
  applyStrategyPreset,
  applyCloudStockContext,
  buildFlowDecisionCards,
  buildFlowOptimizationInputFromDemo,
  buildFlowOptimizationInputFromWorkspace,
  buildMultiBoutiqueVelocityInputs,
  buildShowcaseRescueInputsFromWorkspace,
  buildStockRunwayInputsFromWorkspace,
  computeMonthlyRoiSummary,
  evaluateMarginSentinel,
  computeShowcaseRescueReport,
  computeStockRunwayRadar,
  DEFAULT_FLOW_STRATEGY_CONFIG,
  FLOW_AUDIT_EVENT,
  FLOW_AUDIT_STORAGE_PREFIX,
  FLOW_STRATEGY_EVENT,
  FLOW_STRATEGY_PRESETS,
  FLOW_STRATEGY_STORAGE_PREFIX,
  mergeFlowAuditLogs,
  optimizeCashConstrainedPurchasing,
  optimizeProductionMix,
  reconcileFlowDecisionsWithActuals,
  recordFlowDecision,
  sanitizeFlowAuditLog,
  sanitizeFlowStrategyConfig,
  saveFlowStrategyConfig,
  type FlowDecisionCard,
  type FlowDecisionSource,
  type FlowStrategyConfig,
  type FlowStrategyPreset,
  type FlowOptimizationResult,
  type MarginSentinelItem,
} from "@/lib/flow-engine";
import {
  loadFlowAuditCloud,
  loadFlowContextCloud,
  loadFlowRoiMensuelCloud,
  loadFlowStrategyCloud,
  saveFlowStrategyCloud,
  upsertFlowDecisionCloud,
} from "@/lib/actions-flow-audit";
import { whatsappUrl } from "@/lib/whatsapp";
import {
  dinars,
  plusJours,
  type StockArticle,
  type StockLot,
  type WorkspaceSite,
} from "@/lib/workspace-data";
import { useOptionalDemoWorkspace } from "../demo-workspace";
import { navigateDashboardTab } from "../dashboard-shell-tabs";
import FlowPlanningOptimizer from "./flow-planning-optimizer";
export interface FlowDecisionCenterProps {
  compact?: boolean;
  mode: "demo" | "supabase";
  scopeKey: string;
  shop: string;
  today: string;
  articles:
    | (StockArticle & { prixTTC?: number; origine?: "recette" | "revente" })[]
    | null;
  lots: StockLot[] | null;
  sales: DashboardSale[] | null;
  unitCostsByArticleId: Record<string, number | null>;
  dailyProduction?: DailyProductionSummary | null;
  closings?: readonly MultiShopClosing[];
  sites?: WorkspaceSite[] | null;
  multiShopSales?: MultiShopSale[] | null;
  canViewMoney?: boolean;
}
type Tab = "decisions" | "optimizer" | "runway" | "rescue" | "strategy";
const sources: Record<FlowDecisionSource, string> = {
  optimizer: "Arbitrage fournées",
  bottleneck: "Goulots production",
  stock_f2: "Radar stock",
  rescue_f3: "Sauvetage vitrine",
  margin_f1: "Sentinelle marge",
};
function auditSub(cb: () => void) {
  window.addEventListener("storage", cb);
  window.addEventListener(FLOW_AUDIT_EVENT, cb);
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener(FLOW_AUDIT_EVENT, cb);
  };
}
function stratSub(cb: () => void) {
  window.addEventListener("storage", cb);
  window.addEventListener(FLOW_STRATEGY_EVENT, cb);
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener(FLOW_STRATEGY_EVENT, cb);
  };
}
export default function FlowDecisionCenter(p: FlowDecisionCenterProps) {
  const demo = useOptionalDemoWorkspace(),
    state = p.mode === "demo" ? (demo?.data ?? null) : null;
  const [tab, setTab] = useState<Tab>("decisions"),
    [hour, setHour] = useState<number | null>(null),
    [message, setMessage] = useState(""),
    [cloud, setCloud] = useState(false);
  const [cloudRoi, setCloudRoi] = useState<{
    scope: string;
    data: NonNullable<Awaited<ReturnType<typeof loadFlowRoiMensuelCloud>>["data"]>;
  } | null>(null);
  const [cloudContext, setCloudContext] = useState<{ scope: string; data: Record<string, unknown> } | null>(null);
  useEffect(() => {
    if (p.mode !== "supabase") return;
    let active = true;
    void loadFlowContextCloud().then((result) => {
      if (active) setCloudContext(result.ok ? { scope: p.scopeKey, data: result.data } : null);
    });
    return () => { active = false; };
  }, [p.mode, p.scopeKey]);
  const context = p.mode === "supabase" && cloudContext?.scope === p.scopeKey ? cloudContext.data : null;
  const auditKey = FLOW_AUDIT_STORAGE_PREFIX + p.scopeKey,
    getAudit = useCallback(() => {
      try {
        return window.localStorage.getItem(auditKey) ?? "[]";
      } catch {
        return "[]";
      }
    }, [auditKey]),
    rawAudit = useSyncExternalStore(auditSub, getAudit, () => "[]"),
    entries = useMemo(() => {
      try {
        return sanitizeFlowAuditLog(JSON.parse(rawAudit));
      } catch {
        return [];
      }
    }, [rawAudit]);
  const strategyKey = FLOW_STRATEGY_STORAGE_PREFIX + p.scopeKey,
    getStrategy = useCallback(() => {
      try {
        return window.localStorage.getItem(strategyKey) ?? "";
      } catch {
        return "";
      }
    }, [strategyKey]),
    rawStrategy = useSyncExternalStore(stratSub, getStrategy, () => ""),
    config = useMemo<FlowStrategyConfig>(() => {
      try {
        return rawStrategy
          ? sanitizeFlowStrategyConfig(JSON.parse(rawStrategy))
          : DEFAULT_FLOW_STRATEGY_CONFIG;
      } catch {
        return DEFAULT_FLOW_STRATEGY_CONFIG;
      }
    }, [rawStrategy]);
  useEffect(() => {
    if (p.mode !== "supabase" || p.compact) return;
    let active = true;
    void Promise.all([loadFlowAuditCloud(), loadFlowStrategyCloud()]).then(
      ([a, s]) => {
        if (!active) return;
        if (a.ok) {
          setCloud(true);
          const localRaw = window.localStorage.getItem(auditKey) ?? "[]";
          let local: unknown = [];
          try {
            local = JSON.parse(localRaw);
          } catch {
            local = [];
          }
          const localEntries = sanitizeFlowAuditLog(local);
          const cloudById = new Map(
            a.entries.map((entry) => [entry.decisionId, entry]),
          );
          const localWins = localEntries.filter((entry) => {
            const cloudEntry = cloudById.get(entry.decisionId);
            return !cloudEntry || entry.recordedAt >= cloudEntry.recordedAt;
          });
          const merged = mergeFlowAuditLogs(localEntries, a.entries);
          if (localWins.length > 0) {
            void Promise.all(
              localWins.map((entry) => upsertFlowDecisionCloud(entry)),
            );
          }
          window.localStorage.setItem(auditKey, JSON.stringify(merged));
          window.dispatchEvent(new CustomEvent(FLOW_AUDIT_EVENT));
        }
        if (s.ok && s.config) saveFlowStrategyConfig(p.scopeKey, s.config);
      },
    );
    return () => {
      active = false;
    };
  }, [p.mode, p.compact, p.scopeKey, auditKey]);
  const updateStrategy = (next: FlowStrategyConfig) => {
    const clean = saveFlowStrategyConfig(p.scopeKey, next);
    if (p.mode === "supabase") void saveFlowStrategyCloud(clean);
  };
  const roi = useMemo(
    () => computeMonthlyRoiSummary(entries, p.today),
    [entries, p.today],
  );
  const roiScope = `${p.scopeKey}:${p.today.slice(0, 7)}`;
  useEffect(() => {
    if (p.mode !== "supabase") return;
    let active = true;
    void loadFlowRoiMensuelCloud(p.today.slice(0, 7)).then((result) => {
      if (active) setCloudRoi(result.ok ? { scope: roiScope, data: result.data } : null);
    });
    return () => { active = false; };
  }, [p.mode, p.today, roiScope, rawAudit]);
  const serverRoi = cloudRoi?.scope === roiScope ? cloudRoi.data : null;
  const actual = useMemo(
    () =>
      reconcileFlowDecisionsWithActuals({
        entries,
        todayIso: p.today,
        sales: p.sales ?? [],
        closings: p.closings ?? [],
        unitPricesByArticleId: Object.fromEntries(
          (p.articles ?? []).map((a) => [a.id, a.prixTTC ?? 0]),
        ),
      }),
    [entries, p.today, p.sales, p.closings, p.articles],
  );
  const money = p.canViewMoney ?? true;
  const optState = useMemo(() => {
    if (p.mode === "demo") {
      if (!state)
        return {
          result: null,
          missing: ["Espace de démonstration indisponible."],
          warnings: [],
        };
      const input = buildFlowOptimizationInputFromDemo({
        state,
        targetDate: plusJours(p.today, 1),
        strategyConfig: config,
        closings: p.closings,
      });
      if (
        input.products.some(
          (item) =>
            !Number.isFinite(item.unitCostDa) ||
            item.unitCostDa <= 0 ||
            !Number.isFinite(item.sellingPriceDa) ||
            item.sellingPriceDa <= 0,
        )
      )
        return {
          result: null,
          missing: ["Prix ou coût manquant pour un produit de démonstration."],
          warnings: [],
        };
      return {
        result: optimizeProductionMix(input),
        missing: [],
        warnings: [],
      };
    }
    if (p.mode === "supabase") {
      if (!context)
        return {
          result: null,
          missing: ["Le contexte Supabase n'est pas disponible."],
          warnings: [],
        };
      const built = buildFlowOptimizationInputFromWorkspace({
        today: plusJours(p.today, 1),
        articles: p.articles ?? [],
        lots: p.lots ?? [],
        sales: p.sales ?? [],
        unitCostsByArticleId: p.unitCostsByArticleId,
        snapshot: context,
        strategyConfig: config,
      });
      if (!built.input)
        return {
          result: null,
          missing: built.missing,
          warnings: built.warnings,
        };
      return {
        result: optimizeProductionMix(built.input),
        missing: [],
        warnings: built.warnings,
      };
    }
    return {
      result: null,
      missing: ["Mode non pris en charge."],
      warnings: [],
    };
  }, [
    p.mode,
    state,
    context,
    p.today,
    p.articles,
    p.lots,
    p.sales,
    p.unitCostsByArticleId,
    config,
    p.closings,
  ]);
  const opt = optState.result;
  const runway = useMemo(() => {
    if (!p.articles || !p.lots || (p.mode === "supabase" && !context)) return null;
    const inputs = buildStockRunwayInputsFromWorkspace({
      today: p.today,
      horizonDays: config.runwayHorizonDays,
      articles: p.articles,
      lots: p.lots,
      sales: p.sales ?? [],
      demoState: state,
      isDemo: p.mode === "demo",
      snapshot: p.mode === "supabase" ? context : null,
      unitCostsByArticleId: p.unitCostsByArticleId,
    });
    return computeStockRunwayRadar({
      ingredients: p.mode === "supabase" ? applyCloudStockContext(inputs, context!) : inputs,
      horizonDays: config.runwayHorizonDays, shopName: p.shop,
    });
  }, [p.articles, p.lots, p.sales, p.today, p.shop, p.mode, context, config.runwayHorizonDays, state, p.unitCostsByArticleId]);
  const cash = useMemo(
    () =>
      runway
        ? optimizeCashConstrainedPurchasing({
            runway,
            cashBudgetDa: config.purchasingCashBudgetDa,
            bottlenecks: opt?.bottlenecks,
            shopName: p.shop,
          })
        : null,
    [runway, config.purchasingCashBudgetDa, opt, p.shop],
  );
  const rescue = useMemo(
    () =>
      p.articles && p.lots
        ? computeShowcaseRescueReport({
            products: buildShowcaseRescueInputsFromWorkspace({
              today: p.today,
              articles: p.articles,
              lots: p.lots,
              sales: p.sales ?? [],
              unitCostsByArticleId: p.unitCostsByArticleId,
              dailyProduction: p.dailyProduction,
              closings: p.closings,
            }),
            currentHour: hour ?? new Date().getHours(),
            salesHistoryDays: typeof context?.sales_history_days === "number"
              ? context.sales_history_days
              : new Set((p.sales ?? []).map((sale) => sale.date.slice(0, 10)).filter((date) => date >= plusJours(p.today, -90) && date <= p.today)).size,
            costFloorMultiplier: config.costFloorMultiplier,
          })
        : null,
    [
      p.articles,
      p.lots,
      p.sales,
      p.unitCostsByArticleId,
      p.dailyProduction,
      p.closings,
      p.today,
      hour,
      config.costFloorMultiplier,
      context,
    ],
  );
  const margins = useMemo<MarginSentinelItem[]>(() => {
    const result = evaluateMarginSentinel({
      targetMinMarginPct: config.minMarginPct,
      products: (p.articles ?? []).filter((a) => a.niveau === "produit").map((a) => ({
        articleId: a.id, name: a.nom, sellingPriceDa: a.prixTTC ?? 0,
        unitCostDa: p.unitCostsByArticleId[a.id],
        estimatedMonthlyUnits: 0,
      })),
    });
    return [...result.alerts, ...result.missingDataItems];
  }, [p.articles, p.unitCostsByArticleId, config.minMarginPct]);
  const href = useMemo(() => {
    const text = cash?.whatsappOrderText ?? runway?.whatsappOrderText;
    return text ? whatsappUrl("", text) : null;
  }, [cash, runway]);
  const cards = useMemo(
    () =>
      buildFlowDecisionCards({
        today: p.today,
        optimization: opt,
        runway,
        rescue,
        marginAlerts: margins,
        auditLog: entries,
        supplierWhatsappHref: href,
      }),
    [p.today, opt, runway, rescue, margins, entries, href],
  );
  const pending = cards.filter((c) => c.status === "propose");
  const multi = useMemo(
    () =>
      opt && p.sites && p.lots
        ? allocateProductionAcrossShops({
            rows: opt.rows,
            boutiques: buildMultiBoutiqueVelocityInputs({
              today: p.today,
              sites: p.sites,
              multiShopSales: p.multiShopSales ?? [],
              lots: p.lots,
            }),
          })
        : null,
    [opt, p.sites, p.lots, p.today, p.multiShopSales],
  );
  const decide = (card: FlowDecisionCard, status: "valide" | "ignore") => {
    const e = {
      decisionId: card.id,
      decisionKey: card.id,
      confidence: card.confidence,
      date: card.date,
      recordedAt: new Date().toISOString(),
      source: card.source,
      title: card.title,
      impactDa: card.impactDa,
      status,
    };
    recordFlowDecision(p.scopeKey, e);
    if (p.mode === "supabase") void upsertFlowDecisionCloud(e).then(async (result) => {
      if (!result.ok) {
        setMessage("Enregistré sur cet appareil seulement. La synchronisation a échoué.");
        return;
      }
      const updated = await loadFlowRoiMensuelCloud(p.today.slice(0, 7));
      if (updated.ok) setCloudRoi({ scope: roiScope, data: updated.data });
    });
    setMessage(
      status === "valide"
        ? "Décision enregistrée dans le journal ROI."
        : "Décision classée comme ignorée.",
    );
  };
  if (p.compact) {
    const top = pending[0] ?? cards[0];
    return (
      <section className="min-w-0 rounded-xl border border-[var(--pg-border)] bg-[var(--pg-surface)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-bold uppercase tracking-wide">
              Qodra Flow · {FLOW_STRATEGY_PRESETS[config.preset].label} · Estimation
              validée ce mois : {dinars(serverRoi?.estimatedDa ?? roi.validatedGainDa, false)} ·{" "}
              {pending.length} décision(s) à arbitrer
            </p>
            <p className="mt-1 break-words text-sm">
              {top?.title ?? "Atelier équilibré : aucun arbitrage urgent."}
              {top && (
                <span className="ms-2 font-bold text-emerald-700">
                  +{dinars(top.impactDa, false)}
                </span>
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={() =>
              navigateDashboardTab({
                tab: "conseils",
                focusElementId: "qodra-flow-center",
              })
            }
            className="pg-button shrink-0 text-xs"
          >
            Ouvrir Qodra Flow →
          </button>
        </div>
      </section>
    );
  }
  const tabs: { id: Tab; label: string; count?: number }[] = [
    { id: "decisions", label: "Décisions & ROI", count: pending.length },
    { id: "optimizer", label: "Fournées & Vagues" },
    {
      id: "runway",
      label: `Stock J+${config.runwayHorizonDays} & Cash`,
      count: runway?.urgentItems.length,
    },
    { id: "rescue", label: "Vitrine 17h", count: rescue?.items.length },
    { id: "strategy", label: "Stratégie & Boutiques" },
  ];
  return (
    <section
      id="qodra-flow-center"
      className="min-w-0 space-y-4 rounded-2xl border border-[var(--pg-border)] bg-[var(--pg-surface)] p-4 sm:p-5"
    >
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-[var(--pg-muted)]">
            Qodra Flow · {FLOW_STRATEGY_PRESETS[config.preset].label} · {p.shop}
            {cloud ? " · Sync Cloud active" : ""}
          </p>
          <h2 className="mt-1 text-xl font-bold">
            Centre de Décision &amp; ROI Vérifié
          </h2>
          <p className="mt-1 text-xs text-[var(--pg-muted)]">
            Optimisation déterministe, achats sous plafond cash, ventilation
            boutiques et contrôle du réalisé.
          </p>
        </div>
        <Link
          href="/planning#flow-optimizer"
          className="rounded-lg border px-3 py-2 text-xs font-semibold"
        >
          Planning Labo →
        </Link>
      </header>
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
        <Metric
          label="Montant réalisé enregistré"
          value={p.mode === "supabase" && !serverRoi ? "Indisponible" : dinars(serverRoi?.realizedDa ?? actual.realizedTotalDa, false)}
          sub={`Estimé ${dinars(serverRoi?.estimatedDa ?? roi.validatedGainDa, false)} · à confirmer`}
        />
        <Metric
          label="Décisions à arbitrer"
          value={`${pending.length} / ${cards.length}`}
          sub={`Potentiel +${dinars(
            pending.reduce((s, c) => s + c.impactDa, 0),
            false,
          )}`}
        />
        <Metric
          label="Goulot n°1 du jour"
          value={
            opt?.primaryBottleneck?.resourceName ??
            runway?.urgentItems[0]?.name ??
            "Atelier fluide"
          }
          sub={
            opt?.primaryBottleneck?.isBinding
              ? `+${dinars(opt.primaryBottleneck.marginalUnlockGainDa, false)} déblocable`
              : "Aucune saturation bloquante"
          }
        />
        <Metric
          label="Cash vitrine sauvable"
          value={dinars(rescue?.totalRescuableCashDa ?? 0, false)}
          sub={`${rescue?.totalProbableUnsoldUnits ?? 0} pièce(s) à risque`}
        />
      </div>
      <nav
        role="tablist"
        aria-label="Modules Qodra Flow"
        className="flex flex-wrap gap-1.5 border-b pb-3"
      >
        {tabs.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`rounded-lg px-3 py-2 text-xs font-semibold ${tab === t.id ? "bg-slate-900 text-white" : "border"}`}
          >
            {t.label}
            {t.count ? ` (${t.count})` : ""}
          </button>
        ))}
      </nav>
      {message && (
        <p
          role="status"
          className="rounded-lg bg-emerald-50 p-2 text-sm text-emerald-800"
        >
          {message}
        </p>
      )}
      {tab === "decisions" && (
        <div className="space-y-4">
          <div className="space-y-2">
            {cards.length ? (
              cards.map((c) => (
                <article
                  key={c.id}
                  className="flex min-w-0 flex-wrap items-start justify-between gap-3 rounded-xl border p-3"
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-[11px] font-bold uppercase text-[var(--pg-muted)]">
                      {c.severity} · {sources[c.source]} · {c.status} · {c.confidence === "missing_data" ? "Données manquantes" : c.confidence === "cold_start" ? "À confirmer" : "Données disponibles"}
                    </p>
                    <h3 className="mt-1 break-words text-sm font-bold">
                      {c.title}
                    </h3>
                    <p className="mt-1 break-words text-xs text-[var(--pg-muted)]">
                      {c.constatChiffre}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    <strong dir="ltr" className="text-sm text-emerald-700">
                      +{dinars(c.impactDa, false)}
                    </strong>
                    {c.status === "propose" && (
                      <>
                        <button
                          type="button"
                          className="pg-button text-xs"
                          onClick={() => decide(c, "valide")}
                        >
                          Valider
                        </button>
                        <button
                          type="button"
                          className="rounded-lg border px-2 py-1 text-xs"
                          onClick={() => decide(c, "ignore")}
                        >
                          Ignorer
                        </button>
                      </>
                    )}
                    {c.whatsappHref && (
                      <a
                        href={c.whatsappHref}
                        target="_blank"
                        rel="noreferrer"
                        className="rounded-lg bg-emerald-700 px-2 py-1 text-xs text-white"
                      >
                        WhatsApp
                      </a>
                    )}
                    {c.actionHref && (
                      <Link
                        href={c.actionHref}
                        className="rounded-lg border px-2 py-1 text-xs"
                      >
                        Ouvrir →
                      </Link>
                    )}
                  </div>
                </article>
              ))
            ) : (
              <p className="rounded-xl border border-dashed p-5 text-center text-sm">
                Aucune décision urgente en attente.
              </p>
            )}
          </div>
          <section className="rounded-xl border bg-[var(--pg-bg)]/40 p-3">
            <div className="flex flex-wrap justify-between gap-2">
              <div>
                <h3 className="font-bold">
                  Journal ROI : estimé vs réalisé ({roi.monthPrefix})
                </h3>
                <p className="text-xs text-[var(--pg-muted)]">
                  Les estimations restent distinctes des montants réalisés enregistrés.
                </p>
              </div>
              <p className="font-bold text-emerald-700">
                Réalisé : {p.mode === "supabase" && !serverRoi ? "Indisponible" : dinars(serverRoi?.realizedDa ?? actual.realizedTotalDa, false)}
              </p>
            </div>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[540px] text-start text-xs">
                <thead>
                  <tr className="border-b text-[var(--pg-muted)]">
                    <th className="p-2">Date</th>
                    <th className="p-2">Décision</th>
                    <th className="p-2 text-end">Estimé</th>
                    <th className="p-2 text-end">Réalisé</th>
                    <th className="p-2">Vérification</th>
                  </tr>
                </thead>
                <tbody>
                  {actual.entries.map((x) => (
                    <tr key={x.entry.decisionId} className="border-b">
                      <td className="p-2">{x.entry.date}</td>
                      <td className="p-2">{x.entry.title}</td>
                      <td className="p-2 text-end">
                        {dinars(x.plannedImpactDa, false)}
                      </td>
                      <td className="p-2 text-end">
                        {x.verificationStatus === "en_cours"
                          ? "En attente"
                          : dinars(x.realizedImpactDa, false)}
                      </td>
                      <td className="p-2">{x.verificationNote}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}
      {tab === "optimizer" &&
        (p.mode === "supabase" ? (
          optState.result ? (
            <ProductionOptimizerView
              opt={optState.result}
              warnings={optState.warnings}
              canViewMoney={money}
            />
          ) : (
            <MissingDataPrompt
              title="Optimiseur de production indisponible"
              items={optState.missing}
            />
          )
        ) : state ? (
          <FlowPlanningOptimizer
            mode="demo"
            scopeKey={p.scopeKey}
            demoState={state}
            targetDate={plusJours(p.today, 1)}
            canViewMoney={money}
            canEdit
            embeddedInDashboard
            onDemoSaveState={demo?.save}
            onNotify={setMessage}
          />
        ) : (
          <div className="rounded-xl border p-4">
            <p className="font-bold">
              Optimiseur et vagues four disponibles dans Planning.
            </p>
            <Link
              href="/planning#flow-optimizer"
              className="pg-button mt-2 inline-flex text-xs"
            >
              Ouvrir Planning →
            </Link>
          </div>
        ))}
      {tab === "runway" && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3">
            <div>
              <h3 className="font-bold">
                Radar matières &amp; arbitrage budget cash
              </h3>
              <p className="text-xs text-[var(--pg-muted)]">
                Sélection sous plafond pour sécuriser les besoins prioritaires.
              </p>
            </div>
            <label className="text-xs font-semibold">
              Plafond cash (DA){" "}
              <input
                type="number"
                min="0"
                step="1000"
                placeholder="Illimité"
                value={config.purchasingCashBudgetDa ?? ""}
                onChange={(e) =>
                  updateStrategy({
                    ...config,
                    purchasingCashBudgetDa: e.target.value
                      ? Number(e.target.value)
                      : null,
                  })
                }
                className="ms-1 w-32 rounded border px-2 py-1"
              />
            </label>
          </div>
          {cash?.isCashConstrained && (
            <p className="rounded-lg bg-amber-50 p-3 text-sm">
              Mode Cash Serré actif · {dinars(cash.budgetUsedDa, false)} alloués
              sur {dinars(cash.cashBudgetDa ?? 0, false)} · reportés :{" "}
              {cash.deferredItems
                .map((x) => `${x.deferredPacks} × ${x.packLabel} ${x.name}`)
                .join(" · ")}
            </p>
          )}
          {runway?.items.length ? (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[700px] text-start text-sm">
                <thead>
                  <tr className="border-b text-xs">
                    <th className="p-2">Matière</th>
                    <th className="p-2 text-end">Stock</th>
                    <th className="p-2 text-end">Projection</th>
                    <th className="p-2">Conditionnement</th>
                    <th className="p-2 text-end">Budget</th>
                  </tr>
                </thead>
                <tbody>
                  {runway.items.map((i) => (
                    <tr key={i.articleId} className="border-b">
                      <td className="p-2">
                        {i.name}
                        <div className="text-xs text-[var(--pg-muted)]">
                          {i.coveredByOnOrder ? i.reason : `${i.severity} · ${i.code}`}
                        </div>
                      </td>
                      <td className="p-2 text-end">
                        {i.usableStock} {i.unit}
                      </td>
                      <td className="p-2 text-end">
                        {i.projectedStockAtHorizon} {i.unit}
                      </td>
                      <td className="p-2">
                        {i.wholesalePack.packCount
                          ? `${i.wholesalePack.packCount} × ${i.wholesalePack.packLabel}`
                          : i.coveredByOnOrder ? "Livraison à confirmer" : "Stock suffisant"}
                      </td>
                      <td className="p-2 text-end">
                        {dinars(i.wholesalePack.estimatedCostDa, false)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-sm text-[var(--pg-muted)]">
              {p.mode === "supabase" && !context ? "Les données de stock sont indisponibles. Réessayez." : "Aucune matière première à surveiller."}
            </p>
          )}
          {cash?.whatsappOrderText && (
            <a
              href={whatsappUrl("", cash.whatsappOrderText)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex rounded-lg bg-emerald-700 px-3 py-2 text-xs font-bold text-white"
            >
              Commander sur WhatsApp
            </a>
          )}
        </div>
      )}
      {tab === "rescue" && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-bold">
                Sauvetage vitrine 17h &amp; auto-ajustement
              </h3>
              <p className="text-xs text-[var(--pg-muted)]">
                Plancher coût ×{config.costFloorMultiplier.toFixed(2)}.
              </p>
            </div>
            <div className="flex gap-2">
              {[null, 17, 19].map((h) => (
                <button
                  key={String(h)}
                  type="button"
                  onClick={() => setHour(h)}
                  className="rounded border px-2 py-1 text-xs"
                >
                  {h === null ? "Actuel" : "Simulation " + h + "h"}
                </button>
              ))}
            </div>
          </div>
          {rescue?.items.length ? (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[650px] text-start text-sm">
                <thead>
                  <tr className="border-b text-xs">
                    <th className="p-2">Produit</th>
                    <th className="p-2 text-end">Risque</th>
                    <th className="p-2 text-end">Plancher</th>
                    <th className="p-2 text-end">Promo</th>
                    <th className="p-2 text-end">Cash sauvable</th>
                  </tr>
                </thead>
                <tbody>
                  {rescue.items.map((i) => (
                    <tr key={i.articleId} className="border-b">
                      <td className="p-2">
                        {i.name}
                        <div className="text-xs text-[var(--pg-muted)]">
                          {i.reason}
                        </div>
                      </td>
                      <td className="p-2 text-end">
                        {i.probableUnsoldQty} {i.unit}
                      </td>
                      <td className="p-2 text-end">
                        {i.missingPricingData ? "Coût ou prix manquant" : dinars(i.costFloorPriceDa, false)}
                      </td>
                      <td className="p-2 text-end">
                        {i.missingPricingData
                          ? "À compléter"
                          : i.recommendedDiscountPct
                            ? `${dinars(i.recommendedPromoPriceDa, false)} · -${i.recommendedDiscountPct}%`
                            : "Aucune réduction conseillée"}
                      </td>
                      <td className="p-2 text-end">
                        {dinars(i.estimatedRescueCashDa, false)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-sm text-[var(--pg-muted)]">
              Aucun risque détecté pour cet horaire.
            </p>
          )}
        </div>
      )}
      {tab === "strategy" && (
        <div className="space-y-4">
          <h3 className="font-bold">
            Stratégies sans code &amp; contraintes opérationnelles
          </h3>
          <div className="grid gap-2 sm:grid-cols-3">
            {(Object.keys(FLOW_STRATEGY_PRESETS) as FlowStrategyPreset[]).map(
              (id) => (
                <button
                  key={id}
                  type="button"
                  onClick={() =>
                    updateStrategy(applyStrategyPreset(config, id))
                  }
                  className={`rounded-xl border p-3 text-start ${config.preset === id ? "border-violet-500 bg-violet-50" : ""}`}
                >
                  <strong className="text-sm">
                    {FLOW_STRATEGY_PRESETS[id].label}
                  </strong>
                  <p className="mt-1 text-xs text-[var(--pg-muted)]">
                    {FLOW_STRATEGY_PRESETS[id].shortDescription}
                  </p>
                </button>
              ),
            )}
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <label className="text-xs">
              Plancher variété
              <input
                type="range"
                min="0"
                max="2"
                value={config.minVarietyFloor}
                onChange={(e) =>
                  updateStrategy({
                    ...config,
                    minVarietyFloor: Number(e.target.value),
                  })
                }
                className="block w-full"
              />
            </label>
            <label className="text-xs">
              Max fournées / produit
              <input
                type="range"
                min="1"
                max="14"
                value={config.maxBatchesPerProduct}
                onChange={(e) =>
                  updateStrategy({
                    ...config,
                    maxBatchesPerProduct: Number(e.target.value),
                  })
                }
                className="block w-full"
              />
            </label>
            <label className="text-xs">
              Seuil de marge
              <input
                type="range"
                min="20"
                max="75"
                step="5"
                value={config.minMarginPct}
                onChange={(e) =>
                  updateStrategy({
                    ...config,
                    minMarginPct: Number(e.target.value),
                  })
                }
                className="block w-full"
              />
            </label>
            <label className="text-xs">
              Horizon stock
              <select
                value={config.runwayHorizonDays}
                onChange={(e) =>
                  updateStrategy({
                    ...config,
                    runwayHorizonDays: Number(e.target.value),
                  })
                }
                className="block w-full rounded border p-2"
              >
                <option value="2">J+2</option>
                <option value="3">J+3</option>
                <option value="5">J+5</option>
                <option value="7">J+7</option>
              </select>
            </label>
            <label className="text-xs">
              Calendrier DZ
              <select
                value={config.calendarMode}
                onChange={(e) =>
                  updateStrategy({
                    ...config,
                    calendarMode: e.target
                      .value as FlowStrategyConfig["calendarMode"],
                  })
                }
                className="block w-full rounded border p-2"
              >
                <option value="auto">Auto</option>
                <option value="normal">Standard</option>
                <option value="weekend_dz">Week-end DZ</option>
                <option value="ramadan">Ramadan (+45 %)</option>
                <option value="aid">Aïd (+80 %)</option>
              </select>
            </label>
            <label className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={config.enableAutoTrimFeedback}
                onChange={(e) =>
                  updateStrategy({
                    ...config,
                    enableAutoTrimFeedback: e.target.checked,
                  })
                }
              />
              Auto-réduction après invendus
            </label>
          </div>
          <section className="rounded-xl border p-3">
            <h4 className="font-bold">Répartition labo central → boutiques</h4>
            {multi?.rows.length ? (
              <div className="mt-2 overflow-x-auto">
                <table className="w-full min-w-[500px] text-start text-xs">
                  <thead>
                    <tr>
                      <th className="p-2">Produit</th>
                      <th className="p-2">Total labo</th>
                      {multi.rows[0].splits.map((s) => (
                        <th key={s.siteId} className="p-2">
                          {s.siteLabel}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {multi.rows.map((r) => (
                      <tr key={r.productId} className="border-t">
                        <td className="p-2">{r.productName}</td>
                        <td className="p-2">
                          {r.totalUnitsToDistribute} {r.unit}
                        </td>
                        {r.splits.map((s) => (
                          <td key={s.siteId} className="p-2">
                            {s.allocatedUnits} {r.unit} · {s.sharePct}%
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="mt-2 text-xs text-[var(--pg-muted)]">
                Ajoutez des boutiques et des ventes pour activer la ventilation.
              </p>
            )}
          </section>
        </div>
      )}
    </section>
  );
}
function MissingDataPrompt({
  title,
  items,
}: {
  title: string;
  items: readonly string[];
}) {
  return (
    <section className="rounded-xl border border-amber-300 bg-amber-50 p-4">
      <h3 className="font-bold">{title}</h3>
      <ul className="mt-2 list-disc pl-4 text-sm text-amber-900">
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </section>
  );
}

function ProductionOptimizerView({
  opt,
  warnings,
  canViewMoney,
}: {
  opt: FlowOptimizationResult;
  warnings: readonly string[];
  canViewMoney: boolean;
}) {
  return (
    <section className="space-y-3 rounded-xl border p-4">
      <header>
        <h3 className="font-bold">Mix optimal &amp; vagues</h3>
        <p className="mt-1 text-xs text-[var(--pg-muted)]">
          Calculé sur le snapshot réel du {opt.targetDate} ·{" "}
          {opt.algorithm} · {opt.nodesExplored} nœuds ·{" "}
          {opt.solveTimeMs.toFixed(1)} ms.
        </p>
      </header>
      {warnings.length > 0 && (
        <ul className="list-disc pl-4 text-xs text-amber-900">
          {warnings.map((warning) => (
            <li key={warning}>{warning}</li>
          ))}
        </ul>
      )}
      {!canViewMoney && (
        <p className="rounded-lg bg-slate-100 p-2 text-xs">
          Accès financier restreint : quantités et goulots uniquement.
        </p>
      )}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[700px] text-start text-sm">
          <thead>
            <tr className="border-b text-xs">
              <th className="p-2">Produit</th>
              <th className="p-2">Optimal</th>
              <th className="p-2">Total</th>
              {canViewMoney && <th className="p-2 text-end">Marge vitrine</th>}
              {canViewMoney && <th className="p-2 text-end">Marge totale</th>}
              <th className="p-2">Commandes fermes manquantes</th>
            </tr>
          </thead>
          <tbody>
            {opt.rows.map((row) => (
              <tr key={row.productId} className="border-b">
                <td className="p-2">
                  {row.name}
                  <div className="text-xs text-[var(--pg-muted)]">
                    {row.recipeId ?? "sans recette"}
                  </div>
                </td>
                <td className="p-2">{row.optimalShowcaseBatches} fournées</td>
                <td className="p-2">
                  {row.totalUnits} {row.unit}
                </td>
                {canViewMoney && (
                  <td className="p-2 text-end">
                    {dinars(row.showcaseMarginDa, false)}
                  </td>
                )}
                {canViewMoney && (
                  <td className="p-2 text-end">
                    {dinars(row.totalMarginDa, false)}
                  </td>
                )}
                <td className="p-2">{row.firmOrderUnmetBatches}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {opt.primaryBottleneck && (
        <p className="rounded-lg bg-slate-100 p-2 text-xs">
          Goulot n°1 : {opt.primaryBottleneck.resourceName} —{" "}
          {canViewMoney
            ? `+${dinars(opt.primaryBottleneck.marginalUnlockGainDa, false)} déblocable`
            : "quantité déblocable"}
        </p>
      )}
    </section>
  );
}

function Metric({
  label,
  value,
  sub,
}: {
  label: string;
  value: string;
  sub: string;
}) {
  return (
    <div className="min-w-0 rounded-xl border bg-[var(--pg-bg)]/40 p-3">
      <p className="text-xs text-[var(--pg-muted)]">{label}</p>
      <p className="break-words text-lg font-extrabold">{value}</p>
      <p className="break-words text-xs text-[var(--pg-muted)]">{sub}</p>
    </div>
  );
}
