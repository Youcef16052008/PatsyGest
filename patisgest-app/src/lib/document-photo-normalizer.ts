/**
 * Normalisation des documents analysés par Gemini Vision (bons fournisseurs,
 * factures de charges gaz / électricité / eau / loyer).
 *
 * Ce module est PUR : il ne parle ni au réseau ni à Supabase. La route
 * `api/analyze-document-photo` lui confie le JSON brut renvoyé par le modèle
 * pour obtenir une forme stable, validée et rapprochée du catalogue articles.
 */

import type { CatalogMatchOption } from "./invoice-photo-parser";

export type AnalyzedDocumentType =
  | "fournisseur"
  | "gaz"
  | "electricite"
  | "eau"
  | "loyer"
  | "autre_charge";

export type AnalyzedStockItem = {
  /** Identifiant de l'article du catalogue si rapproché, sinon chaîne vide. */
  articleId: string;
  designation: string;
  quantite: number;
  unite: string;
  prixUnitaireDa: number;
  matched: boolean;
};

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

const TYPES_VALIDES = new Set<AnalyzedDocumentType>([
  "fournisseur",
  "gaz",
  "electricite",
  "eau",
  "loyer",
  "autre_charge",
]);

const UNITES_VALIDES = new Set(["kg", "g", "L", "ml", "pcs"]);

function texte(valeur: unknown, max: number): string {
  return typeof valeur === "string" ? valeur.trim().slice(0, max) : "";
}

function nombrePositif(valeur: unknown): number {
  const n = typeof valeur === "number" ? valeur : Number(valeur);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function normaliserUnite(valeur: unknown): string {
  const brut = texte(valeur, 12).toLowerCase();
  if (brut === "l" || brut === "litre" || brut === "litres") return "L";
  if (brut === "ml" || brut === "cl") return brut === "cl" ? "ml" : "ml";
  if (brut === "kg" || brut === "g" || brut === "pcs") return brut;
  if (brut === "piece" || brut === "pieces" || brut === "pièce" || brut === "pièces" || brut === "u") return "pcs";
  return "kg";
}

function normaliserDate(valeur: unknown, repli: string): string {
  const brut = texte(valeur, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(brut)) return brut;
  const fr = brut.match(/^(\d{2})[/. -](\d{2})[/. -](\d{4})$/);
  if (fr) return `${fr[3]}-${fr[2]}-${fr[1]}`;
  return repli;
}

function normaliserType(valeur: unknown): AnalyzedDocumentType {
  const brut = texte(valeur, 30).toLowerCase();
  if (TYPES_VALIDES.has(brut as AnalyzedDocumentType)) return brut as AnalyzedDocumentType;
  if (brut.includes("gaz")) return "gaz";
  if (brut.includes("elect")) return "electricite";
  if (brut.includes("eau") || brut.includes("seaal") || brut.includes("ade")) return "eau";
  if (brut.includes("loyer") || brut.includes("quittance")) return "loyer";
  if (brut.includes("fournisseur") || brut.includes("bon") || brut.includes("livraison")) return "fournisseur";
  return "autre_charge";
}

/**
 * Rapproche une désignation d'un article du catalogue par égalité ou inclusion
 * de libellés normalisés (accents et casse ignorés). Renvoie l'article retenu
 * ou `null` si rien ne correspond.
 */
function rapprocherArticle(
  designation: string,
  catalogue: CatalogMatchOption[],
): CatalogMatchOption | null {
  const normaliser = (s: string) =>
    s
      .toLowerCase()
      .normalize("NFD")
      .replace(/\p{Diacritic}/gu, "")
      .replace(/[^a-z0-9\s]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  const cible = normaliser(designation);
  if (!cible) return null;
  for (const article of catalogue) {
    if (normaliser(article.nom) === cible) return article;
  }
  for (const article of catalogue) {
    const nom = normaliser(article.nom);
    if (nom && (nom.includes(cible) || cible.includes(nom))) return article;
  }
  return null;
}

/**
 * Normalise le JSON brut de Gemini en `AnalyzedDocumentResult`.
 *
 * - `documentType` retombe sur `autre_charge` si inconnu ;
 * - les lignes produit sont rapprochées du catalogue (prix et unité gardés) ;
 * - les montants non finis / négatifs sont ramenés à 0 ;
 * - la date est conservée au format ISO si lisible, sinon `jourRepli`.
 */
export function normalizeAnalyzedDocument(
  parsedJson: unknown,
  catalogue: CatalogMatchOption[] = [],
  jourRepli = "",
): AnalyzedDocumentResult {
  const brut = (parsedJson && typeof parsedJson === "object" ? parsedJson : {}) as Record<string, unknown>;
  const documentType = normaliserType(brut.documentType);

  const itemsBruts = Array.isArray(brut.items) ? brut.items : [];
  const items: AnalyzedStockItem[] = itemsBruts
    .filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === "object")
    .map((x) => {
      const designation = texte(x.designation, 160);
      const article = rapprocherArticle(designation, catalogue);
      return {
        articleId: article?.id ?? "",
        designation: article?.nom ?? designation,
        quantite: nombrePositif(x.quantity),
        unite: normaliserUnite(x.unit),
        prixUnitaireDa: Math.max(0, nombrePositif(x.unitPriceDa)),
        matched: Boolean(article),
      };
    })
    .filter((ligne) => ligne.designation.length > 0 && ligne.quantite > 0);

  return {
    documentType,
    supplierOrProvider: texte(brut.supplierOrProvider, 160),
    reference: texte(brut.reference, 80),
    date: normaliserDate(brut.date, jourRepli),
    period: texte(brut.period, 80),
    totalDa: Math.max(0, nombrePositif(brut.totalDa)),
    summary: texte(brut.summary, 300),
    items: documentType === "fournisseur" ? items : [],
  };
}

const UNITES_TEXTE = "kg|g|L|ml|pcs|piece|pieces|pièce|pièces";

/**
 * Parse un texte naturel de livraison ("20 kg farine, 5 L huile, 2L lait") en
 * lignes d'articles normalisées, sans rapprochement catalogue. Utilisé en
 * repli hors-ligne quand l'analyse IA n'est pas disponible.
 */
export function parseNaturalDeliveryText(texte: string): AnalyzedStockItem[] {
  const lignes: AnalyzedStockItem[] = [];
  const morceaux = texte
    .split(/[\n;,]+/)
    .map((m) => m.trim())
    .filter(Boolean);

  for (const morceau of morceaux) {
    const match = morceau.match(
      new RegExp(`^(\\d+(?:[.,]\\d+)?)\\s*(${UNITES_TEXTE})?\\s+(.+)$`, "i"),
    );
    if (!match) continue;
    const quantite = Number(match[1].replace(",", "."));
    if (!Number.isFinite(quantite) || quantite <= 0) continue;
    const unite = normaliserUnite(match[2] ?? "kg");
    const designation = match[3].trim();
    if (!designation) continue;
    lignes.push({
      articleId: "",
      designation,
      quantite,
      unite,
      prixUnitaireDa: 0,
      matched: false,
    });
  }
  return lignes;
}