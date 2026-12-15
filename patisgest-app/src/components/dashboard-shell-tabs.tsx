"use client";

import { logIgnoredError } from "../lib/safe-error";
import { useCallback, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import {
  DASHBOARD_WORKSPACE_TABS,
  resolveDashboardTabFromHash,
  type DashboardTabBadges,
  type DashboardWorkspaceTab,
} from "@/lib/dashboard-organizer";
import {
  readStarterFocusMode,
  STARTER_FOCUS_EVENT,
  writeStarterFocusMode,
} from "@/lib/dz-terrain-engine";
import { Icon, type IconName } from "./workspace-icons";
import { useLocale } from "./locale-provider";
import { Tabs, type TabOption } from "./ui";

export const DASHBOARD_TAB_EVENT = "patisgest-dashboard-tab";
export const DASHBOARD_OPEN_SIG_EVENT = "patisgest-open-sig";

export type DashboardTabEventDetail = {
  tab: DashboardWorkspaceTab;
  openSigFinance?: boolean;
  focusElementId?: string | null;
};

export function navigateDashboardTab(detail: DashboardTabEventDetail) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<DashboardTabEventDetail>(DASHBOARD_TAB_EVENT, { detail }));
}

function subscribeStarterFocus(cb: () => void) {
  window.addEventListener("storage", cb);
  window.addEventListener(STARTER_FOCUS_EVENT, cb);
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener(STARTER_FOCUS_EVENT, cb);
  };
}

const TAB_ICONS: Record<DashboardWorkspaceTab, IconName> = {
  jour: "sun",
  operations: "receipt",
  reseau: "layers",
  conseils: "trend",
};

const TAB_LABELS_EN: Record<DashboardWorkspaceTab, { label: string; short: string }> = {
  jour: { label: "Today’s view", short: "Today" },
  operations: { label: "POS, Credits & Attendance", short: "Credits" },
  reseau: { label: "Network & Finance", short: "Network" },
  conseils: { label: "Advisor", short: "Advisor" },
};

const TAB_LABELS_AR: Record<DashboardWorkspaceTab, { label: string; short: string }> = {
  jour: { label: "نظرة اليوم", short: "اليوم" },
  operations: { label: "الصندوق والديون والحضور", short: "العمليات" },
  reseau: { label: "الشبكة والمالية", short: "الشبكة" },
  conseils: { label: "المستشار", short: "المستشار" },
};

export default function DashboardShellTabs({
  headerSlot,
  alertsSlot,
  overviewSlot,
  operationsOrdersSlot,
  operationsSecondarySlot,
  networkSlot,
  advisorSlot,
  closingWidgetSlot,
  utilityFooterSlot,
  badges,
  statusSummary,
  hasNetwork,
}: {
  headerSlot: ReactNode;
  alertsSlot?: ReactNode;
  overviewSlot: ReactNode;
  operationsOrdersSlot: ReactNode;
  operationsSecondarySlot: ReactNode;
  networkSlot: ReactNode;
  advisorSlot: ReactNode;
  closingWidgetSlot: ReactNode;
  utilityFooterSlot: ReactNode;
  badges: DashboardTabBadges;
  statusSummary: string;
  hasNetwork: boolean;
}) {
  const { locale } = useLocale();
  const isAr = locale === "ar";
  const isEn = locale === "en";
  const [activeTab, setActiveTab] = useState<DashboardWorkspaceTab>("jour");
  const starterFocus = useSyncExternalStore(subscribeStarterFocus, readStarterFocusMode, () => true);

  const focusLater = useCallback((elementId: string | null | undefined) => {
    if (!elementId || typeof window === "undefined") return;
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        document.getElementById(elementId)?.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    });
  }, []);

  const activateTab = useCallback(
    (nextTab: DashboardWorkspaceTab, options?: { openSigFinance?: boolean; focusElementId?: string | null }) => {
      if ((nextTab === "reseau" || nextTab === "conseils") && readStarterFocusMode()) {
        writeStarterFocusMode(false);
      }
      if (options?.openSigFinance && typeof window !== "undefined") {
        try {
          window.history.replaceState(null, "", "#rentabilite-sig");
        } catch (ignoredErr) {
          /* ignore history errors in sandboxed frames */
          logIgnoredError("dashboard-shell-tabs", ignoredErr);
        }
        window.dispatchEvent(new Event("hashchange"));
      }

      setActiveTab(nextTab);

      if (options?.openSigFinance && typeof window !== "undefined") {
        window.requestAnimationFrame(() => {
          window.dispatchEvent(new Event(DASHBOARD_OPEN_SIG_EVENT));
        });
      }

      if (options?.focusElementId) {
        focusLater(options.focusElementId);
      }
    },
    [focusLater],
  );

  useEffect(() => {
    const syncFromHash = () => {
      const resolved = resolveDashboardTabFromHash(window.location.hash);
      if (resolved.tab !== "jour" || resolved.openSigFinance) {
        if ((resolved.tab === "reseau" || resolved.tab === "conseils") && readStarterFocusMode()) {
          writeStarterFocusMode(false);
        }
        setActiveTab(resolved.tab);
        if (resolved.openSigFinance) {
          window.requestAnimationFrame(() => {
            window.dispatchEvent(new Event(DASHBOARD_OPEN_SIG_EVENT));
          });
        }
        focusLater(resolved.focusElementId);
      }
    };

    const handleTabEvent = (event: Event) => {
      const detail = (event as CustomEvent<DashboardTabEventDetail>).detail;
      if (!detail?.tab) return;
      activateTab(detail.tab, {
        openSigFinance: detail.openSigFinance,
        focusElementId: detail.focusElementId,
      });
    };

    syncFromHash();
    window.addEventListener("hashchange", syncFromHash);
    window.addEventListener(DASHBOARD_TAB_EVENT, handleTabEvent);
    return () => {
      window.removeEventListener("hashchange", syncFromHash);
      window.removeEventListener(DASHBOARD_TAB_EVENT, handleTabEvent);
    };
  }, [activateTab, focusLater]);

  const visibleTabs = starterFocus
    ? DASHBOARD_WORKSPACE_TABS.filter((t) => t.id === "jour" || t.id === "operations")
    : hasNetwork
      ? DASHBOARD_WORKSPACE_TABS
      : DASHBOARD_WORKSPACE_TABS.filter((t) => t.id !== "reseau");

  const effectiveTab: DashboardWorkspaceTab =
    starterFocus && (activeTab === "reseau" || activeTab === "conseils") ? "jour" : activeTab;

  const tabOptions: TabOption<DashboardWorkspaceTab>[] = visibleTabs.map((tab) => ({
    id: tab.id,
    label: isAr
      ? TAB_LABELS_AR[tab.id].label
      : isEn
        ? TAB_LABELS_EN[tab.id].label
        : tab.id === "operations"
          ? "Caisse, Crédits & Pointage"
          : tab.label,
    shortLabel: isAr
      ? TAB_LABELS_AR[tab.id].short
      : isEn
        ? TAB_LABELS_EN[tab.id].short
        : tab.id === "operations"
          ? "Crédits & Pointage"
          : tab.shortLabel,
    title: tab.description,
    icon: <Icon name={TAB_ICONS[tab.id]} size={15} />,
    count: badges[tab.id],
  }));

  return (
    <div className="pg-dash-shell space-y-5">
      {headerSlot}

      {alertsSlot}

      {/* Unified accessible workspace navigation bar */}
      <div className="pg-dash-workspace-bar" aria-label={isAr ? "تنقل لوحة التحكم" : isEn ? "Dashboard navigation" : "Navigation du tableau de bord"}>
        <div className="pg-dash-tabs-scroll">
          <Tabs
            tabs={tabOptions}
            value={effectiveTab}
            onChange={(tabId) => activateTab(tabId)}
            ariaLabel={isAr ? "أقسام لوحة التحكم" : isEn ? "Dashboard sections" : "Espaces du tableau de bord"}
            variant="underline"
            idPrefix="pg-tab"
            panelIdPrefix="pg-panel"
          />
        </div>

        <div className="pg-dash-bar-meta">
          <span className="pg-dash-status-line" title={statusSummary}>
            {statusSummary}
          </span>
          <button
            type="button"
            onClick={() => writeStarterFocusMode(!starterFocus)}
            className="pg-dash-sig-trigger whitespace-nowrap shrink-0"
          >
            {starterFocus
              ? isAr ? "عرض كل الورشة" : isEn ? "Show full workshop" : "Afficher tout l’atelier"
              : isAr ? "الوضع الأساسي" : isEn ? "Essential Mode" : "Mode Essentiel"}
          </button>
          {!starterFocus && hasNetwork && effectiveTab !== "reseau" && (
            <button
              type="button"
              onClick={() =>
                activateTab("reseau", {
                  openSigFinance: true,
                  focusElementId: "intelligence-operationnelle",
                })
              }
              className="pg-dash-sig-trigger whitespace-nowrap shrink-0"
            >
              {isAr ? "الربحية والمؤشرات" : isEn ? "Profitability & P&L" : "Rentabilité & SIG"}
            </button>
          )}
        </div>
      </div>

      {/* Active workspace panel */}
      {effectiveTab === "jour" && (
        <div
          id="pg-panel-jour"
          role="tabpanel"
          aria-labelledby="pg-tab-jour"
          className="space-y-5"
        >
          {overviewSlot}
        </div>
      )}

      {effectiveTab === "operations" && (
        <div
          id="pg-panel-operations"
          role="tabpanel"
          aria-labelledby="pg-tab-operations"
          className="space-y-5"
        >
          <div className="grid gap-4 lg:grid-cols-2">
            {operationsOrdersSlot}
            {closingWidgetSlot}
          </div>
          {operationsSecondarySlot}
        </div>
      )}

      {effectiveTab === "reseau" && hasNetwork && !starterFocus && (
        <div
          id="pg-panel-reseau"
          role="tabpanel"
          aria-labelledby="pg-tab-reseau"
          className="space-y-5"
        >
          {networkSlot}
          <div className="grid gap-4 lg:grid-cols-2">
            {closingWidgetSlot}
            {operationsOrdersSlot}
          </div>
        </div>
      )}

      {effectiveTab === "conseils" && !starterFocus && (
        <div
          id="pg-panel-conseils"
          role="tabpanel"
          aria-labelledby="pg-tab-conseils"
          className="space-y-5"
        >
          {advisorSlot}
        </div>
      )}

      {/* Quiet, always-accessible evening digest & offline sync strip */}
      <footer className="pg-dash-utility-footer" aria-label="Bilan du soir et synchronisation">
        {utilityFooterSlot}
      </footer>
    </div>
  );
}
