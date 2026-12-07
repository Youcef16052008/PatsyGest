import type { CreditPreview } from "./credit-preview";

export type PendingCredit = CreditPreview & { state: "submitted" };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const CREDIT_PENDING_PREFIX = "patisgest.assistant.pending-credit.v1.";

/** Le stockage navigateur est non fiable : rejeter tout contenu malformé. */
export function parsePendingCredit(raw: string | null): PendingCredit | null {
  if (!raw || raw.length > 2048) return null;
  try {
    const x: unknown = JSON.parse(raw);
    if (!x || typeof x !== "object") return null;
    const v = x as Record<string, unknown>;
    if (v.state !== "submitted" || typeof v.creditId !== "string" || !uuid.test(v.creditId) || typeof v.idempotencyKey !== "string" || !uuid.test(v.idempotencyKey) || typeof v.customer !== "string" || v.customer.length > 140 || typeof v.amountDa !== "number" || !Number.isFinite(v.amountDa) || v.amountDa <= 0 || v.amountDa > 100_000_000 || Math.abs(Math.round(v.amountDa * 100) - v.amountDa * 100) > 1e-6 || typeof v.balanceDa !== "number" || !Number.isFinite(v.balanceDa) || v.balanceDa < v.amountDa) return null;
    return { creditId: v.creditId, idempotencyKey: v.idempotencyKey, customer: v.customer, amountDa: v.amountDa, balanceDa: v.balanceDa, state: "submitted" };
  } catch { return null; }
}
