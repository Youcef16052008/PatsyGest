/**
 * Calculs de caisse adaptés du playbook Part 2.
 * Moteur local sur flux normalisés du même périmètre client/site/jour.
 * Les contrôles SQL de rôle et la clôture serveur restent autoritaires.
 */

export interface PaymentDetailItem {
  mode: string;
  montant: number;
}

export interface CanonicalSaleInput {
  id?: string;
  totalTtc: number;
  modePaiement?: string | null;
  paiementsDetail?: unknown;
  venteACredit?: boolean | null;
  timbreFiscalDa?: number | null;
}

export interface CanonicalAvoirInput {
  totalTtc: number;
  /** Vente d'origine (éventuellement antérieure au jour) pour plafonner le cash remboursable. */
  venteInitiale?: CanonicalSaleInput;
  venteId?: string;
  modeRetour?: string | null;
  montantRembourse?: number | null;
  /** Optionnel : mode de paiement initial (si non fourni et modeRetour !== "echange", impacte espèces par défaut). */
  modeRemboursement?: string | null;
}

export interface CanonicalCreditPaymentInput {
  montantDa: number;
  modeReglement?: string | null;
}

export interface CanonicalDrawerOutInput {
  amountDa: number;
  category?: string | null;
}

export interface CanonicalCakePaymentInput {
  montantDa: number;
  type?: string | null;
  modePaiement?: string | null;
  dateDz?: string | null;
  at?: string | null;
}

export interface CanonicalCautionMovementInput { montantDa: number; type: "encaissement" | "restitution"; modePaiement?: string | null; dateDz?: string | null; at?: string | null; }

export interface PaymentBreakdownDa {
  especes: number;
  carte: number;
  mobile: number;
  chequeVirement: number;
  credit: number;
  inconnu: number;
}

export interface DailyCashSynthese {
  fondInitialDa: number;
  ventesBrutTtcDa: number;
  avoirsTtcDa: number;
  caNetTtcDa: number;
  ventesEspecesDa: number;
  ventesCarteDa: number;
  ventesMobileDa: number;
  ventesChequeVirementDa: number;
  ventesCreditDa: number;
  timbreFiscalDa: number;
  reglementsCreditsEspecesDa: number;
  avoirsEspecesDa: number;
  cakesAcomptesEspecesDa: number;
  cakesSoldesEspecesDa: number;
  cakesEncaissementsEspecesDa: number;
  cakesEncaissementsCarteDa: number;
  cakesEncaissementsMobileDa: number;
  cakesEncaissementsChequeDa: number;
  cakesRemboursementsEspecesDa: number;
  cakesEncaissementsTtcDa: number;
  cautionsEncaisseesEspecesDa: number;
  cautionsRestitueesEspecesDa: number;
  cautionsNetEspecesDa: number;
  sortiesMarcheDa: number;
  sortiesAvancesDa: number;
  sortiesPatronDa: number;
  sortiesTiroirDa: number;
  avancesSalarialesDa: number;
  especesAttenduesHorsTimbreDa: number;
  especesAttenduesDa: number;
  attenduTiroirHorsTimbreDa: number;
  attenduTiroirDa: number;
  ticketsCount: number;
}

function round2(n: number): number {
  if (!Number.isFinite(n) || !Number.isSafeInteger(Math.round(n * 100))) throw new Error("Montant financier hors précision sûre.");
  return Math.round(n * 100) / 100;
}

export function normalizePaymentMode(raw: string | null | undefined): string {
  const s = (raw ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();
  if (s === "especes" || s === "espece" || s === "cash" || s === "liquide") return "especes";
  if (s === "carte" || s === "cb" || s === "cib" || s === "edahabia" || s === "tpe") return "carte";
  if (s === "mobile" || s === "baridimob" || s === "baridi_mob" || s === "ccp") return "mobile";
  if (s === "cheque" || s === "virement" || s === "cheque_virement") return "cheque_virement";
  if (s === "credit" || s === "dette" || s === "compte_client") return "credit";
  if (s === "mixte") return "mixte";
  return s || "inconnu";
}

function parsePaiementsDetailArray(raw: unknown): PaymentDetailItem[] | null {
  let source = raw;
  if (typeof raw === "string") {
    try { source = JSON.parse(raw); } catch { return null; }
  }
  if (!Array.isArray(source) || source.length === 0) return null;
  const items: PaymentDetailItem[] = [];
  for (const item of source) {
    if (!item || typeof item !== "object") return null;
    const rec = item as Record<string, unknown>;
    const mode = typeof rec.mode === "string" ? rec.mode : "";
    const amount = rec.amountDa ?? rec.montant ?? rec.amount;
    if (typeof amount !== "number" && typeof amount !== "string") return null;
    if (typeof amount === "string" && !amount.trim()) return null;
    const montant = Number(amount);
    if (!Number.isFinite(montant) || montant <= 0) return null;
    items.push({ mode, montant: round2(montant) });
  }
  return items;
}

/**
 * Une vente crédit ne produit jamais de cash même si son ancien détail en contient.
 * Sinon ventilation stricte du détail JSONB, puis repli sur le mode historique.
 * Aligne strictement ML-13 : sépare espèces, carte, mobile (BaridiMob), chèque/virement et crédit.
 */
export function extractSalePaymentBreakdown(sale: CanonicalSaleInput): PaymentBreakdownDa {
  const breakdown: PaymentBreakdownDa = {
    especes: 0,
    carte: 0,
    mobile: 0,
    chequeVirement: 0,
    credit: 0,
    inconnu: 0,
  };

  const totalTtc = round2(Math.max(0, Number(sale.totalTtc ?? 0)));
  if (sale.venteACredit) {
    breakdown.credit = totalTtc;
    return breakdown;
  }

  const detail = parsePaiementsDetailArray(sale.paiementsDetail);

  const hasDetail = sale.paiementsDetail != null && sale.paiementsDetail !== "" &&
    !(Array.isArray(sale.paiementsDetail) && sale.paiementsDetail.length === 0) &&
    !(typeof sale.paiementsDetail === "string" && sale.paiementsDetail.trim() === "[]");
  if (hasDetail && (!detail || Math.round(detail.reduce((sum, p) => sum + p.montant, 0) * 100) !== Math.round(totalTtc * 100))) {
    // Une ventilation incohérente ne doit jamais gonfler le tiroir.
    breakdown.inconnu = totalTtc;
    return breakdown;
  }
  if (detail) {
    for (const part of detail) {
      const m = normalizePaymentMode(part.mode);
      if (m === "especes") breakdown.especes = round2(breakdown.especes + part.montant);
      else if (m === "carte") breakdown.carte = round2(breakdown.carte + part.montant);
      else if (m === "mobile") breakdown.mobile = round2(breakdown.mobile + part.montant);
      else if (m === "cheque_virement") breakdown.chequeVirement = round2(breakdown.chequeVirement + part.montant);
      else if (m === "credit") breakdown.credit = round2(breakdown.credit + part.montant);
      else breakdown.inconnu = round2(breakdown.inconnu + part.montant);
    }
    return breakdown;
  }


  const mode = normalizePaymentMode(sale.modePaiement);
  if (mode === "especes") breakdown.especes = totalTtc;
  else if (mode === "carte") breakdown.carte = totalTtc;
  else if (mode === "mobile") breakdown.mobile = totalTtc;
  else if (mode === "cheque_virement") breakdown.chequeVirement = totalTtc;
  else if (mode === "credit") breakdown.credit = totalTtc;
  else if (mode === "mixte") {
    // Mixte sans détail : traité en inconnu pour ne pas gonfler artificiellement les espèces.
    breakdown.inconnu = totalTtc;
  } else {
    breakdown.inconnu = totalTtc;
  }

  return breakdown;
}

export interface ComputeDailyCashTruthInput {
  fondInitialDa?: number;
  ventes: CanonicalSaleInput[];
  avoirs?: CanonicalAvoirInput[];
  reglementsCredits?: CanonicalCreditPaymentInput[];
  cakesPayments?: CanonicalCakePaymentInput[];
  cautionMovements?: CanonicalCautionMovementInput[];
  /** Si fourni (YYYY-MM-DD), filtre `cakesPayments` sur ce jour exact (évite tout double-compte J1/J5). */
  targetDateDz?: string;
  sortiesTiroir?: CanonicalDrawerOutInput[];
  /** Avances distinctes des sortiesTiroir : ne pas fournir deux fois le même mouvement. */
  avancesSalarialesDa?: number;
  /** Ajoute le timbre au tiroir seulement, jamais au CA (défaut : true). */
  inclureTimbre?: boolean;
}

/**
 * Calcule la synthèse journalière canonique d'un site (modèle local à comparer avec
 * `public.patisgest_synthese_jour_caisse`).
 *
 * Règles métier (Track 1.3 + ML-09..15 + ML-17) :
 * - CA Brut TTC = somme(ventes.totalTtc)
 * - Avoirs TTC = somme(avoirs où modeRetour !== 'echange')
 * - Encaissements gâteaux TTC = somme(acomptes + soldes − remboursements datés du jour)
 * - CA Net TTC = CA Brut TTC - Avoirs TTC + Encaissements gâteaux TTC (timbre fiscal exclu du CA)
 * - Espèces attendues hors timbre = ventesEspeces + reglementsCreditsEspeces + cakesEncaissementsEspeces - avoirsEspeces - cakesRemboursementsEspeces - sortiesTiroir - avancesSalariales
 * - Attendu tiroir hors timbre = fondInitial + especesAttenduesHorsTimbre
 * - Attendu tiroir (avec timbre LF 2026) = attenduTiroirHorsTimbre + timbreFiscal
 */
export function computeDailyCashTruth(input: ComputeDailyCashTruthInput): DailyCashSynthese {
  // Les listes sont déjà filtrées sur le même client/site/jour par le lecteur.
  // Ne pas transformer une source financière corrompue en un zéro rassurant.
  const money = (n: number | null | undefined, signed = false) => {
    if (n == null) return;
    if (typeof n !== "number" || !Number.isFinite(n) || !Number.isSafeInteger(Math.round(n * 100)) || (!signed && n < 0)) {
      throw new Error("Montant financier invalide.");
    }
  };
  money(input.fondInitialDa); money(input.avancesSalarialesDa);
  for (const v of input.ventes) { money(v.totalTtc ?? NaN); money(v.timbreFiscalDa); }
  for (const a of input.avoirs ?? []) { money(a.totalTtc ?? NaN); money(a.montantRembourse); }
  for (const r of input.reglementsCredits ?? []) money(r.montantDa ?? NaN);
  for (const c of input.cautionMovements ?? []) { money(c.montantDa ?? NaN); if (c.type !== "encaissement" && c.type !== "restitution") throw new Error("Type de caution invalide."); }
  for (const o of input.sortiesTiroir ?? []) money(o.amountDa ?? NaN);
  for (const c of input.cakesPayments ?? []) {
    money(c.montantDa ?? NaN, true);
    if (c.type === "remboursement_acompte" && c.montantDa > 0) throw new Error("Un remboursement gâteau doit être négatif.");
  }
  if (input.targetDateDz && (!/^\d{4}-\d{2}-\d{2}$/.test(input.targetDateDz) || !Number.isFinite(Date.parse(input.targetDateDz)) || new Date(input.targetDateDz).toISOString().slice(0, 10) !== input.targetDateDz)) {
    throw new Error("Journée de caisse invalide.");
  }

  const fondInitialDa = round2(Math.max(0, Number(input.fondInitialDa ?? 0)));
  let ventesBrutTtcDa = 0;
  let ventesEspecesDa = 0;
  let ventesCarteDa = 0;
  let ventesMobileDa = 0;
  let ventesChequeVirementDa = 0;
  let ventesCreditDa = 0;
  let timbreFiscalDa = 0;

  for (const v of input.ventes) {
    const ttc = round2(Math.max(0, Number(v.totalTtc ?? 0)));
    ventesBrutTtcDa = round2(ventesBrutTtcDa + ttc);
    timbreFiscalDa = round2(timbreFiscalDa + Math.max(0, Number(v.timbreFiscalDa ?? 0)));
    const b = extractSalePaymentBreakdown(v);
    ventesEspecesDa = round2(ventesEspecesDa + b.especes);
    ventesCarteDa = round2(ventesCarteDa + b.carte);
    ventesMobileDa = round2(ventesMobileDa + b.mobile);
    ventesChequeVirementDa = round2(ventesChequeVirementDa + b.chequeVirement);
    ventesCreditDa = round2(ventesCreditDa + b.credit);
  }

  let avoirsTtcDa = 0;
  let avoirsEspecesDa = 0;
  const cashRefunds = new Map<string, { total: number; cap: number }>();
  for (const a of input.avoirs ?? []) {
    const modeRetour = (a.modeRetour ?? "").trim().toLowerCase();
    if (modeRetour === "echange") continue;
    const ttc = round2(Math.max(0, Number(a.totalTtc ?? 0)));
    const remb =
      a.montantRembourse !== undefined && a.montantRembourse !== null
        ? round2(Math.max(0, Number(a.montantRembourse)))
        : ttc;
    avoirsTtcDa = round2(avoirsTtcDa + ttc);
    const original = a.venteInitiale ?? input.ventes.find(v => v.id && v.id === a.venteId);
    if (original) {
      money(original.totalTtc ?? NaN);
      const cap = extractSalePaymentBreakdown(original).especes;
      const key = a.venteId ?? original.id;
      if (!key) throw new Error("Identifiant de vente requis pour plafonner les avoirs.");
      const group = cashRefunds.get(key) ?? { total: 0, cap };
      if (group.cap !== cap) throw new Error("Vente d'origine incohérente entre avoirs.");
      group.total = round2(group.total + remb);
      cashRefunds.set(key, group);
      continue;
    }
    if (a.venteId) throw new Error("Vente d'origine manquante pour l'avoir.");
    const modeRemb = normalizePaymentMode(a.modeRemboursement ?? "especes");
    if (modeRemb === "especes") {
      avoirsEspecesDa = round2(avoirsEspecesDa + remb);
    }
  }

  for (const group of cashRefunds.values()) avoirsEspecesDa = round2(avoirsEspecesDa + Math.min(group.total, group.cap));

  let reglementsCreditsEspecesDa = 0;
  for (const r of input.reglementsCredits ?? []) {
    const mode = normalizePaymentMode(r.modeReglement ?? "especes");
    if (mode === "especes") {
      reglementsCreditsEspecesDa = round2(
        reglementsCreditsEspecesDa + Math.max(0, Number(r.montantDa ?? 0))
      );
    }
  }

  let cakesAcomptesEspecesDa = 0;
  let cakesSoldesEspecesDa = 0;
  let cakesEncaissementsEspecesDa = 0;
  let cakesEncaissementsCarteDa = 0;
  let cakesEncaissementsMobileDa = 0;
  let cakesEncaissementsChequeDa = 0;
  let cakesRemboursementsEspecesDa = 0;
  let cakesEncaissementsTtcDa = 0;

  for (const p of input.cakesPayments ?? []) {
    if (input.targetDateDz) {
      const payDay =
        (typeof p.dateDz === "string" && /^\d{4}-\d{2}-\d{2}$/.test(p.dateDz)
          ? p.dateDz
          : typeof p.at === "string" && /(?:Z|[+-]\d{2}:\d{2})$/.test(p.at) && Number.isFinite(Date.parse(p.at))
            // Journée algérienne UTC+1, pas la date UTC du timestamp.
            ? new Date(Date.parse(p.at) + 3_600_000).toISOString().slice(0, 10)
            : null);
      if (payDay !== input.targetDateDz) continue;
    }
    const rawAmt = Number(p.montantDa ?? 0);
    if (!Number.isFinite(rawAmt) || rawAmt === 0) continue;
    const typePay = (p.type ?? (rawAmt < 0 ? "remboursement_acompte" : "acompte")).trim().toLowerCase();
    const modePay = normalizePaymentMode(p.modePaiement ?? "especes");
    if (typePay === "remboursement_acompte" || rawAmt < 0) {
      const absAmt = round2(Math.abs(rawAmt));
      cakesEncaissementsTtcDa = round2(cakesEncaissementsTtcDa - absAmt);
      if (modePay === "especes") {
        cakesRemboursementsEspecesDa = round2(cakesRemboursementsEspecesDa + absAmt);
      }
    } else {
      const amt = round2(rawAmt);
      cakesEncaissementsTtcDa = round2(cakesEncaissementsTtcDa + amt);
      if (modePay === "especes") {
        cakesEncaissementsEspecesDa = round2(cakesEncaissementsEspecesDa + amt);
        if (typePay === "acompte") cakesAcomptesEspecesDa = round2(cakesAcomptesEspecesDa + amt);
        else cakesSoldesEspecesDa = round2(cakesSoldesEspecesDa + amt);
      } else if (modePay === "carte") {
        cakesEncaissementsCarteDa = round2(cakesEncaissementsCarteDa + amt);
      } else if (modePay === "mobile") {
        cakesEncaissementsMobileDa = round2(cakesEncaissementsMobileDa + amt);
      } else if (modePay === "cheque_virement") {
        cakesEncaissementsChequeDa = round2(cakesEncaissementsChequeDa + amt);
      }
    }
  }

  let cautionsEncaisseesEspecesDa = 0;
  let cautionsRestitueesEspecesDa = 0;
  for (const c of input.cautionMovements ?? []) {
    if (input.targetDateDz) {
      const day = typeof c.dateDz === "string" && /^\d{4}-\d{2}-\d{2}$/.test(c.dateDz) ? c.dateDz : typeof c.at === "string" && /(?:Z|[+-]\d{2}:\d{2})$/.test(c.at) && Number.isFinite(Date.parse(c.at)) ? new Date(Date.parse(c.at) + 3_600_000).toISOString().slice(0, 10) : null;
      if (day !== input.targetDateDz) continue;
    }
    if (normalizePaymentMode(c.modePaiement ?? "especes") !== "especes") continue;
    if (c.type === "restitution") cautionsRestitueesEspecesDa = round2(cautionsRestitueesEspecesDa + c.montantDa);
    else cautionsEncaisseesEspecesDa = round2(cautionsEncaisseesEspecesDa + c.montantDa);
  }
  const cautionsNetEspecesDa = round2(cautionsEncaisseesEspecesDa - cautionsRestitueesEspecesDa);

  let sortiesMarcheDa = 0;
  let sortiesAvancesDa = 0;
  let sortiesPatronDa = 0;
  let sortiesTiroirDa = 0;
  for (const s of input.sortiesTiroir ?? []) {
    const amt = round2(Math.max(0, Number(s.amountDa ?? 0)));
    if (amt <= 0) continue;
    sortiesTiroirDa = round2(sortiesTiroirDa + amt);
    const cat = (s.category ?? "").trim().toLowerCase();
    if (cat === "avance_employe" || cat === "avance_ouvrier") sortiesAvancesDa = round2(sortiesAvancesDa + amt);
    else if (cat === "retrait_patron") sortiesPatronDa = round2(sortiesPatronDa + amt);
    else sortiesMarcheDa = round2(sortiesMarcheDa + amt);
  }

  const avancesSalarialesDa = round2(Math.max(0, Number(input.avancesSalarialesDa ?? 0)));
  const caNetTtcDa = round2(ventesBrutTtcDa - avoirsTtcDa + cakesEncaissementsTtcDa);
  const { especesAttenduesHorsTimbreDa, especesAttenduesDa, attenduTiroirHorsTimbreDa, attenduTiroirDa } = computeDrawerTotals({
    fondInitialDa, ventesEspecesDa, reglementsCreditsEspecesDa,
    cakesEncaissementsEspecesDa, avoirsEspecesDa, cakesRemboursementsEspecesDa,
    sortiesTiroirDa, avancesSalarialesDa, timbreFiscalDa, cautionsNetEspecesDa,
  }, input.inclureTimbre);


  return {
    fondInitialDa,
    ventesBrutTtcDa,
    avoirsTtcDa,
    caNetTtcDa,
    ventesEspecesDa,
    ventesCarteDa,
    ventesMobileDa,
    ventesChequeVirementDa,
    ventesCreditDa,
    timbreFiscalDa,
    reglementsCreditsEspecesDa,
    avoirsEspecesDa,
    cakesAcomptesEspecesDa,
    cakesSoldesEspecesDa,
    cakesEncaissementsEspecesDa,
    cakesEncaissementsCarteDa,
    cakesEncaissementsMobileDa,
    cakesEncaissementsChequeDa,
    cakesRemboursementsEspecesDa,
    cakesEncaissementsTtcDa,
    cautionsEncaisseesEspecesDa,
    cautionsRestitueesEspecesDa,
    cautionsNetEspecesDa,
    sortiesMarcheDa,
    sortiesAvancesDa,
    sortiesPatronDa,
    sortiesTiroirDa,
    avancesSalarialesDa,
    especesAttenduesHorsTimbreDa,
    especesAttenduesDa,
    attenduTiroirHorsTimbreDa,
    attenduTiroirDa,
    ticketsCount: input.ventes.length,
  };
}

/**
 * Parse le JSON retourné par le RPC SQL `public.synthese_jour_caisse`
 * (ou `public.patisgest_synthese_jour_caisse`) en objet typé `DailyCashSynthese`.
 */
/** Calcul partagé avec le rapprochement historique (flux espèces agrégés connus).
 * Les montants de sorties/avances sont disjoints ; aucun flux n'est déduit ici
 * à partir d'un montant déjà net renvoyé par le serveur.
 */
export function computeDrawerTotals(flows: Pick<DailyCashSynthese,
  "fondInitialDa" | "ventesEspecesDa" | "reglementsCreditsEspecesDa" |
  "cakesEncaissementsEspecesDa" | "avoirsEspecesDa" | "cakesRemboursementsEspecesDa" |
  "sortiesTiroirDa" | "avancesSalarialesDa" | "timbreFiscalDa"> & { cautionsNetEspecesDa?: number }, inclureTimbre = true) {
  const required = ["fondInitialDa", "ventesEspecesDa", "reglementsCreditsEspecesDa", "cakesEncaissementsEspecesDa", "avoirsEspecesDa", "cakesRemboursementsEspecesDa", "sortiesTiroirDa", "avancesSalarialesDa", "timbreFiscalDa"] as const;
  for (const key of required) {
    const value = flows[key];
    if (!Number.isFinite(value) || value < 0 || !Number.isSafeInteger(Math.round(value * 100))) throw new Error("Flux espèces invalide.");
  }
  const caution = flows.cautionsNetEspecesDa ?? 0;
  if (!Number.isFinite(caution) || !Number.isSafeInteger(Math.round(caution * 100))) throw new Error("Flux cautions invalide.");
  const especesAttenduesHorsTimbreDa = round2(flows.ventesEspecesDa + flows.reglementsCreditsEspecesDa + flows.cakesEncaissementsEspecesDa + caution - flows.avoirsEspecesDa - flows.cakesRemboursementsEspecesDa - flows.sortiesTiroirDa - flows.avancesSalarialesDa);
  const especesAttenduesDa = round2(especesAttenduesHorsTimbreDa + (inclureTimbre ? flows.timbreFiscalDa : 0));
  return {
    especesAttenduesHorsTimbreDa, especesAttenduesDa,
    attenduTiroirHorsTimbreDa: round2(flows.fondInitialDa + especesAttenduesHorsTimbreDa),
    attenduTiroirDa: round2(flows.fondInitialDa + especesAttenduesDa),
  };
}

const SYNTHESIS_FIELDS = {
  fondInitialDa: "fond_ouverture",
  ventesBrutTtcDa: "ventes_brut_ttc_da",
  avoirsTtcDa: "avoirs_ttc_da",
  caNetTtcDa: "ca_net_ttc_da",
  ventesEspecesDa: "ventes_especes_da",
  ventesCarteDa: "ventes_carte_da",
  ventesMobileDa: "ventes_mobile_da",
  ventesChequeVirementDa: "ventes_cheque_virement_da",
  ventesCreditDa: "ventes_credit_da",
  timbreFiscalDa: "timbre_fiscal_da",
  reglementsCreditsEspecesDa: "reglements_credits_especes_da",
  avoirsEspecesDa: "avoirs_especes_da",
  cakesAcomptesEspecesDa: "cakes_acomptes_especes_da",
  cakesSoldesEspecesDa: "cakes_soldes_especes_da",
  cakesEncaissementsEspecesDa: "cakes_encaissements_especes_da",
  cakesEncaissementsCarteDa: "cakes_encaissements_carte_da",
  cakesEncaissementsMobileDa: "cakes_encaissements_mobile_da",
  cakesEncaissementsChequeDa: "cakes_encaissements_cheque_da",
  cakesRemboursementsEspecesDa: "cakes_remboursements_especes_da",
  cakesEncaissementsTtcDa: "cakes_encaissements_ttc_da",
  cautionsEncaisseesEspecesDa: "cautions_encaissees_especes_da",
  cautionsRestitueesEspecesDa: "cautions_restituees_especes_da",
  cautionsNetEspecesDa: "cautions_net_especes_da",
  sortiesMarcheDa: "sorties_marche_da",
  sortiesAvancesDa: "sorties_avances_da",
  sortiesPatronDa: "sorties_patron_da",
  sortiesTiroirDa: "sorties_tiroir_da",
  avancesSalarialesDa: "avances_salariales_da",
  especesAttenduesHorsTimbreDa: "especes_attendues_hors_timbre_da",
  especesAttenduesDa: "especes_attendues",
  attenduTiroirHorsTimbreDa: "attendu_tiroir_hors_timbre_da",
  attenduTiroirDa: "attendu_tiroir_da",
  ticketsCount: "tickets_count",
} as const satisfies Record<keyof DailyCashSynthese, string>;

/** Réponses 72 (sans bloc gâteaux) et 73+ complètes seulement.
 * Un champ financier manquant n'est pas une preuve de montant nul.
 */
export function parseSyntheseJourCaisse(raw: unknown, options: { allowLegacyWithoutCakes?: boolean } = {}): DailyCashSynthese | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const result = {} as DailyCashSynthese;
  const cakeKeys = Object.values(SYNTHESIS_FIELDS).filter(key => key.startsWith("cakes_"));
  const hasCakes = cakeKeys.some(key => key in r);
  if (!hasCakes && !options.allowLegacyWithoutCakes) return null;
  const signed = new Set<string>(["caNetTtcDa", "cakesEncaissementsTtcDa", "cautionsNetEspecesDa", "especesAttenduesHorsTimbreDa", "especesAttenduesDa", "attenduTiroirHorsTimbreDa", "attenduTiroirDa"]);
  const number = (value: unknown): number | null => {
    if (typeof value !== "number" && typeof value !== "string") return null;
    if (typeof value === "string" && !value.trim()) return null;
    const n = Number(value);
    return Number.isFinite(n) && Number.isSafeInteger(Math.round(n * 100)) ? n : null;
  };
  for (const [field, key] of Object.entries(SYNTHESIS_FIELDS) as [keyof DailyCashSynthese, string][]) {
    let value = r[key];
    const alias = field === "fondInitialDa" ? "fond_initial_da" : field === "especesAttenduesDa" ? "especes_attendues_da" : null;
    if (alias && key in r && alias in r && number(r[key]) !== number(r[alias])) return null;
    if (!(key in r) && alias) value = r[alias];
    if (key.startsWith("cakes_") && !hasCakes) value = 0;
    if (key.startsWith("cautions_") && !(key in r) && !Object.keys(r).some(k => k.startsWith("cautions_"))) value = 0; // version antérieure documentée
    const n = number(value);
    if (n === null || (!signed.has(field) && n < 0)) return null;
    if (field === "ticketsCount" && !Number.isSafeInteger(n)) return null;
    result[field] = field === "ticketsCount" ? n : round2(n);
  }
  const eq = (a: number, b: number) => Math.round(a * 100) === Math.round(b * 100);
  if (!eq(result.caNetTtcDa, result.ventesBrutTtcDa - result.avoirsTtcDa + result.cakesEncaissementsTtcDa)) return null;
  if (!eq(result.especesAttenduesHorsTimbreDa, result.ventesEspecesDa + result.reglementsCreditsEspecesDa + result.cakesEncaissementsEspecesDa + result.cautionsNetEspecesDa - result.avoirsEspecesDa - result.cakesRemboursementsEspecesDa - result.sortiesTiroirDa - result.avancesSalarialesDa)) return null;
  if (!eq(result.cautionsNetEspecesDa, result.cautionsEncaisseesEspecesDa - result.cautionsRestitueesEspecesDa)) return null;
  if (!eq(result.attenduTiroirDa, result.fondInitialDa + result.especesAttenduesDa) || !eq(result.attenduTiroirHorsTimbreDa, result.fondInitialDa + result.especesAttenduesHorsTimbreDa)) return null;
  if ("inclure_timbre" in r && typeof r.inclure_timbre !== "boolean") return null;
  const extra = result.especesAttenduesDa - result.especesAttenduesHorsTimbreDa;
  if (r.inclure_timbre === true ? !eq(extra, result.timbreFiscalDa) : r.inclure_timbre === false ? !eq(extra, 0) : !eq(extra, 0) && !eq(extra, result.timbreFiscalDa)) return null;
  return result;
}

/**
 * Recalcule l'attendu tiroir d'une synthèse serveur lorsqu'on ajuste le fond initial dans l'UI.
 */
export function withFondInitial(
  base: DailyCashSynthese,
  fondInitialDa: number
): DailyCashSynthese {
  if (!Number.isFinite(fondInitialDa) || fondInitialDa < 0 || !Number.isSafeInteger(Math.round(fondInitialDa * 100))) throw new Error("Fond initial invalide.");
  const f = round2(fondInitialDa);
  const delta = round2(f - base.fondInitialDa);
  return {
    ...base,
    fondInitialDa: f,
    attenduTiroirHorsTimbreDa: round2(base.attenduTiroirHorsTimbreDa + delta),
    attenduTiroirDa: round2(base.attenduTiroirDa + delta),
  };
}
