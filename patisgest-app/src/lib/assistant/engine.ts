import { creditBalanceDa, sumOpenCreditsDa, type CreditEntry } from "../credits";
import { whatsappUrl, normalizeAlgerianPhone } from "../whatsapp";
import { computeCashReconciliation, type ClosingRecord, type SaleRecord } from "../reconciliation";
import { estLotEligible, plusJours, type StockArticle, type StockLot, type WorkspaceSite } from "../workspace-data";

import type { CostAnalysisData } from "./analysis";

/** Données déjà chargées et autorisées par l'adaptateur ; jamais de valeurs de démonstration implicites. */
export interface CockpitSnapshot {
  today: string;
  analysis?: CostAnalysisData;
  sites: WorkspaceSite[];
  articles: StockArticle[];
  lots: StockLot[];
  sales: SaleRecord[];
  closings: ClosingRecord[];
  credits: CreditEntry[];
  shopName?: string;
  cakes?: { id: string; numero: string; client: string; telephone: string; date: string; parts: number; balanceDa: number; status: string }[];
}
export interface CockpitSummary {
  analysis?: CostAnalysisData;
  todayRevenueDa: number;
  yesterdayRevenueDa: number;
  weekRevenueDa: number;
  monthRevenueDa: number;
  stock: { id: string; name: string; code: string; unit: string; quantity: number }[];
  allDebtors: { id: string; name: string; balanceDa: number; whatsappHref?: string }[];
  openCreditsDa: number;
  cashVarianceDa: number | null;
  alerts: { articleId: string; name: string; text: string }[];
  debtors: { id: string; name: string; balanceDa: number; whatsappHref?: string }[];
  cakes: { id: string; name: string; date: string; balanceDa: number; whatsappHref?: string }[];
  supplierItems: { name: string; label: string }[];
  supplierWhatsappHref: string | null;
  suggestedProduction: { articleId: string; name: string; quantity: number; unit: string }[];
}

/** Synthèse pure : l'écart porte sur toutes les boutiques de la dernière date. */
export function buildCockpitSummary(snapshot: CockpitSnapshot): CockpitSummary {
  const todayRevenueDa = snapshot.sales.filter(s => s.date.slice(0, 10) === snapshot.today)
    .reduce((sum, sale) => sum + Number(sale.totalTTC ?? 0), 0);
  const yesterdayRevenueDa = snapshot.sales.filter(s => s.date.slice(0, 10) === plusJours(snapshot.today, -1))
    .reduce((sum, sale) => sum + Number(sale.totalTTC ?? 0), 0);
  const revenueSince = (days: number) => snapshot.sales.filter(s => s.date.slice(0, 10) >= plusJours(snapshot.today, 1 - days) && s.date.slice(0, 10) <= snapshot.today).reduce((sum, sale) => sum + Number(sale.totalTTC ?? 0), 0);
  const weekRevenueDa = revenueSince(7), monthRevenueDa = revenueSince(30);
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
  const stock: CockpitSummary["stock"] = [];
  const alerts: CockpitSummary["alerts"] = [];
  for (const article of snapshot.articles) {
    const lots = lotsByArticle.get(article.id) ?? [];
    const valid = lots.filter(l => estLotEligible(l, snapshot.today));
    const qty = valid.reduce((sum, l) => sum + l.qte, 0);
    stock.push({ id: article.id, name: article.nom, code: article.code, unit: article.unite, quantity: Math.round(qty * 10000) / 10000 });
    const expired = lots.some(l => !l.bloque && l.qte > 0 && l.dlc && l.dlc < snapshot.today);
    const soon = valid.some(l => l.dlc && l.dlc <= plusJours(snapshot.today, 2));
    if (expired) alerts.push({ articleId: article.id, name: article.nom, text: "Date limite dépassée" });
    if (soon) alerts.push({ articleId: article.id, name: article.nom, text: "Date limite proche (48 h)" });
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
  const allDebtors = snapshot.credits.filter(c => creditBalanceDa(c) > 0)
    .map(c => ({ id: c.id, name: c.nomDebiteur, balanceDa: creditBalanceDa(c), whatsappHref: normalizeAlgerianPhone(c.telephone) ? whatsappUrl(c.telephone, `Salam ${c.nomDebiteur}, rappel de ${snapshot.shopName ?? "notre boutique"} : solde de ${creditBalanceDa(c)} DA. Merci !`) : undefined }))
    .sort((a, b) => b.balanceDa - a.balanceDa);
  const debtors = allDebtors.slice(0, 4);
  const cakes = (snapshot.cakes ?? []).filter(c => !["livre", "annule"].includes(c.status) && c.date >= snapshot.today && c.date <= plusJours(snapshot.today, 1))
    .sort((a, b) => a.date.localeCompare(b.date)).slice(0, 4)
    .map(c => ({ id: c.id, name: `${c.client} · ${c.numero}`, date: c.date, balanceDa: c.balanceDa,
      whatsappHref: normalizeAlgerianPhone(c.telephone) ? whatsappUrl(c.telephone, `Bonjour ${c.client}, votre commande ${c.numero} (${c.parts} parts) est prévue le ${c.date}. Reste à régler : ${c.balanceDa} DA.`) : undefined }));
  // Proposition fondée sur le seuil configuré, avec colisages indiqués comme hypothèses.
  const supplierItems = snapshot.articles.filter(a => a.niveau === "matiere" && a.seuil > 0).flatMap(a => {
    const qty = (lotsByArticle.get(a.id) ?? []).filter(l => estLotEligible(l, snapshot.today)).reduce((n, l) => n + l.qte, 0);
    if (qty > a.seuil) return [];
    const missing = Math.max(0, a.seuil - qty);
    if (!missing) return [];
    const name = a.nom.toLowerCase().replace(/œ/g, "oe");
    let label = `${Math.round(missing * 100) / 100} ${a.unite}`;
    if (a.unite.toLowerCase() === "kg" && /farine|sucre|semoule/.test(name)) { const size = name.includes("semoule") ? 50 : 25; label = `${Math.ceil(missing / size)} sac(s) de ${size} kg (à vérifier)`; }
    else if (["pcs", "u"].includes(a.unite.toLowerCase()) && name.includes("oeuf")) label = `${Math.ceil(missing / 30)} plateau(x) de 30 (à vérifier)`;
    else if (a.unite.toLowerCase() === "kg" && /beurre|margarine|chocolat/.test(name)) label = `${Math.ceil(missing / 10)} carton(s) de 10 kg (à vérifier)`;
    else if (a.unite.toLowerCase() === "l" && /huile|lait/.test(name)) label = `${Math.ceil(missing / 5)} bidon(s) de 5 L (à vérifier)`;
    return [{ name: a.nom, label }];
  });
  const supplierWhatsappHref = supplierItems.length ? whatsappUrl(null, `Salam, demande de prix pour ${snapshot.shopName ?? "notre boutique"} :\n${supplierItems.map(i => `• ${i.name} : ${i.label}`).join("\n")}\nMerci de confirmer disponibilité et conditionnements.`) : null;
  return { analysis: snapshot.analysis, todayRevenueDa, yesterdayRevenueDa, weekRevenueDa, monthRevenueDa, stock, allDebtors, openCreditsDa: sumOpenCreditsDa(snapshot.credits), cashVarianceDa, alerts, debtors, suggestedProduction, cakes, supplierItems, supplierWhatsappHref };
}

import type { AssistantLocale, AssistantResponse, AssistantSnapshot, CockpitSummary as RichCockpitSummary } from "./types";
import { parseAssistantCommand } from "./nlu-deterministic";
import { handleActionIntent } from "./handlers-actions";
import { answerReadQuestion } from "./read-response";
import { dinars } from "../workspace-data";

function legacySnapshot(snapshot: AssistantSnapshot): CockpitSnapshot {
  return { today: snapshot.today, shopName: snapshot.shopName, sites: snapshot.sites, articles: snapshot.articles, lots: snapshot.lots, sales: snapshot.sales, closings: snapshot.closings, credits: snapshot.credits, cakes: snapshot.cakes.map(c => ({ id: c.id, numero: c.numero, client: c.client, telephone: c.telephone, date: c.eventDate, parts: c.portions, balanceDa: c.resteDa, status: c.statut })) };
}
export function buildRichCockpitSummary(snapshot: AssistantSnapshot, locale: AssistantLocale = "fr"): RichCockpitSummary {
  const old = buildCockpitSummary(legacySnapshot(snapshot));
  const todaySales = snapshot.sales.filter(s => s.date.slice(0, 10) === snapshot.today);
  return { shopName: snapshot.shopName, today: snapshot.today, mode: snapshot.mode, sourceLabel: snapshot.mode === "demo" ? "Démonstration" : "Données Cloud", kpis: { todayRevenueDa: old.todayRevenueDa, todayTickets: todaySales.reduce((n, s) => n + (s.ticketCount ?? 1), 0), openCreditsDa: old.openCreditsDa, overdueCreditsCount: snapshot.credits.filter(c => c.statut === "ouvert" && c.dateEcheance && c.dateEcheance < snapshot.today && creditBalanceDa(c) > 0).length, urgentAlertsCount: old.alerts.length, cashVarianceDa: old.cashVarianceDa }, urgencies: old.alerts.map(a => ({ title: a.name, subtitle: a.text, tone: "warning" })), upcomingCakes: old.cakes.map(c => ({ title: c.name, subtitle: c.date, value: dinars(c.balanceDa, false), whatsappHref: c.whatsappHref })), topDebtors: old.debtors.map(d => ({ title: d.name, value: dinars(d.balanceDa, false), whatsappHref: d.whatsappHref })), suggestedProduction: old.suggestedProduction.map(p => ({ title: p.name, value: `${p.quantity} ${p.unit}` })), supplierWhatsappHref: old.supplierWhatsappHref, supplierItemsCount: old.supplierItems.length };
}
export function runAssistantEngine(text: string, snapshot: AssistantSnapshot, locale: AssistantLocale = "fr"): AssistantResponse {
  const catalog = { articles: snapshot.articles, recipes: snapshot.recipes, clients: snapshot.credits.map(c => ({ id: c.id, nom: c.nomDebiteur, telephone: c.telephone, balanceDa: creditBalanceDa(c) })) };
  const parsed = parseAssistantCommand(text, catalog, snapshot.today);
  const src = snapshot.mode === "demo" ? "Démonstration" : "Données Cloud";
  const baseId = crypto.randomUUID();
  const periodLabel = parsed.targetDate;
  const action = handleActionIntent({ parsed, snapshot, isAr: locale === "ar", src, periodLabel, baseId });
  if (action) return action;
  const summary = answerReadQuestion(text, buildCockpitSummary(legacySnapshot(snapshot)), locale === "ar" ? "ar" : "fr");
  return { id: baseId, intent: parsed.intent, confidence: parsed.confidence, title: locale === "ar" ? "المساعد" : "PâtiAssistant", summary, sourceLabel: src, periodLabel, kpis: [], rows: [], links: [], quickSuggestions: [], pendingAction: null, isUnknown: parsed.intent === "inconnu" };
}
