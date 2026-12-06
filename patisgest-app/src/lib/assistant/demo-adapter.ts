import { DEMO_CREDITS_KEY_PREFIX, starterDemoCredits, type CreditEntry } from "../credits";
import { cakeTotals, type State } from "../patisgest-store";
import type { CockpitSnapshot } from "./engine";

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
  return {
    today,
    sites: (state.sites ?? []).map(s => ({ id: s.id, label: s.nom, type: s.type })),
    articles: state.articles,
    lots: state.lots.map(l => ({ id: l.id, articleId: l.articleId, siteId: l.site, numero: l.numero, qte: l.qte, dlc: l.dlc || null, bloque: l.bloque, congele: l.congele, recu: l.date })),
    sales: state.sales.map(s => ({ siteId: s.site ?? "Boutique", date: s.date.slice(0, 10), totalTTC: s.totalTTC, modePaiement: s.venteACredit ? "credit" : s.modePaiement, source: s.source, lignes: s.lines?.length ? s.lines.map(l => ({ articleId: l.articleId, qty: l.qty })) : [{ articleId: s.articleId, qty: s.qty }] })),
    closings: state.closings.map(c => ({ id: c.id, siteId: c.site, date: c.date.slice(0, 10), revision: c.revision, lignes: c.lines, caisseBilan: c.caisseBilan })),
    credits,
    shopName,
    cakes: state.cakes.map(c => ({ id: c.id, numero: c.numero, client: c.client, telephone: c.telephone, date: c.eventDate.slice(0, 10), parts: c.portions, balanceDa: cakeTotals(c).balance / 100, status: c.status })),
  };
}
