export type DashboardWorkspaceTab = "jour" | "operations" | "reseau" | "conseils";

export type DashboardTabSpec = {
  id: DashboardWorkspaceTab;
  label: string;
  shortLabel: string;
  description: string;
};

export const DASHBOARD_WORKSPACE_TABS: readonly DashboardTabSpec[] = [
  {
    id: "jour",
    label: "Vue du jour",
    shortLabel: "Jour",
    description: "Indicateurs clés, ventes, priorités et préparation de demain",
  },
  {
    id: "operations",
    label: "Caisse & Commandes",
    shortLabel: "Caisse",
    description: "Commandes à livrer, clôture du soir, crédits et vitrine",
  },
  {
    id: "reseau",
    label: "Multi-boutiques & SIG",
    shortLabel: "Réseau & SIG",
    description: "Comparatif boutiques, SIG, trésorerie, équipes et labo",
  },
  {
    id: "conseils",
    label: "Rentabilité & Conseils",
    shortLabel: "Rentabilité",
    description: "Diagnostic Pro, marges par produit et répartition paiements",
  },
] as const;

export type DashboardHashRoute = {
  tab: DashboardWorkspaceTab;
  openSigFinance: boolean;
  focusElementId: string | null;
};

/**
 * Resolves a URL hash (e.g. `#cloture-du-soir`, `#rentabilite-sig`, `#moteur-conseils`)
 * to the appropriate dashboard workspace tab and optional sub-section target.
 */
export function resolveDashboardTabFromHash(rawHash: string | null | undefined): DashboardHashRoute {
  const normalized = (rawHash ?? "").trim().replace(/^#/, "").toLowerCase();
  if (!normalized) {
    return { tab: "jour", openSigFinance: false, focusElementId: null };
  }

  switch (normalized) {
    case "cloture-du-soir":
    case "carnet-credits":
    case "commandes-a-livrer":
      return { tab: "operations", openSigFinance: false, focusElementId: normalized };
    case "rentabilite-sig":
      return {
        tab: "reseau",
        openSigFinance: true,
        focusElementId: "intelligence-operationnelle",
      };
    case "pilotage-multi-boutiques":
    case "intelligence-operationnelle":
      return { tab: "reseau", openSigFinance: false, focusElementId: normalized };
    case "moteur-conseils":
    case "rentabilite-produits":
      return { tab: "conseils", openSigFinance: false, focusElementId: normalized };
    default:
      return { tab: "jour", openSigFinance: false, focusElementId: null };
  }
}

export type DashboardBadgeInput = {
  todayCakesCount: number;
  closingPending: boolean;
  boutiquesCount: number;
  lowMarginProductsCount: number;
  pendingPriceAlertsCount: number;
  lowStockCount: number | null;
  openCreditsDa: number;
};

export type DashboardTabBadges = {
  jour: number;
  operations: number;
  reseau: number;
  conseils: number;
};

/**
 * Computes calm, truthful numeric badges for each dashboard tab.
 * Returns 0 when nothing requires attention so the tab bar stays quiet.
 */
export function computeDashboardBadgeCounts(input: DashboardBadgeInput): DashboardTabBadges {
  const safePositive = (n: number | null | undefined) =>
    typeof n === "number" && Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;

  const todayCakes = safePositive(input.todayCakesCount);
  const lowStock = safePositive(input.lowStockCount);
  const lowMargin = safePositive(input.lowMarginProductsCount);
  const priceAlerts = safePositive(input.pendingPriceAlertsCount);
  const boutiques = safePositive(input.boutiquesCount);

  return {
    jour: lowStock,
    operations: todayCakes + (input.closingPending ? 1 : 0),
    reseau: boutiques > 1 ? boutiques : 0,
    conseils: lowMargin + priceAlerts,
  };
}

export type QuickPulseInput = {
  alreadyClosed: boolean;
  todayCakesCount: number;
  lowStockCount: number | null;
  openCreditsDa: number;
};

/**
 * Produces a concise one-line status strip for the owner dashboard header.
 * Never fabricates missing data when stock is unavailable (`null`).
 */
export function buildQuickStatusSummary(input: QuickPulseInput): string {
  const parts: string[] = [];

  parts.push(input.alreadyClosed ? "Caisse clôturée" : "Caisse ouverte");

  if (input.todayCakesCount > 0) {
    parts.push(
      `${input.todayCakesCount} commande${input.todayCakesCount > 1 ? "s" : ""} à livrer aujourd’hui`,
    );
  }

  if (input.lowStockCount !== null && input.lowStockCount > 0) {
    parts.push(
      `${input.lowStockCount} alerte${input.lowStockCount > 1 ? "s" : ""} stock`,
    );
  }

  if (input.openCreditsDa > 0) {
    parts.push(`${Math.round(input.openCreditsDa).toLocaleString("fr-FR")} DA de crédits`);
  }

  return parts.join(" · ");
}