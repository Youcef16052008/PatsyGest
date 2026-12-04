import { logIgnoredError } from "./safe-error.ts";
import {
  computeFreeRecipeSummary,
  defaultPriceBasisForUnit,
  lineCostDa,
  flattenFreeRecipeIngredients, subRecipeQuantity,
  type FreeIngredientLine,
  type FreeRecipe,
  type FreeUnit,
} from "./free-recipes.ts";
import { recipeCost, type Article, type Recipe, type State } from "./patisgest-store.ts";
import { jourLocal, type StockArticle } from "./workspace-data.ts";

/**
 * Règles métier de liaison entre Recettes, Production, Caisse, Commandes et Stock :
 *
 * 1. Produits fabriqués maison (`origine: 'recette'`) :
 *    - Créés et gérés dans « Mes recettes & mes prix ».
 *    - Reliés automatiquement à Production du jour, Caisse rapide, Commandes & Gâteaux et Dashboard.
 *    - S'il n'y a AUCUNE recette dans la boutique, rien n'est à produire et aucun produit maison
 *      n'apparaît à la caisse ou dans les commandes.
 *
 * 2. Produits achetés prêts à revendre (`origine: 'revente'`, ex : Baklawa en boîte de 20 kg) :
 *    - Gérés directement dans « Mes stocks » (hors création/recette).
 *    - Ne passent PAS par Production du jour (puisqu'ils ne sont pas fabriqués par le labo).
 *    - Disponibles directement en Caisse dès qu'un lot avec prix de vente est en stock Boutique.
 */

export function isResaleArticle(
  article: Pick<StockArticle, "niveau" | "id"> & { origine?: "recette" | "revente" },
  recipeProductIds: ReadonlySet<string>,
): boolean {
  if (article.niveau !== "produit") return false;
  if (article.origine === "revente") return true;
  if (article.origine === "recette") return false;
  // Rétrocompatibilité : un produit explicitement non lié à une recette existante
  // n'est traité comme revente que si marqué ou non fabriqué.
  return article.origine !== "recette" && !recipeProductIds.has(article.id);
}

/**
 * Un produit apparaît dans « Production du jour » UNIQUEMENT s'il est issu d'une recette active.
 * Si le shop n'a aucune recette (recipeProductIds.size === 0), la production est vide.
 */
export function isProducibleInLab(
  article: Pick<StockArticle, "id" | "niveau"> & { origine?: "recette" | "revente" },
  recipeProductIds: ReadonlySet<string>,
): boolean {
  if (article.niveau !== "produit") return false;
  if (article.origine === "revente") return false;
  return recipeProductIds.has(article.id);
}

/**
 * Un produit apparaît en Caisse rapide UNIQUEMENT si :
 * - il a du stock éligible disponible en boutique (`boutiqueStockQty > 0`), ET
 * - il est SOIT relié à une recette active (fait maison), SOIT un article d'achat-revente (`origine === 'revente'`).
 * Si le shop n'a aucune recette ET aucun produit d'achat-revente en stock -> caisse vide.
 */
export function isSellableInCashier(
  article: Pick<StockArticle, "id" | "niveau"> & { origine?: "recette" | "revente" },
  recipeProductIds: ReadonlySet<string>,
  boutiqueStockQty: number,
): boolean {
  if (article.niveau !== "produit") return false;
  if (boutiqueStockQty <= 0) return false;
  if (article.origine === "revente") return true;
  return recipeProductIds.has(article.id);
}

/**
 * Dans « Mes stocks » (vue Propriétaire / Labo) :
 * - On affiche les matières premières, les sous-recettes, ET les produits achetés prêts à revendre (hors recette).
 * - Les gâteaux faits maison (liés à une recette) sont gérés dans Recettes & Production du jour.
 */
export function isManagedInStockInventory(
  article: Pick<StockArticle, "id" | "niveau"> & { origine?: "recette" | "revente" },
  recipeProductIds: ReadonlySet<string>,
  sellerMode: boolean,
): boolean {
  if (sellerMode) {
    return article.niveau === "produit";
  }
  if (article.niveau !== "produit") return true;
  return isResaleArticle(article, recipeProductIds);
}

function normalizeUnit(u: string): FreeUnit {
  const clean = u.trim();
  if (clean === "g" || clean === "kg" || clean === "ml" || clean === "cl" || clean === "L" || clean === "pcs") {
    return clean;
  }
  if (clean.toLowerCase() === "l") return "L";
  return "pcs";
}

function slugCode(name: string, fallbackId: string): string {
  const letters = name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[^a-zA-Z0-9]+/g, "")
    .toUpperCase()
    .slice(0, 4);
  const suffix = fallbackId.replace(/[^a-zA-Z0-9]/g, "").toUpperCase().slice(-3) || "001";
  return `PF-${letters || "REC"}-${suffix}`;
}

/**
 * Convertit les recettes existantes de l'état `State` (démo locale) en `FreeRecipe[]`
 * pour que « Mes recettes & mes prix » soit immédiatement synchronisé avec Production,
 * Caisse, Commandes et Dashboard dès l'ouverture.
 */
export function freeRecipesFromState(state: State): FreeRecipe[] {
  const artById = new Map(state.articles.map((a) => [a.id, a]));
  const today = jourLocal();
  const result: FreeRecipe[] = [];

  for (const r of state.recipes) {
    const product = artById.get(r.productId);
    if (!product || product.niveau !== "produit") continue;
    const v = r.versions.at(-1);
    if (!v) continue;

    let costLines: ReturnType<typeof recipeCost>["lines"] = [];
    try {
      costLines = recipeCost(state, r.id, v.version, today).lines;
    } catch {
      costLines = [];
    }

    const ingredients: FreeIngredientLine[] = v.ingredients.map((ing, idx) => {
      const ingArt = artById.get(ing.articleId);
      const costLine = costLines.find((cl) => cl.articleId === ing.articleId);
      const unit = normalizeUnit(ing.unite ?? ingArt?.unite ?? "kg");
      const basePrix = defaultPriceBasisForUnit(ingArt?.unite ?? unit);
      // Prix dans la base de l'article de stock (ex: DA/kg)
      const stockLot = state.lots
        .filter((l) => l.articleId === ing.articleId && l.pu > 0)
        .at(-1);
      const prix = stockLot?.pu ?? (costLine ? Math.round(costLine.unitPrice * 100) / 100 : 0);
      return {
        id: `${r.id}-ing-${idx}`,
        nom: ingArt?.nom ?? ing.articleId,
        qty: ing.qty,
        unite: unit,
        prix,
        basePrix,
        stockArticleId: ing.articleId,
      };
    });

    const labourDa =
      (v.labourMinutes / 60) * v.hourlyRate * (1 + v.chargesPercent / 100);
    const ttcPrice = Math.round(product.prix * (1 + (product.tva ?? 0) / 100) * 100) / 100;

    result.push({
      id: r.id,
      nom: r.name,
      portions: Math.max(.0001, v.baseYield),
      unitePortion: product.unite === "pcs" ? "pièces" : product.unite,
      emballageDa: Math.round(v.packaging * 100) / 100,
      cuissonMoDa: Math.round((labourDa + v.energy + v.overhead) * 100) / 100,
      prixVenteDa: ttcPrice,
      notes: "",
      photo: product.photo ?? null,
      ingredients,
      linkedArticleId: product.id,
      linkedRecipeId: r.id,
      updatedAt: today,
    });
  }

  return result;
}

/**
 * Synchronise une recette créée ou modifiée dans « Mes recettes & mes prix » vers le
 * catalogue global (`articles` + `recipes`) afin qu'elle apparaisse aussitôt dans
 * Production du jour, Caisse rapide, Commandes & Gâteaux et le Tableau de bord.
 */
export function syncFreeRecipeToState(
  state: State,
  freeRecipe: FreeRecipe,
  opts: { defaultTva?: number; allRecipes?: readonly FreeRecipe[] } = {},
): { state: State; linkedArticleId: string; linkedRecipeId: string } {
  const existingRecipe =
    state.recipes.find(
      (r) =>
        r.id === freeRecipe.linkedRecipeId ||
        r.id === freeRecipe.id ||
        (freeRecipe.linkedArticleId && r.productId === freeRecipe.linkedArticleId),
    ) ?? null;

  const existingArticle =
    (existingRecipe ? state.articles.find((a) => a.id === existingRecipe.productId) : null) ??
    (freeRecipe.linkedArticleId ? state.articles.find((a) => a.id === freeRecipe.linkedArticleId) : null) ??
    state.articles.find(
      (a) => a.niveau === "produit" && a.origine !== "revente" && a.nom.trim().toLowerCase() === freeRecipe.nom.trim().toLowerCase(),
    ) ??
    null;

  if (existingArticle?.origine === "revente") throw new Error("Un achat-revente ne peut pas être converti en recette maison.");

  const tva = existingArticle ? existingArticle.tva : (opts.defaultTva ?? 0);
  const prixTtc = Math.max(0, Number(freeRecipe.prixVenteDa) || 0);
  const prixHt = tva > 0 ? Math.round((prixTtc / (1 + tva / 100)) * 100) / 100 : prixTtc;
  const articleId = existingArticle?.id ?? `prod-${freeRecipe.id}`;
  const recipeId = existingRecipe?.id ?? freeRecipe.id;
  const unite = ["g","kg","ml","cl","L"].includes(freeRecipe.unitePortion) ? freeRecipe.unitePortion : "pcs";

  const updatedArticle: Article = existingArticle
    ? {
        ...existingArticle,
        nom: freeRecipe.nom.trim(),
        prix: prixHt,
        tva,
        unite,
        origine: "recette",
        ...(freeRecipe.photo !== undefined ? { photo: freeRecipe.photo } : {}),
      }
    : {
        id: articleId,
        code: slugCode(freeRecipe.nom, articleId),
        nom: freeRecipe.nom.trim(),
        niveau: "produit",
        unite,
        seuil: 6,
        alerteJours: 2,
        prix: prixHt,
        tva,
        origine: "recette",
        ...(freeRecipe.photo ? { photo: freeRecipe.photo } : {}),
      };

  // Construire les ingrédients liés au stock si disponibles, sinon conserver le coût exact via overhead/matière générique
  const nextArticles = existingArticle
    ? state.articles.map((a) => (a.id === articleId ? updatedArticle : a))
    : [...state.articles, updatedArticle];
  const nextLots = [...state.lots];

  const mappedIngredients: { articleId: string; qty: number; parage: number; unite?: string }[] = [];
  let unlinkedIngredientsCostDa = 0;

  for (const line of flattenFreeRecipeIngredients(freeRecipe, opts.allRecipes ?? [freeRecipe])) {
    const matchedStock =
      (line.stockArticleId
        ? nextArticles.find(
            (a) => a.id === line.stockArticleId && (a.niveau === "matiere" || a.niveau === "sous_recette"),
          )
        : null) ??
      nextArticles.find(
        (a) =>
          (a.niveau === "matiere" || a.niveau === "sous_recette") &&
          a.nom.trim().toLowerCase() === line.nom.trim().toLowerCase(),
      );

    if (matchedStock && matchedStock.id !== articleId && line.qty > 0) {
      const converted = subRecipeQuantity(line.qty, line.unite, matchedStock.unite);
      if (converted === null) throw new Error(`Conversion stock incompatible : ${line.nom}`);
      const previous = mappedIngredients.find(l => l.articleId === matchedStock.id);
      if (previous) previous.qty += converted;
      else mappedIngredients.push({ articleId: matchedStock.id, qty: converted, parage: 0, unite: matchedStock.unite });
    } else {
      unlinkedIngredientsCostDa += lineCostDa(line);
    }
  }

  // Les coûts saisis sans lien stock restent des charges : aucun lot fictif.

  const nextVersionNumber = existingRecipe
    ? Math.max(...existingRecipe.versions.map((v) => v.version)) + 1
    : 1;

  const newVersion = {
    version: nextVersionNumber,
    baseYield: Math.max(.0001, Number(freeRecipe.portions) || 1),
    lossPercent: 0,
    labourMinutes: 0,
    hourlyRate: 0,
    chargesPercent: 0,
    packaging: Math.max(0, Number(freeRecipe.emballageDa) || 0),
    energy: Math.max(0, Number(freeRecipe.cuissonMoDa) || 0),
    overhead: Math.round(unlinkedIngredientsCostDa * 100) / 100,
    ingredients: mappedIngredients,
  };

  const updatedRecipe: Recipe = existingRecipe
    ? {
        ...existingRecipe,
        name: freeRecipe.nom.trim(),
        productId: articleId,
        versions: [...existingRecipe.versions, newVersion],
      }
    : {
        id: recipeId,
        name: freeRecipe.nom.trim(),
        productId: articleId,
        versions: [newVersion],
      };

  const nextRecipes = existingRecipe
    ? state.recipes.map((r) => (r.id === existingRecipe.id ? updatedRecipe : r))
    : [...state.recipes, updatedRecipe];

  return {
    state: {
      ...state,
      articles: nextArticles,
      lots: nextLots,
      recipes: nextRecipes,
    },
    linkedArticleId: articleId,
    linkedRecipeId: recipeId,
  };
}

/**
 * Supprime la recette liée du store : le produit maison n'est plus proposé
 * dans Production, Commandes & Gâteaux, ni en Caisse.
 */
export function removeFreeRecipeFromState(state: State, freeRecipe: Pick<FreeRecipe, "id" | "linkedRecipeId" | "linkedArticleId">): State {
  const targetRecipe = state.recipes.find(
    (r) =>
      r.id === freeRecipe.linkedRecipeId ||
      r.id === freeRecipe.id ||
      (freeRecipe.linkedArticleId && r.productId === freeRecipe.linkedArticleId),
  );
  const nextRecipes = targetRecipe
    ? state.recipes.filter((r) => r.id !== targetRecipe.id)
    : state.recipes;

  return {
    ...state,
    recipes: nextRecipes,
  };
}

/**
 * Calcule les coûts unitaires de tous les produits (recettes maison ET achat-revente via coût de lot)
 * pour alimenter le Tableau de bord et le Moteur de Conseils Pro.
 */
export function buildUnitCostMapFromState(
  state: State,
  freeRecipes: readonly FreeRecipe[] = [],
  asOf = jourLocal(),
  costScope: "full" | "materials" = "full",
): Record<string, number | null> {
  const map: Record<string, number | null> = {};

  // 1. Coût calculé depuis les recettes du store
  for (const r of state.recipes) {
    try {
      const c = recipeCost(state, r.id, undefined, asOf);
      if (c.missingPrices.length === 0 && Number.isFinite(c.perUnit) && c.perUnit > 0) {
        map[r.productId] = Math.round((costScope === "materials" ? c.materials/c.yieldNet : c.perUnit) * 100) / 100;
      }
    } catch (ignoredErr) {
      /* ignore incomplete recipe */
      logIgnoredError("recipe-linkage", ignoredErr);
    }
  }

  // 2. Coût depuis les recettes libres (prioritaire si lié et complet)
  for (const fr of freeRecipes) {
    const summary = computeFreeRecipeSummary(fr, freeRecipes);
    if (!summary.costsComplete && fr.linkedArticleId) map[fr.linkedArticleId] = null;
    if (summary.costsComplete && summary.coutParPart > 0) {
      const targetArticleId =
        fr.linkedArticleId ??
        state.recipes.find((r) => r.id === fr.id || r.id === fr.linkedRecipeId)?.productId ??
        state.articles.find(
          (a) => a.niveau === "produit" && a.nom.trim().toLowerCase() === fr.nom.trim().toLowerCase(),
        )?.id;
      if (targetArticleId) {
        map[targetArticleId] = costScope === "materials" ? Math.round(summary.coutMatieres/fr.portions*100)/100 : summary.coutParPart;
      }
    }
  }

  // 3. Coût d'achat pour les produits d'achat-revente (ex : Baklawa boîte 20 kg) à partir du dernier lot reçu
  for (const art of state.articles) {
    if (art.niveau !== "produit") continue;
    if (map[art.id] != null) continue;
    if (art.origine !== "revente") { map[art.id] = null; continue; }
    const lotWithCost = state.lots
      .filter((l) => l.articleId === art.id && l.pu > 0)
      .sort((a, b) => b.date.localeCompare(a.date))[0];
    if (lotWithCost) {
      map[art.id] = Math.round(lotWithCost.pu * 100) / 100;
    } else {
      map[art.id] = null;
    }
  }

  return map;
}

/** Migration d'un ancien navigateur : la liste Mes recettes est la source de vérité.
 * Une liste vide explicite ne doit jamais ressusciter les anciennes recettes de démo.
 */
export function reconcileFreeRecipeSnapshot(state: State, recipes: readonly FreeRecipe[]): {state: State; recipes: FreeRecipe[]} {
  let next = state;
  const activeIds = new Set<string>();
  const linked = recipes.map(fr => {
    const existing = next.recipes.find(r => r.id === fr.linkedRecipeId || r.id === fr.id ||
      (fr.linkedArticleId != null && r.productId === fr.linkedArticleId) ||
      (r.name.trim().toLocaleLowerCase("fr") === fr.nom.trim().toLocaleLowerCase("fr") && next.articles.some(a=>a.id===r.productId && a.niveau==="produit" && a.origine!=="revente")));
    if (existing) {
      activeIds.add(existing.id);
      return {...fr, linkedRecipeId:existing.id, linkedArticleId:existing.productId};
    }
    const synced = syncFreeRecipeToState(next,fr,{allRecipes:recipes});
    next=synced.state; activeIds.add(synced.linkedRecipeId);
    return {...fr, linkedRecipeId:synced.linkedRecipeId, linkedArticleId:synced.linkedArticleId};
  });
  const oldHomemadeIds = new Set(next.recipes.map(r=>r.productId));
  next={...next,
    articles:next.articles.map(a=>a.niveau==='produit' && oldHomemadeIds.has(a.id) && a.origine!=='revente'?{...a,origine:'recette' as const}:a),
    recipes:next.recipes.filter(r=>activeIds.has(r.id) || next.articles.some(a=>a.id===r.productId && a.niveau!=='produit')),
  };
  return {state:next, recipes:linked};
}
