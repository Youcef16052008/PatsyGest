import type { StockArticle, StockLot, WorkspaceSite } from "../workspace-data";
import { uniqueCatalogMatch } from "./catalog-match";
import { parseIntent } from "./nlu-deterministic";

export interface LossPreview {
  idempotencyKey: string;
  lotId: string;
  lotNumber: string;
  siteName: string;
  articleName: string;
  quantity: number;
  unit: string;
  available: number;
  reason: string;
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Un seul produit, une quantité et un seul lot restant : aucun choix FEFO implicite. */
export function prepareLossPreview(text: string, articles: readonly StockArticle[], lots: readonly StockLot[], sites: readonly WorkspaceSite[], key: string): LossPreview | null {
  if (text.length > 400 || !uuid.test(key) || parseIntent(text).intent !== "action_declarer_pertes" || /(?:[-−]|\bmoins\b)\s*[0-9٠-٩۰-۹]/i.test(text)) return null;
  const normalized = text.replace(/[٠-٩۰-۹]/g, c => String("٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹".indexOf(c) % 10));
  const numbers = [...normalized.matchAll(/\d+(?:[.,]\d+)?/g)];
  if (numbers.length !== 1) return null;
  const quantity = Number(numbers[0][0].replace(",", "."));
  if (!Number.isFinite(quantity) || quantity <= 0 || quantity >= 100_000_000 || Math.abs(Math.round(quantity * 10000) - quantity * 10000) > 1e-5) return null;
  // Ne jamais interpréter « 6 kg » comme 6 pièces ou ignorer un colisage.
  const afterQuantity = normalized.slice((numbers[0].index ?? 0) + numbers[0][0].length);
  if (/^\s*(?:kg|g|gr|grammes?|kilos?|litres?|ml|l|sacs?|cartons?|plateaux?|bidons?)(?=$|[\s.,!?])/i.test(afterQuantity)) return null;
  const article = uniqueCatalogMatch(text, articles.filter(a => a.niveau === "produit").map(a => ({ ...a, name: a.nom })));
  if (!article || !uuid.test(article.id) || !["pcs", "piece", "pieces", "u", "unite", "unites"].includes(article.unite.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, ""))) return null;
  const candidates = lots.filter(l => l.articleId === article.id && l.qte > 0);
  if (candidates.length !== 1) return null;
  const lot = candidates[0];
  const site = sites.find(s => s.id === lot.siteId);
  if (!uuid.test(lot.id) || !site || quantity > lot.qte || !Number.isFinite(lot.qte)) return null;
  return { idempotencyKey: key, lotId: lot.id, lotNumber: lot.numero, siteName: site.label, articleName: article.nom, quantity, unit: article.unite, available: lot.qte, reason: "Perte déclarée via PâtiAssistant" };
}
