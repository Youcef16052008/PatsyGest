/** Suite Pro DZ : moteurs métier purs. Montants cumulés en centimes, dates métier Alger. */
import type { MultiShopClosing, MultiShopSale } from "./multi-boutique-analytics.ts";
import type { StockArticle } from "./workspace-data.ts";
import { plusJours } from "./workspace-data.ts";

const finite = (n: number) => Number.isFinite(n) ? n : 0;
const cents = (n: number) => Math.round((finite(n) + Number.EPSILON) * 100);
const round = (n: number, p = 2) => Math.round((finite(n) + Number.EPSILON) * 10 ** p) / 10 ** p;
const positive = (n: number) => Math.max(0, finite(n));
const da = (n: number) => `${round(n).toLocaleString("fr-FR", { maximumFractionDigits: 2 })} DA`;

export const ATTENDANCE_KEY_PREFIX = "patisgest.attendance_advances.v1.";
export const ATTENDANCE_EVENT = "patisgest-attendance-updated";
export const VITRINE_ALERTS_KEY_PREFIX = "patisgest.vitrine_alerts.v1.";
export const VITRINE_ALERTS_EVENT = "patisgest-vitrine-alerts-updated";
export const CRM_KEY_PREFIX = "patisgest.crm_clients.v1.";
export const CRM_EVENT = "patisgest-crm-updated";
export const TRANSFER_SLIPS_KEY_PREFIX = "patisgest.signed_transfers.v1.";
export const TRANSFER_SLIPS_EVENT = "patisgest-signed-transfers-updated";
export const SIG_HISTORY_KEY_PREFIX = "patisgest.sig_history.v1.";
export const SIG_HISTORY_EVENT = "patisgest-sig-hist";
export const SUPPLIER_DEBTS_KEY_PREFIX = "patisgest.supplier_debts.v1.";
export const SUPPLIER_DEBTS_EVENT = "patisgest-supplier-debts";
export const BANK_BALANCE_KEY_PREFIX = "patisgest.bank_balance.v1.";
export const BANK_BALANCE_EVENT = "patisgest-bank-updated";

export type SigMonthlySnapshot = {
  id: string; moisIso: string; label: string; caMensuelDa: number; matieresDa: number;
  margeBruteDa: number; margeBrutePct: number; fraisExternesDa: number; masseSalarialeDa: number;
  ebeDa: number; ebePct: number; pointMortJourDa: number | null; frozenAt: string;
};
export type PurchasesVarianceResult = {
  realPurchasesDa: number; theoreticalMaterialsDa: number; varianceDa: number; variancePct: number | null;
  severity: "ok" | "warning" | "danger"; diagnosis: string;
};
export function computePurchasesVsTheoreticalVariance(p: { realPurchasesDa: number; theoreticalMaterialsDa: number }): PurchasesVarianceResult {
  const real = cents(positive(p.realPurchasesDa)), theo = cents(positive(p.theoreticalMaterialsDa));
  const delta = real - theo, pct = theo ? round(delta / theo * 100, 1) : null;
  const severity = !theo && real ? "warning" : pct !== null && pct >= 10 ? "danger" : pct !== null && (pct >= 4 || pct <= -10) ? "warning" : "ok";
  const diagnosis = !theo
    ? real ? "Coût théorique manquant : renseignez les recettes avant de conclure à un coulage." : "En attente d’achats et de ventes sur la même période."
    : pct !== null && pct >= 10 ? "Écart achats élevé : vérifiez stocks, pertes, surdosages et factures. Un achat n’est pas une consommation."
    : pct !== null && pct <= -10 ? "Achats inférieurs au théorique : stock antérieur consommé ou factures manquantes."
    : severity === "warning" ? "Écart modéré : vérifier prix fournisseurs et constitution de stock."
    : "Achats et coûts théoriques alignés sur la période (hors variation de stock).";
  return { realPurchasesDa: real / 100, theoreticalMaterialsDa: theo / 100, varianceDa: delta / 100, variancePct: pct, severity, diagnosis };
}
/** Douze mois CALENDAIRES, non les douze premières lignes d’une table. */
export function rollingSigHistory(history: readonly SigMonthlySnapshot[], today: string): SigMonthlySnapshot[] {
  const start = new Date(`${today.slice(0, 7)}-01T12:00:00Z`);
  start.setUTCMonth(start.getUTCMonth() - 11);
  const first = start.toISOString().slice(0, 7), last = today.slice(0, 7);
  const byMonth = new Map<string, SigMonthlySnapshot>();
  for (const h of history) if (h.moisIso >= first && h.moisIso <= last) byMonth.set(h.moisIso, h);
  return [...byMonth.values()].sort((a, b) => a.moisIso.localeCompare(b.moisIso));
}
export function starterDemoSigHistory(today: string): SigMonthlySnapshot[] {
  const base = new Date(`${today.slice(0, 7)}-01T12:00:00Z`);
  return [-5, -4, -3, -2, -1].map((offset, i) => {
    const d = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + offset, 1, 12));
    const moisIso = d.toISOString().slice(0, 7), ca = 685000 + i * 45000, mat = Math.round(ca * .28), fixed = 122000, pay = 158000;
    return { id: `demo-sig-${moisIso}`, moisIso, label: d.toLocaleDateString("fr-FR", { month: "long", year: "numeric", timeZone: "UTC" }), caMensuelDa: ca, matieresDa: mat, margeBruteDa: ca - mat, margeBrutePct: 72, fraisExternesDa: fixed, masseSalarialeDa: pay, ebeDa: ca - mat - fixed - pay, ebePct: round((ca - mat - fixed - pay) / ca * 100, 1), pointMortJourDa: Math.round((fixed + pay) / .72 / 30), frozenAt: `${moisIso}-28` };
  });
}

export type AttendanceStatus = "present" | "demi_journee" | "absent";
export type StaffAttendanceAdvanceEntry = {
  id: string; date: string; siteId: string; employeNom: string; role: "labo" | "vendeur" | "autre";
  statut: AttendanceStatus; salaireJourDa: number; avanceDa: number; prisAuTiroir: boolean; note?: string;
};
export type StaffPayrollEmployeeSummary = { employeNom: string; role: StaffAttendanceAdvanceEntry["role"]; siteId: string; joursTravailles: number; salaireBrutDa: number; totalAvancesDa: number; netAPayerDa: number };
export function computeAdvancesDeductionForSiteDay(entries: readonly StaffAttendanceAdvanceEntry[], siteId: string, date: string): number {
  return entries.reduce((s, e) => s + (e.siteId === siteId && e.date.slice(0, 10) === date.slice(0, 10) && e.prisAuTiroir ? cents(positive(e.avanceDa)) : 0), 0) / 100;
}
export function computeStaffAttendanceSummary(entries: readonly StaffAttendanceAdvanceEntry[], today: string, filterSiteId?: string | null) {
  const byEmp = new Map<string, StaffPayrollEmployeeSummary>();
  let drawer = 0;
  for (const e of entries) {
    if (filterSiteId && e.siteId !== filterSiteId) continue;
    if (e.date > today || e.date.slice(0, 7) !== today.slice(0, 7)) continue;
    const key = `${e.employeNom.trim().toLocaleLowerCase("fr")}::${e.siteId}`;
    const factor = e.statut === "present" ? 1 : e.statut === "demi_journee" ? .5 : 0;
    const adv = cents(positive(e.avanceDa));
    if (e.date === today && e.prisAuTiroir) drawer += adv;
    const b = byEmp.get(key) ?? { employeNom: e.employeNom.trim(), role: e.role, siteId: e.siteId, joursTravailles: 0, salaireBrutDa: 0, totalAvancesDa: 0, netAPayerDa: 0 };
    b.joursTravailles += factor;
    b.salaireBrutDa = (cents(b.salaireBrutDa) + cents(positive(e.salaireJourDa) * factor)) / 100;
    b.totalAvancesDa = (cents(b.totalAvancesDa) + adv) / 100;
    b.netAPayerDa = (cents(b.salaireBrutDa) - cents(b.totalAvancesDa)) / 100;
    byEmp.set(key, b);
  }
  const byEmployee = [...byEmp.values()].sort((a, b) => a.employeNom.localeCompare(b.employeNom, "fr"));
  const totalBrutDa = byEmployee.reduce((s, e) => s + cents(e.salaireBrutDa), 0) / 100;
  const totalAvancesDa = byEmployee.reduce((s, e) => s + cents(e.totalAvancesDa), 0) / 100;
  return { byEmployee, totalBrutDa, totalAvancesDa, totalNetAPayerDa: round(totalBrutDa - totalAvancesDa), drawerDeductionTodayDa: drawer / 100 };
}
export function starterDemoAttendanceEntries(today: string): StaffAttendanceAdvanceEntry[] {
  return [
    { id: "demo-att-1", date: today, siteId: "Labo", employeNom: "Karim", role: "labo", statut: "present", salaireJourDa: 2200, avanceDa: 1000, prisAuTiroir: true },
    { id: "demo-att-2", date: today, siteId: "Boutique", employeNom: "Samira", role: "vendeur", statut: "present", salaireJourDa: 1500, avanceDa: 500, prisAuTiroir: true },
  ];
}
export type SupplierDebtEntry = { id: string; fournisseurNom: string; telephone?: string; categorie: string; montantTotalDa: number; montantRegleDa: number; dateEcheance: string | null; statut: "ouvert" | "solde"; note?: string };
export function computeNetTreasuryPosition(p: { cashOnHandDa: number; bankBalanceDa: number; clientCreditsDa: number; supplierDebts: readonly SupplierDebtEntry[]; today: string }) {
  const cash = cents(p.cashOnHandDa), bank = cents(p.bankBalanceDa), credits = cents(positive(p.clientCreditsDa));
  let debts = 0, overdue = 0, overdueCount = 0;
  for (const d of p.supplierDebts) {
    if (d.statut === "solde") continue;
    const remain = Math.max(0, cents(d.montantTotalDa) - cents(d.montantRegleDa));
    debts += remain;
    if (remain && d.dateEcheance && d.dateEcheance < p.today) { overdue += remain; overdueCount++; }
  }
  const net = cash + bank + credits - debts;
  const status = net < 0 || overdue > cash + bank ? "tension" : overdueCount || net < 5000000 ? "vigilance" : "confort";
  return { cashOnHandDa: cash / 100, bankBalanceDa: bank / 100, clientCreditsDa: credits / 100, supplierDebtsOpenDa: debts / 100, overdueSupplierDebtsDa: overdue / 100, overdueCount, netTreasuryDa: net / 100, status };
}
export function starterDemoSupplierDebts(today: string): SupplierDebtEntry[] {
  return [
    { id: "demo-sup-1", fournisseurNom: "Grossiste laitier Oran", categorie: "Beurre & Crème", montantTotalDa: 68000, montantRegleDa: 30000, dateEcheance: plusJours(today, 4), statut: "ouvert" },
    { id: "demo-sup-2", fournisseurNom: "Minoterie El-Baha", categorie: "Farine & Sucre", montantTotalDa: 42000, montantRegleDa: 15000, dateEcheance: plusJours(today, -2), statut: "ouvert" },
    { id: "demo-sup-3", fournisseurNom: "ChocoPro", categorie: "Chocolat", montantTotalDa: 54000, montantRegleDa: 54000, dateEcheance: plusJours(today, -7), statut: "solde" },
  ];
}

export type ThermalWidthMm = 58 | 80;
const ascii = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/œ/g, "oe").replace(/Œ/g, "OE").replace(/[’]/g, "'").replace(/[–—]/g, "-").replace(/[^\x20-\x7e]/g, " ");
function wrap(s: string, cols: number): string[] {
  const clean = ascii(s);
  return clean.match(new RegExp(`.{1,${cols}}`, "g")) ?? [""];
}
function twoCols(left: string, right: string, cols: number) {
  const l = ascii(left), r = ascii(right);
  return l.length + r.length + 1 <= cols ? `${l}${" ".repeat(cols - l.length - r.length)}${r}` : `${wrap(l, cols).join("\n")}\n${r.padStart(Math.min(cols, r.length + cols), " ")}`;
}
function escPos(lines: string[]): Uint8Array {
  // Seuls les octets de contrôle codés ici sont admis. Les données utilisateur sont déjà nettoyées.
  const text = lines.join("\n") + "\n\n\n";
  return new Uint8Array([0x1b, 0x40, ...Array.from(text, c => c.charCodeAt(0)), 0x1d, 0x56, 0x42, 0]);
}
export function buildEscPosSaleReceipt(p: { widthMm: ThermalWidthMm; shopName: string; shopAddress?: string; shopPhone?: string; numero?: string; dateStr: string; timeStr: string; lines: readonly { label: string; qty: number; unit?: string; totalDa?: number }[]; totalDa: number; modePaiement?: string; footer?: string }): Uint8Array {
  const cols = p.widthMm === 58 ? 32 : 48, sep = "-".repeat(cols);
  const lines = [ascii(p.shopName.toUpperCase()), ...wrap(p.shopAddress ?? "", cols), ascii(p.shopPhone ?? ""), ascii(`Ticket ${p.numero ?? ""}`), sep, twoCols(p.dateStr, p.timeStr, cols), sep];
  for (const l of p.lines) lines.push(twoCols(`${l.qty} ${l.unit ?? ""} x ${l.label}`, l.totalDa === undefined ? "" : da(l.totalDa), cols));
  return escPos([...lines, sep, twoCols("TOTAL A PAYER", da(p.totalDa), cols), twoCols("Reglement", ascii(p.modePaiement ?? ""), cols), sep, ...wrap(p.footer ?? "Merci de votre visite !", cols)]);
}
export function buildEscPosKitchenTicket(p: { widthMm: ThermalWidthMm; shopName: string; numero: string; clientNom: string; eventDate: string; nbParts: number; statut: string; notes?: string }): Uint8Array {
  const cols = p.widthMm === 58 ? 32 : 48;
  return escPos(["BON CUISINE / LABO", ascii(p.shopName), "=".repeat(cols), ...wrap(`CMD: ${p.numero}`, cols), ...wrap(`RETRAIT: ${p.eventDate}`, cols), ascii(`PARTS: ${p.nbParts}`), ...wrap(`Client: ${p.clientNom}`, cols), ascii(`Statut: ${p.statut}`), ...wrap(p.notes ?? "", cols), "[ ] Montage [ ] Deco [ ] Boite"]);
}
export type ScaleBarcodeParsed = { valid: true; kind: "weight" | "price" | "standard"; raw: string; productCode: string; weightKg: number | null; priceDa: number | null } | { valid: false; raw: string; reason: string };
export function computeEan13CheckDigit(first12: string): number {
  if (!/^\d{12}$/.test(first12)) throw new Error("EAN-13 : 12 chiffres requis avant la clé.");
  const sum = [...first12].reduce((s, d, i) => s + Number(d) * (i % 2 ? 3 : 1), 0);
  return (10 - sum % 10) % 10;
}
export function parseScaleBarcode(rawInput: string): ScaleBarcodeParsed {
  const raw = rawInput.trim();
  if (!/^\d{13}$/.test(raw)) return { valid: false, raw, reason: "Un EAN-13 doit contenir exactement 13 chiffres." };
  if (computeEan13CheckDigit(raw.slice(0, 12)) !== Number(raw[12])) return { valid: false, raw, reason: "Clé de contrôle EAN-13 invalide." };
  const prefix = Number(raw.slice(0, 2)), value = Number(raw.slice(7, 12));
  if (prefix >= 20 && prefix <= 29) {
    if (!value) return { valid: false, raw, reason: "Étiquette balance à poids/prix nul." };
    return { valid: true, kind: prefix <= 24 ? "weight" : "price", raw, productCode: raw.slice(2, 7), weightKg: prefix <= 24 ? value / 1000 : null, priceDa: prefix > 24 ? value : null };
  }
  return { valid: true, kind: "standard", raw, productCode: raw, weightKg: null, priceDa: null };
}

export type SignedTransferLine = { articleId: string; articleNom: string; unite: string; qtySent: number; qtyReceived: number | null };
export type SignedTransferSlip = { id: string; date: string; fromSiteId: string; fromSiteLabel: string; toSiteId: string; toSiteLabel: string; statut: "envoye_labo" | "recu_conforme" | "ecart_signale"; signedByLabo: string; signedByBoutique: string | null; createdAt: string; receivedAt: string | null; lines: SignedTransferLine[] };
export function computeTransferDiscrepancies(slips: readonly SignedTransferSlip[]) {
  return slips.flatMap(s => s.lines.flatMap(l => {
    if (l.qtyReceived === null) return [];
    const delta = round(l.qtyReceived - l.qtySent, 3);
    return Math.abs(delta) < .0005 ? [] : [{ slipId: s.id, toSiteLabel: s.toSiteLabel, articleId: l.articleId, articleNom: l.articleNom, qtySent: l.qtySent, qtyReceived: l.qtyReceived, delta }];
  }));
}
export type WeatherCondition = "normal" | "chaud" | "frais_pluie";
export type SeasonalEventDz = "aucun" | "vendredi_famille" | "ramadan" | "aid" | "mawlid";
export type ProductionForecastItem = { articleId: string; articleNom: string; unite: string; sameWeekdaySold: number; avgDailySold: number; recentWasteQty: number; recommendedQty: number; multiplier: number; explanation: string };
export function buildProductionForecast(p: { today: string; sales: readonly MultiShopSale[]; closings: readonly MultiShopClosing[]; articles: readonly StockArticle[]; weather: WeatherCondition; eventDz: SeasonalEventDz; siteId?: string | null }): ProductionForecastItem[] {
  const since = plusJours(p.today, -27), tomorrow = plusJours(p.today, 1), dow = new Date(`${tomorrow}T12:00:00Z`).getUTCDay();
  const eligible = p.sales.filter(s => (!p.siteId || s.siteId === p.siteId) && s.date.slice(0, 10) >= since && s.date.slice(0, 10) <= p.today);
  if (!eligible.length) return [];
  const firstDay = eligible.reduce((d, s) => s.date.slice(0, 10) < d ? s.date.slice(0, 10) : d, p.today);
  const dayCount = Math.round((Date.parse(p.today) - Date.parse(firstDay)) / 86400000) + 1;
  let sameDays = 0;
  for (let i = 0; i < dayCount; i++) if (new Date(`${plusJours(firstDay, i)}T12:00:00Z`).getUTCDay() === dow) sameDays++;
  const agg = new Map<string, { qty: number; same: number }>();
  for (const s of eligible) {
    const same = new Date(`${s.date.slice(0, 10)}T12:00:00Z`).getUTCDay() === dow;
    for (const l of s.lignes) {
      const a = agg.get(l.articleId) ?? { qty: 0, same: 0 };
      a.qty += positive(l.qty); if (same) a.same += positive(l.qty); agg.set(l.articleId, a);
    }
  }
  const latest = new Map<string, MultiShopClosing>();
  for (const c of p.closings) {
    if ((p.siteId && c.siteId !== p.siteId) || c.date < since || c.date > p.today) continue;
    const key = `${c.siteId}:${c.date.slice(0, 10)}`;
    if (!latest.has(key) || latest.get(key)!.revision < c.revision) latest.set(key, c);
  }
  const wastes = new Map<string, number>();
  for (const c of latest.values()) for (const l of c.lignes ?? []) if (l.articleId) wastes.set(l.articleId, (wastes.get(l.articleId) ?? 0) + positive(l.jete ?? 0) + positive(l.casse ?? 0));
  const wf = p.weather === "chaud" ? .92 : p.weather === "frais_pluie" ? 1.12 : 1;
  const ef = p.eventDz === "aid" ? 1.55 : p.eventDz === "ramadan" ? 1.35 : p.eventDz === "mawlid" ? 1.25 : p.eventDz === "vendredi_famille" || dow === 5 ? 1.18 : 1;
  return p.articles.flatMap(a => {
    const s = agg.get(a.id); if (!s || s.qty <= 0 || a.niveau !== "produit") return [];
    const avg = s.qty / dayCount, same = sameDays ? s.same / sameDays : avg, waste = wastes.get(a.id) ?? 0;
    const multiplier = round(wf * ef * (waste / s.qty >= .12 ? .9 : 1));
    const qty = Math.max(0, Math.ceil(same * multiplier));
    return [{ articleId: a.id, articleNom: a.nom, unite: a.unite, sameWeekdaySold: round(same, 1), avgDailySold: round(avg, 1), recentWasteQty: round(waste, 3), recommendedQty: qty, multiplier, explanation: `Moyenne même jour : ${round(same, 1)} · ${round(waste, 1)} pertes sur ${dayCount} j → produire ${qty}. Estimation à valider au labo.` }];
  }).sort((a, b) => b.recommendedQty - a.recommendedQty).slice(0, 12);
}
export function normalizeDzPhone(phone: string): string | null {
  const d = phone.replace(/[\s().-]/g, "").replace(/^\+/, "").replace(/^00213/, "213");
  if (/^0[5-7]\d{8}$/.test(d)) return `213${d.slice(1)}`;
  if (/^213[5-7]\d{8}$/.test(d)) return d;
  return null;
}
export function buildOwnerEveningDigest(p: { shopName: string; today: string; boutiques: readonly { label: string; revenueTodayDa: number; closedToday: boolean }[]; totalTodayDa: number; cashDa: number; cardDa: number; transferDa: number; cashVarianceDa: number; wasteValueDa: number; breakEvenDailyDa: number | null; advancesTodayDa?: number; phone?: string }) {
  const coverage = p.breakEvenDailyDa && p.breakEvenDailyDa > 0 ? `${Math.round(p.totalTodayDa / p.breakEvenDailyDa * 100)} %` : "Non paramétré";
  const text = [`📊 Bilan du soir — ${p.shopName} (${p.today})`, `💰 CA du jour : ${da(p.totalTodayDa)} · Point Mort couvert : ${coverage}`, ...p.boutiques.map(b => `• ${b.label} : ${da(b.revenueTodayDa)} (${b.closedToday ? "Clôturée" : "En cours"})`), `💵 Espèces : ${da(p.cashDa)} · CIB : ${da(p.cardDa)} · Virement : ${da(p.transferDa)}`, `⚖️ Écart caisse : ${da(p.cashVarianceDa)} · Pertes du jour : ${da(p.wasteValueDa)}`, `💸 Avances tiroir du jour : ${da(p.advancesTodayDa ?? 0)}`].join("\n");
  return { text, whatsappUrl: `https://wa.me/${normalizeDzPhone(p.phone ?? "") ?? ""}?text=${encodeURIComponent(text)}` };
}
export type ShiftName = "matin" | "soir";
export function detectShiftFromIso(date: string): ShiftName | null {
  if (!/T\d{2}:\d{2}/.test(date) || !Number.isFinite(Date.parse(date))) return null;
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Algiers", hour: "2-digit", hourCycle: "h23" }).format(new Date(date)));
  return hour < 14 ? "matin" : "soir";
}
export function computeShiftPerformance(p: { sales: readonly (MultiShopSale & { shift?: ShiftName | null; sellerName?: string })[]; closings: readonly MultiShopClosing[]; siteId?: string | null }) {
  return (["matin", "soir"] as const).map(shift => {
    const selected = p.sales.filter(s => (!p.siteId || s.siteId === p.siteId) && (s.shift ?? detectShiftFromIso(s.date)) === shift);
    const tickets = selected.reduce((s, r) => s + (r.ticketCount ?? 1), 0), revenueDa = selected.reduce((s, r) => s + cents(positive(r.totalTTC)), 0) / 100;
    const all = p.sales.filter(s => !p.siteId || s.siteId === p.siteId).reduce((s, r) => s + cents(positive(r.totalTTC)), 0) / 100;
    // Une clôture journalière ne prouve pas la responsabilité d'un shift. Ne pas inventer de score.
    const closings = p.closings.filter(c => (!p.siteId || c.siteId === p.siteId) && c.shift === shift && typeof c.caisseBilan?.ecart === "number");
    const reliabilityScore = closings.length ? Math.max(0, 100 - Math.round(closings.filter(c => Math.abs(c.caisseBilan?.ecart ?? 0) > 200).length / closings.length * 100)) : null;
    return { shift, label: shift === "matin" ? "Équipe Matin (06h–14h)" : "Équipe Soir (14h–22h)", tickets, revenueDa, avgBasketDa: tickets ? round(revenueDa / tickets) : 0, revenueSharePct: all ? round(revenueDa / all * 100, 1) : 0, reliabilityScore, statusLabel: reliabilityScore === null ? "Clôture par shift non disponible" : reliabilityScore >= 90 ? "Très fiable" : reliabilityScore >= 75 ? "À suivre" : "Écarts fréquents" };
  });
}
export type VitrineRestockAlert = { id: string; siteId: string; siteLabel: string; articleId: string; articleNom: string; qtyRequested: number; currentStock: number; statut: "en_attente" | "en_preparation" | "envoye"; createdAt: string; createdBy: string };
export type CustomerCrmRecord = { id: string; nom: string; telephone: string; visites: number; totalDepenseDa: number; points: number; evenementLabel?: string; evenementDate?: string | null; dernierAchat?: string };
export function applyLoyaltyPurchase(client: CustomerCrmRecord, amount: number, date: string): CustomerCrmRecord {
  const total = (cents(client.totalDepenseDa) + cents(positive(amount))) / 100;
  return { ...client, visites: client.visites + 1, totalDepenseDa: total, points: Math.floor(total / 200), dernierAchat: date };
}
export function findUpcomingAnniversaryReminders(clients: readonly CustomerCrmRecord[], today: string, shopName: string, lookaheadDays = 10) {
  const base = new Date(`${today}T12:00:00Z`);
  return clients.flatMap(client => {
    const mmdd = client.evenementDate?.slice(-5);
    if (!mmdd || !/^\d{2}-\d{2}$/.test(mmdd)) return [];
    let next: Date | null = null;
    for (let y = base.getUTCFullYear(); y <= base.getUTCFullYear() + 4; y++) {
      const iso = `${y}-${mmdd}`, candidate = new Date(`${iso}T12:00:00Z`);
      if (Number.isFinite(candidate.getTime()) && candidate.toISOString().slice(0, 10) === iso && candidate >= base) { next = candidate; break; }
    }
    if (!next) return [];
    const daysUntil = Math.round((next.getTime() - base.getTime()) / 86400000), phone = normalizeDzPhone(client.telephone);
    if (daysUntil > lookaheadDays || !phone) return [];
    const nextEventIso = next.toISOString().slice(0, 10), messagePreview = `Bonjour ${client.nom}, l’équipe de ${shopName} vous propose de réserver votre gâteau pour ${client.evenementLabel || "votre événement"} (${nextEventIso}). Souhaitez-vous en discuter ? 🎂`;
    return [{ client, daysUntil, nextEventIso, messagePreview, whatsappUrl: `https://wa.me/${phone}?text=${encodeURIComponent(messagePreview)}` }];
  }).sort((a, b) => a.daysUntil - b.daysUntil);
}
export function starterDemoCrmClients(today: string): CustomerCrmRecord[] {
  return [{ id: "demo-crm-1", nom: "Mme Benali", telephone: "0550 12 45 78", visites: 14, totalDepenseDa: 38400, points: 192, evenementLabel: "Anniversaire Amine", evenementDate: plusJours(today, 8), dernierAchat: today }, { id: "demo-crm-2", nom: "Café Le Palmier", telephone: "0662 44 18 90", visites: 26, totalDepenseDa: 112000, points: 560, evenementLabel: "Plateau mensuel", evenementDate: plusJours(today, 4), dernierAchat: today }];
}
