/**
 * Noyau unique et pur de conversion d'unités & colisages (Algérie / PâtisGest Phase 2).
 *
 * Zéro dépendance DOM, Next.js ou Supabase.
 * Familles strictes et étanches :
 *   - Masse   : mg (0,001 g) · g (1 g) · kg (1 000 g)
 *   - Volume  : ml (1 ml)    · cl (10 ml) · L (1 000 ml)
 *   - Pièce   : pcs (alias : u, pce, piece(s), pièce(s), part(s), unité(s))
 *
 * Toute conversion entre dimensions incompatibles (ex. kg ↔ L, g ↔ u) est
 * explicitement rejetée avec un message simple FR / AR DZ / EN.
 */

export type CanonicalUnit = "mg" | "g" | "kg" | "ml" | "cl" | "L" | "pcs";
export type UnitFamily = "mass" | "volume" | "count";
export type UnitsLocale = "fr" | "ar" | "en";

type UnitMeta = {
  canonical: CanonicalUnit;
  family: UnitFamily;
  toBase: number;
};

const UNIT_TABLE: Readonly<Record<CanonicalUnit, UnitMeta>> = {
  mg: { canonical: "mg", family: "mass", toBase: 0.001 },
  g: { canonical: "g", family: "mass", toBase: 1 },
  kg: { canonical: "kg", family: "mass", toBase: 1000 },
  ml: { canonical: "ml", family: "volume", toBase: 1 },
  cl: { canonical: "cl", family: "volume", toBase: 10 },
  L: { canonical: "L", family: "volume", toBase: 1000 },
  pcs: { canonical: "pcs", family: "count", toBase: 1 },
};

const UNIT_ALIASES: Readonly<Record<string, CanonicalUnit>> = {
  mg: "mg",
  milligramme: "mg",
  milligrammes: "mg",
  g: "g",
  gr: "g",
  gramme: "g",
  grammes: "g",
  kg: "kg",
  kilo: "kg",
  kilos: "kg",
  kilogramme: "kg",
  kilogrammes: "kg",
  ml: "ml",
  millilitre: "ml",
  millilitres: "ml",
  cl: "cl",
  centilitre: "cl",
  centilitres: "cl",
  l: "L",
  lt: "L",
  litre: "L",
  litres: "L",
  u: "pcs",
  pce: "pcs",
  pcs: "pcs",
  pc: "pcs",
  piece: "pcs",
  pieces: "pcs",
  "pièce": "pcs",
  "pièces": "pcs",
  part: "pcs",
  parts: "pcs",
  unite: "pcs",
  unites: "pcs",
  "unité": "pcs",
  "unités": "pcs",
  unité_simple: "pcs",
};

/** Arrondi exact à 6 décimales sans jamais écraser les micro-dosages (> 0). */
export function round6(value: number): number {
  if (!Number.isFinite(value) || value === 0) return 0;
  const sign = value < 0 ? -1 : 1;
  const abs = Math.abs(value);
  const rounded = Math.round((abs + Number.EPSILON) * 1_000_000) / 1_000_000;
  if (rounded > 0) return sign * rounded;
  // Préserve les micro-dosages < 0.000001 (ex. safran très faible) sans retomber sur qty brut.
  return sign * Number(abs.toPrecision(6));
}

export function round4(value: number): number {
  if (!Number.isFinite(value) || value === 0) return 0;
  const sign = value < 0 ? -1 : 1;
  return sign * (Math.round((Math.abs(value) + Number.EPSILON) * 10_000) / 10_000);
}

export function round2(value: number): number {
  if (!Number.isFinite(value) || value === 0) return 0;
  const sign = value < 0 ? -1 : 1;
  return sign * (Math.round((Math.abs(value) + Number.EPSILON) * 100) / 100);
}

/** Normalise un libellé libre vers une unité canonique stricte (ou null si inconnue). */
export function normalizeUnit(raw: string | undefined | null): CanonicalUnit | null {
  if (typeof raw !== "string") return null;
  const key = raw.trim().toLowerCase().replace(/\.$/, "");
  if (!key) return null;
  return UNIT_ALIASES[key] ?? null;
}

export function getUnitFamily(unit: CanonicalUnit): UnitFamily {
  return UNIT_TABLE[unit].family;
}

/** Indique si deux unités appartiennent à la même dimension physique. */
export function areUnitsCompatible(fromUnit: string, toUnit: string): boolean {
  const from = normalizeUnit(fromUnit);
  const to = normalizeUnit(toUnit);
  if (!from || !to) return false;
  return UNIT_TABLE[from].family === UNIT_TABLE[to].family;
}

/** Conversion d'une unité à une unité de stockage SQL (mg→g, cl→ml). */
export function toStorageUnit(raw: string | undefined | null): "kg" | "g" | "L" | "ml" | "pcs" {
  const u = normalizeUnit(raw);
  if (u === "kg") return "kg";
  if (u === "g" || u === "mg") return "g";
  if (u === "L") return "L";
  if (u === "ml" || u === "cl") return "ml";
  return "pcs";
}

function formatIncompatibleError(fromRaw: string, toRaw: string, locale: UnitsLocale = "fr"): string {
  if (locale === "ar") {
    return `وحدات غير متوافقة: لا يمكن تحويل « ${fromRaw} » إلى « ${toRaw} ».`;
  }
  if (locale === "en") {
    return `Incompatible units: cannot convert "${fromRaw}" to "${toRaw}".`;
  }
  return `Unités incompatibles : impossible de convertir « ${fromRaw} » vers « ${toRaw} ».`;
}

function formatUnknownUnitError(raw: string, locale: UnitsLocale = "fr"): string {
  if (locale === "ar") {
    return `وحدة غير معروفة: « ${raw || "?"} ».`;
  }
  if (locale === "en") {
    return `Unknown unit: "${raw || "?"}".`;
  }
  return `Unité inconnue : « ${raw || "?"} ».`;
}

function formatInvalidQtyError(locale: UnitsLocale = "fr"): string {
  if (locale === "ar") return "الكمية غير صالحة (يجب أن تكون أكبر من 0).";
  if (locale === "en") return "Invalid quantity (must be strictly greater than 0).";
  return "Quantité invalide (nombre strictement positif requis).";
}

export type UnitConversionResult = {
  valid: boolean;
  incompatible: boolean;
  fromUnit: CanonicalUnit | null;
  toUnit: CanonicalUnit | null;
  qty: number;
  unitPriceDa: number;
  totalBeforeDa: number;
  totalAfterDa: number;
  invariantOk: boolean;
  error?: string;
};

/**
 * Conversion pure de quantité (avec table de conversions personnalisées en repli).
 * Retourne `null` si les unités sont inconnues ou incompatibles.
 */
export function convertQuantity(
  qty: number,
  fromUnit: string,
  toUnit: string,
  customConversions?: readonly { uniteFrom: string; uniteTo: string; facteur: number }[],
): number | null {
  if (!Number.isFinite(qty) || qty < 0) return null;
  const from = normalizeUnit(fromUnit);
  const to = normalizeUnit(toUnit);
  if (from && to) {
    if (UNIT_TABLE[from].family === UNIT_TABLE[to].family) {
      if (from === to) return round6(qty);
      const factor = UNIT_TABLE[from].toBase / UNIT_TABLE[to].toBase;
      return round6(qty * factor);
    }
  }
  if (customConversions && customConversions.length > 0) {
    const fLow = fromUnit.trim().toLowerCase();
    const tLow = toUnit.trim().toLowerCase();
    for (const c of customConversions) {
      if (!(c.facteur > 0)) continue;
      const cf = c.uniteFrom.trim().toLowerCase();
      const ct = c.uniteTo.trim().toLowerCase();
      if (cf === fLow && ct === tLow) return round6(qty * c.facteur);
      if (cf === tLow && ct === fLow) return round6(qty / c.facteur);
    }
  }
  return null;
}

/**
 * Convertit atomiquement quantité ET prix unitaire entre deux unités compatibles.
 * Garantit l'invariant économique `qty * unitPriceDa === convertedQty * convertedUnitPriceDa`
 * à ±0,01 DA près, et préserve les micro-dosages (ex. `0,04 g → 0,00004 kg`).
 */
export function convertQuantityAndUnitPrice(
  qty: number,
  unitPriceDa: number,
  fromUnitRaw: string,
  toUnitRaw: string,
  locale: UnitsLocale = "fr",
): UnitConversionResult {
  const fromUnit = normalizeUnit(fromUnitRaw);
  const toUnit = normalizeUnit(toUnitRaw);

  if (!Number.isFinite(qty) || qty <= 0) {
    return {
      valid: false,
      incompatible: false,
      fromUnit,
      toUnit,
      qty: 0,
      unitPriceDa: 0,
      totalBeforeDa: 0,
      totalAfterDa: 0,
      invariantOk: false,
      error: formatInvalidQtyError(locale),
    };
  }
  if (!fromUnit) {
    return {
      valid: false,
      incompatible: false,
      fromUnit: null,
      toUnit,
      qty: 0,
      unitPriceDa: 0,
      totalBeforeDa: 0,
      totalAfterDa: 0,
      invariantOk: false,
      error: formatUnknownUnitError(fromUnitRaw, locale),
    };
  }
  if (!toUnit) {
    return {
      valid: false,
      incompatible: false,
      fromUnit,
      toUnit: null,
      qty: 0,
      unitPriceDa: 0,
      totalBeforeDa: 0,
      totalAfterDa: 0,
      invariantOk: false,
      error: formatUnknownUnitError(toUnitRaw, locale),
    };
  }

  const fromMeta = UNIT_TABLE[fromUnit];
  const toMeta = UNIT_TABLE[toUnit];
  if (fromMeta.family !== toMeta.family) {
    return {
      valid: false,
      incompatible: true,
      fromUnit,
      toUnit,
      qty: 0,
      unitPriceDa: 0,
      totalBeforeDa: 0,
      totalAfterDa: 0,
      invariantOk: false,
      error: formatIncompatibleError(fromUnit, toUnit, locale),
    };
  }

  const safePu = Number.isFinite(unitPriceDa) && unitPriceDa >= 0 ? unitPriceDa : 0;
  const factor = fromMeta.toBase / toMeta.toBase;
  const convertedQty = round6(qty * factor);
  if (!(convertedQty > 0)) {
    return {
      valid: false,
      incompatible: false,
      fromUnit,
      toUnit,
      qty: 0,
      unitPriceDa: 0,
      totalBeforeDa: 0,
      totalAfterDa: 0,
      invariantOk: false,
      error: formatInvalidQtyError(locale),
    };
  }

  const rawConvertedPu = factor === 1 ? safePu : safePu / factor;
  // Précision 4 décimales par défaut ; passe à 6 décimales si nécessaire pour tenir ±0,01 DA.
  let convertedPu = round4(rawConvertedPu);
  const totalBeforeDa = round2(qty * safePu);
  let totalAfterDa = round2(convertedQty * convertedPu);
  if (Math.abs(totalBeforeDa - totalAfterDa) > 0.01 && rawConvertedPu > 0) {
    convertedPu = round6(rawConvertedPu);
    totalAfterDa = round2(convertedQty * convertedPu);
  }
  const invariantOk = Math.abs(totalBeforeDa - totalAfterDa) <= 0.01;

  return {
    valid: true,
    incompatible: false,
    fromUnit,
    toUnit,
    qty: convertedQty,
    unitPriceDa: convertedPu,
    totalBeforeDa,
    totalAfterDa,
    invariantOk,
  };
}

export type ColisageConversionInput = {
  packCount: number;
  qtyPerPack: number;
  packUnit: string;
  pricePerPackDa: number;
  targetStockUnit: string;
  locale?: UnitsLocale;
};

export type ColisageConversionResult = {
  valid: boolean;
  incompatible: boolean;
  targetStockUnit: CanonicalUnit | null;
  totalQty: number;
  unitPriceDa: number;
  totalDa: number;
  invariantOk: boolean;
  error?: string;
};

/**
 * Convertit un colisage fournisseur (ex. 4 sacs × 50 kg à 2 250 DA/sac)
 * directement dans l'unité stock cible de l'article (ex. kg ou g).
 */
export function convertColisageToStockUnit(input: ColisageConversionInput): ColisageConversionResult {
  const { packCount, qtyPerPack, packUnit, pricePerPackDa, targetStockUnit, locale = "fr" } = input;
  if (!Number.isFinite(packCount) || packCount <= 0 || !Number.isFinite(qtyPerPack) || qtyPerPack <= 0) {
    return {
      valid: false,
      incompatible: false,
      targetStockUnit: normalizeUnit(targetStockUnit),
      totalQty: 0,
      unitPriceDa: 0,
      totalDa: 0,
      invariantOk: false,
      error: formatInvalidQtyError(locale),
    };
  }
  const safePackPrice = Number.isFinite(pricePerPackDa) && pricePerPackDa >= 0 ? pricePerPackDa : 0;
  const rawTotalQty = packCount * qtyPerPack;
  const rawUnitPricePerPackUnit = safePackPrice > 0 ? safePackPrice / qtyPerPack : 0;
  const conv = convertQuantityAndUnitPrice(rawTotalQty, rawUnitPricePerPackUnit, packUnit, targetStockUnit, locale);
  if (!conv.valid) {
    return {
      valid: false,
      incompatible: conv.incompatible,
      targetStockUnit: conv.toUnit,
      totalQty: 0,
      unitPriceDa: 0,
      totalDa: 0,
      invariantOk: false,
      error: conv.error,
    };
  }
  const expectedTotalDa = round2(packCount * safePackPrice);
  const actualTotalDa = round2(conv.qty * conv.unitPriceDa);
  let finalPu = conv.unitPriceDa;
  if (Math.abs(expectedTotalDa - actualTotalDa) > 0.01 && conv.qty > 0 && expectedTotalDa > 0) {
    finalPu = round6(expectedTotalDa / conv.qty);
  }
  const finalTotalDa = round2(conv.qty * finalPu);
  return {
    valid: true,
    incompatible: false,
    targetStockUnit: conv.toUnit,
    totalQty: conv.qty,
    unitPriceDa: finalPu,
    totalDa: expectedTotalDa,
    invariantOk: Math.abs(expectedTotalDa - finalTotalDa) <= 0.01,
  };
}
