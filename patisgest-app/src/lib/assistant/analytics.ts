import { creditBalanceDa, type CreditEntry } from "../credits";
import { computeCashReconciliation, computeReconciliation } from "../reconciliation";
import { convertQuantity, round4 as round4Units } from "../units-dz";
import { whatsappUrl } from "../whatsapp";
import { dateLisible, estLotEligible, indexLots, plusJours, quantite, stockArticle } from "../workspace-data";
import type { AssistantCatalogIndex, AssistantLocale, AssistantShortageItem, AssistantSnapshot, DateRangeKey, ParsedCommand } from "./types";

export interface AssistantHandlerContext { parsed: ParsedCommand; snapshot: AssistantSnapshot; isAr: boolean; src: string; periodLabel: string; baseId: string; }
export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
export const round4 = (n: number) => round4Units(n);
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

// --- Portés du snapshot Drive : helpers déterministes de lecture, regroupés ici
// pour que `cockpit.ts` et `engine.ts` restent de fins orchestrateurs. ---

export function sourceBadge(snapshot: AssistantSnapshot, locale: AssistantLocale): string {
  if (locale === "ar") {
    return snapshot.mode === "demo" ? "بيانات تجريبية محلية" : "بيانات حقيقية · Cloud";
  }
  return snapshot.mode === "demo" ? "Démo locale" : "Données réelles · Cloud";
}

export function formatDateRangeLabel(range: DateRangeKey, today: string, targetDate: string, locale: AssistantLocale): string {
  const isAr = locale === "ar";
  if (range === "yesterday") return isAr ? `البارح (${dateLisible(targetDate, "short")})` : `Hier (${dateLisible(targetDate, "short")})`;
  if (range === "tomorrow") return isAr ? `غداً (${dateLisible(targetDate, "short")})` : `Demain (${dateLisible(targetDate, "short")})`;
  if (range === "week") return isAr ? `آخر 7 أيام (حتى ${dateLisible(today, "short")})` : `7 derniers jours (au ${dateLisible(today, "short")})`;
  if (range === "month") return isAr ? `آخر 30 يوماً (حتى ${dateLisible(today, "short")})` : `30 derniers jours (au ${dateLisible(today, "short")})`;
  return isAr ? `اليوم (${dateLisible(today, "short")})` : `Aujourd’hui (${dateLisible(today, "short")})`;
}

/** Construit l'index catalogue pour le parseur NLU déterministe et l'autocomplétion UI. */
export function buildCatalogIndex(snapshot: AssistantSnapshot): AssistantCatalogIndex {
  return {
    articles: snapshot.articles.map((a) => ({ id: a.id, nom: a.nom, code: a.code, niveau: a.niveau, unite: a.unite })),
    recipes: snapshot.recipes.map((r) => ({ id: r.id, versionId: r.versionId, nom: r.nom, productId: r.productId, baseYield: r.baseYield })),
    clients: snapshot.credits
      .filter((c) => c.statut === "ouvert")
      .map((c) => ({ id: c.id, nom: c.nomDebiteur, telephone: c.telephone, balanceDa: creditBalanceDa(c) })),
  };
}

export function unitConversionFactor(from: string | undefined, to: string | undefined): number {
  const a = (from ?? "").trim();
  const b = (to ?? "").trim();
  if (!a || !b || a.toLowerCase() === b.toLowerCase()) return 1;
  const converted = convertQuantity(1, a, b);
  return converted !== null && Number.isFinite(converted) && converted > 0 ? converted : 1;
}

/** Formate une quantité de réapprovisionnement en colisage grossiste algérien lisible. */
export function formatAlgerianWholesalePack(articleName: string, qty: number, unit: string): string {
  const norm = articleName.toLowerCase().replace(/œ/g, "oe");
  const u = unit.toLowerCase();
  if (u === "kg" && (norm.includes("farine") || norm.includes("semoule") || norm.includes("sucre"))) {
    const packSize = norm.includes("semoule") ? 50 : 25;
    const sacs = Math.max(1, Math.ceil(qty / packSize));
    return `${sacs} sac${sacs > 1 ? "s" : ""} (${sacs * packSize} kg)`;
  }
  if (u === "kg" && (norm.includes("beurre") || norm.includes("margarine") || norm.includes("chocolat"))) {
    const cartons = Math.max(1, Math.ceil(qty / 10));
    return `${quantite(Math.ceil(qty), "kg")} (~${cartons} carton${cartons > 1 ? "s" : ""})`;
  }
  if ((u === "pcs" || u === "u") && norm.includes("oeuf")) {
    const plateaux = Math.max(1, Math.ceil(qty / 30));
    return `${plateaux} plateau${plateaux > 1 ? "x" : ""} (${plateaux * 30} œufs)`;
  }
  if (u === "l" && (norm.includes("huile") || norm.includes("lait"))) {
    const bidons = Math.max(1, Math.ceil(qty / 5));
    return `${quantite(Math.ceil(qty), "L")} (~${bidons} bidon${bidons > 1 ? "s" : ""})`;
  }
  return quantite(round2(qty), unit);
}

export interface SupplierNeedItem {
  articleId: string;
  nom: string;
  unite: string;
  currentQty: number;
  targetQty: number;
  toOrderQty: number;
  packLabel: string;
  reason: string;
}

/** Calcule la liste de courses grossiste (stocks bas + besoins OF planifiés demain). */
export function computeSupplierShoppingList(snapshot: AssistantSnapshot): { items: SupplierNeedItem[]; whatsappText: string; whatsappHref: string | null } {
  const byArt = indexLots(snapshot.lots);
  const tomorrow = plusJours(snapshot.today, 1);

  const plannedNeedByArt = new Map<string, number>();
  const plannedOrders = snapshot.orders.filter((o) => o.statut === "planifie" && (!o.date || o.date.slice(0, 10) <= tomorrow));
  for (const ord of plannedOrders) {
    const rec = snapshot.recipes.find((r) => r.nom.toLowerCase() === ord.title.toLowerCase());
    if (!rec || rec.baseYield <= 0) continue;
    const ratio = ord.planned / rec.baseYield;
    for (const ing of rec.ingredients) {
      const targetArt = snapshot.articles.find((a) => a.id === ing.articleId);
      const factor = unitConversionFactor(ing.unite, targetArt?.unite);
      const req = round4(ing.qtyPerBatch * factor * ratio * (1 + ing.paragePct / 100));
      plannedNeedByArt.set(ing.articleId, round4((plannedNeedByArt.get(ing.articleId) ?? 0) + req));
    }
  }

  const items: SupplierNeedItem[] = [];
  for (const art of snapshot.articles) {
    if (art.niveau !== "matiere") continue;
    const lots = (byArt.get(art.id) ?? []).filter((l) => estLotEligible(l, snapshot.today));
    const currentQty = round4(lots.reduce((s, l) => s + l.qte, 0));
    const plannedReq = plannedNeedByArt.get(art.id) ?? 0;
    const safetyTarget = art.seuil > 0 ? Math.max(art.seuil * 1.5, plannedReq + art.seuil) : plannedReq;
    const isLow = currentQty <= art.seuil || currentQty < plannedReq;
    if (!isLow) continue;

    const toOrderQty = round2(Math.max(1, safetyTarget - currentQty));
    const reason = currentQty <= 0
      ? "Rupture de stock"
      : currentQty < plannedReq
        ? `Manque pour fournée demain (${quantite(round2(plannedReq), art.unite)} requis)`
        : `Sous le seuil (${quantite(currentQty, art.unite)} / ${quantite(art.seuil, art.unite)})`;

    items.push({ articleId: art.id, nom: art.nom, unite: art.unite, currentQty, targetQty: round2(safetyTarget), toOrderQty, packLabel: formatAlgerianWholesalePack(art.nom, toOrderQty, art.unite), reason });
  }

  items.sort((a, b) => a.currentQty - b.currentQty || b.toOrderQty - a.toOrderQty);

  const lines = [`Salam, commande fournisseur pour *${snapshot.shopName}* (${dateLisible(snapshot.today, "short")}) :`, ...items.map((it) => `• ${it.nom} : *${it.packLabel}*`), `Merci de confirmer la disponibilité et le tarif du jour.`];
  const whatsappText = lines.join("\n");
  const whatsappHref = items.length > 0 ? safeWhatsappUrl(whatsappUrl(null, whatsappText)) ?? null : null;

  return { items, whatsappText, whatsappHref };
}

export function getStockAlerts(snapshot: AssistantSnapshot) {
  const byArt = indexLots(snapshot.lots);
  const expired: { nom: string; qty: number; unite: string; dlc: string }[] = [];
  const expiringSoon: { nom: string; qty: number; unite: string; dlc: string }[] = [];
  const outOfStock: { id: string; nom: string; unite: string; seuil: number }[] = [];
  const lowStock: { id: string; nom: string; qty: number; unite: string; seuil: number }[] = [];

  for (const art of snapshot.articles) {
    const rows = byArt.get(art.id) ?? [];
    const info = stockArticle(art, rows, snapshot.today);
    if (info.signals.some((s) => s.label === "DLC dépassée") && info.nextDlc) {
      expired.push({ nom: art.nom, qty: info.quantity, unite: art.unite, dlc: info.nextDlc });
    } else if (info.signals.some((s) => s.label === "DLC proche") && info.nextDlc) {
      expiringSoon.push({ nom: art.nom, qty: info.quantity, unite: art.unite, dlc: info.nextDlc });
    }
    if (info.signals.some((s) => s.label === "Rupture")) {
      outOfStock.push({ id: art.id, nom: art.nom, unite: art.unite, seuil: art.seuil });
    } else if (info.signals.some((s) => s.label === "Stock bas")) {
      lowStock.push({ id: art.id, nom: art.nom, qty: info.quantity, unite: art.unite, seuil: art.seuil });
    }
  }

  return { expired, expiringSoon, outOfStock, lowStock };
}

export function computeSalesForRange(snapshot: AssistantSnapshot, range: DateRangeKey) {
  const startDay = range === "yesterday" ? plusJours(snapshot.today, -1) : range === "week" ? plusJours(snapshot.today, -6) : range === "month" ? plusJours(snapshot.today, -29) : snapshot.today;
  const endDay = range === "yesterday" ? plusJours(snapshot.today, -1) : snapshot.today;

  const matchingSales = snapshot.sales.filter((s) => {
    const d = s.date.slice(0, 10);
    return d >= startDay && d <= endDay;
  });

  let revenueDa = 0;
  let tickets = 0;
  let cashDa = 0;
  let otherDa = 0;
  let creditDa = 0;
  const qtyByArticle = new Map<string, number>();

  for (const s of matchingSales) {
    const ttc = Number(s.totalTTC ?? 0);
    if (Number.isFinite(ttc)) {
      revenueDa += ttc;
      if (s.modePaiement === "credit") creditDa += ttc;
      else if (s.modePaiement === "cheque_virement" || s.modePaiement === "carte") otherDa += ttc;
      else cashDa += ttc;
    }
    tickets += s.ticketCount ?? 1;
    for (const l of s.lignes) qtyByArticle.set(l.articleId, round4((qtyByArticle.get(l.articleId) ?? 0) + l.qty));
  }

  if (matchingSales.length === 0 && snapshot.series.length > 0) {
    const matchingSeries = snapshot.series.filter((d) => d.day >= startDay && d.day <= endDay);
    revenueDa = matchingSeries.reduce((sum, d) => sum + d.ttc, 0);
    tickets = matchingSeries.reduce((sum, d) => sum + d.tickets, 0);
  }

  revenueDa = round2(revenueDa);
  const avgTicketDa = tickets > 0 ? round2(revenueDa / tickets) : 0;

  const topProducts = [...qtyByArticle.entries()]
    .map(([articleId, qty]) => {
      const art = snapshot.articles.find((a) => a.id === articleId);
      return { articleId, nom: art?.nom ?? articleId, qty, unite: art?.unite ?? "pcs" };
    })
    .sort((a, b) => b.qty - a.qty)
    .slice(0, 4);

  return { startDay, endDay, revenueDa, tickets, avgTicketDa, cashDa: round2(cashDa), otherDa: round2(otherDa), creditDa: round2(creditDa), topProducts };
}

export function getReconciliationSummary(snapshot: AssistantSnapshot) {
  const cashEntries = computeCashReconciliation(snapshot.closings, snapshot.sales);
  const prodEntries = computeReconciliation(snapshot.closings, snapshot.sales);
  const siteNames = new Map(snapshot.sites.map((s) => [s.id, s.label]));

  const recentCutoff = plusJours(snapshot.today, -6);
  const recentCash = cashEntries.filter((e) => e.date.slice(0, 10) >= recentCutoff);
  const totalVariance7dDa = round2(recentCash.reduce((s, e) => s + e.ecartEspeces, 0));
  const negativeCashEntries = recentCash.filter((e) => e.ecartEspeces < -1);
  const latestCash = recentCash[0] ?? cashEntries[0] ?? null;

  const recentProd = prodEntries.filter((e) => e.date.slice(0, 10) >= recentCutoff);
  let totalWasteQty7d = 0;
  let totalProductGapLines = 0;
  for (const entry of recentProd) {
    for (const l of entry.lignes) {
      totalWasteQty7d += l.pertes ?? 0;
      if (Math.abs(l.ecart) >= 1) totalProductGapLines++;
    }
  }

  return { siteNames, recentCash, negativeCashEntries, totalVariance7dDa, latestCash, totalWasteQty7d: round2(totalWasteQty7d), totalProductGapLines };
}
