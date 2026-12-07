import { uniqueCatalogMatch } from "./catalog-match";
import { convertQuantity, extractAmountDa, parseIntent, type QuantityUnit } from "./nlu-deterministic";

export interface StockPreview {
  idempotencyKey: string;
  articleId: string;
  articleName: string;
  siteId: string;
  siteName: string;
  quantity: number;
  unit: string;
  unitPriceDa: number;
  inputPriceDa: number;
  inputUnit: string;
  assumption: string | null;
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const amountPattern = /(?:^|\s)(\d{1,3}(?:[ \u00a0\u202f]\d{3})+|\d+)(?:[.,]\d{1,2})?\s*(?:da|dzd|dinars?|دج|دينار)(?=$|\s|[.,!?])/i;
const quantityPattern = /(?:^|\s)(\d+(?:[.,]\d{1,4})?)\s+(sacs?|plateaux?|cartons?|bidons?|kg|g|ml|litres?|l|pcs|pieces?|pièces?|unités?|unites?|أكياس|اكياس|كيس|كلغ|كيلو|غرام|لتر|مل|حبات?|صندوق|صناديق|قارورة|قوارير)(?=$|\s|[.,!?])/i;
const units: Record<string, QuantityUnit> = { sac: "sac", sacs: "sac", plateau: "plateau", plateaux: "plateau", carton: "carton", cartons: "carton", bidon: "bidon", bidons: "bidon", kg: "kg", g: "g", ml: "ml", litre: "l", litres: "l", l: "l", pcs: "pcs", piece: "pcs", pieces: "pcs", pièce: "pcs", pièces: "pcs", unite: "pcs", unites: "pcs", unité: "pcs", unités: "pcs", كيس: "sac", اكياس: "sac", أكياس: "sac", كيلو: "kg", كلغ: "kg", غرام: "g", لتر: "l", مل: "ml", حبة: "pcs", حبات: "pcs", صندوق: "carton", صناديق: "carton", قارورة: "bidon", قوارير: "bidon" };

/** Lecture seule : aucune matière, aucun site ou conditionnement n'est deviné. */
export function prepareStockPreview(text: string, articles: readonly { id: string; name: string; unit: string }[], sites: readonly { id: string; name: string }[], key: string): StockPreview | null {
  if (/(?:[-−]|\bmoins\b)\s*[0-9٠-٩۰-۹]/i.test(text) || /(?:\btotal\b|au total|المجموع)/i.test(text) || parseIntent(text).intent !== "action_entree_stock" || !uuid.test(key) || sites.length !== 1 || !uuid.test(sites[0].id)) return null;
  const digits = text.replace(/[٠-٩۰-۹]/g, c => String("٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹".indexOf(c) % 10));
  const priceMatch = amountPattern.exec(digits);
  if (!priceMatch || !/(?:à|\ba|\bprix|بسعر|بثمن)\s*$/i.test(digits.slice(0, priceMatch.index))) return null;
  const amount = extractAmountDa(digits);
  const withoutPrice = digits.slice(0, priceMatch.index) + " " + digits.slice(priceMatch.index + priceMatch[0].length);
  const quantityMatch = quantityPattern.exec(withoutPrice);
  if (!quantityMatch || /\d/.test(withoutPrice.slice(0, quantityMatch.index) + withoutPrice.slice(quantityMatch.index + quantityMatch[0].length))) return null;
  const article = uniqueCatalogMatch(text, articles);
  const unit = units[quantityMatch[2].toLowerCase()];
  const value = Number(quantityMatch[1].replace(",", "."));
  if (!article || !uuid.test(article.id) || !unit || amount === null || !Number.isFinite(value) || value <= 0) return null;
  const converted = convertQuantity(value, unit, article.name, article.unit);
  const oneUnit = convertQuantity(1, unit, article.name, article.unit);
  if (!converted || !oneUnit || converted.quantity <= 0 || converted.quantity >= 100_000_000 || Math.abs(converted.quantity - value * oneUnit.quantity) > 1e-8) return null;
  const price = amount / oneUnit.quantity;
  // Le schéma enregistre le PU à deux décimales : ne pas arrondir silencieusement.
  if (!Number.isFinite(price) || price <= 0 || price > 100_000_000 || Math.abs(Math.round(price * 100) - price * 100) > 1e-6) return null;
  return { idempotencyKey: key, articleId: article.id, articleName: article.name, siteId: sites[0].id, siteName: sites[0].name, quantity: converted.quantity, unit: article.unit, unitPriceDa: Math.round(price * 100) / 100, inputPriceDa: amount, inputUnit: unit, assumption: converted.note };
}
