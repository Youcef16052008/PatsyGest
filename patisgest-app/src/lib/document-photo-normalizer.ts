/**
 * Normalisation des documents analysés par Gemini Vision (bons fournisseurs,
 * factures de charges) et parseur de saisie textuelle naturelle.
 *
 * Module pur : aucune dépendance réseau ou navigateur. Les deux API historiques
 * sont conservées : `normalizeAnalyzedDocument(json, catalogue, jour)` pour le
 * scanner IA et `normalizeAnalyzedDocument(json)` pour l'intake photo ; idem
 * pour le parseur naturel avec ou sans catalogue.
 */

import type { CatalogMatchOption } from "./invoice-photo-parser";

/** Types canoniques reconnus par l'IA et l'interface d'intake photo. */
export const DOCUMENT_TYPES = [
  "livraison",
  "electricite",
  "gaz",
  "eau",
  "loyer",
  "autre",
] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];

/** Anciens libellés encore acceptés pour compatibilité avec les documents déjà analysés. */
export type AnalyzedDocumentType = "fournisseur" | "autre_charge" | DocumentType;

const DOCUMENT_TYPE_ALIASES: Record<string, DocumentType> = {
  facture: "livraison",
  bon: "livraison",
  bon_livraison: "livraison",
  bon_de_livraison: "livraison",
  livraison: "livraison",
  fournisseur: "livraison",
  achat: "livraison",
  stock: "livraison",
  electricite: "electricite",
  "électricite": "electricite",
  electricity: "electricite",
  sonelgaz: "electricite",
  facture_electricite: "electricite",
  gaz: "gaz",
  butane: "gaz",
  but: "gaz",
  gaz_but: "gaz",
  eau: "eau",
  water: "eau",
  ade: "eau",
  seaal: "eau",
  loyer: "loyer",
  rent: "loyer",
  bail: "loyer",
  autre: "autre",
  autre_charge: "autre",
  autre_facture: "autre",
  ticket: "autre",
  recu: "autre",
};

/** Normalise un type de document renvoyé par l'IA ou saisi librement. */
export function normalizeDocumentType(raw: unknown): DocumentType {
  if (typeof raw !== "string") return "autre";
  const key = raw
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, "_");
  if ((DOCUMENT_TYPES as readonly string[]).includes(key)) return key as DocumentType;
  const squashed = key.replace(/_/g, "");
  for (const [alias, type] of Object.entries(DOCUMENT_TYPE_ALIASES)) {
    if (alias.replace(/_/g, "") === squashed) return type;
  }
  const plain = squashed.replace(/_/g, " ");
  if (/sonelgaz|électricit|electricit/.test(plain)) return "electricite";
  if (/\bgaz\b|butane/.test(plain)) return "gaz";
  if (/\beau\b|\bagea\b|seaal|\bade\b/.test(plain)) return "eau";
  if (/loyer|bail|rent|quittance/.test(plain)) return "loyer";
  if (/facture|bon|livraison|achat|fournisseur/.test(plain)) return "livraison";
  return "autre";
}

const UNIT_ALIASES: Record<string, string> = {
  kg: "kg", kgs: "kg", kilo: "kg", kilos: "kg", kilogramme: "kg", kilogrammes: "kg",
  g: "g", gr: "g", grs: "g", gramme: "g", grammes: "g",
  l: "L", lt: "L", ltr: "L", litre: "L", litres: "L", liter: "L", liters: "L",
  ml: "ml", cl: "cl",
  pcs: "pcs", pc: "pcs", pce: "pcs", piece: "pcs", pieces: "pcs", "pièce": "pcs", "pièces": "pcs",
  unit: "pcs", units: "pcs", "unités": "pcs", unite: "pcs", "unité": "pcs",
  bo: "pcs", "boîte": "pcs", boites: "pcs", "boîtes": "pcs",
};

/** Normalise une unité mesurée (casse, pluriels et abréviations inclus). */
export function normalizeStockUnit(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const key = raw.trim().toLowerCase();
  if (!key) return null;
  if (UNIT_ALIASES[key]) return UNIT_ALIASES[key];
  return UNIT_ALIASES[key.replace(/[.\s]/g, "")] ?? null;
}

function texte(valeur: unknown, max: number): string {
  return typeof valeur === "string" ? valeur.trim().slice(0, max) : "";
}

function nombrePositif(valeur: unknown): number {
  const n = typeof valeur === "number" ? valeur : Number(valeur);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value.replace(/\s/g, "").replace(",", "."));
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function normaliserUnite(valeur: unknown): string {
  return normalizeStockUnit(valeur) ?? "kg";
}

function normaliserDate(valeur: unknown, repli: string): string {
  const brut = texte(valeur, 32);
  if (/^\d{4}-\d{2}-\d{2}$/.test(brut)) return brut;
  const fr = brut.match(/^(\d{2})[/. -](\d{2})[/. -](\d{4})$/);
  if (fr) return `${fr[3]}-${fr[2]}-${fr[1]}`;
  return repli;
}

function normaliserNom(valeur: unknown): string {
  return texte(valeur, 160);
}

function normaliserDesignation(brut: Record<string, unknown>): string {
  return normaliserNom(brut.designation ?? brut.nom ?? brut.name ?? brut.label);
}

function normaliserQuantite(brut: Record<string, unknown>): number {
  return nombrePositif(brut.quantity ?? brut.qty ?? brut.quantite ?? brut.qte);
}

function normaliserPrix(brut: Record<string, unknown>): number {
  return Math.max(0, nombrePositif(brut.unitPriceDa ?? brut.prixUnitaireDa ?? brut.prixUnitaire ?? brut.prix ?? brut.pu));
}

/** Ligne de livraison du scanner historique, rapprochée du catalogue. */
export type AnalyzedStockItem = {
  articleId: string;
  designation: string;
  quantite: number;
  unite: string;
  prixUnitaireDa: number;
  matched: boolean;
};

/** Résultat historique du scanner IA, enrichi des factures de charges. */
export type AnalyzedDocumentResult = {
  documentType: AnalyzedDocumentType;
  supplierOrProvider: string;
  reference: string;
  date: string;
  period: string;
  totalDa: number;
  summary: string;
  items: AnalyzedStockItem[];
};

/** Ligne de livraison attendue par l'intake photo moderne. */
export type NormalizedDeliveryItem = {
  nom: string;
  qty: number;
  unite: string;
  prixUnitaireDa?: number | null;
};

export type NormalizedBillInfo = {
  provider: string;
  montantDa: number;
  periode?: string;
};

export type NormalizedDocument = {
  documentType: DocumentType;
  supplierOrProvider: string;
  totalDa?: number | null;
  date?: string | null;
  items: NormalizedDeliveryItem[];
  bill?: NormalizedBillInfo | null;
};

function normaliseNomComparable(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Rapproche une désignation du catalogue par égalité puis inclusion de libellés. */
function rapprocherArticle(designation: string, catalogue: CatalogMatchOption[]): CatalogMatchOption | null {
  const cible = normaliseNomComparable(designation);
  if (!cible) return null;
  for (const article of catalogue) {
    if (normaliseNomComparable(article.nom) === cible) return article;
  }
  for (const article of catalogue) {
    const nom = normaliseNomComparable(article.nom);
    if (nom && (nom.includes(cible) || cible.includes(nom))) return article;
  }
  return null;
}

function itemsBruts(source: Record<string, unknown>): Record<string, unknown>[] {
  const raw = Array.isArray(source.items)
    ? source.items
    : Array.isArray(source.lines)
      ? source.lines
      : Array.isArray(source.lignes)
        ? source.lignes
        : [];
  return raw.filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === "object");
}

function totalBrut(source: Record<string, unknown>): number {
  return Math.max(0, nombrePositif(source.totalDa ?? source.montantDa ?? source.montant ?? source.total));
}

function periodeBrute(source: Record<string, unknown>): string {
  return texte(source.period ?? source.periode, 80);
}

/**
 * API historique : conserve `fournisseur` / `autre_charge`, les champs de
 * référence et le rapprochement catalogue utilisé par le scanner IA.
 */
export function normalizeAnalyzedDocument(
  raw: unknown,
  catalogue: CatalogMatchOption[],
  jourRepli?: string,
): AnalyzedDocumentResult;
/** API moderne : formats canoniques `livraison` / `autre` et facture structurée. */
export function normalizeAnalyzedDocument(raw: unknown): NormalizedDocument;
export function normalizeAnalyzedDocument(
  raw: unknown,
  catalogue?: CatalogMatchOption[],
  jourRepli = "",
): AnalyzedDocumentResult | NormalizedDocument {
  if (catalogue === undefined) return normalizeDocument(raw);

  const source = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const canonicalType = normalizeDocumentType(source.documentType ?? source.type);
  const documentType: AnalyzedDocumentType = canonicalType === "livraison"
    ? "fournisseur"
    : canonicalType === "autre"
      ? "autre_charge"
      : canonicalType;
  const items: AnalyzedStockItem[] = itemsBruts(source)
    .map((row) => {
      const designation = normaliserDesignation(row);
      const article = rapprocherArticle(designation, catalogue);
      return {
        articleId: article?.id ?? "",
        designation: article?.nom ?? designation,
        quantite: normaliserQuantite(row),
        unite: normaliserUnite(row.unit ?? row.unite ?? row["unité"]),
        prixUnitaireDa: normaliserPrix(row),
        matched: Boolean(article),
      };
    })
    .filter((ligne) => ligne.designation.length > 0 && ligne.quantite > 0);

  return {
    documentType,
    supplierOrProvider: texte(source.supplierOrProvider ?? source.supplier ?? source.provider ?? source.fournisseur, 160),
    reference: texte(source.reference ?? source.ref, 80),
    date: normaliserDate(source.date, jourRepli),
    period: periodeBrute(source),
    totalDa: totalBrut(source),
    summary: texte(source.summary, 300),
    items: documentType === "fournisseur" ? items : [],
  };
}

/** API moderne de normalisation, compatible avec les deux schémas Gemini. */
export function normalizeDocument(raw: unknown): NormalizedDocument {
  const source = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const documentType = normalizeDocumentType(source.documentType ?? source.type);
  const supplierOrProvider =
    texte(source.supplierOrProvider ?? source.supplier ?? source.provider ?? source.fournisseur, 160) ||
    (documentType === "electricite" ? "Sonelgaz" : documentType === "gaz" ? "Fournisseur de gaz" : documentType === "eau" ? "AGP" : documentType === "loyer" ? "Propriétaire" : "Fournisseur");
  const totalDa = toFiniteNumber(source.totalDa ?? source.montant ?? source.total);
  const dateRaw = texte(source.date, 32);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(dateRaw) ? dateRaw : null;
  const items: NormalizedDeliveryItem[] = itemsBruts(source)
    .map((row) => ({
      nom: normaliserDesignation(row),
      qty: normaliserQuantite(row),
      unite: normaliserUnite(row.unite ?? row.unit ?? row["unité"]),
      prixUnitaireDa: toFiniteNumber(row.prixUnitaireDa ?? row.unitPriceDa ?? row.prixUnitaire ?? row.prix ?? row.pu),
    }))
    .filter((item) => item.nom && item.qty > 0);

  let bill: NormalizedBillInfo | null = null;
  if (documentType !== "livraison") {
    const montant = toFiniteNumber(source.montantDa ?? source.amountDa ?? source.montant ?? totalDa) ?? 0;
    if (montant > 0 || supplierOrProvider) {
      bill = {
        provider: supplierOrProvider,
        montantDa: montant > 0 ? montant : 0,
        periode: periodeBrute(source) || undefined,
      };
    }
  }

  return {
    documentType,
    supplierOrProvider,
    totalDa: totalDa !== null && totalDa >= 0 ? totalDa : null,
    date,
    items: documentType === "livraison" ? items : [],
    bill,
  };
}

/* ── Saisie textuelle naturelle (dictée, texte libre) ─────────────────────── */

export type NaturalDeliveryCatalogEntry = {
  id: string;
  nom: string;
  unite: string;
};

export type NaturalDeliveryItem = {
  nom: string;
  qty: number;
  unite: string;
  matchedArticleId: string | null;
  shouldCreate: boolean;
};

const STOPWORDS = new Set([
  "de", "du", "des", "le", "la", "les", "un", "une", "et", "pour", "avec", "kg", "g", "l", "ml", "cl",
  "pcs", "piece", "pieces", "pièce", "pièces", "litre", "litres", "kilo", "kilos", "de la",
]);

const UNIT_TOKEN_MAP: Record<string, string> = {
  kg: "kg", kgs: "kg", kilo: "kg", kilos: "kg",
  g: "g", gr: "g", grs: "g", gramme: "g", grammes: "g",
  l: "L", lt: "L", litre: "L", litres: "L",
  ml: "ml", cl: "cl",
  pcs: "pcs", piece: "pcs", pieces: "pcs", "pièce": "pcs", "pièces": "pcs",
};

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  const m = a.length, n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i += 1) {
    const curr = [i];
    for (let j = 1; j <= n; j += 1) {
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = curr;
  }
  return prev[n];
}

function matchCatalog(nom: string, catalog: readonly NaturalDeliveryCatalogEntry[]): string | null {
  const target = normaliseNomComparable(nom);
  if (!target) return null;
  let best: { id: string; distance: number } | null = null;
  for (const entry of catalog) {
    const candidate = normaliseNomComparable(entry.nom);
    if (!candidate) continue;
    if (candidate === target || candidate.includes(target) || target.includes(candidate)) return entry.id;
    const words = candidate.split(" ").filter(Boolean);
    const targetWords = target.split(" ").filter(Boolean);
    const shared = targetWords.filter((w) => w.length > 2 && words.some((c) => c.startsWith(w) || w.startsWith(c))).length;
    if (shared > 0) {
      const distance = Math.abs(candidate.length - target.length) * 0.1;
      if (!best || distance < best.distance) best = { id: entry.id, distance };
      continue;
    }
    const distance = levenshtein(target, candidate);
    const tolerance = target.length <= 5 ? 1 : target.length <= 10 ? 2 : 3;
    if (distance <= tolerance && (!best || distance < best.distance)) best = { id: entry.id, distance };
  }
  return best?.id ?? null;
}

function parseNaturalWithCatalog(text: string, catalog: readonly NaturalDeliveryCatalogEntry[]): NaturalDeliveryItem[] {
  if (typeof text !== "string" || !text.trim()) return [];
  const segments = text.split(/[;,\n]+/).map((s) => s.trim()).filter(Boolean);
  const items: NaturalDeliveryItem[] = [];
  for (const segment of segments) {
    const match = segment.match(/(\d+(?:[.,]\d+)?)\s*(kg|kgs?|kilos?|g|grs?|grammes?|l|lt|litres?|ml|cl|pcs|pieces?|pi[èe]ces?)\b/i);
    if (!match) continue;
    const qty = Number(match[1].replace(",", "."));
    if (!Number.isFinite(qty) || qty <= 0 || qty > 1e6) continue;
    const unite = UNIT_TOKEN_MAP[match[2].toLowerCase()] ?? "pcs";
    const before = segment.slice(0, match.index ?? 0);
    const after = segment.slice((match.index ?? 0) + match[0].length);
    const rawName = `${before} ${after}`
      .replace(/\b(de|du|des|la|le|les|d'|x|pour|avec)\b/gi, " ")
      .replace(/\d+[.,]?\d*/g, " ")
      .replace(/[^a-zA-ZÀ-ÿ' -]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (!rawName) continue;
    const nom = rawName.split(" ").filter((w) => w && !STOPWORDS.has(w.toLowerCase())).join(" ").trim();
    if (!nom) continue;
    const matched = matchCatalog(nom, catalog);
    items.push({ nom, qty, unite, matchedArticleId: matched, shouldCreate: matched === null });
  }
  return items;
}

const UNITES_TEXTE = "kg|g|L|ml|pcs|piece|pieces|pièce|pièces";

/** API historique sans catalogue : lignes directement convertibles en brouillon de stock. */
function parseNaturalLegacy(text: string): AnalyzedStockItem[] {
  const lignes: AnalyzedStockItem[] = [];
  for (const morceau of text.split(/[\n;,]+/).map((m) => m.trim()).filter(Boolean)) {
    const match = morceau.match(new RegExp(`^(\\d+(?:[.,]\\d+)?)\\s*(${UNITES_TEXTE})?\\s+(.+)$`, "i"));
    if (!match) continue;
    const quantite = Number(match[1].replace(",", "."));
    if (!Number.isFinite(quantite) || quantite <= 0) continue;
    const designation = match[3].trim();
    if (!designation) continue;
    lignes.push({
      articleId: "",
      designation,
      quantite,
      unite: normaliserUnite(match[2] ?? "kg"),
      prixUnitaireDa: 0,
      matched: false,
    });
  }
  return lignes;
}

export function parseNaturalDeliveryText(text: string, catalog: readonly NaturalDeliveryCatalogEntry[]): NaturalDeliveryItem[];
export function parseNaturalDeliveryText(text: string): AnalyzedStockItem[];
export function parseNaturalDeliveryText(
  text: string,
  catalog?: readonly NaturalDeliveryCatalogEntry[],
): NaturalDeliveryItem[] | AnalyzedStockItem[] {
  return catalog === undefined ? parseNaturalLegacy(text) : parseNaturalWithCatalog(text, catalog);
}
