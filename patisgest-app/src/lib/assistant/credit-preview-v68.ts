import { uniqueCatalogMatch } from "./catalog-match";
import { extractAmountDa, parseIntent } from "./nlu-deterministic";
import type { CockpitSummary } from "./engine";

export interface CreditPreview {
  cle: string; creditId: string; nom: string; montantDa: number; attempted: boolean;
}
export const CREDIT_PENDING_PREFIX = "patisgest.assistant.reglement.v1.";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Demande ambiguë, sans montant explicite ou supérieure au solde : aucun aperçu. */
export function prepareCreditPreview(text: string, summary: CockpitSummary, cle: string): CreditPreview | null {
  if (/(?:[-−]|\bmoins\b)\s*[0-9٠-٩۰-۹]/i.test(text) || parseIntent(text).intent !== "action_encaisser_credit" || !uuid.test(cle)) return null;
  // Un seul montant explicite et aucun autre nombre ambigu dans la demande.
  const normalized = text.replace(/[٠-٩۰-۹]/g, ch => String("٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹".indexOf(ch) % 10));
  const amountPattern = /(?:^|\s)(?:\d{1,3}(?:[ \u00a0\u202f]\d{3})+|\d+)(?:[.,]\d{1,2})?\s*(?:da|dzd|dinars?|دج|دينار)(?=$|\s|[.,!?])/gi;
  const amounts = [...normalized.matchAll(amountPattern)];
  if (amounts.length !== 1 || /\d/.test(normalized.slice(0, amounts[0].index) + normalized.slice(amounts[0].index + amounts[0][0].length))) return null;
  const debtor = uniqueCatalogMatch(text, summary.allDebtors);
  const amount = extractAmountDa(text);
  if (!debtor || !uuid.test(debtor.id) || amount === null || amount > debtor.balanceDa || amount > 100000000) return null;
  return { cle, creditId: debtor.id, nom: debtor.name, montantDa: amount, attempted: false };
}

/** Une entrée locale altérée ne constitue jamais une autorisation de paiement. */
export function parseCreditPreview(raw: string | null): CreditPreview | null {
  if (!raw || raw.length > 2000) return null;
  try {
    const v: unknown = JSON.parse(raw);
    if (!v || typeof v !== "object") return null;
    const p = v as Record<string, unknown>;
    if (typeof p.cle !== "string" || !uuid.test(p.cle) || typeof p.creditId !== "string" || !uuid.test(p.creditId) ||
        typeof p.nom !== "string" || p.nom.length < 1 || p.nom.length > 140 || typeof p.attempted !== "boolean" ||
        typeof p.montantDa !== "number" || !Number.isFinite(p.montantDa) || p.montantDa <= 0 || p.montantDa > 100000000 ||
        Math.abs(p.montantDa * 100 - Math.round(p.montantDa * 100)) > 1e-6) return null;
    return { cle: p.cle, creditId: p.creditId, nom: p.nom, montantDa: p.montantDa, attempted: p.attempted };
  } catch { return null; }
}
