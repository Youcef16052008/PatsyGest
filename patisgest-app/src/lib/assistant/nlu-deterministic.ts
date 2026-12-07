/** Normalisation FR/AR partagée ; aucune donnée métier n'est inventée. */
export function normalizeText(input: string): string {
  return input.toLowerCase().replace(/œ/g, "oe").replace(/æ/g, "ae")
    .replace(/[٠-٩۰-۹]/g, ch => String("٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹".indexOf(ch) % 10))
    .normalize("NFD").replace(/[\u0300-\u036f\u064b-\u065f\u0670\u0640]/g, "")
    .replace(/[أإآٱ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي")
    .replace(/[’'`"«»()[\]{}?!.,;:+/\\|\-\u2010-\u2015]/g, " ")
    .replace(/\s+/g, " ").trim();
}

import type { AssistantIntent, ParsedIntent } from "./types";
export type ReadIntent = AssistantIntent;

/** Classifieur fermé : en cas de conflit, aucune intention opérationnelle n'est devinée. */
export function parseIntent(text: string): ParsedIntent {
  const s = normalizeText(text);
  if (/(supprim|effac|vider|detruir|حذف|مسح|افراغ|chang|modifi|تغيير|تعديل|export|تصدير)/.test(s) ||
      /(?:virement|paiement bancaire|تحويل بنكي|envoy(?:er|e).*automati|ارسل.*تلقائ)/.test(s)) return { intent: "action_interdite", confidence: 1 };
  if (!s || /(?:^| )(?:ne|pas|non|jamais|sans|لا|ما)(?: |$)/.test(s)) return { intent: "inconnu", confidence: 0 };
  const candidates: AssistantIntent[] = [];
  const add = (intent: AssistantIntent, yes: boolean) => { if (yes) candidates.push(intent); };
  const supplier = /(?:grossiste|liste de courses|commande fournisseur|المشتريات|المورد)/.test(s);
  const actionCredit = /(?:a paye|a regle|encaisser|versement|خلص|خلصت|دفع)/.test(s);
  const relance = /(?:relanc|rappel.*(?:client|credit|dette)|واتساب.*كريدي|تذكير.*(?:زبون|كريدي))/.test(s);
  const receipt = /(?:ajouter|ajoute|reception|recu|recevoir|اضف|اضافه|استلام|استلم)/.test(s);
  const loss = /(?:invendu|declarer.*perte|perte.*\d|jeter|رمينا|طيشنا|تالف)/.test(s);
  const future = /(?:demain|ghodwa|ghedwa|غدوه|غدا)/.test(s);
  const knownProduct = /(?:eclairs?|croissants?|baguettes?|brioches?|makrout|baklawa|mille.?feuille|اكلير|كرواسون|مقروط|خبز)/.test(s);
  const prodVerb = /(?:produire|produit|fournee|fabriqu|planifier|planifie|انتاج|حضر|تحضير)/.test(s);
  const quantity = /(?:^| )\d+(?: |$)/.test(s);
  const cakes = /(?:commandes?.*(?:gateau|cake)|gateaux?.*(?:livrer|commande)|acompte|arbon|عربون|طلبيات|طلبيه)/.test(s) && !supplier;
  const priceImpact = /(?:impact.*prix|simulation.*prix|hausse.*prix|si .* (?:passe|monte|augmente)|(?:لو|اذا|الي).*(?:طلع|طلعت|زاد|ارتفع))/.test(s);
  add("impact_prix", priceImpact);
  add("commande_fournisseur", supplier);
  add("action_encaisser_credit", actionCredit);
  add("action_relance_client", relance);
  add("action_declarer_pertes", loss);
  add("action_entree_stock", receipt);
  add("action_production_plan", !cakes && (/(?:planifier|planifie|تخطيط)/.test(s) || (future && (prodVerb || (quantity && knownProduct)))));
  add("action_production_faite", prodVerb && !future && !/(?:planifier|planifie|تخطيط)/.test(s));
  add("brief_matin", /(?:brief|matin|sbah|sabah|ملخص الصباح)/.test(s));
  add("bilan_periode", /(?:bilan|chiffre d affaires|\bca\b|ventes?|ba3na|بعنا|مبيعات|c etait comment)/.test(s));
  add("commandes_gateaux", cakes);
  add("credits_impayes", !actionCredit && !relance && /(?:qui (?:nous )?doit|credits? impayes?|kredi|kridi|كريدي|الديون)/.test(s));
  add("alertes_urgentes", /(?:alerte|rupture|dlc|تنبيهات|نواقص)/.test(s));
  add("rentabilite_marges", !loss && /(?:rentabilite|marges?|produits?.*a perte|ربحيه|هامش)/.test(s));
  add("controle_ecarts", /(?:ecarts?|coulage|tiroir|فوارق|الصندوق)/.test(s));
  add("etat_stock", !receipt && !priceImpact && !/(?:alerte|rupture|dlc|تنبيهات|نواقص)/.test(s) && /(?:il reste|reste combien|combien.*stock|stock de|stock |bqa|baqi|مخزون|بقالنا|شحال.*(?:زبده|فرينه))/.test(s));
  if (candidates.length !== 1) return { intent: "inconnu", confidence: 0 };
  return { intent: candidates[0], confidence: 0.9 };
}
export function classifyReadIntent(text: string): ReadIntent { return parseIntent(text).intent; }

export type QuantityUnit = "kg" | "g" | "l" | "ml" | "pcs" | "sac" | "plateau" | "carton" | "bidon";
export interface ConvertedQuantity {
  quantity: number;
  unit: string;
  note: string | null;
}

/** Convertit uniquement les colisages dont la taille est connue ; sinon refuse. */
export function convertQuantity(value: number, unit: QuantityUnit, articleName: string, stockUnit: string): ConvertedQuantity | null {
  if (!Number.isFinite(value) || value <= 0) return null;
  const name = normalizeText(articleName);
  const target = normalizeText(stockUnit);
  let factor: number | null = null;
  if (unit === target || (unit === "pcs" && ["u", "unite", "pcs"].includes(target))) factor = 1;
  else if (unit === "g" && target === "kg") factor = 0.001;
  else if (unit === "kg" && target === "g") factor = 1000;
  else if (unit === "ml" && target === "l") factor = 0.001;
  else if (unit === "l" && target === "ml") factor = 1000;
  else if (unit === "sac" && target === "kg" && /farine|sucre|semoule/.test(name)) factor = /semoule/.test(name) ? 50 : 25;
  else if (unit === "plateau" && ["pcs", "u", "unite"].includes(target) && /oeuf/.test(name)) factor = 30;
  else if (unit === "carton" && target === "kg" && /beurre|margarine|chocolat/.test(name)) factor = 10;
  else if (unit === "bidon" && target === "l" && /huile|lait/.test(name)) factor = 5;
  if (factor === null) return null;
  const quantity = Math.round(value * factor * 10000) / 10000;
  return { quantity, unit: stockUnit, note: factor === 1 ? null : `${value} ${unit} × ${factor} = ${quantity} ${stockUnit}` };
}

/** Montants explicites en dinars, y compris les chiffres et suffixes arabes. */
export function extractAmountDa(input: string): number | null {
  // Préserver les séparateurs décimaux avant le nettoyage de ponctuation.
  const s = input.toLowerCase().replace(/[٠-٩۰-۹]/g, ch => String("٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹".indexOf(ch) % 10));
  const match = /(?:^|\s)(\d{1,3}(?:[ \u00a0\u202f]\d{3})+|\d+)(?:[.,](\d{1,2}))?\s*(?:da|dzd|dinars?|دج|دينار)(?=$|\s|[.,!?])/i.exec(s);
  if (!match) return null;
  const amount = Number(`${match[1].replace(/[\s\u00a0\u202f]/g, "")}${match[2] ? `.${match[2]}` : ""}`);
  return Number.isFinite(amount) && amount > 0 ? amount : null;
}
