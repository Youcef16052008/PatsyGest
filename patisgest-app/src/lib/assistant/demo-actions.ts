"use client";

import { type State } from "../patisgest-store";
import { plusJours } from "../workspace-data";
import { convertQuantity, extractAmountDa, normalizeText, type QuantityUnit } from "./nlu-deterministic";

export type DemoActionPreview = {
  kind: "production_plan" | "entree_stock";
  idempotencyKey: string;
  date: string;
  articleId: string;
  articleName: string;
  qty: number;
  unit: string;
  recipeId?: string;
  recipeVersion?: number;
  siteId?: string;
  unitPriceDa?: number;
  description: string;
};

const aliases: Record<string, string[]> = {
  farine: ["farine", "farina", "ferina", "فرينه", "دقيق"],
  beurre: ["beurre", "zebda", "zabda", "زبده"],
  oeuf: ["oeuf", "oeufs", "bid", "bayd", "بيض"],
  sucre: ["sucre", "skour", "soukar", "سكر"],
  eclair: ["eclair", "eclairs", "اكلير"],
  croissant: ["croissant", "croissants", "كرواسون"],
};
function matches(query: string, name: string): boolean {
  const normalized = normalizeText(name);
  if (normalized.length >= 3 && query.includes(normalized)) return true;
  return Object.entries(aliases).some(([canonical, variants]) => normalized.split(" ")[0] === canonical && variants.some(v => query.split(" ").includes(normalizeText(v))));
}

/** Retourne null pour toute phrase ambiguë ; ne modifie aucune donnée. */
export function prepareDemoAction(text: string, state: State, today: string): DemoActionPreview | null {
  if (/(?:[-−]|\bmoins\b)\s*[0-9٠-٩۰-۹]/i.test(text)) return null;
  if (/\d[.,]\d/.test(text)) return null; // Les décimales ne doivent pas être silencieusement tronquées.
  const query = normalizeText(text);
  if (/(supprim|effac|changer|modifi|annul|حذف|مسح|تعديل|الغاء)/.test(query) || /(?:^| )(?:ne|pas|non|jamais|sans|لا|ما)(?: |$)/.test(query)) return null;
  const plan = /(?:demain|ghodwa|ghedwa|غدوه|غدا)/.test(query) && !/(commande|طلبيه)/.test(query);
  const stock = /(?:ajouter|ajoute|reception|recu|recevoir|اضف|اضافه|استلام)/.test(query);
  if (plan === stock) return null;
  // Ne pas confondre le prix avec la quantité ; la première quantité doit être explicite.
  const qtyMatch = /(?:^|\s)(\d+(?:[.,]\d{1,4})?)(?:\s+|$)(sacs?|plateaux?|cartons?|bidons?|kg|g|ml|litres?|l|pcs|pieces?|unites?)?/.exec(query);
  if (!qtyMatch) return null;
  const value = Number(qtyMatch[1].replace(",", "."));
  if (!Number.isFinite(value) || value <= 0 || value > 100000) return null;
  const unitMap: Record<string, QuantityUnit> = { sac: "sac", sacs: "sac", plateau: "plateau", plateaux: "plateau", carton: "carton", cartons: "carton", bidon: "bidon", bidons: "bidon", kg: "kg", g: "g", l: "l", litre: "l", litres: "l", ml: "ml", pcs: "pcs", piece: "pcs", pieces: "pcs", unite: "pcs", unites: "pcs" };
  if (plan) {
    const recipes = state.recipes.filter(r => r.versions.length && matches(query, r.name));
    if (recipes.length !== 1 || qtyMatch[2]) return null;
    const recipe = recipes[0];
    const article = state.articles.find(a => a.id === recipe.productId && a.niveau === "produit");
    const version = recipe.versions.at(-1);
    if (!article || !version) return null;
    const date = plusJours(today, 1);
    return { kind: "production_plan", idempotencyKey: crypto.randomUUID(), date, articleId: article.id, articleName: article.nom, qty: value, unit: article.unite, recipeId: recipe.id, recipeVersion: version.version, description: `Planifier ${value} ${article.unite} de ${recipe.name} le ${date}. Aucun stock ne sera déduit maintenant.` };
  }
  const articleCandidates = state.articles.filter(a => a.niveau === "matiere" && matches(query, a.nom));
  if (articleCandidates.length !== 1) return null;
  const article = articleCandidates[0];
  const unit = qtyMatch[2] ? unitMap[qtyMatch[2]] : null;
  if (qtyMatch[2] && !unit) return null;
  const explicit = unit && ["sac", "carton", "plateau", "bidon"].includes(unit) ? /^\s+(?:de\s+)?(\d+(?:[.,]\d{1,4})?)\s*(kg|g|ml|litres?|l|pcs)(?=$|\s|[.,!?])/i.exec(query.slice(qtyMatch.index + qtyMatch[0].length)) : null;
  const packUnit = explicit ? unitMap[explicit[2].toLowerCase()] : null;
  const packSize = explicit ? Number(explicit[1].replace(",", ".")) : 0;
  const packBase = packUnit ? convertQuantity(packSize, packUnit, article.nom, article.unite) : null;
  if (explicit && (!packBase || packBase.quantity <= 0)) return null;
  const converted = packBase ? { quantity: Math.round(value * packBase.quantity * 10000) / 10000, unit: article.unite, note: `${value} ${unit}(s) × ${packSize} ${packUnit} = ${Math.round(value * packBase.quantity * 10000) / 10000} ${article.unite}` } : unit ? convertQuantity(value, unit, article.nom, article.unite) : { quantity: value, unit: article.unite, note: null };
  if (!converted || converted.quantity <= 0 || converted.quantity > 10000) return null;
  const amount = extractAmountDa(text);
  // Un coût réel doit être explicitement saisi, sans estimation implicite.
  if (amount === null || !/(?:\bà|\ba|prix)/i.test(text)) return null;
  const perStorage = /(?:par|le|la)\s+(kg|kilo|g|grammes?|litres?|l|ml|pcs|pièces?|pieces?)(?=$|\s|[.,!?])/i.test(text);
  const perPack = /(?:par|le|la|chaque)\s+(sac|carton|plateau|bidon)(?=$|\s|[.,!?])/i.test(text);
  const metricConversion = unit && unit !== article.unite.toLowerCase() && ["g", "kg", "ml", "l"].includes(unit);
  const total = Boolean(explicit || metricConversion) && !perStorage && !perPack;
  const price = Math.round((total ? amount / converted.quantity : perStorage ? amount : amount / (converted.quantity / value)) * 100) / 100;
  if (price <= 0 || price > 500000) return null;
  const sites = (state.sites ?? []).filter(s => s.type === "laboratoire");
  // Une réception ne doit jamais choisir arbitrairement entre plusieurs laboratoires.
  if (sites.length !== 1) return null;
  const site = sites[0];
  return { kind: "entree_stock", idempotencyKey: crypto.randomUUID(), date: today, articleId: article.id, articleName: article.nom, qty: converted.quantity, unit: article.unite, unitPriceDa: price, siteId: site.id,
    description: `Réceptionner ${converted.quantity} ${article.unite} de ${article.nom} à ${price} DA/${article.unite} sur ${site.nom}.${converted.note ? ` Hypothèse : ${converted.note}. Vérifiez le conditionnement et le prix par colis.` : ""}` };
}
