/** Normalisation FR/AR partagée ; aucune donnée métier n'est inventée. */
export function normalizeText(input: string): string {
  return input.toLowerCase().replace(/œ/g, "oe").replace(/æ/g, "ae")
    .replace(/[٠-٩۰-۹]/g, ch => String("٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹".indexOf(ch) % 10))
    .normalize("NFD").replace(/[\u0300-\u036f\u064b-\u065f\u0670\u0640]/g, "")
    .replace(/[أإآٱ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي")
    .replace(/[’'`"«»()[\]{}?!.,;:+/\\|\-\u2010-\u2015]/g, " ")
    .replace(/\s+/g, " ").trim();
}

export type ReadIntent = "brief_matin" | "bilan_periode" | "alertes_urgentes" | "credits_impayes" | "commande_fournisseur" | "controle_ecarts" | "action_interdite" | "inconnu";

/** Classifie uniquement les demandes non ambiguës ; ne réalise aucune écriture. */
export function classifyReadIntent(text: string): ReadIntent {
  const s = normalizeText(text);
  if (/(supprim|effac|vider|detruir|حذف|مسح|افراغ|chang|modifi|تغيير|تعديل|export|تصدير)/.test(s)) return "action_interdite";
  const candidates: ReadIntent[] = [];
  if (/(brief|matin|sbah|sabah|ملخص الصباح)/.test(s)) candidates.push("brief_matin");
  if (/(bilan|chiffre d affaires|\bca\b|ventes?|ba3na|بعنا|مبيعات)/.test(s)) candidates.push("bilan_periode");
  if (/(alerte|rupture|dlc|تنبيهات|نواقص)/.test(s)) candidates.push("alertes_urgentes");
  if (/(qui (nous )?doit|credits? impayes?|kredi|kridi|كريدي|الديون)/.test(s)) candidates.push("credits_impayes");
  if (/(grossiste|liste de courses|commande fournisseur|المشتريات|المورد)/.test(s)) candidates.push("commande_fournisseur");
  if (/(ecarts?|coulage|tiroir|فوارق|الصندوق)/.test(s)) candidates.push("controle_ecarts");
  return candidates.length === 1 ? candidates[0] : "inconnu";
}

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
