import type { StockPreview } from "./stock-preview";

export type PendingStock = StockPreview & { state: "submitted" };
export const STOCK_PENDING_PREFIX = "patisgest.assistant.pending-stock.v1.";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const label = (v: unknown, max: number): v is string => typeof v === "string" && v.length > 0 && v.length <= max;

/** Valide les données non fiables conservées après une réponse interrompue. */
export function parsePendingStock(raw: string | null): PendingStock | null {
  if (!raw || raw.length > 3000) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    const v = parsed as Record<string, unknown>;
    if (v.state !== "submitted" || typeof v.idempotencyKey !== "string" || !uuid.test(v.idempotencyKey) || typeof v.articleId !== "string" || !uuid.test(v.articleId) || typeof v.siteId !== "string" || !uuid.test(v.siteId) || !label(v.articleName, 200) || !label(v.siteName, 200) || !label(v.unit, 32) || !label(v.inputUnit, 32) || typeof v.quantity !== "number" || !Number.isFinite(v.quantity) || v.quantity <= 0 || v.quantity >= 100_000_000 || Math.abs(Math.round(v.quantity * 10000) - v.quantity * 10000) > 1e-5 || typeof v.unitPriceDa !== "number" || !Number.isFinite(v.unitPriceDa) || v.unitPriceDa <= 0 || v.unitPriceDa > 100_000_000 || Math.abs(Math.round(v.unitPriceDa * 100) - v.unitPriceDa * 100) > 1e-6 || typeof v.inputPriceDa !== "number" || !Number.isFinite(v.inputPriceDa) || v.inputPriceDa <= 0 || (v.assumption !== null && (typeof v.assumption !== "string" || v.assumption.length > 500))) return null;
    return { state: "submitted", idempotencyKey: v.idempotencyKey, articleId: v.articleId, articleName: v.articleName, siteId: v.siteId, siteName: v.siteName, quantity: v.quantity, unit: v.unit, unitPriceDa: v.unitPriceDa, inputPriceDa: v.inputPriceDa, inputUnit: v.inputUnit, assumption: v.assumption };
  } catch { return null; }
}
