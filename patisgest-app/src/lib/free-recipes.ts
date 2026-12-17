import { jourLocal } from "./workspace-data.ts";

export type FreeUnit = "g" | "kg" | "ml" | "cl" | "L" | "pcs";
export type FreePriceBasis = "total" | "par_kg" | "par_L" | "par_unite";

export type FreeIngredientLine = {
  id: string;
  nom: string;
  qty: number;
  unite: FreeUnit;
  prix: number;
  basePrix: FreePriceBasis;
  stockArticleId?: string | null;
  /** Base réutilisée, coût résolu en cascade (jamais un prix copié). */
  subRecipeId?: string | null;
};

export type FreeRecipe = {
  id: string;
  nom: string;
  categorie?: string;
  portions: number;
  unitePortion: string;
  emballageDa: number;
  cuissonMoDa: number;
  prixVenteDa: number;
  notes: string;
  /** Photo de la recette servie (chemin public WebP compressé). */
  photo?: string | null;
  ingredients: FreeIngredientLine[];
  statutPrix?: "valide" | "a_verifier_patron" | "bloque";
  saisiPar?: string;
  /** Lien automatique vers l'article et la recette active du catalogue (Production, Caisse, Commandes). */
  linkedArticleId?: string | null;
  linkedRecipeId?: string | null;
  sourceType?: "free" | "catalogue";
  catalogueCode?: string;
  linkedVersionId?: string | null;
  updatedAt: string;
};

export type StockSuggestion = {
  id: string;
  nom: string;
  unite: string;
  prixUnitaireDa: number | null;
  availableQty?: number;
  seuil?: number;
};

export const FREE_RECIPES_KEY_PREFIX = "patisgest.free_recipes.v1.";

export function lineCostDa(line: FreeIngredientLine): number {
  const qty = Number(line.qty);
  const prix = Number(line.prix);
  if (!Number.isFinite(qty) || qty <= 0 || !Number.isFinite(prix) || prix < 0 || !ingredientPriceUnitCompatible(line)) return 0;

  let raw = 0;
  switch (line.basePrix) {
    case "total":
      raw = prix;
      break;
    case "par_kg": {
      const kg = line.unite === "g" ? qty / 1000 : line.unite === "kg" ? qty : qty;
      raw = kg * prix;
      break;
    }
    case "par_L": {
      const litres =
        line.unite === "ml" ? qty / 1000 : line.unite === "cl" ? qty / 100 : line.unite === "L" ? qty : qty;
      raw = litres * prix;
      break;
    }
    case "par_unite":
    default:
      raw = qty * prix;
      break;
  }
  return Math.round((raw + Number.EPSILON) * 100) / 100;
}

export type LiveStockUnitCost = {
  pu: number;
  unite: string;
};

export type LiveStockCostMap =
  | Readonly<Record<string, LiveStockUnitCost | number | null | undefined>>
  | ReadonlyMap<string, LiveStockUnitCost | number | null | undefined>;

export type FreeRecipeSummary = {
  coutIngredients: number; fraisFixes: number; coutTotal: number; coutParPart: number;
  prixVente: number; beneficeParPart: number; margePct: number | null;
  conseils: { coef: number; prix: number; benefice: number }[];
  hasCycle: boolean; subRecipeCount: number; lineCosts: Record<string, number>;
  missingSubRecipeIds: string[];
  coutMatieres: number;
  costsComplete: boolean;
  invalidUnitLineIds: string[];
  /** ML-05 : lignes non liées au stock ni à une sous-recette (coût figé). */
  unlinkedLineIds: string[];
  /** ML-05 : lignes recalculées dynamiquement depuis les lots FEFO actifs. */
  liveStockLineIds: string[];
};
type CostRecipe = Pick<FreeRecipe, "portions" | "emballageDa" | "cuissonMoDa" | "prixVenteDa" | "ingredients"> & { id?: string };

/** Conversion symétrique, sans confondre masse, volume et pièces. */
export function subRecipeQuantity(qty: number, from: string, to: string): number | null {
  const norm = (u: string) => ({ kilo: "kg", kilos: "kg", litre: "l", litres: "l", pièces: "pcs", parts: "pcs", part: "pcs", pce: "pcs", piece:"pcs", pieces:"pcs", unité:"pcs", unités:"pcs", unite:"pcs", unites:"pcs", pièce: "pcs" }[u.toLowerCase()] ?? u.toLowerCase());
  const units: Record<string, [string, number]> = { g: ["mass", 1], kg: ["mass", 1000], ml: ["volume", 1], cl: ["volume", 10], l: ["volume", 1000], pcs: ["count", 1] };
  const a = units[norm(from)], b = units[norm(to)];
  if (!Number.isFinite(qty) || qty < 0 || !a || !b || a[0] !== b[0]) return null;
  return qty * a[1] / b[1];
}

function ingredientPriceUnitCompatible(line: FreeIngredientLine): boolean {
  return line.basePrix === "total" || (line.basePrix === "par_kg" ? ["g","kg"].includes(line.unite) : line.basePrix === "par_L" ? ["ml","cl","L"].includes(line.unite) : line.unite === "pcs");
}

function lookupLiveStockCost(
  stockArticleId: string | null | undefined,
  liveStockCosts?: LiveStockCostMap,
): LiveStockUnitCost | number | null {
  if (!stockArticleId || !liveStockCosts) return null;
  const raw =
    liveStockCosts instanceof Map
      ? liveStockCosts.get(stockArticleId)
      : (liveStockCosts as Readonly<Record<string, LiveStockUnitCost | number | null | undefined>>)[stockArticleId];
  if (raw == null) return null;
  if (typeof raw === "number") return Number.isFinite(raw) && raw > 0 ? raw : null;
  if (typeof raw === "object" && Number.isFinite(raw.pu) && raw.pu > 0 && typeof raw.unite === "string" && raw.unite.trim()) {
    return { pu: raw.pu, unite: raw.unite.trim() };
  }
  return null;
}

export function resolveLineCostDa(
  line: FreeIngredientLine,
  recipesById: ReadonlyMap<string, FreeRecipe>,
  visiting: ReadonlySet<string> = new Set(),
  liveStockCosts?: LiveStockCostMap,
): { costDa: number; materialCostDa: number; costsComplete: boolean; invalidUnit: boolean; resolvedUnitCostDa: number | null; hasCycle: boolean; subRecipeName: string | null; usesLiveStockCost: boolean } {
  const sub = line.subRecipeId ? recipesById.get(line.subRecipeId) : undefined;
  if (!line.subRecipeId) {
    const qty = Number(line.qty);
    const liveEntry = lookupLiveStockCost(line.stockArticleId, liveStockCosts);
    if (liveEntry != null) {
      if (typeof liveEntry === "object") {
        const convertedQty = subRecipeQuantity(qty, line.unite, liveEntry.unite);
        if (convertedQty !== null && Number.isFinite(qty) && qty > 0) {
          const costDa = Math.round((convertedQty * liveEntry.pu + Number.EPSILON) * 100) / 100;
          return {
            costDa,
            materialCostDa: costDa,
            costsComplete: true,
            invalidUnit: false,
            resolvedUnitCostDa: liveEntry.pu,
            hasCycle: false,
            subRecipeName: null,
            usesLiveStockCost: true,
          };
        }
        return {
          costDa: 0,
          materialCostDa: 0,
          costsComplete: false,
          invalidUnit: true,
          resolvedUnitCostDa: liveEntry.pu,
          hasCycle: false,
          subRecipeName: null,
          usesLiveStockCost: true,
        };
      }
      // Valeur numérique directe dans l'unité de prix de la ligne
      const liveLine: FreeIngredientLine =
        line.basePrix === "total"
          ? { ...line, basePrix: defaultPriceBasisForUnit(line.unite), prix: liveEntry }
          : { ...line, prix: liveEntry };
      const costDa = lineCostDa(liveLine);
      const valid = ingredientPriceUnitCompatible(liveLine);
      return {
        costDa,
        materialCostDa: costDa,
        costsComplete: valid && Number.isFinite(qty) && qty > 0,
        invalidUnit: !valid,
        resolvedUnitCostDa: liveEntry,
        hasCycle: false,
        subRecipeName: null,
        usesLiveStockCost: true,
      };
    }

    const costDa = lineCostDa(line), valid = ingredientPriceUnitCompatible(line);
    return {costDa,materialCostDa:costDa,costsComplete:valid && Number.isFinite(line.prix) && line.prix > 0 && Number.isFinite(line.qty) && line.qty > 0,invalidUnit:!valid,resolvedUnitCostDa:null,hasCycle:false,subRecipeName:null,usesLiveStockCost:false};
  }
  if (!sub || visiting.has(sub.id) || visiting.size >= 20) return { costDa: 0,materialCostDa:0,costsComplete:false,invalidUnit:false, resolvedUnitCostDa: null, hasCycle: Boolean(sub), subRecipeName: sub?.nom ?? null, usesLiveStockCost: false };
  const summary = resolveFreeRecipeSummary(sub, recipesById, visiting, liveStockCosts);
  const qty = subRecipeQuantity(Number(line.qty), line.unite, sub.unitePortion);
  const ratio = (qty ?? 0) / Math.max(.0001, sub.portions);
  return { costDa: Math.round(ratio * summary.coutTotal * 100) / 100,materialCostDa:Math.round(ratio*summary.coutMatieres*100)/100,costsComplete:qty!==null && summary.costsComplete,invalidUnit:qty===null || summary.invalidUnitLineIds.length>0, resolvedUnitCostDa: summary.coutParPart, hasCycle: summary.hasCycle, subRecipeName: sub.nom, usesLiveStockCost: summary.liveStockLineIds.length > 0 };
}

export function resolveFreeRecipeSummary(
  recipe: CostRecipe,
  allRecipes?: readonly FreeRecipe[] | ReadonlyMap<string, FreeRecipe>,
  visiting: ReadonlySet<string> = new Set(),
  liveStockCosts?: LiveStockCostMap,
): FreeRecipeSummary {
  const map: ReadonlyMap<string, FreeRecipe> = !allRecipes ? new Map() : Array.isArray(allRecipes) ? new Map(allRecipes.map(r => [r.id, r])) : allRecipes as ReadonlyMap<string, FreeRecipe>;
  const path = new Set(visiting);
  if (recipe.id) path.add(recipe.id);
  let hasCycle = false;
  let subRecipeCount = 0;
  const lineCosts: Record<string, number> = {};
  const missingSubRecipeIds: string[] = [];
  const invalidUnitLineIds: string[] = [];
  const unlinkedLineIds: string[] = [];
  const liveStockLineIds: string[] = [];
  let costsComplete = recipe.ingredients.length > 0, materialsCents = 0;
  for (const line of recipe.ingredients) {
    const resolved = resolveLineCostDa(line, map, path, liveStockCosts);
    lineCosts[line.id] = resolved.costDa;
    hasCycle ||= resolved.hasCycle;
    costsComplete &&= resolved.costsComplete;
    materialsCents += Math.round(resolved.materialCostDa*100);
    if (resolved.invalidUnit) invalidUnitLineIds.push(line.id);
    if (resolved.usesLiveStockCost) liveStockLineIds.push(line.id);
    if (!line.subRecipeId && !line.stockArticleId) unlinkedLineIds.push(line.id);
    if (line.subRecipeId) {
      subRecipeCount++;
      if (!map.has(line.subRecipeId)) missingSubRecipeIds.push(line.subRecipeId);
    }
  }
  const coutIngredients = Math.round(Object.values(lineCosts).reduce((sum, cost) => sum + cost, 0) * 100) / 100;
  const fraisFixes =
    Math.round((Math.max(0, Number(recipe.emballageDa) || 0) + Math.max(0, Number(recipe.cuissonMoDa) || 0)) * 100) / 100;
  const coutTotal = Math.round((coutIngredients + fraisFixes) * 100) / 100;
  const portions = Math.max(0.0001, Number(recipe.portions) || 1);
  const coutParPart = Math.round((coutTotal / portions) * 100) / 100;
  const prixVente = Math.max(0, Number(recipe.prixVenteDa) || 0);
  const beneficeParPart = Math.round((prixVente - coutParPart) * 100) / 100;
  const margePct = prixVente > 0 ? Math.round(((prixVente - coutParPart) / prixVente) * 1000) / 10 : null;
  const conseils = [2, 2.5, 3].map((coef) => ({
    coef,
    prix: Math.round(coutParPart * coef),
    benefice: Math.round(coutParPart * coef - coutParPart),
  }));
  return {
    coutIngredients,
    fraisFixes,
    coutTotal,
    coutParPart,
    prixVente,
    beneficeParPart,
    margePct,
    conseils,
    hasCycle, subRecipeCount, lineCosts, missingSubRecipeIds,
    coutMatieres:materialsCents/100, costsComplete:costsComplete && !hasCycle, invalidUnitLineIds,
    unlinkedLineIds,
    liveStockLineIds,
  };
}

export function computeFreeRecipeSummary(
  recipe: CostRecipe,
  allRecipes?: readonly FreeRecipe[],
  liveStockCosts?: LiveStockCostMap,
): FreeRecipeSummary {
  return resolveFreeRecipeSummary(recipe, allRecipes, new Set(), liveStockCosts);
}

export function countSubRecipeUsages(id: string, recipes: readonly FreeRecipe[]): number {
  return recipes.filter(r => r.id !== id && r.ingredients.some(l => l.subRecipeId === id)).length;
}

export function wouldCreateSubRecipeCycle(parentId: string, subId: string, recipes: readonly FreeRecipe[]): boolean {
  const map = new Map(recipes.map(r => [r.id, r]));
  const seen = new Set<string>();
  const stack = [subId];
  while (stack.length) {
    const id = stack.pop()!;
    if (id === parentId) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const line of map.get(id)?.ingredients ?? []) if (line.subRecipeId) stack.push(line.subRecipeId);
  }
  return false;
}

export function defaultPriceBasisForUnit(unite: string): FreePriceBasis {
  const u = unite.trim().toLowerCase();
  if (u === "kg" || u === "g") return "par_kg";
  if (u === "l" || u === "ml" || u === "cl") return "par_L";
  return "par_unite";
}

export function starterFreeRecipes(): FreeRecipe[] {
  const now = jourLocal();
  return [
    {
      id: "free-base-creme-patissiere", nom: "Crème pâtissière vanille (Base 1 kg)", categorie: "Base / Sous-recette",
      photo: "/recettes/creme-patissiere.webp",
      portions: 1, unitePortion: "kg", emballageDa: 0, cuissonMoDa: 80, prixVenteDa: 0,
      notes: "Ébullition 2 min, filmer au contact et refroidir rapidement à +4 °C.", updatedAt: now,
      ingredients: [
        { id: "cp1", nom: "Lait entier", qty: 750, unite: "ml", prix: 120, basePrix: "par_L" },
        { id: "cp2", nom: "Jaunes d’œufs", qty: 6, unite: "pcs", prix: 22, basePrix: "par_unite" },
        { id: "cp3", nom: "Sucre", qty: 160, unite: "g", prix: 110, basePrix: "par_kg" },
        { id: "cp4", nom: "Maïzena et vanille", qty: 70, unite: "g", prix: 550, basePrix: "par_kg" },
        { id: "cp5", nom: "Beurre doux", qty: 60, unite: "g", prix: 950, basePrix: "par_kg" },
      ],
    },
    {
      id: "free-baklawa",
      nom: "Baklawa aux amandes (Plateau 40 pièces)",
      photo: "/recettes/baklawa.webp",
      portions: 40,
      unitePortion: "pièces",
      emballageDa: 250,
      cuissonMoDa: 600,
      prixVenteDa: 220,
      notes: "Cuisson 45 min à 170°C, sirop miel tiède à la sortie du four.",
      updatedAt: now,
      ingredients: [
        { id: "b1", nom: "Amandes blanchies moulues", qty: 1.2, unite: "kg", prix: 1900, basePrix: "par_kg" },
        { id: "b2", nom: "Farine pâtissière", qty: 1, unite: "kg", prix: 95, basePrix: "par_kg" },
        { id: "b3", nom: "Smen / Beurre fondu", qty: 450, unite: "g", prix: 900, basePrix: "par_kg" },
        { id: "b4", nom: "Miel pur + eau de fleur d’oranger", qty: 800, unite: "g", prix: 1100, basePrix: "par_kg" },
        { id: "b5", nom: "Sucre cristallisé", qty: 400, unite: "g", prix: 110, basePrix: "par_kg" },
      ],
    },
    {
      id: "free-millefeuille",
      nom: "Mille-feuille vanille maison",
      photo: "/recettes/mille-feuille.webp",
      portions: 24,
      unitePortion: "parts",
      emballageDa: 180,
      cuissonMoDa: 450,
      prixVenteDa: 180,
      notes: "Pâte feuilletée inversée, crème pâtissière vanille + fondant.",
      updatedAt: now,
      ingredients: [
        { id: "m1", nom: "Farine pâtissière", qty: 1, unite: "kg", prix: 95, basePrix: "par_kg" },
        { id: "m2", nom: "Beurre de tourage", qty: 750, unite: "g", prix: 950, basePrix: "par_kg" },
        { id: "m3", nom: "Crème pâtissière vanille", qty: 1.4, unite: "kg", prix: 0, basePrix: "par_kg", subRecipeId: "free-base-creme-patissiere" },
        { id: "m5", nom: "Fondant blanc et cacao", qty: 1, unite: "pcs", prix: 240, basePrix: "total" },
      ],
    },
    {
      id: "free-layercake",
      nom: "Layer Cake Anniversaire Chocolat (16 parts)",
      photo: "/recettes/layer-cake.webp",
      portions: 16,
      unitePortion: "parts",
      emballageDa: 450,
      cuissonMoDa: 1200,
      prixVenteDa: 450,
      notes: "Moule Ø22 cm haut · ganache montée chocolat noir.",
      updatedAt: now,
      ingredients: [
        { id: "l1", nom: "Chocolat noir pâtissier", qty: 700, unite: "g", prix: 1800, basePrix: "par_kg" },
        { id: "l2", nom: "Crème fraîche 35 %", qty: 1, unite: "L", prix: 780, basePrix: "par_L" },
        { id: "l3", nom: "Œufs", qty: 10, unite: "pcs", prix: 22, basePrix: "par_unite" },
        { id: "l4", nom: "Beurre + Sucre + Farine + Cacao", qty: 1, unite: "pcs", prix: 850, basePrix: "total" },
      ],
    },
  ];
}

/** Résout les bases en matières, en conservant les liens stock et leurs unités.
 * Les frais propres aux bases deviennent une ligne de coût total, jamais un lot.
 */
export function flattenFreeRecipeIngredients(recipe: FreeRecipe, recipes: readonly FreeRecipe[], visiting: ReadonlySet<string> = new Set(), factor = 1): FreeIngredientLine[] {
  if (visiting.has(recipe.id) || visiting.size > 20) throw new Error("Cycle ou profondeur excessive de sous-recettes.");
  const path = new Set(visiting); path.add(recipe.id);
  const result: FreeIngredientLine[] = [];
  for (const line of recipe.ingredients) {
    if (!line.subRecipeId) { result.push({ ...line, qty: line.qty * factor, prix: line.prix * (line.basePrix === "total" ? factor : 1) }); continue; }
    const sub = recipes.find(r => r.id === line.subRecipeId);
    if (!sub) throw new Error(`Base manquante : ${line.nom}`);
    const qty = subRecipeQuantity(line.qty, line.unite, sub.unitePortion);
    if (qty === null || sub.portions <= 0) throw new Error(`Unité incompatible pour la base ${sub.nom}`);
    const ratio = factor * qty / sub.portions;
    result.push(...flattenFreeRecipeIngredients(sub, recipes, path, ratio));
    const fixed = (sub.emballageDa + sub.cuissonMoDa) * ratio;
    if (fixed > 0) result.push({ id: `${line.id}:frais`, nom: `Frais base ${sub.nom}`, qty: 1, unite: "pcs", prix: fixed, basePrix: "total" });
    if (result.length > 2000) throw new Error("Trop de matières après résolution des bases.");
  }
  return result;
}
