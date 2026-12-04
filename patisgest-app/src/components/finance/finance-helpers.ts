import { logIgnoredError } from "../../lib/safe-error.ts";
export function da(val: number): string {
  if (!Number.isFinite(val)) return "0 DA";
  return `${Math.round(val).toLocaleString("fr-FR")} DA`;
}

export function signedDa(val: number): string {
  if (!Number.isFinite(val)) return "0 DA";
  const r = Math.round(val);
  const sign = r > 0 ? "+" : "";
  return `${sign}${r.toLocaleString("fr-FR")} DA`;
}

export function pctLabel(ratio: number): string {
  if (!Number.isFinite(ratio)) return "0 %";
  return `${Math.round(ratio * 100)} %`;
}

export function severityColor(status: "ok" | "warning" | "danger" | "neutral"): string {
  switch (status) {
    case "ok":
      return "text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800";
    case "warning":
      return "text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800";
    case "danger":
      return "text-rose-700 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800";
    default:
      return "text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-900/40 border-slate-200 dark:border-slate-800";
  }
}

export function grossMarginStatus(rate: number): "ok" | "warning" | "danger" {
  if (rate >= 0.55) return "ok";
  if (rate >= 0.45) return "warning";
  return "danger";
}

export function payrollStatus(rate: number): "ok" | "warning" | "danger" {
  if (rate <= 0.35) return "ok";
  if (rate <= 0.45) return "warning";
  return "danger";
}

export function ebeStatus(ebeDa: number, targetEbeDa: number): "ok" | "warning" | "danger" {
  if (ebeDa >= targetEbeDa && ebeDa > 0) return "ok";
  if (ebeDa > 0) return "warning";
  return "danger";
}

export function writeFinanceConfig(key: string, value: unknown): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
    window.dispatchEvent(new Event("storage"));
  } catch (ignoredErr) {
    /* ignore storage quota */
    logIgnoredError("finance-helpers", ignoredErr);
  }
}

export function writeOverheadBridge(bridgeKey: string, payload: unknown): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(bridgeKey, JSON.stringify(payload));
    window.dispatchEvent(new Event("storage"));
  } catch (ignoredErr) {
    /* ignore storage quota */
    logIgnoredError("finance-helpers", ignoredErr);
  }
}
