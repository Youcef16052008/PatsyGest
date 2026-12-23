import { creditBalanceDa, type CreditEntry } from "../credits";
import { estLotEligible, quantite } from "../workspace-data";
import type { AssistantShortageItem, AssistantSnapshot, ParsedCommand } from "./types";

export interface AssistantHandlerContext { parsed: ParsedCommand; snapshot: AssistantSnapshot; isAr: boolean; src: string; periodLabel: string; baseId: string; }
export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
export const makeId = () => crypto.randomUUID();
export function safeWhatsappUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try { const url = new URL(value); return url.protocol === "https:" && (url.hostname === "wa.me" || url.hostname === "api.whatsapp.com") ? url.toString() : null; } catch { return null; }
}
export function getOpenCreditsSummary(snapshot: Pick<AssistantSnapshot, "credits" | "today">) {
  const open = snapshot.credits.filter(c => c.statut === "ouvert" && creditBalanceDa(c) > 0).sort((a, b) => creditBalanceDa(b) - creditBalanceDa(a));
  return { open, overdue: open.filter(c => c.dateEcheance && c.dateEcheance < snapshot.today), total: round2(open.reduce((n, c) => n + creditBalanceDa(c), 0)) };
}
export function buildRecipeShortages(snapshot: AssistantSnapshot, recipeId: string | null, _productId: string | null, qty: number): { shortages: AssistantShortageItem[]; estimatedCostDa: number | null; ingredientsSummary: string } {
  const recipe = snapshot.recipes.find(r => r.id === recipeId);
  if (!recipe) return { shortages: [], estimatedCostDa: null, ingredientsSummary: "Recette non renseignée" };
  const labo = new Set(snapshot.sites.filter(s => s.type === "laboratoire").map(s => s.id));
  const shortages: AssistantShortageItem[] = [];
  let estimated: number | null = 0;
  const needs: string[] = [];
  for (const ingredient of recipe.ingredients) {
    const required = round2(qty * ingredient.qtyPerBatch / (recipe.baseYield || 1) / (1 - Math.min(99, Math.max(0, ingredient.paragePct)) / 100));
    const available = round2(snapshot.lots.filter(l => l.articleId === ingredient.articleId && (!labo.size || labo.has(l.siteId)) && estLotEligible(l, snapshot.today)).reduce((n, l) => n + l.qte, 0));
    const cost = snapshot.unitCostsByArticleId[ingredient.articleId];
    if (cost == null) estimated = null; else if (estimated !== null) estimated = round2(estimated + cost * required);
    if (available < required) shortages.push({ articleId: ingredient.articleId, nom: ingredient.nom, required, available, missing: round2(required - available), unite: ingredient.unite });
    needs.push(`${ingredient.nom} ${quantite(required, ingredient.unite)}`);
  }
  return { shortages, estimatedCostDa: estimated, ingredientsSummary: needs.join(" · ") || "Aucun ingrédient renseigné" };
}
