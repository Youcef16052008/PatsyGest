/**
 * Normaliseur pur pour l'analyse IA de photos de bons fournisseurs,
 * factures de livraison et factures de charges (gaz, électricité Sonelgaz, eau, loyer).
 */

import { matchCatalogArticle, parseSupplierInvoiceText, type CatalogMatchOption } from "./invoice-photo-parser.ts";

export type AnalyzedDocumentType =
  | "fournisseur"
  | "gaz"
  | "electricite"
  | "eau"
  | "loyer"
  | "autre_charge";

export type StockUnit = "kg" | "g" | "L" | "ml" | "pcs";

export type AnalyzedStockItem = {
  id: string;
  designation: string;
  quantity: number;
  unit: StockUnit;
  unitPriceDa: number;
  lineTotalDa: number;
  matchedArticleId: string | null;
  matchedArticleName: string | null;
  shouldCreateArticle: boolean;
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

export type InputStockUnit = StockUnit | "cl";

type UnitSpec = {
  canonical: InputStockUnit;
  storage: StockUnit;
  family: "mass" | "volume" | "count";
  toBase: number;
};

function parseUnitSpec(raw: string | undefined): UnitSpec {
  const u = (raw ?? "").trim().toLowerCase();
  if (["kg", "kilo", "kilos", "kilogramme", "kilogrammes"].includes(u)) {
    return { canonical: "kg", storage: "kg", family: "mass", toBase: 1000 };
  }
  if (["g", "gr", "gramme", "grammes"].includes(u)) {
    return { canonical: "g", storage: "g", family: "mass", toBase: 1 };
  }
  if (["l", "lt", "litre", "litres"].includes(u)) {
    return { canonical: "L", storage: "L", family: "volume", toBase: 1000 };
  }
  if (["cl", "centilitre", "centilitres"].includes(u)) {
    return { canonical: "cl", storage: "ml", family: "volume", toBase: 10 };
  }
  if (["ml", "millilitre", "millilitres"].includes(u)) {
    return { canonical: "ml", storage: "ml", family: "volume", toBase: 1 };
  }
  return { canonical: "pcs", storage: "pcs", family: "count", toBase: 1 };
}

export function normalizeStockUnit(raw: string | undefined): StockUnit {
  return parseUnitSpec(raw).storage;
}

export function isCentilitreUnit(raw: string | undefined): boolean {
  return parseUnitSpec(raw).canonical === "cl";
}

function roundQty6(value: number): number {
  const rounded = Math.round(value * 1_000_000) / 1_000_000;
  if (rounded > 0) return rounded;
  // Conserve jusqu'à 6 chiffres significatifs pour les micro-dosages (< 0.000001)
  return value > 0 ? Number(value.toPrecision(6)) : 0;
}

function roundPricePrecise(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.round(value * 10000) / 10000;
}

/**
 * Convertit une quantité et son prix unitaire vers l'unité de stockage cible
 * (ex: 500 g -> 0.5 kg, 50 cl -> 500 ml, 0.04 g -> 0.00004 kg) tout en gardant
 * le coût total exact et en rejetant les dimensions incompatibles (masse vs volume).
 */
export function convertStockUnitQuantityAndPrice(
  quantity: number,
  fromUnit: InputStockUnit | string,
  targetUnitRaw: string | undefined,
  unitPriceDa: number,
): {
  quantity: number;
  unitPriceDa: number;
  targetUnit: StockUnit;
  valid: boolean;
  incompatible: boolean;
  error?: string;
} {
  const fromSpec = parseUnitSpec(fromUnit);
  const targetSpec = parseUnitSpec(targetUnitRaw ?? fromSpec.storage);
  const targetUnit = targetSpec.storage;

  if (!Number.isFinite(quantity) || quantity <= 0) {
    return {
      quantity: 0,
      unitPriceDa: 0,
      targetUnit,
      valid: false,
      incompatible: false,
      error: "Quantité invalide (nombre strictement positif requis).",
    };
  }
  const safePu = Number.isFinite(unitPriceDa) && unitPriceDa >= 0 ? unitPriceDa : 0;

  if (fromSpec.family !== targetSpec.family) {
    return {
      quantity: 0,
      unitPriceDa: 0,
      targetUnit,
      valid: false,
      incompatible: true,
      error: `Unités incompatibles : impossible de convertir « ${fromSpec.canonical} » vers « ${targetUnit} ».`,
    };
  }

  const factor = fromSpec.toBase / targetSpec.toBase;
  const rawConvertedQty = quantity * factor;
  const convertedQty = roundQty6(rawConvertedQty);
  if (!(convertedQty > 0)) {
    return {
      quantity: 0,
      unitPriceDa: 0,
      targetUnit,
      valid: false,
      incompatible: false,
      error: "Quantité convertie trop faible pour être enregistrée.",
    };
  }

  const convertedPu = factor === 1 ? roundPricePrecise(safePu) : roundPricePrecise(safePu / factor);
  return {
    quantity: convertedQty,
    unitPriceDa: convertedPu,
    targetUnit,
    valid: true,
    incompatible: false,
  };
}

export function normalizeDocumentType(raw: string | undefined): AnalyzedDocumentType {
  const v = (raw ?? "").trim().toLowerCase();
  if (v === "gaz" || v.includes("gas")) return "gaz";
  if (v === "electricite" || v.includes("electr") || v.includes("sonelgaz")) return "electricite";
  if (v === "eau" || v.includes("seaal") || v.includes("ade")) return "eau";
  if (v === "loyer" || v.includes("rent") || v.includes("bail")) return "loyer";
  if (v === "autre_charge" || v.includes("charge") || v.includes("internet") || v.includes("telephone")) {
    return "autre_charge";
  }
  return "fournisseur";
}

export function normalizeAnalyzedDocument(
  raw: {
    documentType?: string;
    supplierOrProvider?: string;
    reference?: string;
    date?: string;
    period?: string;
    totalDa?: number;
    summary?: string;
    items?: Array<{
      designation?: string;
      quantity?: number;
      unit?: string;
      unitPriceDa?: number;
      lineTotalDa?: number;
    }>;
  },
  catalog: readonly CatalogMatchOption[],
  fallbackDate: string,
): AnalyzedDocumentResult {
  const documentType = normalizeDocumentType(raw.documentType);
  const safeDate =
    raw.date && /^\d{4}-\d{2}-\d{2}$/.test(raw.date.trim()) ? raw.date.trim() : fallbackDate;

  const rawItems = Array.isArray(raw.items) ? raw.items : [];
  const items: AnalyzedStockItem[] = rawItems
    .filter((it) => it && typeof it.designation === "string" && it.designation.trim().length > 0)
    .map((it, idx) => {
      const designation = String(it.designation ?? "").trim().slice(0, 120);
      let quantity = Number(it.quantity ?? 0);
      if (!Number.isFinite(quantity) || quantity <= 0) quantity = 1;
      const rawSpec = parseUnitSpec(it.unit);
      const unit = rawSpec.storage;
      let unitPriceDa = Number(it.unitPriceDa ?? 0);
      let lineTotalDa = Number(it.lineTotalDa ?? 0);
      if (!Number.isFinite(unitPriceDa) || unitPriceDa < 0) unitPriceDa = 0;
      if (!Number.isFinite(lineTotalDa) || lineTotalDa < 0) lineTotalDa = 0;
      if (unitPriceDa === 0 && lineTotalDa > 0 && quantity > 0) {
        unitPriceDa = roundPricePrecise(lineTotalDa / quantity);
      }
      if (lineTotalDa === 0 && unitPriceDa > 0) {
        lineTotalDa = Math.round(quantity * unitPriceDa * 100) / 100;
      }
      // ML-01 : conversion explicite cl -> ml (×10 sur qté, ÷10 sur PU) sans jamais assimiler 1 cl à 1 ml
      if (rawSpec.canonical === "cl") {
        const clConv = convertStockUnitQuantityAndPrice(quantity, "cl", "ml", unitPriceDa);
        quantity = clConv.quantity;
        unitPriceDa = clConv.unitPriceDa;
        if (unitPriceDa > 0) lineTotalDa = Math.round(quantity * unitPriceDa * 100) / 100;
      }

      const matched = matchCatalogArticle(designation, [...catalog]);
      let finalUnit: StockUnit = unit;
      if (matched) {
        const targetUnit = normalizeStockUnit(matched.unite);
        const conv = convertStockUnitQuantityAndPrice(quantity, unit, targetUnit, unitPriceDa);
        if (conv.valid) {
          quantity = conv.quantity;
          unitPriceDa = conv.unitPriceDa;
          finalUnit = conv.targetUnit;
          if (unitPriceDa > 0) lineTotalDa = Math.round(quantity * unitPriceDa * 100) / 100;
        }
      }
      return {
        id: `ai-${Date.now()}-${idx}`,
        designation,
        quantity: roundQty6(quantity),
        unit: finalUnit,
        unitPriceDa: roundPricePrecise(unitPriceDa),
        lineTotalDa: Math.round(lineTotalDa * 100) / 100,
        matchedArticleId: matched?.id ?? null,
        matchedArticleName: matched?.nom ?? null,
        shouldCreateArticle: !matched,
      };
    });

  const computedTotal = Math.round(items.reduce((s, i) => s + i.lineTotalDa, 0) * 100) / 100;
  const rawTotal = Number(raw.totalDa ?? 0);
  const totalDa = Number.isFinite(rawTotal) && rawTotal > 0 ? Math.round(rawTotal * 100) / 100 : computedTotal;

  return {
    documentType,
    supplierOrProvider: String(raw.supplierOrProvider ?? "").trim().slice(0, 120) || (documentType === "fournisseur" ? "Fournisseur livraison" : "Organisme / Facture"),
    reference: String(raw.reference ?? "").trim().slice(0, 80),
    date: safeDate,
    period: String(raw.period ?? "").trim().slice(0, 60),
    totalDa,
    summary: String(raw.summary ?? "").trim().slice(0, 260),
    items,
  };
}

/**
 * Parseur texte intelligent (pour saisie rapide ou copier-coller d'une liste de livraison, ex:
 * "20kg de farine, 50kg de miel, 30kg de beurre, 100L de creme liquide").
 */
export function parseNaturalDeliveryText(
  text: string,
  catalog: readonly CatalogMatchOption[],
): AnalyzedStockItem[] {
  const chunks = text
    .split(/[\n,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const results: AnalyzedStockItem[] = [];
  for (let idx = 0; idx < chunks.length; idx++) {
    const chunk = chunks[idx];
    // Format A : "20 kg de farine 95 DA" ou "50 cl vanille 300 DA"
    const mQtyFirst = chunk.match(
      /^(\d+(?:[.,]\d+)?)\s*(kg|kilos?|g|gr|l|lt|litres?|cl|ml|pcs|u|boites?|cartons?)?\s*(?:de\s+|d['’]\s*)?(.+)$/i,
    );
    // Format B : "Farine 20 kg 95 DA"
    const mNameFirst = chunk.match(
      /^([a-zA-ZÀ-ÿ0-9\s'’.-]+?)\s*[:\-]?\s*(\d+(?:[.,]\d+)?)\s*(kg|kilos?|g|gr|l|lt|litres?|cl|ml|pcs|u)?(?:\s*[x×@]?\s*(\d+(?:[.,]\d+)?)\s*(?:da|dzd)?)?$/i,
    );

    let designation = "";
    let quantity = 1;
    let rawUnitToken = "kg";
    let unitPriceDa = 0;

    if (mQtyFirst && /[a-zA-ZÀ-ÿ]{2,}/.test(mQtyFirst[3])) {
      quantity = Number(mQtyFirst[1].replace(",", "."));
      rawUnitToken = mQtyFirst[2] || "pcs";
      const rest = mQtyFirst[3].trim();
      const priceMatch = rest.match(/(\d+(?:[.,]\d+)?)\s*(?:da|dzd)\b/i);
      if (priceMatch) {
        unitPriceDa = Number(priceMatch[1].replace(",", "."));
      }
      designation = rest.replace(/\b\d+(?:[.,]\d+)?\s*(?:da|dzd)\b/gi, "").trim();
    } else if (mNameFirst) {
      designation = mNameFirst[1].trim();
      quantity = Number(mNameFirst[2].replace(",", "."));
      rawUnitToken = mNameFirst[3] || "kg";
      unitPriceDa = mNameFirst[4] ? Number(mNameFirst[4].replace(",", ".")) : 0;
    } else {
      continue;
    }

    if (!designation || !Number.isFinite(quantity) || quantity <= 0) continue;
    if (/^(?:facture|bon|re[cç]u|ticket|total|sous[- ]?total|tva|timbre|montant|date|client|fournisseur|adresse|t[ée]l[ée]phone)\b/i.test(designation)) {
      continue;
    }
    const matched = matchCatalogArticle(designation, [...catalog]);
    const targetUnit = matched ? normalizeStockUnit(matched.unite) : normalizeStockUnit(rawUnitToken);
    const conv = convertStockUnitQuantityAndPrice(quantity, rawUnitToken, targetUnit, unitPriceDa);
    const finalQty = conv.valid ? conv.quantity : roundQty6(quantity);
    const finalPu = conv.valid ? conv.unitPriceDa : roundPricePrecise(unitPriceDa);
    const finalUnit = conv.valid ? conv.targetUnit : normalizeStockUnit(rawUnitToken);
    results.push({
      id: `txt-${Date.now()}-${idx}`,
      designation,
      quantity: finalQty,
      unit: finalUnit,
      unitPriceDa: finalPu,
      lineTotalDa: Math.round(finalQty * finalPu * 100) / 100,
      matchedArticleId: matched?.id ?? null,
      matchedArticleName: matched?.nom ?? null,
      shouldCreateArticle: !matched,
    });
  }

  return results;
}

function detectRawUnitInLine(rawLine: string): string | null {
  const m = rawLine.match(/\b\d+(?:[.,]\d+)?\s*(kg|kilos?|g|gr|l|lt|litres?|ml|cl|pcs|u)\b/i);
  return m ? m[1] : null;
}

/**
 * ML-02 : Ré-affecte une ligne OCR/facture vers un article du catalogue en convertissant
 * proprement quantité et prix unitaire lorsque l'unité source et l'unité catalogue appartiennent
 * à la même famille (ex. 500 g -> 0.5 kg, 250 ml -> 0.25 L, 50 cl -> 0.5 L).
 */
export function retargetStockItemToArticle(
  item: AnalyzedStockItem,
  article: { id: string; nom: string; unite: string } | null | undefined,
): AnalyzedStockItem {
  if (!article) {
    return {
      ...item,
      matchedArticleId: null,
      matchedArticleName: null,
      shouldCreateArticle: true,
    };
  }
  const targetUnit = normalizeStockUnit(article.unite);
  const conv = convertStockUnitQuantityAndPrice(item.quantity, item.unit, targetUnit, item.unitPriceDa);
  if (conv.valid) {
    const lineTotalDa =
      conv.unitPriceDa > 0
        ? Math.round(conv.quantity * conv.unitPriceDa * 100) / 100
        : item.lineTotalDa;
    return {
      ...item,
      quantity: conv.quantity,
      unit: conv.targetUnit,
      unitPriceDa: conv.unitPriceDa,
      lineTotalDa,
      matchedArticleId: article.id,
      matchedArticleName: article.nom,
      shouldCreateArticle: false,
    };
  }
  return {
    ...item,
    matchedArticleId: article.id,
    matchedArticleName: article.nom,
    shouldCreateArticle: false,
  };
}

function extractAmountFromUtilityText(text: string): number {
  const totalLine = text.match(/(?:total|montant|net\s+[àa]\s+payer|ttc)[^\n\d]{0,24}(\d[\d\s.,]{1,12})/i);
  const pick = totalLine?.[1] ?? text.match(/(\d[\d\s.,]{1,12})\s*(?:da|dzd)\b/i)?.[1];
  if (!pick) return 0;
  const cleaned = pick.replace(/\s+/g, "").replace(",", ".");
  const n = Number(cleaned);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : 0;
}

/**
 * Transforme le texte brut extrait par OCR serveur (Tesseract.js, 100% hors-ligne)
 * en résultat structuré prêt pour la validation stock ou facture de charge.
 */
export function parseOcrTextToAnalyzedDocument(
  ocrText: string,
  catalog: readonly CatalogMatchOption[],
  fallbackDate: string,
  modeHint: "auto" | "fournisseur" | "facture_charge" = "auto",
): AnalyzedDocumentResult {
  const text = (ocrText ?? "").trim();
  const lower = text.toLowerCase();

  const refMatch = text.match(/(?:n[°o]|r[ée]f(?:[ée]rence)?|facture|bon)\s*[:#-]?\s*([A-Z0-9][A-Z0-9\-/]*\d[A-Z0-9\-/]{0,20})/i);
  const dateMatch = text.match(/\b(\d{4}-\d{2}-\d{2})\b/) ?? text.match(/\b(\d{2})[/.-](\d{2})[/.-](\d{4})\b/);
  const extractedDate = dateMatch
    ? dateMatch.length === 4
      ? `${dateMatch[3]}-${dateMatch[2]}-${dateMatch[1]}`
      : dateMatch[1]
    : fallbackDate;

  const isUtilityKeyword =
    /\b(sonelgaz|seaal|ade\b|quittance\s+de\s+loyer|loyer\s+mensuel|facture\s+(?:de\s+)?(?:gaz|eau|[ée]lectricit[ée]))/i.test(
      lower,
    );

  if (modeHint === "facture_charge" || (modeHint === "auto" && isUtilityKeyword)) {
    let docType: AnalyzedDocumentType = "autre_charge";
    let provider = "Organisme / Facture";
    if (/seaal|\bade\b|\beau\b/i.test(lower)) {
      docType = "eau";
      provider = /seaal/i.test(lower) ? "SEAAL" : "ADE";
    } else if (/loyer|bail/i.test(lower)) {
      docType = "loyer";
      provider = "Bailleur / Local";
    } else if (/sonelgaz|[ée]lectricit[ée]/i.test(lower) && !/\bgaz\b/i.test(lower)) {
      docType = "electricite";
      provider = "Sonelgaz";
    } else if (/\bgaz\b/i.test(lower)) {
      docType = "gaz";
      provider = /sonelgaz/i.test(lower) ? "Sonelgaz Gaz" : "Fournisseur Gaz";
    } else if (/sonelgaz/i.test(lower)) {
      docType = "electricite";
      provider = "Sonelgaz";
    }
    const amount = extractAmountFromUtilityText(text);
    return {
      documentType: docType,
      supplierOrProvider: provider,
      reference: refMatch?.[1] ?? "",
      date: extractedDate,
      period: "",
      totalDa: amount,
      summary: `Texte extrait par OCR local (${provider}).`,
      items: [],
    };
  }

  // Fournisseur : combiner le parseur OCR structuré (filtre en-têtes/totaux) et le parseur naturel
  const ocrLines = parseSupplierInvoiceText(text, [...catalog], { ocr: true });
  const items: AnalyzedStockItem[] = [];

  for (let idx = 0; idx < ocrLines.length; idx++) {
    const line = ocrLines[idx];
    const cleanDesignation = line.designation.replace(/[:\-–—]+$/, "").trim();
    if (!cleanDesignation || cleanDesignation.length < 2) continue;
    // Ignorer les lignes purement administratives restantes
    if (/^(?:facture|bon|total|sous[- ]?total|tva|timbre|montant|client|fournisseur|date)\b/i.test(cleanDesignation)) {
      continue;
    }
    const matched = line.matched ? catalog.find((c) => c.id === line.articleId) ?? null : null;
    const rawUnitToken = detectRawUnitInLine(line.rawText) ?? (matched ? matched.unite : "kg");
    const targetUnit = matched ? normalizeStockUnit(matched.unite) : normalizeStockUnit(rawUnitToken);
    const conv = convertStockUnitQuantityAndPrice(line.qte, rawUnitToken, targetUnit, line.puDa);
    const qty = conv.valid ? conv.quantity : roundQty6(line.qte);
    const unit = conv.valid ? conv.targetUnit : normalizeStockUnit(rawUnitToken);
    const isSubToBase =
      conv.valid &&
      ((rawUnitToken.toLowerCase() === "g" && targetUnit === "kg") ||
        (rawUnitToken.toLowerCase() === "ml" && targetUnit === "L"));
    const explicitPerBaseUnit = /\/\s*(?:kg|kilo|l|litre)\b/i.test(line.rawText);
    const explicitPerSubUnit = /\/\s*(?:g|gr|gramme|ml)\b/i.test(line.rawText);
    let pu = conv.valid ? conv.unitPriceDa : roundPricePrecise(line.puDa);
    if (isSubToBase && line.puDa > 0 && qty > 0) {
      if (explicitPerBaseUnit) {
        pu = roundPricePrecise(line.puDa);
      } else if (!explicitPerSubUnit && line.qte >= 10 && line.puDa >= 5) {
        // Sur facture/ticket DZ, "500 g 600 DA" exprime le total ligne (600 DA) et non 600 DA/g.
        pu = roundPricePrecise(line.puDa / qty);
      }
    }
    items.push({
      id: `ocr-${Date.now()}-${idx}`,
      designation: cleanDesignation.slice(0, 120),
      quantity: qty,
      unit,
      unitPriceDa: pu,
      lineTotalDa: Math.round(qty * pu * 100) / 100,
      matchedArticleId: matched?.id ?? null,
      matchedArticleName: matched?.nom ?? null,
      shouldCreateArticle: !matched,
    });
  }

  // Comparer avec le parseur naturel ("20kg farine, 50kg miel, 100L crème liquide")
  const naturalItems = parseNaturalDeliveryText(text, catalog);
  const finalItems = naturalItems.length > items.length ? naturalItems : items;
  const totalDa = Math.round(finalItems.reduce((s, i) => s + i.lineTotalDa, 0) * 100) / 100;

  return {
    documentType: "fournisseur",
    supplierOrProvider: "Fournisseur (OCR local)",
    reference: refMatch?.[1] ?? "",
    date: extractedDate,
    period: "",
    totalDa,
    summary:
      finalItems.length > 0
        ? `OCR local : ${finalItems.length} ligne(s) produit extraite(s) de la photo.`
        : "OCR local terminé : aucune ligne produit reconnue automatiquement.",
    items: finalItems,
  };
}
