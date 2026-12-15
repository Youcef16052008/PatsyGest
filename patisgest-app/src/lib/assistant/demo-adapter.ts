import { DEMO_CREDITS_KEY_PREFIX, starterDemoCredits, type CreditEntry } from "../credits";
import { demoImpactVersions } from "../demo-workspace";
import { cakeTotals, createProduction, receive, type State } from "../patisgest-store";
import { runAssistantEngine, type CockpitSnapshot } from "./engine";
import type { AssistantConfirmPayload, AssistantExecutionResult, AssistantLocale, AssistantSnapshot } from "./types";

/** Lit le carnet existant sans créer ou réinitialiser silencieusement des données. */
export function demoCredits(today: string, scopeKey = "demo"): CreditEntry[] | null {
  try {
    const raw = localStorage.getItem(`${DEMO_CREDITS_KEY_PREFIX}${scopeKey}`);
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

/** Instantané riche de l'atelier de démonstration, consommé par le cockpit PâtiAssistant. */
export function buildDemoAssistantSnapshot(state: State, shopName: string, scopeKey: string, today: string): AssistantSnapshot {
  const credits = demoCredits(today, scopeKey) ?? [];
  return {
    mode: "demo",
    shopName,
    today,
    sites: (state.sites ?? []).map(s => ({ id: s.id, label: s.nom, type: s.type })),
    articles: state.articles,
    lots: state.lots.map(l => ({
      id: l.id,
      articleId: l.articleId,
      siteId: l.site,
      numero: l.numero,
      qte: l.qte,
      dlc: l.dlc || null,
      bloque: l.bloque,
      congele: l.congele,
      recu: "",
    })),
    orders: [],
    sales: state.sales.map(s => ({
      siteId: s.site ?? "Boutique",
      date: s.date.slice(0, 10),
      lignes: s.lines?.length ? s.lines.map(l => ({ articleId: l.articleId, qty: l.qty })) : [{ articleId: s.articleId, qty: s.qty }],
      totalTTC: s.totalTTC,
      ticketCount: 1,
      modePaiement: s.venteACredit ? "credit" : s.modePaiement ?? null,
      paiementsDetail: s.paiementsDetail,
      venteACredit: s.venteACredit,
      timbreFiscalDa: s.timbreFiscalDa,
      source: s.source,
    })),
    series: [],
    closings: state.closings.map(c => ({ id: c.id, siteId: c.site, date: c.date.slice(0, 10), revision: c.revision, lignes: c.lines, caisseBilan: c.caisseBilan })),
    credits,
    cakes: state.cakes.map(c => ({
      id: c.id,
      numero: c.numero,
      client: c.client,
      telephone: c.telephone,
      eventDate: c.eventDate,
      portions: c.portions,
      prixTotalDa: c.priceCents / 100,
      acompteDa: cakeTotals(c).deposit / 100,
      resteDa: cakeTotals(c).balance / 100,
      statut: c.status,
      notes: c.notes ?? "",
    })),
    recipes: (state.recipes ?? []).flatMap((recipe) => {
      const version = recipe.versions.at(-1);
      if (!version) return [];
      const ingredients = version.ingredients.map((ingredient) => {
        const article = state.articles.find((item) => item.id === ingredient.articleId);
        return {
          articleId: ingredient.articleId,
          nom: article?.nom ?? ingredient.articleId,
          unite: article?.unite ?? "",
          qtyPerBatch: ingredient.qty,
          paragePct: ingredient.parage ?? 0,
        };
      });
      return [{
        id: recipe.id,
        versionId: String(version.version),
        nom: recipe.name,
        productId: recipe.productId,
        baseYield: version.baseYield,
        ingredients,
      }];
    }),
    impactVersions: demoImpactVersions(state),
    unitCostsByArticleId: {},
    dailyProduction: null,
    pendingPriceAlertsCount: 0,
    suppliers: state.suppliers ?? [],
  };
}

/** Exécute une confirmation d'action du cockpit en mode démo, puis persiste l'état. */
export function executeDemoAssistantConfirm(
  state: State,
  save: (next: State) => boolean,
  payload: AssistantConfirmPayload,
  scopeKey: string,
  shopName: string,
): AssistantExecutionResult {
  try {
    let next = state;
    let message = "";
    if (payload.kind === "production_plan") {
      next = createProduction(
        state,
        Number(payload.qty ?? 0),
        payload.recipeId ?? "recette-eclair",
        payload.date,
        payload.siteId ?? undefined,
        payload.recipeVersionId ? Number(payload.recipeVersionId) : undefined,
      );
      message = `Ordre de fabrication planifié pour ${shopName || "la boutique"}.`;
    } else if (payload.kind === "entree_stock") {
      const site = (state.sites ?? []).find(s => s.id === payload.siteId);
      if (!site) return { ok: false, message: "Réception impossible : laboratoire introuvable." };
      const qty = Number(payload.qty ?? 0);
      if (!(qty > 0)) return { ok: false, message: "Quantité de réception invalide." };
      const numero = `REC-${payload.idempotencyKey.replace(/[^a-zA-Z0-9]/g, "").slice(0, 8).toUpperCase() || String(Date.now()).slice(-8)}`;
      next = receive(state, {
        articleId: String(payload.articleId ?? ""),
        site: site.id,
        numero,
        qte: qty,
        pu: Number(payload.unitPriceDa ?? 0),
        dlc: "",
      });
      message = `Réception enregistrée : ${qty} unité(s) pour ${shopName || "la boutique"}.`;
    } else {
      return { ok: false, message: "Cette action n'est pas disponible en mode démonstration." };
    }
    if (!save(next)) return { ok: false, message: "Écriture locale refusée : l'état n'a pas été modifié." };
    return { ok: true, message };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : "Action impossible en mode démonstration." };
  }
}
