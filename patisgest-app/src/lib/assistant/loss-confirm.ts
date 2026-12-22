import type { LossPreview } from "./loss-preview";
export type PendingLoss = LossPreview & { state: "submitted" };
export const LOSS_PENDING_PREFIX = "patisgest.assistant.pending-loss.v1.";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const label = (v: unknown, max: number): v is string => typeof v === "string" && v.trim() === v && v.length > 0 && v.length <= max;
/** Le stockage du navigateur est non fiable, valider avant reprise. */
export function parsePendingLoss(raw: string | null): PendingLoss | null {
  if (!raw || raw.length > 3000) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    const v = parsed as Record<string, unknown>;
    if (v.state !== "submitted" || typeof v.idempotencyKey !== "string" || !uuid.test(v.idempotencyKey) || typeof v.lotId !== "string" || !uuid.test(v.lotId) || !label(v.lotNumber, 200) || !label(v.siteName, 200) || !label(v.articleName, 200) || !label(v.unit, 32) || !label(v.reason, 120) || typeof v.quantity !== "number" || !Number.isFinite(v.quantity) || v.quantity <= 0 || v.quantity >= 100_000_000 || Math.abs(Math.round(v.quantity * 10000) - v.quantity * 10000) > 1e-5 || typeof v.available !== "number" || !Number.isFinite(v.available) || v.available < v.quantity) return null;
    return { state: "submitted", idempotencyKey: v.idempotencyKey, lotId: v.lotId, lotNumber: v.lotNumber, siteName: v.siteName, articleName: v.articleName, unit: v.unit, reason: v.reason, quantity: v.quantity, available: v.available };
  } catch { return null; }
}
