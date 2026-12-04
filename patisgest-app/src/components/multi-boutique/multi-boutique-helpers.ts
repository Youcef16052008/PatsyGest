export const SERIES_COLORS = [
  "#2563eb",
  "#059669",
  "#d97706",
  "#dc2626",
  "#7c3aed",
  "#db2777",
  "#0891b2",
];

export type SortKey = "ca" | "sssg" | "tickets" | "basket" | "waste" | "margin";

export type IntelTab = "network" | "compare" | "rebalance" | "catalog" | "export";

export function dinars(val: number): string {
  if (!Number.isFinite(val)) return "0 DA";
  return `${Math.round(val).toLocaleString("fr-FR")} DA`;
}

export function formatSignedPct(rate: number): string {
  if (!Number.isFinite(rate)) return "0 %";
  const pct = Math.round(rate * 100);
  const sign = pct > 0 ? "+" : "";
  return `${sign}${pct} %`;
}

export function formatSignedDa(val: number): string {
  if (!Number.isFinite(val)) return "0 DA";
  const r = Math.round(val);
  const sign = r > 0 ? "+" : "";
  return `${sign}${r.toLocaleString("fr-FR")} DA`;
}

export function shortDayLabel(iso: string): string {
  const parts = iso.split("-");
  if (parts.length < 3) return iso;
  return `${parts[2]}/${parts[1]}`;
}
