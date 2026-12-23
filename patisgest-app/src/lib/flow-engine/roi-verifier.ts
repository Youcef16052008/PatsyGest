import type { DashboardSale } from "../dashboard-insights";
import type { MultiShopClosing } from "../multi-boutique-analytics";
import type { FlowDecisionAuditEntry } from "./types";
export type RealizedVerificationStatus = "verifie" | "partiel" | "en_cours";
export interface ReconciledDecisionEntry {
  entry: FlowDecisionAuditEntry;
  plannedImpactDa: number;
  realizedImpactDa: number;
  realizationPct: number | null;
  verificationStatus: RealizedVerificationStatus;
  verificationNote: string;
}
export interface RealizedRoiReport {
  monthPrefix: string;
  plannedTotalDa: number;
  realizedTotalDa: number;
  overallRealizationPct: number | null;
  verifiedCount: number;
  pendingVerificationCount: number;
  entries: ReconciledDecisionEntry[];
}
export function reconcileFlowDecisionsWithActuals(p: {
  entries: readonly FlowDecisionAuditEntry[];
  todayIso: string;
  sales: readonly DashboardSale[];
  closings: readonly MultiShopClosing[];
  unitPricesByArticleId?: Readonly<Record<string, number>>;
}): RealizedRoiReport {
  const month = p.todayIso.slice(0, 7);
  let planned = 0, realized = 0, verified = 0, pending = 0;
  const entries = p.entries
    .filter((e) => e.date.slice(0, 7) === month && e.status !== "ignore")
    .map((entry) => {
      const amount = Math.max(0, Number.isFinite(entry.impactDa) ? entry.impactDa : 0);
      planned += amount;
      // Des ventes ou une clôture ne prouvent pas le gain causé par une décision.
      if (typeof entry.realizedDa !== "number" || !Number.isFinite(entry.realizedDa) || entry.realizedDa < 0) {
        pending++;
        return {
          entry, plannedImpactDa: amount, realizedImpactDa: 0, realizationPct: null,
          verificationStatus: "en_cours" as const,
          verificationNote: "En attente d’un montant réalisé confirmé",
        };
      }
      const value = entry.realizedDa;
      realized += value;
      verified++;
      return {
        entry, plannedImpactDa: amount, realizedImpactDa: value,
        realizationPct: amount > 0 ? Math.round(value / amount * 100) : null,
        verificationStatus: "verifie" as const,
        verificationNote: "Montant réalisé enregistré",
      };
    });
  const checked = entries.filter((x) => x.verificationStatus === "verifie")
    .reduce((sum, x) => sum + x.plannedImpactDa, 0);
  return {
    monthPrefix: month, plannedTotalDa: Math.round(planned * 100) / 100,
    realizedTotalDa: Math.round(realized * 100) / 100,
    overallRealizationPct: checked > 0 ? Math.round(realized / checked * 100) : null,
    verifiedCount: verified, pendingVerificationCount: pending, entries: entries.slice(0, 20),
  };
}
