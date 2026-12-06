import { creditBalanceDa, sumOpenCreditsDa, type CreditEntry } from "../credits";
import { computeCashReconciliation, type ClosingRecord, type SaleRecord } from "../reconciliation";
import { estLotEligible, plusJours, type StockArticle, type StockLot, type WorkspaceSite } from "../workspace-data";

/** Données déjà chargées et autorisées par l'adaptateur ; jamais de valeurs de démonstration implicites. */
export interface CockpitSnapshot {
  today: string;
  sites: WorkspaceSite[];
  articles: StockArticle[];
  lots: StockLot[];
  sales: SaleRecord[];
  closings: ClosingRecord[];
  credits: CreditEntry[];
}
export interface CockpitSummary {
  todayRevenueDa: number;
  openCreditsDa: number;
  cashVarianceDa: number | null;
  alerts: { articleId: string; name: string; text: string }[];
  debtors: { id: string; name: string; balanceDa: number }[];
  suggestedProduction: { articleId: string; name: string; quantity: number; unit: string }[];
}

/** Synthèse pure : l'écart porte sur toutes les boutiques de la dernière date. */
export function buildCockpitSummary(snapshot: CockpitSnapshot): CockpitSummary {
  const todayRevenueDa = snapshot.sales.filter(s => s.date.slice(0, 10) === snapshot.today)
    .reduce((sum, sale) => sum + Number(sale.totalTTC ?? 0), 0);
  const cash = computeCashReconciliation(snapshot.closings, snapshot.sales);
  const latestDate = cash.reduce((date, row) => row.date > date ? row.date : date, "");
  const latest = cash.filter(row => row.date === latestDate);
  const cashVarianceDa = latest.length ? Math.round(latest.reduce((sum, row) => sum + row.ecartEspeces, 0) * 100) / 100 : null;
  const lotsByArticle = new Map<string, StockLot[]>();
  for (const lot of snapshot.lots) {
    const rows = lotsByArticle.get(lot.articleId) ?? [];
    rows.push(lot);
    lotsByArticle.set(lot.articleId, rows);
  }
  const alerts: CockpitSummary["alerts"] = [];
  for (const article of snapshot.articles) {
    const lots = lotsByArticle.get(article.id) ?? [];
    const valid = lots.filter(l => estLotEligible(l, snapshot.today));
    const qty = valid.reduce((sum, l) => sum + l.qte, 0);
    const expired = lots.some(l => !l.bloque && l.qte > 0 && l.dlc && l.dlc < snapshot.today);
    const soon = valid.some(l => l.dlc && l.dlc <= plusJours(snapshot.today, 2));
    if (expired) alerts.push({ articleId: article.id, name: article.nom, text: "DLC dépassée" });
    if (soon) alerts.push({ articleId: article.id, name: article.nom, text: "DLC proche (48 h)" });
    if (qty <= 0) alerts.push({ articleId: article.id, name: article.nom, text: "Rupture" });
    else if (article.seuil > 0 && qty <= article.seuil) alerts.push({ articleId: article.id, name: article.nom, text: "Stock bas" });
  }
  const sold = new Map<string, number>();
  for (const sale of snapshot.sales) {
    if (sale.date.slice(0, 10) !== plusJours(snapshot.today, -7)) continue;
    for (const line of sale.lignes) sold.set(line.articleId, (sold.get(line.articleId) ?? 0) + line.qty);
  }
  const suggestedProduction = snapshot.articles.filter(a => a.niveau === "produit" && a.origine !== "revente" && (sold.get(a.id) ?? 0) > 0)
    .map(a => ({ articleId: a.id, name: a.nom, quantity: sold.get(a.id) ?? 0, unit: a.unite }))
    .sort((a, b) => b.quantity - a.quantity).slice(0, 4);
  const debtors = snapshot.credits.filter(c => creditBalanceDa(c) > 0)
    .map(c => ({ id: c.id, name: c.nomDebiteur, balanceDa: creditBalanceDa(c) }))
    .sort((a, b) => b.balanceDa - a.balanceDa).slice(0, 4);
  return { todayRevenueDa, openCreditsDa: sumOpenCreditsDa(snapshot.credits), cashVarianceDa, alerts, debtors, suggestedProduction };
}
