import { DEMO_CREDITS_KEY_PREFIX, starterDemoCredits, type CreditEntry } from "../credits";
import { demoImpactVersions } from "../demo-workspace";
import { cakeTotals, type State } from "../patisgest-store";
import { runAssistantEngine, type CockpitSnapshot } from "./engine";
import type { AssistantLocale, AssistantSnapshot } from "./types";

/** Lit le carnet existant sans créer ou réinitialiser silencieusement des données. */
export function demoCredits(today: string): CreditEntry[] | null {
  try {
    const raw = localStorage.getItem(`${DEMO_CREDITS_KEY_PREFIX}demo`);
    if (raw === null) return starterDemoCredits(today);
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value) ? value as CreditEntry[] : null;
  } catch { return null; }
}
export function buildDemoSnapshot(state: State, credits: CreditEntry[], today: string, shopName = "Boutique"): CockpitSnapshot {
  const versions = demoImpactVersions(state);
  const rateVersions = versions.filter(v => v.moMin > 0);
  const consistentRates = rateVersions.every(v => v.tauxHoraire === rateVersions[0]?.tauxHoraire && v.chargesPct === rateVersions[0]?.chargesPct);
  return {
    today,
    analysis: {
      today, articles: state.articles.map(a => ({ id: a.id, nom: a.nom, code: a.code, unite: a.unite, niveau: a.niveau })),
      versions,
      lots: state.lots.filter(l => l.site === "Labo" && !l.costEstimated).map(l => ({ articleId: l.articleId, lot: { id: l.id, qte_rest: l.qte, pu: l.pu, dlc: l.dlc || null, date_reception: l.date, congele: l.congele, bloque: l.bloque } })),
      conversions: [{ uniteFrom: "g", uniteTo: "kg", facteur: 0.001 }, { uniteFrom: "ml", uniteTo: "L", facteur: 0.001 }, { uniteFrom: "cl", uniteTo: "L", facteur: 0.01 }],
      hourlyRate: consistentRates && rateVersions.length ? rateVersions[0].tauxHoraire : null, chargesPct: consistentRates && rateVersions.length ? rateVersions[0].chargesPct : 0,
    },
    sites: (state.sites ?? []).map(s => ({ id: s.id, label: s.nom, type: s.type })),
    articles: state.articles,
    lots: state.lots.map(l => ({ id: l.id, articleId: l.articleId, siteId: l.site, numero: l.numero, qte: l.qte, dlc: l.dlc || null, bloque: l.bloque, congele: l.congele, recu: l.date })),
    sales: state.sales.map(s => ({ siteId: s.site ?? "Boutique", date: s.date.slice(0, 10), totalTTC: s.totalTTC, modePaiement: s.venteACredit ? "credit" : s.modePaiement, paiementsDetail: s.paiementsDetail, timbreFiscalDa: s.timbreFiscalDa, source: s.source, lignes: s.lines?.length ? s.lines.map(l => ({ articleId: l.articleId, qty: l.qty })) : [{ articleId: s.articleId, qty: s.qty }] })),
    closings: state.closings.map(c => ({ id: c.id, siteId: c.site, date: c.date.slice(0, 10), revision: c.revision, lignes: c.lines, caisseBilan: c.caisseBilan })),
    credits,
    shopName,
    cakes: state.cakes.map(c => ({ id: c.id, numero: c.numero, client: c.client, telephone: c.telephone, date: c.eventDate.slice(0, 10), parts: c.portions, balanceDa: cakeTotals(c).balance / 100, status: c.status })),
  };
}


/** Relance démo : le moteur riche ne lit que le carnet crédit, sans écriture ni envoi. */
export function runDemoClientReminder(text: string, credits: CreditEntry[], today: string, shopName: string, locale: AssistantLocale = "fr") {
  const snapshot: AssistantSnapshot = {
    mode: "demo", shopName, today, credits, sites: [], articles: [], lots: [], orders: [], sales: [], series: [], closings: [], cakes: [], recipes: [], impactVersions: [], unitCostsByArticleId: {}, dailyProduction: null, pendingPriceAlertsCount: 0, suppliers: [],
  };
  return runAssistantEngine(text, snapshot, locale);
}
