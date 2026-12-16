import { computeConnectedRecipeUnitCosts } from "../connected-recipe-costs";
import { computeIngredientImpact, type ImpactArticle, type ImpactRecipeVersion, type UnitConversion } from "../ingredient-impact";
import { isFefoLotEligible, sortFefo, type FefoLot } from "../fefo-cost";
import { dinars } from "../workspace-data";
import { extractAmountDa } from "./nlu-deterministic";
import { uniqueCatalogMatch } from "./catalog-match";

/** Entrées de coût complètes ou absentes ; valeurs fournies par l'adaptateur autorisé. */
export interface CostAnalysisData {
  today: string;
  articles: (ImpactArticle & { niveau: string })[];
  versions: ImpactRecipeVersion[];
  lots: { articleId: string; lot: FefoLot }[];
  conversions: UnitConversion[];
  hourlyRate: number | null;
  chargesPct: number;
}
function indexLots(data: CostAnalysisData): Map<string, FefoLot[]> {
  const lots = new Map<string, FefoLot[]>();
  for (const { articleId, lot } of data.lots) lots.set(articleId, [...(lots.get(articleId) ?? []), lot]);
  return lots;
}

export function answerMarginAnalysis(data: CostAnalysisData | undefined): string {
  if (!data) return "Je ne peux pas encore parler de vos gains : les recettes et les coûts ne sont pas chargés. Ouvrez Recettes & prix.";
  if (data.versions.some(v => !v.ingredients.length)) return "Gain indisponible : une recette est incomplète (il manque un ingrédient ou une quantité). Ouvrez Recettes & prix.";
  const costs = computeConnectedRecipeUnitCosts({
    today: data.today, articles: data.articles,
    families: data.versions.map(v => ({ id: v.familleId, produit_id: v.produitId })),
    versions: data.versions.map(v => ({ id: v.id, famille_id: v.familleId, version: v.version, active: v.active, rendement_qte: v.rendementQte, cuisson_perte_pct: v.cuissonPct, mo_min: v.moMin, energie: v.energie, emballage: v.emballage, frais_generaux: v.fraisGeneraux, ingredients: v.ingredients })),
    lotsByArticle: indexLots(data), hourlyRate: data.hourlyRate, chargesPct: data.chargesPct,
    conversions: data.conversions.map(c => ({ from: c.uniteFrom, to: c.uniteTo, factor: c.facteur })),
  });
  const latest = new Map<string, ImpactRecipeVersion>();
  for (const v of data.versions) if (v.active && (!latest.has(v.familleId) || (latest.get(v.familleId)?.version ?? -1) < v.version)) latest.set(v.familleId, v);
  const rows = [...latest.values()].filter(v => v.produitId && data.articles.some(a => a.id === v.produitId && a.niveau === "produit"));
  const complete = rows.flatMap(v => {
    const cost = costs[v.produitId ?? ""];
    if (cost == null || !Number.isFinite(v.pvHt) || v.pvHt <= 0) return [];
    const margin = Math.round((v.pvHt - cost) * 100) / 100;
    return [{ name: v.produitNom ?? v.familleNom, cost, price: v.pvHt, margin }];
  }).sort((a, b) => a.margin - b.margin);
  const incomplete = rows.length - complete.length;
  if (!complete.length) return "Aucun gain calculable : il manque le coût complet ou le prix de vente. Ouvrez Recettes & prix.";
  return `Gain par pièce, prix hors taxe (${complete.length} recette(s) calculable(s), ${incomplete} à compléter) : ${complete.slice(0, 6).map(r => `${r.name} : ${dinars(r.margin, false)} par pièce (vente ${dinars(r.price, false)}, coût ${dinars(r.cost, false)})`).join(" · ")}.`;
}

export function answerPriceImpact(input: string, data: CostAnalysisData | undefined): string {
  if (!data) return "Je ne peux pas simuler : les recettes et les coûts ne sont pas chargés. Ouvrez Prix & Bénéfices.";
  const article = uniqueCatalogMatch(input, data.articles.filter(a => a.niveau === "matiere").map(a => ({ ...a, name: a.nom })));
  const amount = extractAmountDa(input);
  if (!article || amount == null) return "Dites-moi un ingrédient unique et son nouveau prix au kilo, au litre ou à la pièce, en DA.";
  const lotsByArticle = indexLots(data);
  const candidates = sortFefo((lotsByArticle.get(article.id) ?? []).filter(l => isFefoLotEligible(l, data.today) && l.pu > 0));
  const old = candidates[0]?.pu;
  if (old == null) return `Le prix actuel de ${article.nom} est indisponible : sans prix de départ, je ne peux pas simuler.`;
  const report = computeIngredientImpact({ article, ancienPu: old, sourceAncien: "Lot le plus ancien", nouveauPu: amount, sourceNouveau: "Simulation", versions: data.versions, articles: data.articles, lotsByArticle, conversions: data.conversions, asOf: data.today });
  if (report.conversionsManquantes.length) return "Simulation incomplète : il manque une correspondance d’unités (kilo ↔ gramme par exemple). Ouvrez Prix & Bénéfices.";
  const rows = report.recettes.filter(r => r.produitId);
  if (!rows.length) return `Aucune recette en cours n’utilise ${article.nom}. Rien n’a été modifié.`;
  return `Si ${article.nom} passe de ${dinars(old, false)} à ${dinars(amount, false)} le ${article.unite}, sans rien changer : le coût bougerait de ${rows.slice(0, 6).map(r => `${r.familleNom} ${r.deltaParPart >= 0 ? "+" : ""}${dinars(r.deltaParPart, false)}`).join(" · ")} par part.`;
}
