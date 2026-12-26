import { creditBalanceDa } from "../credits";
import { whatsappCreditReminderUrl, whatsappOrderUrl } from "../whatsapp";
import { dateLisible, dinars, estLotEligible, plusJours, quantite } from "../workspace-data";
import {
  computeSalesForRange,
  computeSupplierShoppingList,
  getOpenCreditsSummary,
  getReconciliationSummary,
  getStockAlerts,
  round2,
  round4,
  safeWhatsappUrl,
  sourceBadge,
} from "./analytics";
import type { AssistantDetailRow, AssistantLocale, AssistantSnapshot, CockpitSummary } from "./types";

/**
 * Construit le Cockpit Patron 1-clic (onglet par défaut à l'ouverture du tiroir).
 * 100 % déterministe sur les données réelles de la boutique.
 *
 * Porté du snapshot Drive : `engine.ts` reste un fin orchestrateur, toute la
 * composition du cockpit vit ici et délègue aux helpers purs de `analytics.ts`.
 */
export function buildCockpitSummary(snapshot: AssistantSnapshot, locale: AssistantLocale = "fr"): CockpitSummary {
  const isAr = locale === "ar";
  const salesToday = computeSalesForRange(snapshot, "today");
  const alerts = getStockAlerts(snapshot);
  const credits = getOpenCreditsSummary(snapshot);
  const recon = getReconciliationSummary(snapshot);
  const supplier = computeSupplierShoppingList(snapshot);

  const urgencies: AssistantDetailRow[] = [];
  for (const exp of alerts.expired.slice(0, 2)) {
    urgencies.push({
      title: exp.nom,
      subtitle: isAr ? `منتهي الصلاحية (${exp.dlc})` : `Produit périmé (${dateLisible(exp.dlc, "short")})`,
      value: quantite(exp.qty, exp.unite),
      tone: "danger",
    });
  }
  for (const soon of alerts.expiringSoon.slice(0, 2)) {
    urgencies.push({
      title: soon.nom,
      subtitle: isAr ? `صلاحية قريبة (${soon.dlc})` : `Expire bientôt (${dateLisible(soon.dlc, "short")})`,
      value: quantite(soon.qty, soon.unite),
      tone: "warning",
    });
  }
  for (const out of alerts.outOfStock.slice(0, 2)) {
    urgencies.push({ title: out.nom, subtitle: isAr ? "نفاد المخزون" : "Rupture de stock", value: `0 ${out.unite}`, tone: "danger" });
  }
  for (const neg of recon.negativeCashEntries.slice(0, 2)) {
    const siteLabel = recon.siteNames.get(neg.siteId) ?? neg.siteId;
    urgencies.push({
      title: isAr ? `عجز في الكاسة · ${siteLabel}` : `Écart de caisse · ${siteLabel}`,
      subtitle: dateLisible(neg.date, "short"),
      value: dinars(neg.ecartEspeces, false),
      tone: "danger",
      isCurrency: true,
    });
  }

  const tomorrow = plusJours(snapshot.today, 1);
  const activeCakes = snapshot.cakes
    .filter((c) => !["livre", "annule"].includes(c.statut) && c.eventDate.slice(0, 10) >= snapshot.today)
    .sort((a, b) => a.eventDate.localeCompare(b.eventDate));
  const upcomingCakes: AssistantDetailRow[] = activeCakes.slice(0, 4).map((c) => {
    const isSoon = c.eventDate.slice(0, 10) <= tomorrow;
    const waHref = safeWhatsappUrl(
      whatsappOrderUrl({ phone: c.telephone, client: c.client, numero: c.numero, eventDate: dateLisible(c.eventDate, "short"), parts: c.portions, resteDa: c.resteDa }),
    ) ?? undefined;
    return {
      title: `${c.client} · ${c.portions} ${isAr ? "حصة" : "parts"}`,
      subtitle: `${c.eventDate.slice(0, 10) === snapshot.today ? (isAr ? "اليوم" : "Aujourd’hui") : c.eventDate.slice(0, 10) === tomorrow ? (isAr ? "غداً" : "Demain") : dateLisible(c.eventDate, "short")} · ${c.numero}`,
      value: c.resteDa > 0 ? `${isAr ? "الباقي" : "Reste"} ${dinars(c.resteDa, false)}` : isAr ? "مسدّد" : "Soldé",
      tone: isSoon && c.resteDa > 0 ? "warning" : "neutral",
      isCurrency: c.resteDa > 0,
      whatsappHref: waHref,
      whatsappLabel: isAr ? "تأكيد واتساب" : "Confirmer WhatsApp",
    };
  });

  const topDebtors: AssistantDetailRow[] = credits.open.slice(0, 4).map((c) => {
    const bal = creditBalanceDa(c);
    const isOverdue = Boolean(c.dateEcheance && c.dateEcheance.slice(0, 10) <= snapshot.today);
    const waHref = safeWhatsappUrl(
      whatsappCreditReminderUrl({ phone: c.telephone, debiteur: c.nomDebiteur, resteDa: bal, shop: snapshot.shopName, note: c.note }),
    ) ?? undefined;
    return {
      title: c.nomDebiteur,
      subtitle: isOverdue
        ? isAr ? `متأخر · ${c.note || "كريدي"}` : `Échéance atteinte · ${c.note || "Crédit"}`
        : c.note || (isAr ? "كريدي مفتوح" : "Crédit ouvert"),
      value: dinars(bal, false),
      tone: isOverdue ? "danger" : "warning",
      isCurrency: true,
      whatsappHref: waHref,
      whatsappLabel: isAr ? "تذكير واتساب" : "Relancer",
      prefillCommand: `${c.nomDebiteur.split("(")[0].trim()} a payé ${Math.round(bal)} DA`,
      prefillLabel: isAr ? "تسديد" : "Encaisser",
    };
  });

  const sameDayLastWeek = plusJours(snapshot.today, -7);
  const lastWeekQty = new Map<string, number>();
  for (const s of snapshot.sales) {
    if (s.date.slice(0, 10) !== sameDayLastWeek) continue;
    for (const l of s.lignes) lastWeekQty.set(l.articleId, round4((lastWeekQty.get(l.articleId) ?? 0) + l.qty));
  }
  const boutiqueIds = new Set(snapshot.sites.filter((s) => s.type === "boutique").map((s) => s.id));
  const suggestedProduction: AssistantDetailRow[] = snapshot.articles
    .filter((a) => a.niveau === "produit" && a.origine !== "revente")
    .map((prod) => {
      const refQty = Math.round(lastWeekQty.get(prod.id) ?? 0);
      const currentBoutique = round2(snapshot.lots.filter((l) => l.articleId === prod.id && (boutiqueIds.size === 0 || boutiqueIds.has(l.siteId)) && estLotEligible(l, snapshot.today)).reduce((sum, l) => sum + l.qte, 0));
      return { prod, refQty, currentBoutique };
    })
    .filter((x) => x.refQty > 0)
    .sort((a, b) => b.refQty - a.refQty)
    .slice(0, 3)
    .map(({ prod, refQty, currentBoutique }) => ({
      title: prod.nom,
      subtitle: isAr ? `مبيعات نفس اليوم الأسبوع الماضي: ${refQty} · المتوفر: ${currentBoutique}` : `Même jour sem. dern. : ${refQty} ${prod.unite} · Vitrine : ${currentBoutique}`,
      value: `${refQty} ${prod.unite}`,
      tone: currentBoutique < refQty * 0.5 ? "warning" : "success",
      prefillCommand: `Produire ${refQty} ${prod.nom}`,
      prefillLabel: isAr ? "إنتاج" : "Lancer",
    }));

  const urgentAlertsCount = alerts.expired.length + alerts.expiringSoon.length + alerts.outOfStock.length + alerts.lowStock.length + recon.negativeCashEntries.length;

  return {
    shopName: snapshot.shopName,
    today: snapshot.today,
    mode: snapshot.mode,
    sourceLabel: sourceBadge(snapshot, locale),
    kpis: {
      todayRevenueDa: salesToday.revenueDa,
      todayTickets: salesToday.tickets,
      openCreditsDa: credits.total,
      overdueCreditsCount: credits.overdue.length,
      urgentAlertsCount,
      cashVarianceDa: recon.latestCash ? round2(recon.recentCash.filter((c) => c.date === recon.latestCash!.date).reduce((sum, c) => sum + c.ecartEspeces, 0)) : null,
    },
    urgencies,
    upcomingCakes,
    topDebtors,
    suggestedProduction,
    supplierWhatsappHref: supplier.whatsappHref,
    supplierItemsCount: supplier.items.length,
  };
}
