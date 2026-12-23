import { defaultRecipePhoto } from "@/lib/pastry-visuals";
import { type FreeRecipe, type FreeUnit } from "@/lib/free-recipes";
import { jourLocal } from "@/lib/workspace-data";

export const UNITS: FreeUnit[] = ["g", "kg", "ml", "cl", "L", "pcs"];

export const money = (n: number) =>
  `${new Intl.NumberFormat("fr-DZ", { maximumFractionDigits: 2 }).format(n)} DA`;

export const unitsLabel = (u: string) => (u === "pcs" ? "pièces" : u);

/** Photo affichée : choix explicite, sinon illustration déduite du nom. */
export function photoDe(recipe: FreeRecipe): string | null {
  return recipe.photo ?? defaultRecipePhoto(recipe.nom);
}

export function makeEmptyRecipe(): FreeRecipe {
  return {
    id: crypto.randomUUID(),
    nom: "",
    portions: 12,
    unitePortion: "parts",
    emballageDa: 0,
    cuissonMoDa: 0,
    prixVenteDa: 0,
    notes: "",
    updatedAt: jourLocal(),
    ingredients: [
      { id: crypto.randomUUID(), nom: "", qty: 500, unite: "g", prix: 0, basePrix: "par_kg", stockArticleId: null },
    ],
  };
}
