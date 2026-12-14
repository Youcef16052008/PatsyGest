/**
 * Calculs de caisse adaptés du playbook Part 2.
 * Le rapprochement utilise la ventilation des paiements ; la synthèse complète
 * reste expérimentale, non certifiée équivalente aux RPC de la chaîne active.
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
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

export function normalizePaymentMode(raw: string | null | undefined): string {
  const s = (raw ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();
  if (s === "especes" || s === "espece" || s === "cash") return "especes";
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
 * Ventilation stricte d'une vente à partir de `paiements_detail` JSONB en priorité,
 * avec repli sur `vente_a_credit` puis `mode_paiement`.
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

  if (sale.venteACredit) {
    breakdown.credit = totalTtc;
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
  /** Si fourni (YYYY-MM-DD), filtre `cakesPayments` sur ce jour exact (évite tout double-compte J1/J5). */
  targetDateDz?: string;
  sortiesTiroir?: CanonicalDrawerOutInput[];
  avancesSalarialesDa?: number;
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
  for (const a of input.avoirs ?? []) {
    const modeRetour = (a.modeRetour ?? "").trim().toLowerCase();
    if (modeRetour === "echange") continue;
    const ttc = round2(Math.max(0, Number(a.totalTtc ?? 0)));
    const remb =
      a.montantRembourse !== undefined && a.montantRembourse !== null
        ? round2(Math.max(0, Number(a.montantRembourse)))
        : ttc;
    avoirsTtcDa = round2(avoirsTtcDa + ttc);
    const modeRemb = normalizePaymentMode(a.modeRemboursement ?? "especes");
    if (modeRemb === "especes") {
      avoirsEspecesDa = round2(avoirsEspecesDa + remb);
    }
  }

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
        if (typePay === "solde") cakesSoldesEspecesDa = round2(cakesSoldesEspecesDa + amt);
        else cakesAcomptesEspecesDa = round2(cakesAcomptesEspecesDa + amt);
      } else if (modePay === "carte") {
        cakesEncaissementsCarteDa = round2(cakesEncaissementsCarteDa + amt);
      } else if (modePay === "mobile") {
        cakesEncaissementsMobileDa = round2(cakesEncaissementsMobileDa + amt);
      } else if (modePay === "cheque_virement") {
        cakesEncaissementsChequeDa = round2(cakesEncaissementsChequeDa + amt);
      }
    }
  }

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
  const especesAttenduesHorsTimbreDa = round2(
    ventesEspecesDa +
      reglementsCreditsEspecesDa +
      cakesEncaissementsEspecesDa -
      avoirsEspecesDa -
      cakesRemboursementsEspecesDa -
      sortiesTiroirDa -
      avancesSalarialesDa
  );
  const especesAttenduesDa = round2(especesAttenduesHorsTimbreDa + timbreFiscalDa);
  const attenduTiroirHorsTimbreDa = round2(fondInitialDa + especesAttenduesHorsTimbreDa);
  const attenduTiroirDa = round2(fondInitialDa + especesAttenduesDa);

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
export function parseSyntheseJourCaisse(raw: unknown): DailyCashSynthese | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  // Refuser une réponse sans champs financiers reconnus ou non numérique.
  if (!("ca_net_ttc_da" in r) || !("ventes_brut_ttc_da" in r)) return null;
  for (const value of Object.values(r)) {
    if (typeof value === "number" && !Number.isFinite(value)) return null;
  }
  const numericKeys = Object.keys(r).filter(key => key.endsWith("_da") || ["fond_ouverture", "especes_attendues", "tickets_count"].includes(key));
  if (numericKeys.some(key => r[key] != null && (typeof r[key] !== "number" && typeof r[key] !== "string" || !Number.isFinite(Number(r[key]))))) return null;
  const num = (key: string) => round2(Number(r[key] ?? 0));
  return {
    fondInitialDa: round2(Number(r["fond_ouverture"] ?? r["fond_initial_da"] ?? 0)),
    ventesBrutTtcDa: num("ventes_brut_ttc_da"),
    avoirsTtcDa: num("avoirs_ttc_da"),
    caNetTtcDa: num("ca_net_ttc_da"),
    ventesEspecesDa: num("ventes_especes_da"),
    ventesCarteDa: num("ventes_carte_da"),
    ventesMobileDa: num("ventes_mobile_da"),
    ventesChequeVirementDa: num("ventes_cheque_virement_da"),
    ventesCreditDa: num("ventes_credit_da"),
    timbreFiscalDa: num("timbre_fiscal_da"),
    reglementsCreditsEspecesDa: num("reglements_credits_especes_da"),
    avoirsEspecesDa: num("avoirs_especes_da"),
    cakesAcomptesEspecesDa: num("cakes_acomptes_especes_da"),
    cakesSoldesEspecesDa: num("cakes_soldes_especes_da"),
    cakesEncaissementsEspecesDa: num("cakes_encaissements_especes_da"),
    cakesEncaissementsCarteDa: num("cakes_encaissements_carte_da"),
    cakesEncaissementsMobileDa: num("cakes_encaissements_mobile_da"),
    cakesEncaissementsChequeDa: num("cakes_encaissements_cheque_da"),
    cakesRemboursementsEspecesDa: num("cakes_remboursements_especes_da"),
    cakesEncaissementsTtcDa: num("cakes_encaissements_ttc_da"),
    sortiesMarcheDa: num("sorties_marche_da"),
    sortiesAvancesDa: num("sorties_avances_da"),
    sortiesPatronDa: num("sorties_patron_da"),
    sortiesTiroirDa: num("sorties_tiroir_da"),
    avancesSalarialesDa: num("avances_salariales_da"),
    especesAttenduesHorsTimbreDa: num("especes_attendues_hors_timbre_da"),
    especesAttenduesDa: round2(Number(r["especes_attendues"] ?? r["especes_attendues_da"] ?? 0)),
    attenduTiroirHorsTimbreDa: num("attendu_tiroir_hors_timbre_da"),
    attenduTiroirDa: num("attendu_tiroir_da"),
    ticketsCount: Math.max(0, Math.round(Number(r["tickets_count"] ?? 0))),
  };
}

/**
 * Recalcule l'attendu tiroir d'une synthèse serveur lorsqu'on ajuste le fond initial dans l'UI.
 */
export function withFondInitial(
  base: DailyCashSynthese,
  fondInitialDa: number
): DailyCashSynthese {
  const f = round2(Math.max(0, Number(fondInitialDa) || 0));
  const delta = round2(f - base.fondInitialDa);
  return {
    ...base,
    fondInitialDa: f,
    attenduTiroirHorsTimbreDa: round2(base.attenduTiroirHorsTimbreDa + delta),
    attenduTiroirDa: round2(base.attenduTiroirDa + delta),
  };
}
