"use client";

import { DEMO_STORAGE_KEY } from "../demo-workspace";
import { createProduction, receive, upgradeState, type State } from "../patisgest-store";
import { dateIsoValide, jourLocal, plusJours } from "../workspace-data";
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
  const converted = unit ? convertQuantity(value, unit, article.nom, article.unite) : { quantity: value, unit: article.unite, note: null };
  if (!converted) return null;
  const amount = extractAmountDa(text);
  // Un coût réel doit être explicitement saisi, sans estimation implicite.
  if (amount === null || !/(?:\bà|\ba|prix)/i.test(text)) return null;
  const price = Math.round((amount / (converted.quantity / value)) * 100) / 100;
  const site = (state.sites ?? []).find(s => s.type === "laboratoire");
  if (!site) return null;
  return { kind: "entree_stock", idempotencyKey: crypto.randomUUID(), date: today, articleId: article.id, articleName: article.nom, qty: converted.quantity, unit: article.unite, unitPriceDa: price, siteId: site.id,
    description: `Réceptionner ${converted.quantity} ${article.unite} de ${article.nom} à ${price} DA/${article.unite} sur ${site.nom}.${converted.note ? ` Hypothèse : ${converted.note}. Vérifiez le conditionnement et le prix par colis.` : ""}` };
}

/** Idempotence persistée dans le même enregistrement local que la mutation métier. */
export async function confirmDemoAction(preview: DemoActionPreview, save: (state: State) => boolean): Promise<string> {
  if (!navigator.locks) throw new Error("Validation indisponible : ce navigateur ne protège pas les écritures entre onglets.");
  return navigator.locks.request("patisgest-assistant-demo-write", async () => {
    const raw = localStorage.getItem(DEMO_STORAGE_KEY);
    if (!raw) throw new Error("Espace démo introuvable ; rechargez la page.");
    const state = upgradeState(JSON.parse(raw) as State);
    if (!dateIsoValide(preview.date) || !Number.isFinite(preview.qty) || preview.qty <= 0 || preview.qty > 100000 || !/^[a-f0-9-]{36}$/i.test(preview.idempotencyKey)) throw new Error("Aperçu invalide.");
    if (preview.kind === "production_plan") {
      const existing = state.productions.find(p => p.clientRef === preview.idempotencyKey);
      if (existing) return `${existing.numero} déjà planifié.`;
      const recipe = state.recipes.find(r => r.id === preview.recipeId && r.productId === preview.articleId && r.versions.at(-1)?.version === preview.recipeVersion);
      if (!recipe) throw new Error("La recette a changé depuis l’aperçu ; recommencez.");
      const next = createProduction(state, preview.qty, recipe.id, preview.date, preview.idempotencyKey, preview.recipeVersion);
      if (!save(next)) throw new Error("La sauvegarde locale a échoué.");
      const created = next.productions.find(p => p.clientRef === preview.idempotencyKey);
      return `${created?.numero ?? "OF"} planifié pour le ${preview.date} (${preview.qty}).`;
    }
    const numero = `ASS-${preview.idempotencyKey}`;
    if (state.lots.some(l => l.numero === numero)) return "Cette réception est déjà enregistrée.";
    if (preview.date !== jourLocal()) throw new Error("L’aperçu a expiré ; recommencez.");
    const article = state.articles.find(a => a.id === preview.articleId && a.niveau === "matiere" && a.unite === preview.unit);
    const site = state.sites?.find(s => s.id === preview.siteId && s.type === "laboratoire");
    if (!article || !site || preview.unitPriceDa == null || !Number.isFinite(preview.unitPriceDa) || preview.unitPriceDa < 0) throw new Error("Article, site ou prix invalide ; recommencez.");
    const next = receive(state, { articleId: article.id, site: site.id, numero, qte: preview.qty, pu: preview.unitPriceDa, dlc: "" });
    if (!save(next)) throw new Error("La sauvegarde locale a échoué.");
    return `Entrée stock enregistrée : ${preview.qty} ${article.unite} de ${article.nom}.`;
  });
}
