export type RecipeWorkspaceTab = "catalogue" | "editeur" | "couts" | "courses" | "impact";

export const RECIPE_UNITS = ["g", "kg", "ml", "cl", "l", "piece", "pincée"] as const;

export function formatRecipeMoney(da: number): string {
  if (!Number.isFinite(da)) return "0 DA";
  return `${Math.round(da).toLocaleString("fr-FR")} DA`;
}

export function formatRecipeUnitLabel(unite: string): string {
  switch (unite) {
    case "piece":
      return "pièce(s)";
    case "pincée":
      return "pincée(s)";
    default:
      return unite;
  }
}

export function photoDe(nom: string): string | undefined {
  const norm = nom.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  if (norm.includes("croissant")) return "/appearance/croissant.webp";
  if (norm.includes("eclair")) return "/appearance/eclair.webp";
  if (norm.includes("tarte")) return "/appearance/tarte.webp";
  if (norm.includes("pain") || norm.includes("baguette")) return "/appearance/pain.webp";
  if (norm.includes("baklawa")) return "/recettes/baklawa.webp";
  if (norm.includes("makroud")) return "/recettes/makroud.webp";
  if (norm.includes("mille")) return "/recettes/mille-feuille.webp";
  return undefined;
}

export function makeEmptyRecipe() {
  return {
    id: "",
    nom: "",
    rendement: 1,
    uniteRendement: "piece",
    ingredients: [],
  };
}
