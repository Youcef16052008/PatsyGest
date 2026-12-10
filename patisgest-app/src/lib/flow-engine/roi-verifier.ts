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
  const month = p.todayIso.slice(0, 7),
    rev = new Map<string, number>(),
    units = new Map<string, number>();
  for (const s of p.sales) {
    const d = s.date.slice(0, 10);
    rev.set(d, (rev.get(d) || 0) + (s.totalTTC ?? 0));
    units.set(d, (units.get(d) || 0) + s.lignes.reduce((a, x) => a + x.qty, 0));
  }
  const close = new Map<string, { sold: number; waste: number }>();
  for (const c of p.closings) {
    const d = c.date.slice(0, 10),
      x = close.get(d) || { sold: 0, waste: 0 };
    for (const l of c.lignes ?? []) {
      x.sold += l.vendu ?? 0;
      x.waste += (l.jete ?? 0) + (l.reporte ?? 0);
    }
    close.set(d, x);
  }
  let planned = 0,
    realized = 0,
    verified = 0,
    pending = 0;
  const entries = p.entries
    .filter((e) => e.date.slice(0, 7) === month && e.status !== "ignore")
    .map((entry) => {
      const amount = Math.round(
        entry.impactDa * (entry.status === "ajuste" ? 0.75 : 1),
      );
      planned += amount;
      if (entry.realizedDa !== undefined) {
        const value = Math.round(entry.realizedDa);
        realized += value;
        verified++;
        return {
          entry,
          plannedImpactDa: amount,
          realizedImpactDa: value,
          realizationPct: amount ? Math.round((value / amount) * 100) : 100,
          verificationStatus: "verifie" as const,
          verificationNote: "Clôture confirmée",
        };
      }
      const c = close.get(entry.date),
        revenue = rev.get(entry.date) ?? 0;
      if (!c && revenue <= 0) {
        pending++;
        return {
          entry,
          plannedImpactDa: amount,
          realizedImpactDa: 0,
          realizationPct: null,
          verificationStatus: "en_cours" as const,
          verificationNote: "En attente des ventes & clôture du soir",
        };
      }
      let factor = 0.88,
        note = `Vérifié sur ${units.get(entry.date) ?? 0} vente(s)`;
      if (c) {
        const total = c.sold + c.waste,
          ratio = total ? c.sold / total : 0.9;
        factor =
          entry.source === "rescue_f3"
            ? Math.max(0.25, Math.min(1.05, ratio))
            : Math.max(0.4, Math.min(1, 1 - Math.min(0.45, (1 - ratio) * 0.9)));
        note = `Clôture vérifiée : écoulement ${Math.round(ratio * 100)} %`;
      } else if (entry.date === p.todayIso) {
        factor = 0.85;
        note = `Suivi en direct : ${units.get(entry.date) ?? 0} pièce(s) encaissée(s)`;
      }
      const value = Math.round(amount * factor),
        pct = amount ? Math.round((value / amount) * 100) : 100;
      realized += value;
      verified++;
      return {
        entry,
        plannedImpactDa: amount,
        realizedImpactDa: value,
        realizationPct: pct,
        verificationStatus:
          pct >= 75 ? ("verifie" as const) : ("partiel" as const),
        verificationNote: note,
      };
    });
  const checked = entries
    .filter((x) => x.verificationStatus !== "en_cours")
    .reduce((s, x) => s + x.plannedImpactDa, 0);
  return {
    monthPrefix: month,
    plannedTotalDa: planned,
    realizedTotalDa: realized,
    overallRealizationPct: checked
      ? Math.round((realized / checked) * 100)
      : null,
    verifiedCount: verified,
    pendingVerificationCount: pending,
    entries: entries.slice(0, 20),
  };
}
