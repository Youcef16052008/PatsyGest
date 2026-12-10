import type {
  FlowDecisionAuditEntry,
  FlowDecisionCard,
  FlowDecisionSource,
  FlowDecisionStatus,
  FlowMonthlyRoiSummary,
  FlowOptimizationResult,
  ShowcaseRescueReport,
  StockRunwayReport,
} from "./types";
export const FLOW_AUDIT_STORAGE_PREFIX = "patisgest:flow-audit:v1:",
  FLOW_AUDIT_EVENT = "patisgest-flow-audit-updated";
export interface MarginSentinelItem {
  articleId: string;
  name: string;
  sellingPriceDa: number;
  unitCostDa: number;
  marginPct: number;
  recommendedPriceDa: number;
  estimatedMonthlyGainDa: number;
}
export function buildFlowDecisionCards(p: {
  today: string;
  optimization: FlowOptimizationResult | null;
  runway: StockRunwayReport | null;
  rescue: ShowcaseRescueReport | null;
  marginAlerts?: readonly MarginSentinelItem[];
  auditLog?: readonly FlowDecisionAuditEntry[];
  supplierWhatsappHref?: string | null;
}): FlowDecisionCard[] {
  const status = new Map(
      (p.auditLog ?? []).map((e) => [e.decisionId, e.status]),
    ),
    cards: FlowDecisionCard[] = [];
  const add = (x: Omit<FlowDecisionCard, "status">) =>
    cards.push({ ...x, status: status.get(x.id) ?? "propose" });
  const b = p.optimization?.primaryBottleneck;
  if (
    b &&
    (b.firmOrderDeficit > 0 || (b.isBinding && b.marginalUnlockGainDa > 0))
  ) {
    const id = `flow-bottleneck-${p.today}-${b.resourceId}`;
    add({
      id,
      date: p.today,
      source: "bottleneck",
      severity: b.firmOrderDeficit ? "critique" : "opportunite",
      title: `Goulot détecté : ${b.resourceName}`,
      constatChiffre: b.ownerUnlockHint,
      impactDa: Math.max(0, b.marginalUnlockGainDa),
      primaryActionLabel: "Débloquer cette contrainte",
      actionHref: "/planning",
    });
  }
  if (p.optimization && p.optimization.gainVsEqualInstinctDa >= 150) {
    const o = p.optimization,
      id = `flow-opt-${p.today}`;
    add({
      id,
      date: p.today,
      source: "optimizer",
      severity: "opportunite",
      title: `Plan optimal (+${Math.round(o.gainVsEqualInstinctDa)} DA vs instinct)`,
      constatChiffre: `Marge Flow ${Math.round(o.optimalShowcaseMarginDa)} DA contre ${Math.round(o.instinctEqualShare.showcaseMarginDa)} DA.`,
      impactDa: Math.round(o.gainVsEqualInstinctDa),
      primaryActionLabel: "Appliquer le plan optimal",
      actionHref: "/planning",
    });
  }
  if (p.runway?.urgentItems[0]) {
    const i = p.runway.urgentItems[0],
      id = `flow-f2-${p.today}-${i.articleId}`;
    add({
      id,
      date: p.today,
      source: "stock_f2",
      severity: i.severity === "critique" ? "critique" : "urgent",
      title: `Radar J+${p.runway.horizonDays} : ${i.name}`,
      constatChiffre: i.reason,
      impactDa: Math.max(
        500,
        Math.round(p.runway.totalEstimatedOrderDa * 0.35),
      ),
      primaryActionLabel: "Valider la commande",
      actionHref: "/achats",
      whatsappHref: p.supplierWhatsappHref ?? undefined,
    });
  }
  if (p.rescue?.items[0]) {
    const i = p.rescue.items[0],
      id = `flow-f3-${p.today}-${i.articleId}`;
    add({
      id,
      date: p.today,
      source: "rescue_f3",
      severity: "opportunite",
      title: `Sauvetage vitrine : ${i.name}`,
      constatChiffre: i.reason,
      impactDa: Math.max(100, i.estimatedRescueCashDa),
      primaryActionLabel: "Activer l’offre anti-gaspi",
      actionHref: "/caisse",
    });
  }
  if (p.marginAlerts?.[0]) {
    const i = p.marginAlerts[0],
      id = `flow-f1-${p.today}-${i.articleId}`;
    add({
      id,
      date: p.today,
      source: "margin_f1",
      severity: i.marginPct < 35 ? "critique" : "urgent",
      title: `Sentinelle marge : ${i.name}`,
      constatChiffre: `Marge ${i.marginPct.toFixed(1)} % · prix conseillé ${i.recommendedPriceDa} DA`,
      impactDa: Math.max(100, Math.round(i.estimatedMonthlyGainDa / 30)),
      primaryActionLabel: "Ajuster le tarif",
      actionHref: "/simulation",
    });
  }
  const rank = { critique: 0, urgent: 1, opportunite: 2 };
  return cards.sort(
    (a, b) => rank[a.severity] - rank[b.severity] || b.impactDa - a.impactDa,
  );
}
export function sanitizeFlowAuditLog(raw: unknown): FlowDecisionAuditEntry[] {
  if (!Array.isArray(raw)) return [];
  const sources = new Set<FlowDecisionSource>([
      "optimizer",
      "bottleneck",
      "stock_f2",
      "rescue_f3",
      "margin_f1",
    ]),
    statuses = new Set(["valide", "ajuste", "ignore"]);
  return raw.slice(0, 300).flatMap((v) => {
    if (!v || typeof v !== "object") return [];
    const x = v as Record<string, unknown>;
    if (
      typeof x.decisionId !== "string" ||
      typeof x.date !== "string" ||
      typeof x.title !== "string" ||
      !sources.has(x.source as FlowDecisionSource) ||
      !statuses.has(String(x.status))
    )
      return [];
    return [
      {
        decisionId: x.decisionId,
        date: x.date,
        recordedAt: typeof x.recordedAt === "string" ? x.recordedAt : x.date,
        source: x.source as FlowDecisionSource,
        title: x.title.slice(0, 180),
        impactDa: Math.max(0, Math.round(Number(x.impactDa) || 0)),
        realizedDa:
          x.realizedDa == null
            ? undefined
            : Math.max(0, Math.round(Number(x.realizedDa) || 0)),
        status: x.status as Exclude<FlowDecisionStatus, "propose">,
        note: typeof x.note === "string" ? x.note.slice(0, 240) : undefined,
      },
    ];
  });
}
export function mergeFlowAuditLogs(
  local: readonly FlowDecisionAuditEntry[],
  cloud: readonly FlowDecisionAuditEntry[],
): FlowDecisionAuditEntry[] {
  const map = new Map<string, FlowDecisionAuditEntry>();
  for (const e of [...cloud, ...local]) {
    const old = map.get(e.decisionId);
    if (!old || e.recordedAt >= old.recordedAt) map.set(e.decisionId, e);
  }
  return [...map.values()]
    .sort(
      (a, b) =>
        b.date.localeCompare(a.date) ||
        b.recordedAt.localeCompare(a.recordedAt),
    )
    .slice(0, 300);
}
export function loadFlowAuditLog(scope: string) {
  if (typeof window === "undefined") return [];
  try {
    return sanitizeFlowAuditLog(
      JSON.parse(
        window.localStorage.getItem(FLOW_AUDIT_STORAGE_PREFIX + scope) ?? "[]",
      ),
    );
  } catch {
    return [];
  }
}
export function recordFlowDecision(
  scope: string,
  e: Omit<FlowDecisionAuditEntry, "recordedAt"> & { recordedAt?: string },
) {
  const item = { ...e, recordedAt: e.recordedAt ?? new Date().toISOString() },
    next = [
      item,
      ...loadFlowAuditLog(scope).filter((x) => x.decisionId !== e.decisionId),
    ].slice(0, 300);
  if (typeof window !== "undefined")
    try {
      window.localStorage.setItem(
        FLOW_AUDIT_STORAGE_PREFIX + scope,
        JSON.stringify(next),
      );
      window.dispatchEvent(
        new CustomEvent(FLOW_AUDIT_EVENT, { detail: { scopeKey: scope } }),
      );
    } catch {
      return next;
    }
  return next;
}
export function computeMonthlyRoiSummary(
  entries: readonly FlowDecisionAuditEntry[],
  today: string,
): FlowMonthlyRoiSummary {
  const month = today.slice(0, 7),
    bySourceDa: Record<FlowDecisionSource, number> = {
      optimizer: 0,
      bottleneck: 0,
      stock_f2: 0,
      rescue_f3: 0,
      margin_f1: 0,
    };
  let validatedCount = 0,
    adjustedCount = 0,
    ignoredCount = 0,
    validatedGainDa = 0;
  const recent = entries.filter((e) => e.date.slice(0, 7) === month);
  for (const e of recent) {
    if (e.status === "valide") {
      validatedCount++;
      validatedGainDa += e.impactDa;
      bySourceDa[e.source] += e.impactDa;
    } else if (e.status === "ajuste") {
      adjustedCount++;
      const x = Math.round(e.impactDa * 0.75);
      validatedGainDa += x;
      bySourceDa[e.source] += x;
    } else ignoredCount++;
  }
  return {
    monthPrefix: month,
    validatedCount,
    adjustedCount,
    ignoredCount,
    validatedGainDa,
    bySourceDa,
    recentEntries: recent.slice(0, 12),
  };
}
