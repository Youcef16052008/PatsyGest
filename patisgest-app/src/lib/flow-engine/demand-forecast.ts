import type { FlowCalendarMode } from "./strategy-config";
export interface DemandSaleRecord {
  date: string;
  articleId: string;
  qty: number;
}
export interface DemandProductForecast {
  productId: string;
  baseDailyUnits: number;
  weekdayMultiplier: number;
  calendarMultiplier: number;
  autoTrimPct: number;
  consecutiveUnsoldDays: number;
  forecastUnits: number;
  explanation: string;
}
export interface DemandForecastSummary {
  targetDate: string;
  weekdayLabel: string;
  calendarModeResolved: Exclude<FlowCalendarMode, "auto">;
  calendarLabel: string;
  calendarMultiplier: number;
  trimmedProductsCount: number;
  byProductId: Record<string, DemandProductForecast>;
}
const labels = [
    "Dimanche",
    "Lundi",
    "Mardi",
    "Mercredi",
    "Jeudi",
    "Vendredi",
    "Samedi",
  ],
  prior = [0.95, 0.92, 0.94, 0.98, 1.12, 1.32, 1.24];
const dow = (s: string) => {
  const m = /^(\d{4})-(\d\d)-(\d\d)/.exec(s);
  return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).getUTCDay() : 5;
};
export function resolveCalendarProfile(date: string, mode: FlowCalendarMode) {
  const d = dow(date);
  if (mode === "ramadan")
    return {
      resolved: "ramadan" as const,
      label: "Ramadan (pic soirées +45 %)",
      multiplier: 1.45,
    };
  if (mode === "aid")
    return {
      resolved: "aid" as const,
      label: "Aïd / Fêtes (pic +80 %)",
      multiplier: 1.8,
    };
  if (mode === "weekend_dz")
    return {
      resolved: "weekend_dz" as const,
      label: "Week-end DZ (+30 %)",
      multiplier: 1.3,
    };
  if (mode === "normal")
    return {
      resolved: "normal" as const,
      label: "Journée standard",
      multiplier: 1,
    };
  if (d === 5 || d === 6)
    return {
      resolved: "weekend_dz" as const,
      label: "Auto · Week-end DZ (Ven/Sam)",
      multiplier: 1,
    };
  return {
    resolved: "normal" as const,
    label: "Auto · Semaine standard",
    multiplier: 1,
  };
}
export function computeSmartDemandForecast(p: {
  targetDate: string;
  productIds: readonly string[];
  sales: readonly DemandSaleRecord[];
  fallbackDailyByProductId?: Readonly<Record<string, number>>;
  consecutiveUnsoldDaysByProductId?: Readonly<Record<string, number>>;
  calendarMode: FlowCalendarMode;
  enableAutoTrimFeedback: boolean;
}): DemandForecastSummary {
  const d = dow(p.targetDate),
    cal = resolveCalendarProfile(p.targetDate, p.calendarMode),
    byDay = new Map<string, { dow: number; total: number }>(),
    totals = new Map<string, number>();
  for (const s of p.sales) {
    const day = s.date.slice(0, 10);
    if (day > p.targetDate || s.qty <= 0) continue;
    totals.set(s.articleId, (totals.get(s.articleId) || 0) + s.qty);
    const x = byDay.get(day) || { dow: dow(day), total: 0 };
    x.total += s.qty;
    byDay.set(day, x);
  }
  let weekday = prior[d] ?? 1;
  if (byDay.size >= 7) {
    const rows = [...byDay.values()],
      avg = rows.reduce((a, x) => a + x.total, 0) / rows.length,
      match = rows.filter((x) => x.dow === d);
    if (avg > 0 && match.length)
      weekday =
        0.55 *
          Math.max(
            0.65,
            Math.min(
              1.6,
              match.reduce((a, x) => a + x.total, 0) / match.length / avg,
            ),
          ) +
        0.45 * weekday;
  }
  if (p.calendarMode === "normal" || p.calendarMode === "weekend_dz")
    weekday = 1;
  const activeDates = Math.max(1, byDay.size);
  let trimmed = 0;
  const products: Record<string, DemandProductForecast> = {};
  for (const id of p.productIds) {
    const base = Math.max(
        (totals.get(id) || 0) / activeDates,
        p.fallbackDailyByProductId?.[id] || 0,
      ),
      days = Math.max(
        0,
        Math.floor(p.consecutiveUnsoldDaysByProductId?.[id] || 0),
      ),
      trim = p.enableAutoTrimFeedback
        ? days >= 4
          ? 20
          : days >= 3
            ? 15
            : 0
        : 0;
    if (trim) trimmed++;
    const multiplier = weekday * cal.multiplier;
    products[id] = {
      productId: id,
      baseDailyUnits: base,
      weekdayMultiplier: weekday,
      calendarMultiplier: cal.multiplier,
      autoTrimPct: trim,
      consecutiveUnsoldDays: days,
      forecastUnits: Math.max(
        0,
        Math.round(base * multiplier * (1 - trim / 100) * 100) / 100,
      ),
      explanation: `Base ${base}/j${trim ? ` → auto-trim -${trim} %` : ""}`,
    };
  }
  return {
    targetDate: p.targetDate,
    weekdayLabel: labels[d] ?? "Journée",
    calendarModeResolved: cal.resolved,
    calendarLabel: cal.label,
    calendarMultiplier: cal.multiplier,
    trimmedProductsCount: trimmed,
    byProductId: products,
  };
}
