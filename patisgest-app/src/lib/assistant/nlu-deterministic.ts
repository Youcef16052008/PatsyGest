import { jourLocal, plusJours } from "../workspace-data";
import type {
  AssistantCatalogIndex,
  AssistantIntent,
  AssistantPriceBasis,
  CatalogItemRef,
  ClientCatalogRef,
  DateRangeKey,
  ExtractedQuantity,
  PackagingUnit,
  ParsedCommand,
  RecipeCatalogRef,
} from "./types";

/**
 * Dictionnaire d'alias métier algérien (Français, Arabe standard, Darija latine & arabe).
 * Chaque entrée mappe un terme normalisé vers un concept canonique pour renforcer la
 * correspondance floue avec le catalogue réel de la boutique.
 */
export const ALGERIAN_METIER_ALIASES: Record<string, readonly string[]> = {
  beurre: ["beurre", "zebda", "zabda", "zbda", "margarine", "sman", "smen", "زبده", "زبدة", "سمن", "مارغرين"],
  farine: ["farine", "farina", "ferina", "frina", "dkik", "dqiq", "فرينه", "فرينة", "دقيق", "طحين"],
  sucre: ["sucre", "sokkor", "sokor", "sekkor", "sukkar", "سكر", "السكر"],
  amandes: ["amande", "amandes", "louz", "lawz", "لوز", "اللوز"],
  miel: ["miel", "3sel", "asel", "assel", "3ssel", "عسل", "العسل"],
  oeufs: ["oeuf", "oeufs", "ouf", "bid", "beid", "beyed", "wlad djaj", "بيض", "البيض"],
  levure: ["levure", "khmira", "khamira", "خميره", "خميرة"],
  lait: ["lait", "hlib", "7lib", "halib", "حليب", "الحليب"],
  chocolat: ["chocolat", "chokola", "chocola", "choc", "شوكولاته", "شوكولاتة", "شوكولا"],
  creme: ["creme", "krima", "crima", "chantilly", "mousseline", "كريمه", "كريمة"],
  semoule: ["semoule", "smid", "semid", "سميد", "السميد"],
  huile: ["huile", "zit", "zite", "زيت", "الزيت"],
  pistache: ["pistache", "pistaches", "fostok", "فستق", "بيستاش"],
  noix: ["noix", "djouz", "jouz", "جوز", "الجوز"],
  baguette: ["baguette", "baguettes", "khobz", "khobza", "خبز", "الخبز", "باغيت"],
  croissant: ["croissant", "croissants", "krwasan", "كرواسون", "كرواسان"],
  pain_chocolat: ["pain au chocolat", "pains au chocolat", "petit pain", "petits pains", "بان او شوكولا", "بتي بان"],
  eclair: ["eclair", "eclairs", "اكلير", "إكلير"],
  tartelette: ["tartelette", "tartelettes", "tarte", "tartes", "تارت", "تارتولات"],
  makrout: ["makrout", "makroud", "makroute", "مقروط", "المقروط"],
  baklawa: ["baklawa", "baklava", "baqlawa", "بقلاوه", "بقلاوة"],
  kalb_el_louz: ["kalb el louz", "qalb el louz", "chamia", "قلب اللوز", "شامية"],
  mille_feuille: ["mille feuille", "millefeuille", "milfey", "ميلفاي", "ميل فاي"],
  gateau: ["gateau", "gateaux", "gatou", "torta", "حلويات", "قاطو", "كعكة", "طورطة"],
};

const ALIAS_TO_CANONICAL = new Map<string, string>();
for (const [canonical, variants] of Object.entries(ALGERIAN_METIER_ALIASES)) {
  for (const v of variants) {
    ALIAS_TO_CANONICAL.set(normalizeText(v), canonical);
  }
}

const ARABIC_DIGITS: Record<string, string> = {
  "٠": "0",
  "١": "1",
  "٢": "2",
  "٣": "3",
  "٤": "4",
  "٥": "5",
  "٦": "6",
  "٧": "7",
  "٨": "8",
  "٩": "9",
  "۰": "0",
  "۱": "1",
  "۲": "2",
  "۳": "3",
  "۴": "4",
  "۵": "5",
  "۶": "6",
  "۷": "7",
  "۸": "8",
  "۹": "9",
};

/**
 * Normalisation multi-langue déterministe :
 * - minuscules
 * - suppression des accents français et diacritiques arabes (tashkeel)
 * - normalisation أ/إ/آ -> ا, ة -> ه, ى -> ي
 * - chiffres arabes ٠-٩ -> 0-9
 * - ponctuation nettoyée en espaces simples
 */
export function normalizeText(input: string): string {
  const withLatinDigits = (input ?? "").replace(/[٠-٩۰-۹]/g, (ch) => ARABIC_DIGITS[ch] ?? ch);
  return withLatinDigits
    .toLowerCase()
    .replace(/œ/g, "oe")
    .replace(/æ/g, "ae")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "") // accents latins
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "") // tashkeel & tatweel arabe
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/[’'`"«»()[\]{}?!.,;:+/\\|\-\u2010-\u2015]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const STOPWORDS = new Set([
  "le", "la", "les", "un", "une", "des", "du", "de", "d", "l", "au", "aux", "a", "en", "et", "ou",
  "pour", "par", "sur", "avec", "sans", "dans", "mon", "ma", "mes", "son", "sa", "ses", "ce", "cette",
  "est", "sont", "il", "elle", "on", "nous", "vous", "je", "j", "ai", "as", "a", "ont", "fait", "faire",
  "combien", "quel", "quelle", "quels", "quelles", "qui", "quoi", "comment", "reste", "restent",
  "chhal", "shhal", "sh7al", "ch7al", "bqa", "baqi", "bqaat", "men", "min", "fi", "f", "el", "al",
  "من", "في", "على", "عن", "هل", "كم", "شحال", "بقى", "بقي", "الي", "الى", "مع", "ما", "هو", "هي",
  "da", "dzd", "dinar", "dinars", "دج", "دينار",
]);

function tokenize(norm: string): string[] {
  return norm
    .split(" ")
    .map((t) => t.trim())
    .filter((t) => t.length > 0);
}

/** Distance de Levenshtein bornée pour tolérer les fautes de frappe courantes. */
export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  if (Math.abs(a.length - b.length) > 4) return Math.abs(a.length - b.length);

  const prev = new Array<number>(b.length + 1);
  const curr = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;

  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }
  return prev[b.length];
}

function canonicalOfToken(token: string): string | null {
  const direct = ALIAS_TO_CANONICAL.get(token);
  if (direct) return direct;
  // Préfixe arabe "ال" (article défini)
  if (token.startsWith("ال") && token.length > 3) {
    const stripped = token.slice(2);
    const hit = ALIAS_TO_CANONICAL.get(stripped);
    if (hit) return hit;
  }
  // Pluriel français simple
  if (token.endsWith("s") && token.length > 3) {
    const singular = token.slice(0, -1);
    const hit = ALIAS_TO_CANONICAL.get(singular);
    if (hit) return hit;
  }
  return null;
}

function extractCanonicalConcepts(norm: string): Set<string> {
  const concepts = new Set<string>();
  for (const [alias, canonical] of ALIAS_TO_CANONICAL.entries()) {
    if (alias.includes(" ") && norm.includes(alias)) {
      concepts.add(canonical);
    }
  }
  for (const tok of tokenize(norm)) {
    const c = canonicalOfToken(tok);
    if (c) concepts.add(c);
  }
  return concepts;
}

/** Score flou déterministe (0..1) entre une requête utilisateur et un libellé de catalogue. */
function fuzzyCatalogScore(queryNorm: string, itemLabel: string, itemCode?: string): number {
  const labelNorm = normalizeText(itemLabel);
  if (!labelNorm || !queryNorm) return 0;

  if (itemCode) {
    const codeNorm = normalizeText(itemCode);
    if (codeNorm && tokenize(queryNorm).includes(codeNorm)) return 0.98;
  }

  if (queryNorm === labelNorm) return 1;
  if (queryNorm.includes(labelNorm) && labelNorm.length >= 4) return 0.94;

  const qConcepts = extractCanonicalConcepts(queryNorm);
  const lConcepts = extractCanonicalConcepts(labelNorm);
  let conceptBonus = 0;
  for (const c of qConcepts) {
    if (lConcepts.has(c)) {
      conceptBonus = Math.max(conceptBonus, 0.88);
    }
  }

  const qTokens = tokenize(queryNorm).filter((t) => !STOPWORDS.has(t) && !/^\d+([.,]\d+)?$/.test(t));
  const lTokens = tokenize(labelNorm).filter((t) => !STOPWORDS.has(t) && t.length >= 2);
  if (lTokens.length === 0 || qTokens.length === 0) return conceptBonus;

  let matchedWeight = 0;
  let firstTokenScore = 0;
  for (let idx = 0; idx < lTokens.length; idx++) {
    const lt = lTokens[idx];
    let bestToken = 0;
    for (const qt of qTokens) {
      if (qt === lt) {
        bestToken = 1;
        break;
      }
      if (lt.length >= 4 && qt.length >= 4 && (lt.startsWith(qt) || qt.startsWith(lt))) {
        bestToken = Math.max(bestToken, 0.85);
      } else if (lt.length >= 4 && qt.length >= 4) {
        const dist = levenshtein(qt, lt);
        const maxLen = Math.max(qt.length, lt.length);
        const isAdjacentSwap =
          qt.length === lt.length &&
          dist === 2 &&
          qt[0] === lt[0] &&
          [...qt].sort().join("") === [...lt].sort().join("");
        if (isAdjacentSwap) {
          bestToken = Math.max(bestToken, 0.86);
        } else if (dist <= (maxLen >= 7 ? 2 : 1)) {
          bestToken = Math.max(bestToken, 1 - dist / maxLen);
        }
      }
    }
    if (idx === 0) firstTokenScore = bestToken;
    matchedWeight += bestToken;
  }

  const coverage = matchedWeight / lTokens.length;
  const primaryWordHit = firstTokenScore >= 0.8 ? 0.25 : 0;
  const tokenScore = Math.min(0.95, coverage * 0.85 + primaryWordHit);
  return Math.max(conceptBonus, tokenScore);
}

/**
 * Conversion des unités et colisages algériens vers l'unité de stockage cible.
 * Ex: 2 sacs farine -> 50 kg (2 × 25 kg), 1 plateau œufs -> 30 pcs, 500 g -> 0.5 kg.
 */
export function resolvePackagingConversion(
  rawValue: number,
  unit: PackagingUnit | null,
  article?: CatalogItemRef | null,
  explicitPackSize?: number | null,
  explicitPackUnit?: PackagingUnit | null,
): ExtractedQuantity {
  const targetUnit = (article?.unite ?? "").trim().toLowerCase();
  const articleNorm = normalizeText(article?.nom ?? "");

  if (!unit) {
    return {
      rawValue,
      unit: null,
      normalizedQty: Math.round(rawValue * 10000) / 10000,
      normalizedUnit: article?.unite ?? null,
      packagingNote: null,
    };
  }

  // RT-10 : format explicite "2 sacs 25 kg" / "3 bidons 5 L" / "2 cartons 10 kg"
  if (explicitPackSize && explicitPackSize > 0 && explicitPackUnit) {
    let packInTarget = explicitPackSize;
    const pu = explicitPackUnit.toLowerCase();
    if (pu === "g" && targetUnit === "kg") packInTarget = explicitPackSize / 1000;
    else if (pu === "kg" && targetUnit === "g") packInTarget = explicitPackSize * 1000;
    else if (pu === "ml" && targetUnit === "l") packInTarget = explicitPackSize / 1000;
    else if (pu === "l" && targetUnit === "ml") packInTarget = explicitPackSize * 1000;
    const qty = Math.round(rawValue * packInTarget * 10000) / 10000;
    const outUnit = article?.unite ?? explicitPackUnit;
    return {
      rawValue,
      unit,
      explicitPackSize: packInTarget,
      normalizedQty: qty,
      normalizedUnit: outUnit,
      packagingNote: `${rawValue} ${unit}(s) × ${explicitPackSize} ${explicitPackUnit} = ${qty} ${outUnit}`,
    };
  }

  // Conversions métriques directes
  if (unit === "g" && targetUnit === "kg") {
    const qty = Math.round((rawValue / 1000) * 1000000) / 1000000;
    return { rawValue, unit, normalizedQty: qty, normalizedUnit: "kg", packagingNote: `${rawValue} g = ${qty} kg` };
  }
  if (unit === "kg" && targetUnit === "g") {
    const qty = Math.round(rawValue * 1000 * 10000) / 10000;
    return { rawValue, unit, normalizedQty: qty, normalizedUnit: "g", packagingNote: `${rawValue} kg = ${qty} g` };
  }
  if (unit === "ml" && targetUnit === "l") {
    const qty = Math.round((rawValue / 1000) * 1000000) / 1000000;
    return { rawValue, unit, normalizedQty: qty, normalizedUnit: "L", packagingNote: `${rawValue} ml = ${qty} L` };
  }
  if (unit === "L" && targetUnit === "ml") {
    const qty = Math.round(rawValue * 1000 * 10000) / 10000;
    return { rawValue, unit, normalizedQty: qty, normalizedUnit: "ml", packagingNote: `${rawValue} L = ${qty} ml` };
  }

  // Colisages algériens standards
  if (unit === "sac") {
    const is50kg = articleNorm.includes("50") || articleNorm.includes("semoule");
    const kgPerSac = is50kg ? 50 : 25;
    if (!targetUnit || targetUnit === "kg") {
      const qty = Math.round(rawValue * kgPerSac * 10000) / 10000;
      return {
        rawValue,
        unit,
        explicitPackSize: kgPerSac,
        normalizedQty: qty,
        normalizedUnit: "kg",
        packagingNote: `${rawValue} sac(s) × ${kgPerSac} kg = ${qty} kg`,
      };
    }
  }
  if (unit === "carton") {
    const factor = targetUnit === "kg" ? 10 : targetUnit === "l" ? 12 : 10;
    const qty = Math.round(rawValue * factor * 10000) / 10000;
    return {
      rawValue,
      unit,
      explicitPackSize: factor,
      normalizedQty: qty,
      normalizedUnit: article?.unite ?? "kg",
      packagingNote: `${rawValue} carton(s) × ${factor} ${article?.unite ?? "kg"} = ${qty} ${article?.unite ?? "kg"}`,
    };
  }
  if (unit === "plateau") {
    const isOeuf = articleNorm.includes("oeuf") || articleNorm.includes("bid") || articleNorm.includes("بيض");
    const factor = isOeuf ? 30 : 1;
    if (isOeuf && (!targetUnit || targetUnit === "pcs" || targetUnit === "u")) {
      const qty = Math.round(rawValue * factor * 10000) / 10000;
      return {
        rawValue,
        unit,
        explicitPackSize: factor,
        normalizedQty: qty,
        normalizedUnit: article?.unite ?? "pcs",
        packagingNote: `${rawValue} plateau(x) × 30 = ${qty} œufs`,
      };
    }
  }
  if (unit === "bidon") {
    const factor = 5;
    if (!targetUnit || targetUnit === "l") {
      const qty = Math.round(rawValue * factor * 10000) / 10000;
      return {
        rawValue,
        unit,
        explicitPackSize: factor,
        normalizedQty: qty,
        normalizedUnit: "L",
        packagingNote: `${rawValue} bidon(s) × 5 L = ${qty} L`,
      };
    }
  }

  return {
    rawValue,
    unit,
    normalizedQty: Math.round(rawValue * 10000) / 10000,
    normalizedUnit: article?.unite ?? unit,
    packagingNote: null,
  };
}

const UNIT_MAP: Record<string, PackagingUnit> = {
  kg: "kg",
  kilo: "kg",
  kilos: "kg",
  كغ: "kg",
  كيلو: "kg",
  g: "g",
  gr: "g",
  gramme: "g",
  grammes: "g",
  غ: "g",
  غرام: "g",
  l: "L",
  litre: "L",
  litres: "L",
  ل: "L",
  لتر: "L",
  ml: "ml",
  مل: "ml",
  pcs: "pcs",
  pc: "pcs",
  piece: "pcs",
  pieces: "pcs",
  unite: "pcs",
  unites: "pcs",
  حبه: "pcs",
  حبات: "pcs",
  قطعه: "pcs",
  sac: "sac",
  sacs: "sac",
  chkara: "sac",
  chkayer: "sac",
  شكاره: "sac",
  كيس: "sac",
  اكياس: "sac",
  carton: "carton",
  cartons: "carton",
  كرتون: "carton",
  كرتونه: "carton",
  plateau: "plateau",
  plateaux: "plateau",
  sniwa: "plateau",
  سنيوه: "plateau",
  بلاطو: "plateau",
  boite: "boite",
  boites: "boite",
  علبه: "boite",
  bidon: "bidon",
  bidons: "bidon",
  بيدون: "bidon",
};

/** Extrait la période métier et la date cible (Africa/Algiers). */
export function extractDateRange(norm: string, today: string): { dateRange: DateRangeKey; targetDate: string } {
  if (/(demain|ghodwa|ghodwaa|ghedwa|غدا|غدوه|بكره)/.test(norm)) {
    return { dateRange: "tomorrow", targetDate: plusJours(today, 1) };
  }
  if (/(hier|lbarah|lbareh|lbarh|el barah|البارح|امس)/.test(norm)) {
    return { dateRange: "yesterday", targetDate: plusJours(today, -1) };
  }
  if (/(semaine|simana|7 jours|7j|اسبوع|الاسبوع)/.test(norm)) {
    return { dateRange: "week", targetDate: today };
  }
  if (/(mois|chhar|chahr|30 jours|30j|شهر|الشهر)/.test(norm)) {
    return { dateRange: "month", targetDate: today };
  }
  return { dateRange: "today", targetDate: today };
}

/** Détecte si le prix mentionné dans la phrase est un prix total, au colis ou à l'unité de stockage. */
export function extractPriceBasis(norm: string): AssistantPriceBasis {
  if (/(?:^|\s)(?:par|le|la|l)\s+(?:kg|kilo|kilos|g|litre|litres|l|ml|pcs|piece|unite)(?=$|\s)/.test(norm)) {
    return "per_storage_unit";
  }
  if (/(?:^|\s)(?:par|le|la|chaque)\s+(?:sac|carton|plateau|bidon|boite|chkara)(?=$|\s)|(?:^|\s)(?:chacun|l un|l unite)(?=$|\s)/.test(norm)) {
    return "per_pack";
  }
  return "total";
}

/** Extrait un montant en DA (ex: "5 000 DA", "1400 da", "à 2200 DA", "1500 دج"). */
function extractRichAmountDa(norm: string): {
  amountDa: number | null;
  isUnitPrice: boolean;
  priceBasis: AssistantPriceBasis;
} {
  const priceBasis = extractPriceBasis(norm);
  // 1) Montant explicite avec DA / DZD / dinars / دج (sans \b sur l'arabe)
  const explicit = /(?:(?:a|pour|de|passe a|monte a|prix|ب|ل)\s+)?(\d{1,3}(?:\s\d{3})+|\d+(?:[.,]\d{1,2})?)\s*(?:da|dzd|dinars?|دج|دينار)(?=$|\s)/.exec(norm);
  if (explicit) {
    const val = Number(explicit[1].replace(/\s+/g, "").replace(",", "."));
    if (Number.isFinite(val) && val > 0) {
      const isUnitPrice = /(?:^|\s)(a|passe a|monte a|prix|par kg|le kg|ب|ل)\s+\d/.test(norm);
      return { amountDa: Math.round(val * 100) / 100, isUnitPrice, priceBasis };
    }
  }
  // 2) Motif "à 2200" ou "passe à 1400" (sans DA)
  const atPrice = /(?:passe a|monte a|augmente a|prix a|a)\s+(\d{3,7}(?:[.,]\d{1,2})?)(?=$|\s)/.exec(norm);
  if (atPrice) {
    const val = Number(atPrice[1].replace(",", "."));
    if (Number.isFinite(val) && val >= 50) {
      return { amountDa: Math.round(val * 100) / 100, isUnitPrice: true, priceBasis };
    }
  }
  return { amountDa: null, isUnitPrice: false, priceBasis };
}

/** Extrait une quantité (avec ou sans unité / colisage algérien, dont "2 sacs 25 kg"). */
export function extractRawQuantity(
  norm: string,
): { rawValue: number; unit: PackagingUnit | null; explicitPackSize?: number; explicitPackUnit?: PackagingUnit } | null {
  // Retirer d'abord les montants explicites en DA pour ne pas confondre "5000 DA" avec une quantité.
  const withoutMoney = norm
    .replace(/(?:passe a|monte a|augmente a|prix a|a)\s+\d{1,3}(?:\s\d{3})+(?:\s*(?:da|dzd|dinars?|دج|دينار))?/g, " ")
    .replace(/(?:passe a|monte a|augmente a|prix a|a)\s+\d+(?:[.,]\d{1,2})?\s*(?:da|dzd|dinars?|دج|دينار)?/g, " ")
    .replace(/\d{1,3}(?:\s\d{3})+\s*(?:da|dzd|dinars?|دج|دينار)/g, " ")
    .replace(/\d+(?:[.,]\d{1,2})?\s*(?:da|dzd|dinars?|دج|دينار)/g, " ")
    .replace(/\b(7|30)\s*j(ours)?\b/g, " ");

  const tokens = tokenize(withoutMoney);
  const PACK_UNITS = new Set<PackagingUnit>(["sac", "carton", "plateau", "boite", "bidon"]);
  const METRIC_UNITS = new Set<PackagingUnit>(["kg", "g", "L", "ml", "pcs"]);

  // 0) Motif colisage explicite : "2 sacs 25 kg", "2 sacs de 25 kg", "3 bidons 5 l"
  for (let i = 0; i < tokens.length; i++) {
    const mCount = /^(\d+(?:[.,]\d{1,4})?)$/.exec(tokens[i]);
    if (!mCount) continue;
    const countVal = Number(mCount[1].replace(",", "."));
    const packUnit = tokens[i + 1] ? UNIT_MAP[tokens[i + 1]] : undefined;
    if (!packUnit || !PACK_UNITS.has(packUnit) || !(countVal > 0)) continue;
    let j = i + 2;
    if (tokens[j] === "de" || tokens[j] === "d") j++;
    const sizeTok = tokens[j];
    if (!sizeTok) continue;
    const mSize = /^(\d+(?:[.,]\d{1,4})?)([a-z\u0600-\u06FF]*)$/.exec(sizeTok);
    if (!mSize) continue;
    const sizeVal = Number(mSize[1].replace(",", "."));
    const attached = mSize[2] ? UNIT_MAP[mSize[2]] : undefined;
    const next = tokens[j + 1] ? UNIT_MAP[tokens[j + 1]] : undefined;
    const sizeUnit = attached ?? next;
    if (sizeVal > 0 && sizeUnit && METRIC_UNITS.has(sizeUnit)) {
      return {
        rawValue: countVal,
        unit: packUnit,
        explicitPackSize: sizeVal,
        explicitPackUnit: sizeUnit,
      };
    }
  }

  // 1) Nombre suivi d'une unité reconnue
  for (let i = 0; i < tokens.length; i++) {
    const m = /^(\d+(?:[.,]\d{1,4})?)([a-z\u0600-\u06FF]*)$/.exec(tokens[i]);
    if (!m) continue;
    const val = Number(m[1].replace(",", "."));
    if (!Number.isFinite(val) || val <= 0 || val > 10_000_000) continue;
    const attachedUnit = m[2] ? UNIT_MAP[m[2]] : undefined;
    if (attachedUnit) return { rawValue: val, unit: attachedUnit };
    const nextUnit = tokens[i + 1] ? UNIT_MAP[tokens[i + 1]] : undefined;
    if (nextUnit) return { rawValue: val, unit: nextUnit };
  }

  // 2) Nombre nu (ex: "demain 20 makrout", "produire 50 baguettes", "invendus 12 croissants")
  for (const tok of tokens) {
    if (/^\d+(?:[.,]\d{1,3})?$/.test(tok)) {
      const val = Number(tok.replace(",", "."));
      if (Number.isFinite(val) && val > 0 && val <= 10_000_000) {
        return { rawValue: val, unit: null };
      }
    }
  }
  return null;
}

/** Détecte les actions strictement interdites en v1 (sécurité absolue). */
function detectForbiddenAction(norm: string): string | null {
  if (
    /(supprim|effac|vider|detruir|حذف|مسح|افراغ)\w*\s+(?:(?:tous\s+les|toutes\s+les|tous|tout|le|la|les|l|un|une|des|mon|ma|mes)\s+)?(base|stock|lots?|articles?|recettes?|ventes?|credits?|clients?|donnees?|المخزون|القاعده|منتج|وصفه)/.test(
      norm,
    )
  ) {
    return "La suppression de données est strictement interdite depuis PâtiAssistant.";
  }
  if (/(modifi|chang|met|fix|تغيير|تعديل)\w*\s+(le\s+)?(prix de vente|prix|tarif|recette|role|mot de passe|سعر البيع|الصلاحيه|الدور)/.test(norm)) {
    return "La modification de prix, de recettes ou de rôles est strictement interdite depuis PâtiAssistant. Utilisez le module dédié.";
  }
  if (/(export|telecharg|dump|تصدير)\w*\s+(toute\s+)?(la base|base de donnees|tout|all|كل البيانات)/.test(norm)) {
    return "L’export complet de la base est bloqué dans PâtiAssistant. Rendez-vous dans Paramètres.";
  }
  if (/(envoi|envoyer|send|ارسل)\w*\s+(automatiquement|auto|directement|sans confirmation)\s+.*(whatsapp|sms|message)/.test(norm)) {
    return "Aucun message n’est envoyé automatiquement : PâtiAssistant prépare uniquement un brouillon cliquable.";
  }
  return null;
}

function findBestArticle(
  norm: string,
  articles: readonly CatalogItemRef[],
  preferNiveau?: "matiere" | "produit",
): { item: CatalogItemRef | null; score: number } {
  let best: CatalogItemRef | null = null;
  let bestScore = 0;

  for (const art of articles) {
    let score = fuzzyCatalogScore(norm, art.nom, art.code);
    if (score >= 0.45 && preferNiveau && art.niveau === preferNiveau) {
      score = Math.min(1, score + 0.08);
    }
    if (score > bestScore) {
      bestScore = score;
      best = art;
    }
  }

  return bestScore >= 0.55 ? { item: best, score: bestScore } : { item: null, score: 0 };
}

function findBestRecipe(
  norm: string,
  recipes: readonly RecipeCatalogRef[],
  matchedArticle: CatalogItemRef | null,
): { item: RecipeCatalogRef | null; score: number } {
  if (matchedArticle) {
    const linked = recipes.find((r) => r.productId === matchedArticle.id);
    if (linked) return { item: linked, score: 0.95 };
  }
  let best: RecipeCatalogRef | null = null;
  let bestScore = 0;
  for (const r of recipes) {
    const score = fuzzyCatalogScore(norm, r.nom);
    if (score > bestScore) {
      bestScore = score;
      best = r;
    }
  }
  return bestScore >= 0.55 ? { item: best, score: bestScore } : { item: null, score: 0 };
}

const AR_TO_LATIN: Record<string, string> = {
  ا: "a", ب: "b", ت: "t", ث: "th", ج: "j", ح: "h", خ: "kh", د: "d", ذ: "d",
  ر: "r", ز: "z", س: "s", ش: "ch", ص: "s", ض: "d", ط: "t", ظ: "z", ع: "a",
  غ: "gh", ف: "f", ق: "k", ك: "k", ل: "l", م: "m", ن: "n", ه: "a", و: "ou", ي: "i",
};

function transliterateArabicToLatin(norm: string): string {
  if (!/[\u0600-\u06FF]/.test(norm)) return norm;
  return norm.replace(/[\u0600-\u06FF]/g, (ch) => AR_TO_LATIN[ch] ?? ch);
}

const CLIENT_CONTEXT_WORDS = new Set([
  "relance", "relancer", "relances", "relancez", "rappel", "rappeler", "rappels", "client", "clients", "credit", "credits", "dette", "dettes", "solde", "soldes", "impaye", "impayes", "doit", "doivent", "whatsapp", "message", "envoyer", "envoie", "ouvrir", "ouvre", "preparer", "prepare", "prepares", "faire", "fais", "merci", "svp", "veuillez", "peux", "peut", "tu", "via", "par", "sur", "plus", "gros", "grand", "debiteur", "debiteurs", "retard", "m", "mr", "mrs", "ms", "mme", "monsieur", "madame",
  "تذكير", "ذكر", "راسل", "واتساب", "الزبون", "زبون", "زبائن", "الزبائن", "كريدي", "ديون", "الديون", "العملاء", "العميل", "المدين", "المديون", "مراسله", "رساله", "افتح", "ارسل", "تسديد", "متاخر", "عليه", "عليهم", "يسال", "اللي", "لي", "ل", "ب", "شكون",
]);
const isClientContextWord = (token: string) => CLIENT_CONTEXT_WORDS.has(token) || STOPWORDS.has(token);
const clientNameTokens = (name: string) => tokenize(normalizeText(name)).filter(t => t.length >= 3 && !isClientContextWord(t) && !/^\d+$/.test(t));
export function isGenericClientReminder(text: string): boolean {
  return tokenize(normalizeText(text)).every(t => isClientContextWord(t));
}

function findBestClient(
  norm: string,
  clients: readonly ClientCatalogRef[],
  amountDa: number | null,
): { item: ClientCatalogRef | null; score: number } {
  const queryTokens = tokenize(norm).filter(t => !isClientContextWord(t) && !/^\d+$/.test(t));
  const queryVariants = new Set([...queryTokens, ...queryTokens.map(transliterateArabicToLatin)]);
  const exact = clients.map(c => {
    const words = clientNameTokens(c.nom);
    const matches = words.filter(w => queryVariants.has(w) || queryVariants.has(transliterateArabicToLatin(w))).length;
    return { c, matches, words };
  }).filter(r => r.matches > 0);
  if (exact.length) {
    const most = Math.max(...exact.map(r => r.matches));
    const winners = exact.filter(r => r.matches === most);
    if (winners.length === 1) return { item: winners[0].c, score: 0.95 };
    if (winners.length > 1) {
      const byAmount = amountDa != null ? winners.filter(r => r.c.balanceDa != null && Math.abs(r.c.balanceDa - amountDa) <= 1) : [];
      return byAmount.length === 1 ? { item: byAmount[0].c, score: 0.82 } : { item: null, score: 0 };
    }
  }
  const query = queryTokens.join(" ");
  const latinFallback = transliterateArabicToLatin(query);
  let best: ClientCatalogRef | null = null;
  let bestScore = 0;
  for (const c of clients) {
    const score = Math.max(
      fuzzyCatalogScore(query, c.nom),
      latinFallback !== query ? fuzzyCatalogScore(latinFallback, c.nom) : 0,
    );
    if (score > bestScore) { bestScore = score; best = c; }
  }
  if (best && bestScore >= 0.65) return { item: best, score: bestScore };

  // Fallback par montant unique : deux soldes égaux ne désignent aucun client.
  if (amountDa != null && amountDa > 0) {
    const byBalance = clients.filter(c => c.balanceDa != null && Math.abs(c.balanceDa - amountDa) <= 1);
    if (byBalance.length === 1) return { item: byBalance[0], score: 0.82 };
  }
  return { item: null, score: 0 };
}

function extractArticleHint(norm: string): string | null {
  const concepts = [...extractCanonicalConcepts(norm)];
  if (concepts.length > 0) return concepts[0].replace(/_/g, " ");
  const cleaned = tokenize(norm).filter(
    (t) =>
      !STOPWORDS.has(t) &&
      !/^\d+([.,]\d+)?$/.test(t) &&
      !UNIT_MAP[t] &&
      !/^(stock|reste|bqa|baqi|ajouter|ajoute|reception|recevoir|entree|produire|lancer|fournee|planifier|demain|hier|invendu|invendus|perte|pertes|jeter|si|passe|monte|hausse|prix|مخزون|اضافه|انتاج|خساره|غدا)$/.test(
        t,
      ),
  );
  return cleaned.length > 0 ? cleaned.slice(0, 3).join(" ") : null;
}

/**
 * Parseur NLU 100 % déterministe (TypeScript pur, zéro LLM).
 * Supporte Français, Arabe standard et Darija algérienne (latine et arabe).
 */
export function parseAssistantCommand(
  rawText: string,
  catalog: AssistantCatalogIndex,
  today = jourLocal(),
): ParsedCommand {
  const normalizedText = normalizeText(rawText);
  const { dateRange, targetDate } = extractDateRange(normalizedText, today);
  const { amountDa, isUnitPrice, priceBasis } = extractRichAmountDa(normalizedText);
  const rawQty = extractRawQuantity(normalizedText);

  const emptyBase: ParsedCommand = {
    rawText,
    normalizedText,
    intent: "inconnu",
    confidence: 0,
    dateRange,
    targetDate,
    quantity: null,
    amountDa,
    amountIsUnitPrice: isUnitPrice,
    priceBasis,
    matchedArticle: null,
    matchedRecipe: null,
    matchedClient: null,
    articleQuery: null,
    forbiddenReason: null,
  };

  if (!normalizedText || normalizedText.length < 2) {
    return emptyBase;
  }

  // 0. Garde sécurité stricte : actions interdites
  const forbiddenReason = detectForbiddenAction(normalizedText);
  if (forbiddenReason) {
    return {
      ...emptyBase,
      intent: "action_interdite",
      confidence: 1,
      forbiddenReason,
    };
  }

  // Détection par score d'intention (ordre métier précis)
  const scores: Partial<Record<AssistantIntent, number>> = {};

  // 1. Impact hausse prix matière première ("si le beurre passe à 1400 DA", "hausse farine 130 DA")
  if (
    /(si\s+.*(passe|monte|augmente|coute)|hausse|simulation.*prix|impact.*prix|(لو|اذا|الي)\s+.*(زاد|زادت|ارتفع|طلع|طلعت|غلا|سعر)|تاثير\s+السعر|ارتفاع\s+سعر)/.test(
      normalizedText,
    ) ||
    (amountDa != null &&
      isUnitPrice &&
      !/(ajouter|reception|recevoir|entree|achete|paye|regle|encaisse|relance|خلص|دفع)/.test(normalizedText))
  ) {
    scores.impact_prix = 0.9;
  }

  // 2. Liste de courses fournisseur / grossiste
  if (
    /(liste\s+de\s+courses|courses|grossiste|commander\s+.*fournisseur|commande\s+fournisseur|achats?\s+a\s+faire|quoi\s+acheter|مشتريات|قائمه\s+المشتريات|طلبيه\s+المورد|المورد|وش\s+نشر|واش\s+نشري)/.test(
      normalizedText,
    )
  ) {
    scores.commande_fournisseur = 0.92;
  }

  // 3. Contrôle coulage & écarts caisse / clôture
  if (
    /(ecart|ecarts|coulage|manquant\s+caisse|tiroir|cloture|vol|fuite|فارق|فوارق|عجز\s+(?:الصندوق|الكاسة)|الاغلاق|حساب\s+(?:الصندوق|الكاسة))/.test(
      normalizedText,
    )
  ) {
    scores.controle_ecarts = 0.9;
  }

  // 4. Encaisser un crédit client ("Karim a payé 3000 DA", "encaisser 2000 DA Meriem")
  if (
    /(a\s+paye|a\s+regle|versement|encaisser|encaisse|reglement\s+credit|khalles|khalas|خلص|خلصت|دفع\s+.*(دج|دينار|كريدي)|تسديد\s+كريدي)/.test(
      normalizedText,
    ) &&
    (amountDa != null || rawQty != null)
  ) {
    scores.action_encaisser_credit = 0.91;
  }

  // 5. Relance WhatsApp client ("relance le client qui doit 5000 DA", "relancer Karim", "whatsapp crédit")
  if (
    /(relanc|rappel\w*\s+.*(client|credit|dette|solde)|whatsapp\s+.*(credit|client|relance)|تذكير\s+.*(زبون|كريدي)|راسل\s+.*(زبون|كريدي)|واتساب\s+كريدي)/.test(
      normalizedText,
    )
  ) {
    scores.action_relance_client = 0.92;
  }

  // 6. Déclarer invendus / pertes ("invendus 10 croissants", "perte 5 éclairs", "jeter 6 baguettes", "رمينا 4 إكلير")
  if (
    /(invendu|invendus|declarer\s+perte|perte\s+\d|pertes\s+\d|jeter|jete|casse\s+\d|retirer\s+du\s+comptoir|خساره\s+\d|تالف|بواقي|مرتجع|رمينا|رمي|طيشنا)/.test(
      normalizedText,
    )
  ) {
    scores.action_declarer_pertes = rawQty ? 0.91 : 0.72;
  }

  // 7. Entrée de stock / réception ("ajouter 50 kg farine", "réception 10 kg beurre", "reçu 2 sacs farine à 2200 DA")
  if (
    /(ajouter|ajoute|ajout|receptionner|reception|recevoir|recu|entree\s+stock|stocker|rajouter|اضافه|اضف|استلام|ادخال\s+مخزون|زيد\s+\d)/.test(
      normalizedText,
    )
  ) {
    scores.action_entree_stock = rawQty ? 0.92 : 0.74;
  }

  // 8. Production : distinguer PLANIFIER (demain / OF) vs PRODUCTION FAITE (aujourd'hui / fournée)
  const hasProdVerb =
    /(produire|produit|lancer|fournee|fabriquer|fabrication|cuire|preparer|planifier|planifie|of\b|انتاج|تحضير|حضر|تخطيط|خبز\s+\d)/.test(
      normalizedText,
    );
  const hasPlanVerb = /(planifier|planifie|prevoir|of\b|تخطيط|برمجه)/.test(normalizedText);
  if (hasPlanVerb || (dateRange === "tomorrow" && (hasProdVerb || Boolean(rawQty)))) {
    // Attention : "commandes de demain" ne doit pas être pris pour de la production
    if (!/(commande|commandes|gateau|gateaux|livrer|retrait|طلبي|طلبيات)/.test(normalizedText) || rawQty != null) {
      scores.action_production_plan = rawQty ? 0.92 : 0.76;
    }
  } else if (hasProdVerb && rawQty != null) {
    scores.action_production_faite = 0.91;
  }

  // 9. Brief du matin / résumé du jour
  if (
    /(brief|matin|quoi\s+faire|resume\s+du\s+jour|point\s+du\s+jour|bonjour|salam|sabah|sbah|صباح\s+الخير|ملخص\s+الصباح|ملخص\s+اليوم|واش\s+ندير|وش\s+ندير)/.test(
      normalizedText,
    )
  ) {
    scores.brief_matin = 0.9;
  }

  // 10. Bilan période / CA / ventes
  if (
    /(c\s*etait\s+comment|comment\s+s\s*est\s+passe|bilan|chiffre\s+d\s*affaires|\bca\b|ventes?|recette\s+du\s+jour|recettes?|be3na|ba3na|b3na|beena|dakhalna|حساب\s+اليوم|مبيعات|مداخيل|شحال\s+بعنا|شحال\s+دخلنا|كيفاش\s+كانت)/.test(
      normalizedText,
    )
  ) {
    scores.bilan_periode = 0.89;
  }

  // 11. Commandes gâteaux & acomptes / arbon
  if (
    /(commandes?\s+.*(gateau|demain|aujourd|semaine|a\s+livrer)?|gateaux?\s+a\s+livrer|cake|acompte|acomptes|arbon|3arbon|عربون|طلبيات|طلبيه|كعك|كيك|توصيل)/.test(
      normalizedText,
    )
  ) {
    // Ne pas écraser `commande_fournisseur`
    if (!scores.commande_fournisseur) {
      scores.commandes_gateaux = 0.9;
    }
  }

  // 12. Crédits impayés / carnet
  if (
    /(qui\s+(nous\s+)?doit|qui\s+a\s+du\s+credit|credits?\s+en\s+retard|credits?\s+impayes?|impayes?|carnet|dettes?|kridi|kredi|credi|كريدي|الديون|شكون\s+يسال|شكون\s+عليه)/.test(
      normalizedText,
    )
  ) {
    if (!scores.action_relance_client && !scores.action_encaisser_credit) {
      scores.credits_impayes = 0.9;
    }
  }

  // 13. Alertes urgentes / ruptures / DLC
  if (
    /(alerte|alertes|rupture|ruptures|dlc|perime|perimes|expire|expiration|manque\s+quoi|stock\s+bas|نواقص|تنبيهات|منتهي\s+الصلاحيه|قريب\s+ينتهي|صلاحيه)/.test(
      normalizedText,
    )
  ) {
    scores.alertes_urgentes = 0.9;
  }

  // 14. Rentabilité / marges / produits à perte / conseils
  if (
    /(a\s+perte|produits?\s+a\s+perte|marge|marges|rentabilite|rentable|benefice|conseil|conseils|food\s+cost|ارباح|خسائر|هامش|ربح|نصائح)/.test(
      normalizedText,
    ) &&
    !scores.action_declarer_pertes
  ) {
    scores.rentabilite_marges = 0.9;
  }

  // 15. État stock d'un article ("il reste du beurre ?", "stock farine", "chhal bqa men louz", "مخزون الزبدة")
  if (
    /(il\s+reste|reste\s+t\s*il|combien\s+.*(reste|en\s+stock)|stock\s+de|stock\s+|chhal\s+bqa|shhal\s+bqa|baqi|مخزون|شحال\s+بقى|كم\s+بقي|هل\s+يوجد)/.test(
      normalizedText,
    ) &&
    !scores.action_entree_stock &&
    !scores.alertes_urgentes
  ) {
    scores.etat_stock = 0.87;
  }

  // Sélectionner la meilleure intention
  let bestIntent: AssistantIntent = "inconnu";
  let bestConfidence = 0;
  for (const [intentKey, score] of Object.entries(scores) as [AssistantIntent, number][]) {
    if (score > bestConfidence) {
      bestConfidence = score;
      bestIntent = intentKey;
    }
  }

  // Préférence de niveau article selon l'intention
  const preferNiveau: "matiere" | "produit" | undefined =
    bestIntent === "action_entree_stock" || bestIntent === "impact_prix"
      ? "matiere"
      : bestIntent === "action_production_plan" ||
          bestIntent === "action_production_faite" ||
          bestIntent === "action_declarer_pertes"
        ? "produit"
        : undefined;

  const artMatch = findBestArticle(normalizedText, catalog.articles, preferNiveau);
  const recMatch = findBestRecipe(normalizedText, catalog.recipes, artMatch.item);

  // Pour encaisser_credit, le montant payé peut être saisi sans "DA" ("Karim a payé 3000")
  let finalAmountDa = amountDa;
  if (bestIntent === "action_encaisser_credit" && finalAmountDa == null && rawQty != null && rawQty.unit == null) {
    finalAmountDa = rawQty.rawValue;
  }
  const clientMatch = findBestClient(normalizedText, catalog.clients, finalAmountDa);

  // Cas particulier : une phrase courte nommant uniquement un ingrédient connu ("beurre ?", "farine") -> etat_stock
  if (bestIntent === "inconnu" && artMatch.item && artMatch.score >= 0.85 && tokenize(normalizedText).length <= 3) {
    bestIntent = "etat_stock";
    bestConfidence = 0.78;
  }

  const quantity =
    rawQty && bestIntent !== "action_encaisser_credit" && bestIntent !== "action_relance_client" && bestIntent !== "impact_prix"
      ? resolvePackagingConversion(
          rawQty.rawValue,
          rawQty.unit,
          artMatch.item,
          rawQty.explicitPackSize ?? null,
          rawQty.explicitPackUnit ?? null,
        )
      : null;

  const articleQuery = artMatch.item ? artMatch.item.nom : extractArticleHint(normalizedText);

  // Honnêteté : si la confiance reste sous 0.65 -> inconnu
  if (bestConfidence < 0.65) {
    return {
      ...emptyBase,
      intent: "inconnu",
      confidence: bestConfidence,
      matchedArticle: artMatch.item,
      matchedRecipe: recMatch.item,
      matchedClient: clientMatch.item,
      articleQuery,
    };
  }

  return {
    rawText,
    normalizedText,
    intent: bestIntent,
    confidence: Math.round(bestConfidence * 100) / 100,
    dateRange,
    targetDate,
    quantity,
    amountDa: finalAmountDa,
    amountIsUnitPrice: isUnitPrice,
    priceBasis,
    matchedArticle: artMatch.item,
    matchedRecipe: recMatch.item,
    matchedClient: clientMatch.item,
    articleQuery,
    forbiddenReason: null,
  };
}

// Compatibilité historique : les consommateurs de previews exigent un nombre strict ; le nouveau parseur utilise extractRichAmountDa.
import type { ParsedIntent } from "./types";
export type ReadIntent = AssistantIntent;

/** Classifieur fermé : en cas de conflit, aucune intention opérationnelle n'est devinée. */
export function parseIntent(text: string): ParsedIntent {
  const s = normalizeText(text);
  if (/(supprim|effac|vider|detruir|حذف|مسح|افراغ|chang|modifi|تغيير|تعديل|export|تصدير|\bdelete\b|\bremove\b|\berase\b|\bwipe\b|\bclear\b|\bmodify\b)/.test(s) ||
      /(?:virement|paiement bancaire|تحويل بنكي|envoy(?:er|e).*automati|ارسل.*تلقائ)/.test(s)) return { intent: "action_interdite", confidence: 1 };
  if (!s || /(?:^| )(?:ne|pas|non|jamais|sans|لا|ما)(?: |$)/.test(s)) return { intent: "inconnu", confidence: 0 };
  const candidates: AssistantIntent[] = [];
  const add = (intent: AssistantIntent, yes: boolean) => { if (yes) candidates.push(intent); };
  const supplier = /(?:grossiste|liste de courses|commande fournisseur|shopping list|supplier|purchase order|المشتريات|المورد)/.test(s);
  const actionCredit = /(?:a paye|a regle|encaisser|versement|خلص|خلصت|دفع)/.test(s);
  const relance = /(?:relanc|rappel.*(?:client|credit|dette)|remind|reminder|send.*whatsapp|واتساب.*كريدي|تذكير.*(?:زبون|كريدي))/.test(s);
  const receipt = /(?:ajouter|ajoute|reception|recu|recevoir|delivery|delivered|received|اضف|اضافه|استلام|استلم)/.test(s);
  const loss = /(?:invendu|declarer.*perte|perte.*\d|jeter|unsold|spoiled|spoilt|throw away|wasted|رمينا|طيشنا|تالف)/.test(s);
  const future = /(?:demain|ghodwa|ghedwa|tomorrow|غدوه|غدا)/.test(s);
  const knownProduct = /(?:eclairs?|croissants?|baguettes?|brioches?|makrout|baklawa|mille.?feuille|اكلير|كرواسون|مقروط|خبز)/.test(s);
  const prodVerb = /(?:produire|produit|fournee|fabriqu|planifier|planifie|انتاج|حضر|تحضير)/.test(s);
  const quantity = /(?:^| )\d+(?: |$)/.test(s);
  const cakes = /(?:commandes?.*(?:gateau|cake)|gateaux?.*(?:livrer|commande)|acompte|arbon|orders?.*(?:cake|cakes|birthday)|(?:cake|cakes|birthday).*orders?|birthday cake|deposit|عربون|طلبيات|طلبيه)/.test(s) && !supplier;
  const priceImpact = /(?:impact.*prix|simulation.*prix|hausse.*prix|si .* (?:passe|monte|augmente)|price impact|simulate.*price|if .* (?:goes|rises|increases|goes up)|(?:لو|اذا|الي).*(?:طلع|طلعت|زاد|ارتفع))/.test(s);
  add("impact_prix", priceImpact);
  add("commande_fournisseur", supplier);
  add("action_encaisser_credit", actionCredit);
  add("action_relance_client", relance);
  add("action_declarer_pertes", loss);
  add("action_entree_stock", receipt);
  add("action_production_plan", !cakes && (/(?:planifier|planifie|تخطيط)/.test(s) || (future && (prodVerb || (quantity && knownProduct)))));
  add("action_production_faite", prodVerb && !future && !/(?:planifier|planifie|تخطيط)/.test(s));
  add("brief_matin", /(?:brief|matin|sbah|sabah|morning|ملخص الصباح)/.test(s));
  add("bilan_periode", /(?:bilan|chiffre d affaires|\bca\b|ventes?|ba3na|sales?|revenue|turnover|how much did i sell|what did i sell|\bsold\b|بعنا|مبيعات|c etait comment)/.test(s));
  add("commandes_gateaux", cakes);
  add("credits_impayes", !actionCredit && !relance && /(?:qui (?:nous )?doit|credits? impayes?|kredi|kridi|who owes|unpaid|outstanding|كريدي|الديون)/.test(s));
  add("alertes_urgentes", /(?:alerte|rupture|dlc|alert|out of stock|low stock|expiring|expired|تنبيهات|نواقص)/.test(s));
  add("rentabilite_marges", !loss && /(?:rentabilite|marges?|produits?.*a perte|margin|profitab|ربحيه|هامش)/.test(s));
  add("controle_ecarts", /(?:ecarts?|coulage|tiroir|\btill\b|drawer|cash count|variance|فوارق|(?:الصندوق|الكاسة))/.test(s));
  add("etat_stock", !receipt && !priceImpact && !/(?:alerte|rupture|dlc|alert|out of stock|low stock|expiring|expired|تنبيهات|نواقص)/.test(s) && /(?:il reste|reste combien|combien.*stock|stock de|stock |bqa|baqi|do i (?:still )?have|how much .* (?:left|remain)|stock of|مخزون|بقالنا|شحال.*(?:زبده|فرينه))/.test(s));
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
function legacyAmountDa(input: string): number | null {
  // Préserver les séparateurs décimaux avant le nettoyage de ponctuation.
  const s = input.toLowerCase().replace(/[٠-٩۰-۹]/g, ch => String("٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹".indexOf(ch) % 10));
  const match = /(?:^|\s)(\d{1,3}(?:[ \u00a0\u202f]\d{3})+|\d+)(?:[.,](\d{1,2}))?\s*(?:da|dzd|dinars?|دج|دينار)(?=$|\s|[.,!?])/i.exec(s);
  if (!match) return null;
  const amount = Number(`${match[1].replace(/[\s\u00a0\u202f]/g, "")}${match[2] ? `.${match[2]}` : ""}`);
  return Number.isFinite(amount) && amount > 0 ? amount : null;
}

export function extractAmountDa(input: string): number | null { return legacyAmountDa(input); }
