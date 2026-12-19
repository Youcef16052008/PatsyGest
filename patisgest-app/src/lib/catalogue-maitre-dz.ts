import catalogueData from "../data/catalogue-maitre-dz-2026.json" with { type: "json" };

type LocaleLabel = { fr: string; ar: string; en: string };
type Ingredient = { code: string; qty: number; unit: string };
type Material = { code: string; category: string; fr: string; ar: string; en: string; brands?: string[]; packLabel?: string; packQty?: number; unit: string; unitPriceDa: number; isRegulated?: boolean; regulatedMaxUnitDa?: number; volatility?: CatalogueVolatility; packs: PackCode[] };
type BaseRecipe = { code: string; fr: string; ar: string; en: string; yieldQty: number; yieldUnit: string; packs: PackCode[]; ingredients: Ingredient[]; estimatedUnitCostDa: number };
type Product = { code: string; pack: PackCode; family: string; fr: string; ar: string; en: string; yieldQty: number; sellUnit: string; salePriceDa: number; estimatedUnitCostDa: number; ingredients: Ingredient[] };
type CatalogueData = { packs: Array<{ code: PackCode } & LocaleLabel>; materials: Material[]; baseRecipes: BaseRecipe[]; products: Product[]; counts: { materials: number; baseRecipes: number; products: number; total: number } };
const data = catalogueData as CatalogueData;

export type PackCode = "PM" | "PT" | "V" | "B" | "C";
export const PACK_ORDER: readonly PackCode[] = ["PM", "PT", "V", "B", "C"];
export const PACK_CODES = PACK_ORDER;
export type CatalogueLocale = "fr" | "ar" | "en";
export type MasterCatalogueTvaRegime = "ifu_0" | "reel_dz";
export type CatalogueVolatility = "STABLE" | "MODEREE" | "FORTE";

export const PACK_DEFINITIONS = data.packs;

/**
 * Familles affichables et rattachement réel aux packs, dérivé des produits.
 * `id` est l'alias stable utilisé par l'assistant ; `code` conserve le contrat
 * historique du composant d'import modulaire.
 */
export const FAMILY_DEFINITIONS = (
  [
    ["patisserie_individuelle", "Pâtisserie individuelle", "حلويات فردية", "Individual pastries"],
    ["patisserie_au_kg", "Pâtisserie au kg", "حلويات بالكيلو", "Pastries by weight"],
    ["gateaux_entiers", "Gâteaux entiers", "كعكات كاملة", "Whole cakes"],
    ["gateaux_traditionnels_dz", "Gâteaux traditionnels algériens", "حلويات تقليدية جزائرية", "Traditional Algerian cakes"],
    ["viennoiserie_sucree", "Viennoiserie sucrée", "معجنات حلوة", "Sweet viennoiserie"],
    ["sales_comptoir", "Salés comptoir", "مالح للمحل", "Savory counter"],
    ["pains_quotidiens", "Pains quotidiens", "خبز يومي", "Daily breads"],
    ["pains_traditionnels_dz", "Pains traditionnels algériens", "خبز تقليدي جزائري", "Traditional Algerian breads"],
    ["pains_speciaux_snacking", "Pains spéciaux & snacking", "خبز خاص ووجبات خفيفة", "Specialty breads & snacks"],
    ["cake_design_evenements", "Cake design & événements", "تصميم الكيك والمناسبات", "Cake design & events"],
    ["sweet_table_coffee_shop", "Sweet table & coffee shop", "حلويات المقهى", "Sweet table & coffee shop"],
  ] as const
).map(([code, fr, ar, en]) => ({
  id: code,
  code,
  fr,
  ar,
  en,
  packs: PACK_ORDER.filter((pack) =>
    data.products.some((product) => product.family === code && product.pack === pack),
  ),
}));
export type FamilyDefinition = (typeof FAMILY_DEFINITIONS)[number];

export function normalizeCatalogueNameKey(name: string): string {
  return String(name ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
}
const localeName = (item: { fr: string; ar: string; en: string }, locale: CatalogueLocale) => item[locale] || item.fr;
function canonicalCode(value: unknown): string { return String(value ?? "").replace(/\s+/g, "").trim().toUpperCase(); }
function localeMaterial(m: Material) {
  return { code: m.code, fr: m.fr, ar: m.ar, en: m.en, unit: m.unit, volatility: m.volatility ?? "MODEREE" as CatalogueVolatility, isRegulated: Boolean(m.isRegulated), regulatedMaxUnitDa: m.regulatedMaxUnitDa ?? (m.isRegulated && m.packQty && (m as Material & { packPriceMaxDa?: number }).packPriceMaxDa ? Math.round((m as Material & { packPriceMaxDa: number }).packPriceMaxDa / m.packQty * 100) / 100 : null), brandsMention: m.brands?.join(", ") ?? "", unitPriceDa: m.unitPriceDa, packLabel: m.packLabel ?? "", packQty: m.packQty ?? null, category: m.category, packs: m.packs };
}
export function getAllMaterialsCatalogueMeta() { return data.materials.map(localeMaterial); }
export function lookupMaterialCatalogueMeta(input: { code?: string | null; nom?: string | null }) {
  const code = canonicalCode(input.code);
  let m = code ? data.materials.find((item) => canonicalCode(item.code) === code) : undefined;
  if (!m && input.nom) { const key = normalizeCatalogueNameKey(input.nom); m = data.materials.find((item) => [item.fr, item.ar, item.en].some((n) => normalizeCatalogueNameKey(n) === key)); }
  return m ? localeMaterial(m) : null;
}
export type ResolvedCatalogue = { materials: Material[]; baseRecipes: BaseRecipe[]; products: Product[]; stats: { materialsCount: number; baseRecipesCount: number; productsCount: number; recipesTotalCount: number; totalUniqueCount: number } };
export function resolvePacksSelection(selectedPacks: readonly PackCode[], selectedFamilies: readonly string[] = [], _locale: CatalogueLocale = "fr"): ResolvedCatalogue {
  const packs = new Set(selectedPacks);
  const familyFilter = new Set(selectedFamilies);
  const products = data.products.filter((p) => packs.has(p.pack) && (!familyFilter.size || familyFilter.has(p.family)));
  const materialsByCode = new Map<string, Material>();
  const basesByCode = new Map<string, BaseRecipe>();
  const addMaterial = (code: string) => { const item = data.materials.find((m) => canonicalCode(m.code) === canonicalCode(code)); if (item) materialsByCode.set(canonicalCode(item.code), item); };
  const visiting = new Set<string>();
  const visitBase = (code: string) => {
    const base = data.baseRecipes.find((b) => canonicalCode(b.code) === canonicalCode(code));
    if (!base || basesByCode.has(canonicalCode(base.code))) return;
    if (visiting.has(canonicalCode(code))) throw new Error(`Cycle de sous-recettes détecté : ${code}`);
    visiting.add(canonicalCode(code));
    for (const ing of base.ingredients) data.baseRecipes.some((b) => canonicalCode(b.code) === canonicalCode(ing.code)) ? visitBase(ing.code) : addMaterial(ing.code);
    visiting.delete(canonicalCode(code));
    basesByCode.set(canonicalCode(base.code), base);
  };
  for (const p of products) for (const ing of p.ingredients) data.baseRecipes.some((b) => canonicalCode(b.code) === canonicalCode(ing.code)) ? visitBase(ing.code) : addMaterial(ing.code);
  for (const m of data.materials) if (m.packs.some((p) => packs.has(p))) addMaterial(m.code);
  const baseRecipes = [...basesByCode.values()];
  const stats = { materialsCount: materialsByCode.size, baseRecipesCount: baseRecipes.length, productsCount: products.length, recipesTotalCount: baseRecipes.length + products.length, totalUniqueCount: materialsByCode.size + baseRecipes.length + products.length };
  return { materials: [...materialsByCode.values()], baseRecipes, products, stats };
}
export function buildMasterCatalogueImportPayload(selectedPacks: readonly PackCode[], selectedFamilies?: readonly string[], opts: { locale?: CatalogueLocale; tvaRegime?: MasterCatalogueTvaRegime } = {}) {
  const locale = opts.locale ?? "fr";
  const tva = opts.tvaRegime ?? "ifu_0";
  const resolved = resolvePacksSelection(selectedPacks, selectedFamilies, locale);
  const payload = {
    tva,
    materials: resolved.materials.map((m) => ({ code: m.code, nom: localeName(m, locale), unite: m.unit, seuil: 1, tva: tva === "reel_dz" ? 9 : 0, unitPriceDa: m.unitPriceDa, packLabel: m.packLabel ?? "", packQty: m.packQty ?? 0, isRegulated: Boolean(m.isRegulated), regulatedMaxUnitDa: m.regulatedMaxUnitDa ?? null, volatility: m.volatility ?? "MODEREE", brandsMention: m.brands?.join(", ") ?? "", category: m.category, packs: m.packs })),
    baseRecipes: resolved.baseRecipes.map((b) => ({ code: b.code, nom: localeName(b, locale), yieldQty: b.yieldQty, yieldUnit: b.yieldUnit, estimatedUnitCostDa: b.estimatedUnitCostDa, packs: b.packs, ingredients: b.ingredients })),
    products: resolved.products.map((p) => { const vat = tva === "reel_dz" ? (p.sellUnit === "u" ? 19 : 9) : 0; return { code: p.code, nom: localeName(p, locale), sellUnit: p.sellUnit, seuil: 4, pvHt: tva === "reel_dz" ? Math.round(p.salePriceDa / (1 + vat / 100) * 100) / 100 : p.salePriceDa, tva: vat, yieldQty: p.yieldQty, estimatedUnitCostDa: p.estimatedUnitCostDa, pack: p.pack, family: p.family, ingredients: p.ingredients }; }),
  };
  return { resolved, payload };
}
export function getMasterCatalogueCountsSummary() { return { ...data.counts, total: data.counts.total }; }
