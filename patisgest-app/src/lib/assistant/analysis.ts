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
  if (!data) return "Analyse des marges indisponible : les coûts et recettes ne sont pas chargés. Consultez Recettes & prix.";
  if (data.versions.some(v => !v.ingredients.length)) return "Marge indisponible : une recette est incomplète. Consultez Recettes & prix.";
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
  if (!complete.length) return "Aucune marge calculable : coûts complets et prix HT non disponibles. Consultez Recettes & prix.";
  return `Marges unitaires HT (coûts FEFO des recettes, ${complete.length} calculable(s), ${incomplete} non calculable(s)) : ${complete.slice(0, 6).map(r => `${r.name} : ${dinars(r.margin, false)}/u (prix HT ${dinars(r.price, false)}, coût ${dinars(r.cost, false)})`).join(" · ")}.`;
}

export function answerPriceImpact(input: string, data: CostAnalysisData | undefined): string {
  if (!data) return "Simulation indisponible : les coûts et recettes ne sont pas chargés. Consultez Simulation.";
  const article = uniqueCatalogMatch(input, data.articles.filter(a => a.niveau === "matiere").map(a => ({ ...a, name: a.nom })));
  const amount = extractAmountDa(input);
  if (!article || amount == null) return "Indiquez une matière première unique et un prix unitaire explicite en DA.";
  const lotsByArticle = indexLots(data);
  const candidates = sortFefo((lotsByArticle.get(article.id) ?? []).filter(l => isFefoLotEligible(l, data.today) && l.pu > 0));
  const old = candidates[0]?.pu;
  if (old == null) return `Prix actuel FEFO de ${article.nom} indisponible : simulation impossible sans prix de référence.`;
  const report = computeIngredientImpact({ article, ancienPu: old, sourceAncien: "Lot FEFO", nouveauPu: amount, sourceNouveau: "Simulation", versions: data.versions, articles: data.articles, lotsByArticle, conversions: data.conversions, asOf: data.today });
  if (report.conversionsManquantes.length) return "Simulation incomplète : conversions d’unités manquantes. Consultez Simulation.";
  const rows = report.recettes.filter(r => r.produitId);
  if (!rows.length) return `Aucune recette active liée à ${article.nom}. Aucun prix n’a été modifié.`;
  return `Simulation ${article.nom} : ${dinars(old, false)} → ${dinars(amount, false)} par ${article.unite}, sans modification. Variation matière par unité : ${rows.slice(0, 6).map(r => `${r.familleNom} ${r.deltaParPart >= 0 ? "+" : ""}${dinars(r.deltaParPart, false)}`).join(" · ")}.`;
}
