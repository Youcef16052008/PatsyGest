import Link from "next/link";
import {
  computeCashSummary,
  dashboardInsights,
  type DashboardSale,
} from "@/lib/dashboard-insights";
import { computeDashboardExecutiveAnalytics } from "@/lib/dashboard-analytics";
import {
  buildQuickStatusSummary,
  computeDashboardBadgeCounts,
} from "@/lib/dashboard-organizer";
import {
  colonneProduction,
  dateLisible,
  dinars,
  indexLots,
  plusJours,
  quantite,
  stockArticle,
  type ProductionItem,
  type StockArticle,
  type StockLot,
  type VentesJour,
  type WorkspaceSite,
} from "@/lib/workspace-data";
import type {
  MultiShopCake,
  MultiShopClosing,
  MultiShopSale,
  MultiShopTransfer,
} from "@/lib/multi-boutique-analytics";
import { whatsappOrderUrl } from "@/lib/whatsapp";
import { sumOpenCreditsDa, type CreditEntry } from "@/lib/credits";
import type { OwnerPriceAlert } from "@/lib/owner-price-guard";
import { computeDailyProductionAnalytics, type DailyProductionEntry } from "@/lib/daily-production";
import type { ProgressionOnboarding } from "@/lib/onboarding";
import SalesChart from "./sales-chart";
import {
  DailyProductionFlowChart,
  ProfitabilityChart,
  RevenueDonutChart,
  TreasuryMixCard,
} from "./dashboard-charts";
import { AdvisorEnginePanel } from "./advisor-engine-panel";
import B2bWholesalerLedger from "./b2b-wholesaler-ledger";
import CreditsWorkspace from "./credits-workspace";
import CashClosingQuickWidget from "./cash-closing-quick";
import DashboardShellTabs from "./dashboard-shell-tabs";
import EveningZTicketPanel from "./evening-zticket-panel";
import ExpressAttendancePanel from "./express-attendance-panel";
import ExpressOnboarding from "./express-onboarding";
import OwnerPriceAlerts from "./owner-price-alerts";
import KitchenLabScreen from "./kitchen-lab-screen";
import GuidedOnboardingCard from "./guided-onboarding-card";
import { Tr } from "./locale-provider";
import { Icon } from "./workspace-icons";
import { Notice } from "./workspace-ui";
import OwnerDayOverview from "./owner-day-overview";
import MultiBoutiqueHub from "./multi-boutique-hub";
import {
  LabRestockAlerts,
  OfflineOperationsPanel,
} from "./network-ops-suite-panel";
import FlowDecisionCenter from "./flow/flow-decision-center";

export type DashboardUpcomingCake = {
  id: string;
  numero: string;
  /** Rattachée à une boutique : indispensable au pilotage multi-boutiques. */
  siteId?: string | null;
  client: string;
  telephone: string | null;
  eventDate: string;
  portions: number;
  prixTotalDa: number;
  acompteDa: number;
  resteDa: number;
  statut: string;
  notes?: string | null;
};

type CloseStatus = { id: string; site: string; closed: boolean; cashDeclared: boolean }[] | null;

export default function PilotDashboard({
  nom,
  shop,
  today,
  owner,
  articles,
  lots,
  orders,
  series,
  closing,
  sales,
  shopIds,
  estimatedMarginDa = null,
  estimatedMarginPct = null,
  unitCostsByArticleId = {},
  materialUnitCostsByArticleId = {},
  recipeCount,
  upcomingCakes = [],
  cakesAvailable = true,
  mode = "demo",
  scopeKey = "demo",
  ownerPhoneDefault = "",
  initialCredits = [],
  creditsTableAvailable = true,
  initialOwnerAlerts = [],
  dailyEntries = [],
  progression = null,
  sites = null,
  multiShopSales = null,
  multiShopClosings = [],
  multiShopTransfers = [],
  salesTruncated = false,
  actualPurchasesBySite = null,
  onDemoImportPack,
  accountCreatedAtIso: _accountCreatedAtIso = null,
  transfertsEnabled = false,
  caisseEnabled = false,
}: {
  nom: string;
  shop: string;
  today: string;
  owner: boolean;
  articles: (StockArticle & { prixTTC?: number; origine?: "recette" | "revente" })[] | null;
  lots: StockLot[] | null;
  orders: ProductionItem[] | null;
  series: VentesJour[] | null;
  closing: CloseStatus;
  sales: DashboardSale[] | null;
  shopIds: string[] | null;
  estimatedMarginDa?: number | null;
  estimatedMarginPct?: number | null;
  unitCostsByArticleId?: Record<string, number | null>;
  materialUnitCostsByArticleId?: Record<string, number | null>;
  recipeCount?: number;
  upcomingCakes?: DashboardUpcomingCake[];
  cakesAvailable?: boolean;
  mode?: "demo" | "supabase";
  scopeKey?: string;
  ownerPhoneDefault?: string;
  initialCredits?: CreditEntry[];
  creditsTableAvailable?: boolean;
  initialOwnerAlerts?: OwnerPriceAlert[];
  dailyEntries?: DailyProductionEntry[];
  progression?: ProgressionOnboarding | null;
  /** Sites du réseau (boutiques + laboratoire) pour le pilotage multi-boutiques. */
  sites?: WorkspaceSite[] | null;
  accountCreatedAtIso?: string | null;
  transfertsEnabled?: boolean;
  caisseEnabled?: boolean;
  multiShopSales?: MultiShopSale[] | null;
  multiShopClosings?: MultiShopClosing[];
  multiShopTransfers?: MultiShopTransfer[];
  /** Plus de 20 000 tickets sur 60 jours : les agrégats sont suspendus, on le dit. */
  salesTruncated?: boolean;
  actualPurchasesBySite?: Record<string, number> | null;
  onDemoImportPack?: (
    activity: import("@/lib/pack-patisserie-dz").StarterDzActivity,
    tvaRegime: import("@/lib/pack-patisserie-dz").StarterVatRegime,
  ) => void;
}) {
  const insight = dashboardInsights(series, articles, lots, today);
  const closingSiteId = shopIds?.[0] ?? "";
  const closingSiteLabel = sites?.find((s) => s.id === closingSiteId)?.label ?? shop;
  const cashToday = computeCashSummary(
    sales === null
      ? null
      : multiShopSales
        ? multiShopSales.filter((s) => s.siteId === closingSiteId)
        : shopIds?.length === 1
          ? sales
          : null,
    today,
  );
  const todaySales = series?.at(-1);
  const avgTicketToday =
    (todaySales?.tickets ?? 0) > 0 && (todaySales?.ttc ?? 0) > 0
      ? Math.round((todaySales?.ttc ?? 0) / (todaySales?.tickets ?? 1))
      : null;
  const byArticle = indexLots(lots ?? []);
  const low =
    articles && lots
      ? articles
          .map((a) => ({ a, ...stockArticle(a, byArticle.get(a.id) ?? [], today) }))
          .filter((x) => x.signals.length > 0)
      : null;

  const activeCakes = upcomingCakes.filter((c) => c.statut !== "livre" && c.statut !== "annule");
  const totalDepositsCakes = Math.round(
    activeCakes.reduce((sum, c) => sum + Math.max(0, c.acompteDa), 0),
  );
  const totalResteCakes = Math.round(
    activeCakes.reduce((sum, c) => sum + Math.max(0, c.resteDa), 0),
  );
  const todayCakesCount = activeCakes.filter((c) => c.eventDate === today).length;
  const tomorrowIso = plusJours(today, 1);
  const tomorrowCakes = activeCakes.filter((c) => c.eventDate === tomorrowIso);
  const tomorrowCakesBalanceDa = Math.round(
    tomorrowCakes.reduce((sum, c) => sum + Math.max(0, c.resteDa), 0),
  );
  const todayRevenue = todaySales?.ttc ?? 0;
  const cashSalesTodayDa = cashToday?.cashDa ?? todayRevenue;
  const cardOrBaridiSalesTodayDa = (cashToday?.cardDa ?? 0) + (cashToday?.transferDa ?? 0);

  const alreadyClosed = Boolean(closing?.find((c) => c.id === closingSiteId)?.closed);
  const openCreditsTotal = sumOpenCreditsDa(initialCredits);
  const showExpressOnboarding = owner && articles !== null && articles.length === 0;

  const dailyProdSummary =
    owner && articles && lots
      ? computeDailyProductionAnalytics({
          date: today,
          products: articles
            .filter((a) => a.niveau === "produit" && a.origine !== "revente")
            .map((a) => ({
              id: a.id,
              nom: a.nom,
              code: a.code,
              unite: a.unite,
              seuil: a.seuil,
              prixTTC: a.prixTTC ?? 0,
            })),
          entries: dailyEntries,
          lots,
          sales: (sales ?? []).map((s) => ({
            date: s.date,
            totalTTC: s.totalTTC ?? 0,
            lignes: s.lignes,
          })),
          boutiqueSiteIds: shopIds ?? [],
        })
      : null;

  const executive = owner
    ? computeDashboardExecutiveAnalytics({
        today,
        series,
        sales,
        articles,
        lots,
        unitCostsByArticleId,
        openCreditsDa: openCreditsTotal,
        cakeDepositsDa: totalDepositsCakes,
        cakeBalanceDa: totalResteCakes,
      })
    : null;

  const displayedMarginPct = executive?.weightedMarginPct ?? estimatedMarginPct;
  const displayedMarginDa = estimatedMarginDa ?? executive?.estimatedProfit7dDa ?? null;
  const pendingAlertsCount = initialOwnerAlerts.filter((a) => a.traiteStatut === "en_attente").length;

  const marginColor =
    displayedMarginPct == null
      ? "var(--pg-muted)"
      : displayedMarginPct >= 55
        ? "#16a34a"
        : displayedMarginPct >= 40
          ? "#d97706"
          : "#dc2626";

  const stockHealthPct = executive?.stockHealth.healthyPct ?? 100;
  const stockColor =
    stockHealthPct >= 85 ? "#16a34a" : stockHealthPct >= 65 ? "#d97706" : "#dc2626";

  const boutiqueSites = (sites ?? []).filter((s) => s.type === "boutique");
  const digestSites = boutiqueSites.length > 0 ? boutiqueSites : (sites ?? []);
  const hasNetwork = transfertsEnabled && Boolean(sites && sites.length > 0 && articles && lots);

  const tabBadges = computeDashboardBadgeCounts({
    todayCakesCount,
    closingPending: !alreadyClosed,
    boutiquesCount: digestSites.length,
    lowMarginProductsCount: executive?.lowMarginProducts.length ?? 0,
    pendingPriceAlertsCount: pendingAlertsCount,
    lowStockCount: low ? low.length : null,
    openCreditsDa: openCreditsTotal,
  });

  const statusSummary = buildQuickStatusSummary({
    alreadyClosed,
    todayCakesCount,
    lowStockCount: low ? low.length : null,
    openCreditsDa: openCreditsTotal,
  });

  const activeLabOrdersCount =
    orders?.filter((o) => colonneProduction(o.statut) !== "termine").length ?? null;
  const plannedLabOrdersCount = orders?.filter((o) => o.statut === "planifie").length ?? null;

  return (
    <div className="pg-dashboard pg-pilot-home pg-stack">
      {!owner && (
        <header className="pg-dashboard-lead pg-dashboard-lead-compact">
          <div className="pg-dash-copy">
            <p className="pg-kicker pg-dash-identity">{`${shop} · LABORATOIRE`}</p>
            <h1>{`Bonjour ${nom}.`}</h1>
            <p className="pg-page-description pg-dash-description">
              Vos fournées à préparer, commandes spéciales et quantités disponibles en stock.
            </p>
            <div className="pg-dash-hero-actions">
              <Link className="pg-button" href="/production">
                Voir la production
              </Link>
              <Link className="pg-button pg-button-secondary" href="/stocks">
                Voir les stocks
              </Link>
            </div>
          </div>
          <span className="pg-dash-date">
            <Icon name="calendar" size={16} /> {dateLisible(today, "full")}
          </span>
        </header>
      )}

      {owner && executive && (
        <DashboardShellTabs
          badges={tabBadges}
          statusSummary={statusSummary}
          hasNetwork={hasNetwork}
          headerSlot={
            <OwnerDayOverview
              nom={nom}
              shop={shop}
              today={today}
              articles={articles}
              lots={lots}
              cakes={cakesAvailable ? upcomingCakes : null}
              orders={orders}
              series={series}
              creditsDa={openCreditsTotal}
              creditsAvailable={mode === "demo" || creditsTableAvailable}
              section="header"
            />
          }
          alertsSlot={
            <div className="space-y-3">
              <OwnerPriceAlerts
                mode={mode}
                scopeKey={scopeKey}
                initialAlerts={initialOwnerAlerts}
              />
              {showExpressOnboarding && (
                <ExpressOnboarding
                  initialShopName={shop}
                  mode={mode}
                  onDemoImportPack={onDemoImportPack}
                />
              )}
            </div>
          }
          overviewSlot={
            <div className="space-y-5">
              {/* 1. BANDEAU KPI EXÉCUTIF — 4 indicateurs essentiels sans redondance */}
              <section
                aria-label="Indicateurs de performance clés"
                className="pg-dash-kpi-grid grid gap-3 sm:grid-cols-2 xl:grid-cols-4"
              >
                {/* KPI 1 : Ventes du jour + cumul 7j */}
                <Link
                  href="/caisse"
                  className="group rounded-2xl border border-[var(--pg-border)] bg-[var(--pg-surface)] p-4 transition-colors hover:border-[var(--pg-accent)]"
                >
                  <div className="flex items-center justify-between gap-2 text-xs font-medium text-[var(--pg-muted)]">
                    <span>
                      <Tr fr="Ventes du jour" ar="مبيعات اليوم" />
                    </span>
                    {insight.variation !== null && (
                      <span
                        className="font-bold tabular-nums"
                        style={{ color: insight.variation >= 0 ? "#16a34a" : "#dc2626" }}
                      >
                        {insight.variation >= 0 ? "▲ +" : "▼ "}
                        {insight.variation.toFixed(1)} %
                      </span>
                    )}
                  </div>
                  <p className="mt-1.5 text-2xl font-extrabold tracking-tight tabular-nums text-[var(--pg-ink)]">
                    {series ? dinars(todayRevenue, false) : "—"}
                  </p>
                  <p className="mt-1 text-xs tabular-nums text-[var(--pg-muted)]">
                    {series
                      ? `${todaySales?.tickets ?? 0} ticket${(todaySales?.tickets ?? 0) > 1 ? "s" : ""}${
                          avgTicketToday ? ` · moy. ${dinars(avgTicketToday, false)}` : ""
                        }`
                      : "Lecture indisponible"}
                  </p>
                  <p className="mt-1 text-[11px] tabular-nums text-[var(--pg-muted)]">
                    7j :{" "}
                    <strong className="text-[var(--pg-ink)]">
                      {series ? dinars(executive.revenue7dDa, false) : "—"}
                    </strong>
                    {executive.weekGrowthPct !== null
                      ? ` (${executive.weekGrowthPct >= 0 ? "+" : ""}${executive.weekGrowthPct.toFixed(1)} %)`
                      : ""}
                  </p>
                </Link>

                {/* KPI 2 : Marge brute moyenne */}
                <Link
                  href="/recettes"
                  className="group rounded-2xl border border-[var(--pg-border)] bg-[var(--pg-surface)] p-4 transition-colors hover:border-[var(--pg-accent)]"
                >
                  <div className="flex items-center justify-between gap-2 text-xs font-medium text-[var(--pg-muted)]">
                    <span>Marge brute moyenne</span>
                    <span className="font-bold tabular-nums" style={{ color: marginColor }}>
                      {displayedMarginPct !== null
                        ? displayedMarginPct >= 55
                          ? "Saine"
                          : displayedMarginPct >= 40
                            ? "À renforcer"
                            : "Critique"
                        : "Coûts requis"}
                    </span>
                  </div>
                  <div className="mt-1.5 flex items-baseline justify-between gap-2">
                    <p className="text-2xl font-extrabold tracking-tight tabular-nums" style={{ color: marginColor }}>
                      {displayedMarginPct !== null ? `${displayedMarginPct.toFixed(1)} %` : "—"}
                    </p>
                    {displayedMarginDa !== null && (
                      <span className="text-xs font-semibold tabular-nums text-[var(--pg-muted)]">
                        ~{dinars(displayedMarginDa, false)}
                      </span>
                    )}
                  </div>
                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[var(--pg-border)]/45">
                    <div
                      className="h-full rounded-full transition-all"
                      style={{
                        width: `${Math.min(100, Math.max(0, displayedMarginPct ?? 0))}%`,
                        backgroundColor: marginColor,
                      }}
                    />
                  </div>
                  <p className="mt-1.5 text-[11px] tabular-nums text-[var(--pg-muted)]">
                    {executive.weightedFoodCostPct !== null
                      ? `Matières ${executive.weightedFoodCostPct.toFixed(0)} % · ${executive.lowMarginProducts.length} à revoir`
                      : "Renseignez vos recettes pour calculer"}
                  </p>
                </Link>

                {/* KPI 3 : Commandes & gâteaux */}
                <Link
                  href="/cake-design"
                  className="group rounded-2xl border border-[var(--pg-border)] bg-[var(--pg-surface)] p-4 transition-colors hover:border-[var(--pg-accent)]"
                >
                  <div className="flex items-center justify-between gap-2 text-xs font-medium text-[var(--pg-muted)]">
                    <span>
                      <Tr fr="Commandes & gâteaux" ar="الطلبيات والحلويات" />
                    </span>
                    <span className="font-bold tabular-nums text-[#7c3aed]">
                      {todayCakesCount > 0 ? `${todayCakesCount} aujourd’hui` : "Agenda actif"}
                    </span>
                  </div>
                  <p className="mt-1.5 text-2xl font-extrabold tracking-tight tabular-nums text-[var(--pg-ink)]">
                    {activeCakes.length} à livrer
                  </p>
                  <p className="mt-1 text-xs tabular-nums text-[var(--pg-muted)]">
                    Acomptes : <strong className="text-[var(--pg-ink)]">{dinars(totalDepositsCakes, false)}</strong>
                  </p>
                  <p className="mt-1 text-[11px] tabular-nums text-[var(--pg-muted)]">
                    Reste à encaisser :{" "}
                    <strong className="text-[#7c3aed]">{dinars(totalResteCakes, false)}</strong>
                  </p>
                </Link>

                {/* KPI 4 : Santé stock & alertes */}
                <Link
                  href="/stocks?filtre=alerte"
                  className="group rounded-2xl border border-[var(--pg-border)] bg-[var(--pg-surface)] p-4 transition-colors hover:border-[var(--pg-accent)]"
                >
                  <div className="flex items-center justify-between gap-2 text-xs font-medium text-[var(--pg-muted)]">
                    <span>
                      <Tr fr="Alertes stock" ar="تنبيهات المخزون" />
                    </span>
                    <span className="font-bold tabular-nums" style={{ color: stockColor }}>
                      {stockHealthPct} % sain
                    </span>
                  </div>
                  <p className="mt-1.5 text-2xl font-extrabold tracking-tight tabular-nums text-[var(--pg-ink)]">
                    {low === null ? "—" : `${low.length} alerte${low.length > 1 ? "s" : ""}`}
                  </p>
                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[var(--pg-border)]/45">
                    <div
                      className="h-full rounded-full transition-all"
                      style={{ width: `${stockHealthPct}%`, backgroundColor: stockColor }}
                    />
                  </div>
                  <p className="mt-1.5 truncate text-[11px] text-[var(--pg-muted)]">
                    {low === null
                      ? "Stock indisponible"
                      : low.length === 0
                        ? `${executive.stockHealth.totalArticles} références suivies · RAS`
                        : low
                            .slice(0, 2)
                            .map((x) => x.a.nom)
                            .join(", ")}
                  </p>
                </Link>
              </section>

              {/* 2. DIAGRAMMES PRINCIPAUX — Au-dessus de la ligne de flottaison */}
              <div className="grid gap-4 lg:grid-cols-2">
                <SalesChart series={series} />
                <RevenueDonutChart
                  slices={executive.revenueSlices}
                  total7dDa={executive.revenue7dDa}
                />
              </div>

              {/* 3. PRIORITÉS DU JOUR & PRÉPARATION DE DEMAIN */}
              <OwnerDayOverview
                nom={nom}
                shop={shop}
                today={today}
                articles={articles}
                lots={lots}
                cakes={cakesAvailable ? upcomingCakes : null}
                orders={orders}
                series={series}
                creditsDa={openCreditsTotal}
                creditsAvailable={mode === "demo" || creditsTableAvailable}
                section="planning"
              />

              {/* 4. QODRA FLOW — SYNTHÈSE DÉCISIONS & ROI */}
              <FlowDecisionCenter compact mode={mode} scopeKey={scopeKey} shop={shop} today={today}
                articles={articles} lots={lots} sales={sales} unitCostsByArticleId={unitCostsByArticleId}
                dailyProduction={dailyProdSummary} closings={multiShopClosings} sites={sites} multiShopSales={multiShopSales}/>

              {/* 5. SYNTHÈSE DIAGNOSTIC PRO (lien direct vers l’onglet Rentabilité & Conseils) */}
              <AdvisorEnginePanel
                compact
                scopeKey={scopeKey}
                today={today}
                series={series}
                sales={sales}
                articles={articles}
                lots={lots}
                shopIds={shopIds}
                unitCostsByArticleId={unitCostsByArticleId}
                openCreditsDa={openCreditsTotal}
                cakeDepositsDa={totalDepositsCakes}
                cakeBalanceDa={totalResteCakes}
                pendingPriceAlertsCount={pendingAlertsCount}
                estimatedMarginPct={displayedMarginPct}
                dailyProduction={dailyProdSummary}
                recipeCount={recipeCount}
              />
            </div>
          }
          operationsOrdersSlot={
            <section
              id="commandes-a-livrer"
              className="rounded-2xl border border-[var(--pg-border)] bg-[var(--pg-surface)] p-5"
            >
              <div className="mb-4 flex items-baseline justify-between gap-2">
                <div>
                  <h2 className="text-base font-semibold text-[var(--pg-ink)]">
                    Prochaines commandes à livrer
                  </h2>
                  <p className="text-xs text-[var(--pg-muted)]">
                    Mariages, anniversaires · acomptes &amp; suivi WhatsApp
                  </p>
                </div>
                <Link className="text-xs font-medium text-[var(--pg-accent)] hover:underline" href="/cake-design">
                  Tout voir →
                </Link>
              </div>
              {!cakesAvailable ? (
                <Notice kind="warning">
                  La liste des commandes est indisponible ou incomplète. Consultez le module Commandes &amp; Gâteaux.
                </Notice>
              ) : activeCakes.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[var(--pg-border)] p-5 text-center">
                  <p className="text-sm font-semibold text-[var(--pg-ink)]">Aucune commande en attente</p>
                  <p className="mt-1 text-xs text-[var(--pg-muted)]">
                    Enregistrez vos commandes spéciales (mariage, anniversaire) avec acompte.
                  </p>
                  <Link href="/cake-design" className="pg-button pg-button-secondary mt-3">
                    + Ajouter une commande
                  </Link>
                </div>
              ) : (
                <ul className="space-y-2.5">
                  {activeCakes.slice(0, 5).map((c) => {
                    const wa = whatsappOrderUrl({
                      phone: c.telephone,
                      client: c.client,
                      numero: c.numero,
                      eventDate: c.eventDate,
                      parts: c.portions,
                      resteDa: c.resteDa,
                    });
                    return (
                      <li
                        key={c.id}
                        className="rounded-xl border border-[var(--pg-border)]/80 bg-[var(--pg-bg)]/50 p-3 text-sm"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <strong className="text-[var(--pg-ink)]">{c.client}</strong>{" "}
                            <span className="text-xs text-[var(--pg-muted)]">· {c.portions} parts</span>
                            <div className="text-xs text-[var(--pg-muted)]">
                              Retrait :{" "}
                              <strong className="text-[var(--pg-ink)]">{dateLisible(c.eventDate, "full")}</strong>
                              {c.notes ? ` · ${c.notes}` : ""}
                            </div>
                          </div>
                          {wa && (
                            <a
                              href={wa}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-800"
                            >
                              WhatsApp
                            </a>
                          )}
                        </div>
                        <div className="mt-2 flex flex-wrap gap-3 text-xs tabular-nums">
                          <span className="font-semibold text-[#16a34a]">
                            Acompte : {dinars(c.acompteDa, false)}
                          </span>
                          <span
                            className="font-semibold"
                            style={{ color: c.resteDa > 0 ? "#d97706" : "#16a34a" }}
                          >
                            Reste : {dinars(c.resteDa, false)}
                          </span>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          }
          closingWidgetSlot={
            <CashClosingQuickWidget
              today={today}
              shop={`${shop} · ${closingSiteLabel}`}
              mode={mode}
              scopeKey={scopeKey}
              siteId={closingSiteId}
              canSave={cashToday !== null && !salesTruncated}
              expectedCashDa={cashToday?.cashDa ?? 0}
              cardDa={cashToday?.cardDa ?? 0}
              transferDa={cashToday?.transferDa ?? 0}
              totalVentesDa={(cashToday?.cashDa ?? 0) + (cashToday?.cardDa ?? 0) + (cashToday?.transferDa ?? 0)}
              resteEncaisserDa={totalResteCakes + openCreditsTotal}
              tickets={cashToday?.tickets ?? 0}
              alreadyClosed={alreadyClosed}
              ownerPhoneDefault={ownerPhoneDefault}
              role={owner ? "proprietaire" : "vendeur"}
            />
          }
          operationsSecondarySlot={
            <div className="space-y-5">
              {/* Synthèse rapide vitrine & crédits */}
              <div className="grid gap-3 sm:grid-cols-3">
                <Link
                  href="/production"
                  className="rounded-2xl border border-[var(--pg-border)] bg-[var(--pg-surface)] p-4 transition-colors hover:border-[var(--pg-accent)]"
                >
                  <div className="flex items-center justify-between gap-2 text-xs font-medium text-[var(--pg-muted)]">
                    <span>Écoulement vitrine</span>
                    <span className="font-bold tabular-nums text-[#2563eb]">
                      {dailyProdSummary && dailyProdSummary.sellThroughPct !== null
                        ? `${dailyProdSummary.sellThroughPct} % vendu`
                        : `${recipeCount ?? 0} recette(s)`}
                    </span>
                  </div>
                  <p className="mt-1.5 text-xl font-extrabold tabular-nums text-[var(--pg-ink)]">
                    {dailyProdSummary && dailyProdSummary.totalProduced > 0
                      ? `${dailyProdSummary.totalSold} / ${dailyProdSummary.totalProduced}`
                      : "0 fournée"}
                  </p>
                  <p className="mt-1 text-[11px] tabular-nums text-[var(--pg-muted)]">
                    {dailyProdSummary && dailyProdSummary.totalProduced > 0
                      ? `Reste ${dailyProdSummary.totalRemaining} pcs (${dinars(dailyProdSummary.totalRemainingValueDa, false)})`
                      : "Lancez la production du jour depuis vos recettes"}
                  </p>
                </Link>

                <div className="rounded-2xl border border-[var(--pg-border)] bg-[var(--pg-surface)] p-4">
                  <div className="flex items-center justify-between gap-2 text-xs font-medium text-[var(--pg-muted)]">
                    <span>CA 30 derniers jours</span>
                    <span className="font-bold tabular-nums text-[var(--pg-ink)]">
                      {series ? dinars(executive.revenue7dDa, false) : "—"} (7j)
                    </span>
                  </div>
                  <p className="mt-1.5 text-xl font-extrabold tabular-nums text-[var(--pg-ink)]">
                    {series ? dinars(executive.revenue30dDa, false) : "—"}
                  </p>
                  <p className="mt-1 text-[11px] tabular-nums text-[var(--pg-muted)]">
                    Cumul encaissé sur 30 jours glissants
                  </p>
                </div>

                <a
                  href="#carnet-credits"
                  className="rounded-2xl border border-[var(--pg-border)] bg-[var(--pg-surface)] p-4 transition-colors hover:border-[var(--pg-accent)]"
                >
                  <div className="flex items-center justify-between gap-2 text-xs font-medium text-[var(--pg-muted)]">
                    <span>Crédits clients ouverts</span>
                    <span className="font-bold tabular-nums" style={{ color: openCreditsTotal > 0 ? "#d97706" : "#16a34a" }}>
                      {openCreditsTotal > 0 ? "À relancer" : "Soldé"}
                    </span>
                  </div>
                  <p className="mt-1.5 text-xl font-extrabold tabular-nums text-[var(--pg-ink)]">
                    {mode === "demo" || creditsTableAvailable ? dinars(openCreditsTotal, false) : "—"}
                  </p>
                  <p className="mt-1 text-[11px] text-[var(--pg-muted)]">
                    {transfertsEnabled ? "Carnet particuliers, cafés & entreprises" : "Carnet clients comptoir"}
                  </p>
                </a>
              </div>

              {dailyProdSummary && dailyProdSummary.rows.length > 0 && (
                <DailyProductionFlowChart summary={dailyProdSummary} />
              )}

              {caisseEnabled && (mode === "demo" || creditsTableAvailable) && (
                <div id="carnet-credits">
                  {transfertsEnabled ? <B2bWholesalerLedger
                    mode={mode}
                    scopeKey={scopeKey}
                    shop={shop}
                    today={today}
                    initialCredits={initialCredits}
                    canSeeWholesalers={owner}
                  /> : <CreditsWorkspace
                    mode={mode}
                    scopeKey={scopeKey}
                    shop={shop}
                    today={today}
                    initialCredits={initialCredits}
                    canManageAdmin={owner}
                    sites={digestSites.map((site) => ({ id: site.id, label: site.label }))}
                  />}
                </div>
              )}

              <ExpressAttendancePanel
                scopeKey={scopeKey}
                todayIso={today}
                mode={mode}
                role="proprietaire"
              />

              {transfertsEnabled && <LabRestockAlerts />}
            </div>
          }
          networkSlot={
            <div className="space-y-5">
              {transfertsEnabled && sites && sites.length > 0 && articles && lots && (
                <MultiBoutiqueHub
                  sites={sites}
                  sales={multiShopSales ?? []}
                  articles={articles}
                  lots={lots}
                  closings={multiShopClosings}
                  transfers={multiShopTransfers}
                  cakes={upcomingCakes.map(
                    (c): MultiShopCake => ({
                      id: c.id,
                      numero: c.numero,
                      siteId: c.siteId ?? null,
                      client: c.client,
                      eventDate: c.eventDate,
                      portions: c.portions,
                      prixTotalDa: c.prixTotalDa,
                      acompteDa: c.acompteDa,
                      resteDa: c.resteDa,
                      statut: c.statut,
                    }),
                  )}
                  today={today}
                  scopeKey={scopeKey}
                  salesTruncated={salesTruncated}
                  actualPurchasesBySite={actualPurchasesBySite}
                  unitCostsByArticleId={unitCostsByArticleId}
                  materialUnitCostsByArticleId={materialUnitCostsByArticleId}
                  clientCreditsDa={openCreditsTotal}
                  shopName={shop}
                  ownerPhoneDefault={ownerPhoneDefault}
                  hideBottomTools
                />
              )}
            </div>
          }
          advisorSlot={
            <div className="space-y-5">
              <FlowDecisionCenter mode={mode} scopeKey={scopeKey} shop={shop} today={today}
                articles={articles} lots={lots} sales={sales} unitCostsByArticleId={unitCostsByArticleId}
                dailyProduction={dailyProdSummary} closings={multiShopClosings} sites={sites} multiShopSales={multiShopSales}/>
              <AdvisorEnginePanel
                scopeKey={scopeKey}
                today={today}
                series={series}
                sales={sales}
                articles={articles}
                lots={lots}
                shopIds={shopIds}
                unitCostsByArticleId={unitCostsByArticleId}
                openCreditsDa={openCreditsTotal}
                cakeDepositsDa={totalDepositsCakes}
                cakeBalanceDa={totalResteCakes}
                pendingPriceAlertsCount={pendingAlertsCount}
                estimatedMarginPct={displayedMarginPct}
                dailyProduction={dailyProdSummary}
                recipeCount={recipeCount}
              />

              <div id="rentabilite-produits" className="grid gap-4 lg:grid-cols-2">
                <ProfitabilityChart
                  items={executive.profitability}
                  weightedMarginPct={executive.weightedMarginPct}
                />
                <TreasuryMixCard mix={executive.paymentMix} />
              </div>

              {dailyProdSummary && dailyProdSummary.rows.length > 0 && (
                <DailyProductionFlowChart summary={dailyProdSummary} />
              )}

              <GuidedOnboardingCard role="proprietaire" mode={mode} progression={progression} scopeKey={scopeKey} />
            </div>
          }
          utilityFooterSlot={
            <div className="grid gap-3 lg:grid-cols-2">
              <EveningZTicketPanel
                scopeKey={scopeKey}
                cashOutScopeId={mode === "demo" ? "demo" : scopeKey}
                shopName={shop}
                todayIso={today}
                ownerPhoneDefault={ownerPhoneDefault}
                revenueTodayDa={todayRevenue}
                cashSalesDa={cashSalesTodayDa}
                cardOrBaridiSalesDa={cardOrBaridiSalesTodayDa}
                tomorrowCakesCount={tomorrowCakes.length}
                tomorrowCakesBalanceDa={tomorrowCakesBalanceDa}
                openB2bCreditsDa={openCreditsTotal}
              />
              <OfflineOperationsPanel />
            </div>
          }
        />
      )}

      {!owner && (
        <div className="space-y-5">
          <section
            aria-label="Synthèse laboratoire"
            className="grid gap-3 sm:grid-cols-3"
          >
            <Link
              href="/production"
              className="rounded-2xl border border-[var(--pg-border)] bg-[var(--pg-surface)] p-4 transition-colors hover:border-[var(--pg-accent)]"
            >
              <span className="text-xs font-medium text-[var(--pg-muted)]">Fournées actives</span>
              <p className="mt-1 text-2xl font-extrabold tabular-nums text-[var(--pg-ink)]">
                {activeLabOrdersCount === null ? "—" : activeLabOrdersCount}
              </p>
              <p className="mt-1 text-xs text-[var(--pg-muted)]">
                {plannedLabOrdersCount === null
                  ? "Planning indisponible"
                  : `${plannedLabOrdersCount} planifiée${plannedLabOrdersCount > 1 ? "s" : ""} à lancer`}
              </p>
            </Link>
            <Link
              href="/cake-design"
              className="rounded-2xl border border-[var(--pg-border)] bg-[var(--pg-surface)] p-4 transition-colors hover:border-[var(--pg-accent)]"
            >
              <span className="text-xs font-medium text-[var(--pg-muted)]">Commandes spéciales</span>
              <p className="mt-1 text-2xl font-extrabold tabular-nums text-[var(--pg-ink)]">
                {cakesAvailable ? activeCakes.length : "—"}
              </p>
              <p className="mt-1 text-xs text-[var(--pg-muted)]">
                {todayCakesCount > 0 ? `${todayCakesCount} retrait(s) aujourd’hui` : "Aucun retrait aujourd’hui"}
              </p>
            </Link>
            <Link
              href="/stocks?filtre=alerte"
              className="rounded-2xl border border-[var(--pg-border)] bg-[var(--pg-surface)] p-4 transition-colors hover:border-[var(--pg-accent)]"
            >
              <span className="text-xs font-medium text-[var(--pg-muted)]">Stocks à vérifier</span>
              <p className="mt-1 text-2xl font-extrabold tabular-nums text-[var(--pg-ink)]">
                {low === null ? "—" : low.length}
              </p>
              <p className="mt-1 text-xs text-[var(--pg-muted)]">
                {low === null ? "Stock indisponible" : low.length === 0 ? "Aucune alerte seuil" : "Ruptures ou seuils bas"}
              </p>
            </Link>
          </section>

          <div data-tour="kitchen-screen">
            <KitchenLabScreen
              mode={mode}
              scopeKey={scopeKey}
              today={today}
              auteurNom={nom}
              auteurRole="labo"
              orders={orders}
              cakes={
                cakesAvailable
                  ? upcomingCakes.map((c) => ({
                      id: c.id,
                      numero: c.numero,
                      client: c.client,
                      eventDate: c.eventDate,
                      portions: c.portions,
                      statut: c.statut,
                      notes: c.notes,
                    }))
                  : null
              }
            />
          </div>

          <ExpressAttendancePanel
            scopeKey={scopeKey}
            todayIso={today}
            mode={mode}
            role="labo"
          />

          <section className="pg-card pg-card-pad">
            <div className="pg-card-head">
              <h2>Stocks à vérifier</h2>
              <Link className="pg-text-link" href="/stocks?filtre=alerte">
                Ouvrir les stocks <Icon name="arrow" size={15} />
              </Link>
            </div>
            {low === null ? (
              <Notice kind="warning">Stock indisponible.</Notice>
            ) : low.length === 0 ? (
              <p className="text-sm text-[var(--pg-muted)]">Aucune rupture ou alerte de seuil.</p>
            ) : (
              <ul className="pg-home-rows">
                {low.slice(0, 6).map((x) => (
                  <li key={x.a.id}>
                    <b>{x.a.nom}</b>
                    <span className="tabular-nums">
                      {quantite(x.quantity, x.a.unite)} · seuil {quantite(x.a.seuil, x.a.unite)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <GuidedOnboardingCard role="labo" mode={mode} scopeKey={scopeKey} />
        </div>
      )}
    </div>
  );
}
