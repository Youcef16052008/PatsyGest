import { uniqueCatalogMatch } from "./catalog-match";
import { extractAmountDa, parseIntent } from "./nlu-deterministic";

export type CreditPreview = {
  creditId: string;
  customer: string;
  amountDa: number;
  balanceDa: number;
  idempotencyKey: string;
};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const amountPattern = /(?:^|\s)(\d{1,3}(?:[ \u00a0\u202f]\d{3})+|\d+)(?:[.,](\d{1,2}))?\s*(?:da|dzd|dinars?|دج|دينار)(?=$|\s|[.,!?])/i;

/** Aperçu uniquement : montant explicite, débiteur unique et solde suffisant. */
export function prepareCreditPreview(text: string, debtors: readonly { id: string; name: string; balanceDa: number }[], key: string): CreditPreview | null {
  if (/(?:[-−]|\bmoins\b)\s*[0-9٠-٩۰-۹]/i.test(text) || parseIntent(text).intent !== "action_encaisser_credit" || !uuid.test(key)) return null;
  const normalizedDigits = text.replace(/[٠-٩۰-۹]/g, c => String("٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹".indexOf(c) % 10));
  const match = amountPattern.exec(normalizedDigits);
  if (!match || /\d/.test(normalizedDigits.slice(0, match.index) + normalizedDigits.slice(match.index + match[0].length))) return null;
  const amount = extractAmountDa(normalizedDigits);
  const debtor = uniqueCatalogMatch(text, debtors);
  if (!debtor || !uuid.test(debtor.id) || amount === null || !Number.isFinite(debtor.balanceDa) || amount > debtor.balanceDa || amount > 100_000_000) return null;
  return { creditId: debtor.id, customer: debtor.name, balanceDa: debtor.balanceDa, amountDa: amount, idempotencyKey: key };
}
