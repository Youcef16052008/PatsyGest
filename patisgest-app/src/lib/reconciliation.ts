/**
 * Rapprochement caisse / clôture en DEUX BILANS SÉPARÉS :
 *  1. `computeReconciliation`     : bilan PRODUITS (quantités par article, site et jour —
 *                                   vendu caisse vs vendu déclaré, pertes et report).
 *  2. `computeCashReconciliation` : bilan ESPÈCES / TIROIR (en DA TTC par site et jour —
 *                                   fond de caisse + ventes espèces − sorties justifiées
 *                                   vs espèces comptées ; carte/virement et imports Z
 *                                   présentés séparément, jamais confondus avec le tiroir).
 *
 * Lecture seule — aucun stock ni vente n'est modifié. Pur et testable.
 */

import { computeDrawerTotals, extractSalePaymentBreakdown } from "./daily-cash-truth.ts";

export type ClosingLine = {
  articleId: string;
  code?: string;
  name?: string;
  vendu: number;
  produit?: number;
  reporte?: number;
  jete?: number;
  casse?: number;
  offert?: number;
};

/** Comptage facultatif du tiroir de caisse (DA TTC), distinct des quantités produits. */
export type CashDrawerDeclaration = {
  fondInitial: number;
  sortiesEspeces: number;
  especesComptees: number;
  motifSortie?: string;
  /** Instantané serveur : avances, sorties tiroir, timbre, cakes et remboursements (source de vérité unique). */
  avances_salariales_da?: number;
  remboursements_especes_da?: number;
  sorties_tiroir_da?: number;
  reglements_credits_especes_da?: number;
  cakes_encaissements_especes_da?: number;
  cakes_remboursements_especes_da?: number;
  timbre_fiscal_da?: number;
  cautions_net_especes_da?: number;
  attendu_tiroir_da?: number;
  fond_ouverture?: number;
  especes_comptees?: number;
  especes_attendues?: number;
  ecart?: number;
};

export type ClosingRecord = {
  id: string;
  date: string;
  siteId: string;
  revision: number;
  lignes: ClosingLine[];
  caisseBilan?: CashDrawerDeclaration | null;
};

export type SaleLine = { articleId: string; qty: number };

export type SaleRecord = {
  siteId: string;
  date: string;
  lignes: SaleLine[];
  totalTTC?: number;
  source?: string | null;
  modePaiement?: string | null;
  paiementsDetail?: unknown;
  venteACredit?: boolean | null;
  timbreFiscalDa?: number;
};

export type ReconLine = {
  articleId: string;
  code: string;
  name: string;
  declare: number; // vendu déclaré (clôture)
  caisse: number;  // ventes réelles (caisse, paniers multiproduits inclus)
  ecart: number;   // caisse - déclaré (arrondi 4 décimales)
  pertes?: number; // jeté + casse déclarés
  reporte?: number;
};

export type ReconEntry = {
  clotureId: string;
  date: string;
  siteId: string;
  revision: number;
  lignes: ReconLine[];
  ecartTotalHT?: never; // jamais de montant dans le bilan quantités
};

export type CashReconEntry = {
  clotureId: string;
  date: string;
  siteId: string;
  revision: number;
  fondInitial: number;
  ventesEspecesTTC: number;
  /** Somme hors espèces encaissée (carte + BaridiMob + chèque/virement) — conservé pour rétro-compatibilité. */
  ventesAutreTTC: number;
  ventesCarteTTC: number;
  ventesMobileTTC: number;
  ventesChequeVirementTTC: number;
  ventesCreditTTC: number;
  timbreFiscalDa: number;
  cautionsNetEspecesDa: number;
  reglementsCreditsEspecesDa: number;
  cakesEncaissementsEspecesDa: number;
  cakesRemboursementsEspecesDa: number;
  /** Ventes caisse antérieures au suivi du mode de règlement (non ajoutées d'office au tiroir). */
  ventesModeNonPreciseTTC: number;
  /** Imports Z externes (présentés à part : leur répartition espèces/chèque n'est pas dans le CSV). */
  ventesImportZTTC: number;
  /** F-10 : tickets à 0 DA, comptés pour alerte (ils n'entrent pas dans les montants). */
  ticketsZero: number;
  sortiesEspeces: number;
  sortiesTiroirDa: number;
  motifSortie: string;
  avancesSalarialesDa: number;
  remboursementsEspecesDa: number;
  /** Fond initial + ventes espèces + règlements crédits espèces + encaissements gâteaux espèces + timbre − avoirs espèces − remboursements gâteaux espèces − sorties tiroir − avances (DA TTC). */
  attenduTiroir: number;
  especesComptees: number;
  /** Espèces comptées − attendu tiroir (0 = équilibré, <0 = manquant, >0 = excédent). */
  ecartEspeces: number;
  nbTicketsCaisse: number;
};

function round4(n: number): number {
  return Math.round((n + Number.EPSILON) * 10_000) / 10_000;
}

function toCents(n: number): number {
  return Math.round((n + Number.EPSILON) * 100);
}

function latestClosings(clotures: readonly ClosingRecord[]): ClosingRecord[] {
  const latest = new Map<string, ClosingRecord>();
  for (const c of clotures) {
    const key = `${c.date}|${c.siteId}`;
    const prev = latest.get(key);
    if (!prev || c.revision > prev.revision) latest.set(key, c);
  }
  return [...latest.values()].sort((a, b) =>
    a.date === b.date ? b.revision - a.revision : a.date < b.date ? 1 : -1,
  );
}

/**
 * Bilan 1 — PRODUITS (quantités).
 * Pour chaque clôture (dernière révision d'un couple date+site), compare
 * chaque ligne déclarée aux ventes caisse du même jour/site (paniers multi-lignes
 * sommés par article). Les ventes sans ligne de clôture apparaissent en écart « non déclaré ».
 */
export function computeReconciliation(
  clotures: ClosingRecord[],
  sales: SaleRecord[],
): ReconEntry[] {
  const latest = latestClosings(clotures);

  const salesByKey = new Map<string, Map<string, number>>();
  for (const s of sales) {
    const key = `${s.date}|${s.siteId}`;
    const byArticle = salesByKey.get(key) ?? new Map<string, number>();
    for (const line of s.lignes) {
      byArticle.set(line.articleId, round4((byArticle.get(line.articleId) ?? 0) + line.qty));
    }
    salesByKey.set(key, byArticle);
  }

  const entries: ReconEntry[] = [];
  for (const c of latest) {
    const byArticle = salesByKey.get(`${c.date}|${c.siteId}`) ?? new Map<string, number>();
    const seen = new Set<string>();
    const lignes: ReconLine[] = [];
    for (const line of c.lignes) {
      seen.add(line.articleId);
      const caisse = byArticle.get(line.articleId) ?? 0;
      const pertes = round4((Number(line.jete) || 0) + (Number(line.casse) || 0));
      const reporte = round4(Number(line.reporte) || 0);
      lignes.push({
        articleId: line.articleId,
        code: line.code ?? line.articleId.slice(0, 8),
        name: line.name ?? "",
        declare: round4(line.vendu),
        caisse,
        ecart: round4(caisse - line.vendu),
        ...(line.jete !== undefined || line.casse !== undefined ? { pertes } : {}),
        ...(line.reporte !== undefined ? { reporte } : {}),
      });
    }
    // Ventes d'un produit absent de la clôture : non déclaré.
    for (const [articleId, qty] of byArticle) {
      if (seen.has(articleId)) continue;
      lignes.push({ articleId, code: articleId.slice(0, 8), name: "", declare: 0, caisse: qty, ecart: qty });
    }
    lignes.sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
    entries.push({ clotureId: c.id, date: c.date, siteId: c.siteId, revision: c.revision, lignes });
  }
  return entries;
}

/** Même lecture de l'écart pour le dashboard et le digest (formats historique/normalisé). */
export function cashVarianceFromDeclaration(raw: unknown, salesCashDa: number): number | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const d = raw as Record<string, unknown>;
  if (typeof d.ecart === "number" && Number.isFinite(d.ecart)) return d.ecart;
  const counted = d.especesComptees ?? d.especes_comptees;
  if (typeof counted !== "number" || !Number.isFinite(counted)) return undefined;
  const amount = (value: unknown) => typeof value === "number" && Number.isFinite(value) ? toCents(value) : 0;
  const expected = typeof d.especes_attendues === "number" && Number.isFinite(d.especes_attendues)
    ? toCents(d.especes_attendues)
    : amount(salesCashDa) - amount(d.sortiesEspeces) - amount(d.avances_salariales_da) - amount(d.remboursements_especes_da);
  return (toCents(counted) - amount(d.fondInitial ?? d.fond_ouverture) - expected) / 100;
}

/**
 * Bilan 2 — ESPÈCES / TIROIR DE CAISSE (en DA TTC, séparé des quantités produits).
 * Calculé en centimes entiers pour chaque clôture ayant renseigné un comptage tiroir.
 */
export function computeCashReconciliation(
  clotures: readonly ClosingRecord[],
  sales: readonly SaleRecord[],
): CashReconEntry[] {
  const latest = latestClosings(clotures);
  type Bucket = {
    especes: number;
    carte: number;
    mobile: number;
    chequeVirement: number;
    credit: number;
    timbre: number;
    inconnu: number;
    importZ: number;
    tickets: number;
    zero: number;
  };
  const emptyBucket = (): Bucket => ({
    especes: 0,
    carte: 0,
    mobile: 0,
    chequeVirement: 0,
    credit: 0,
    timbre: 0,
    inconnu: 0,
    importZ: 0,
    tickets: 0,
    zero: 0,
  });
  const byKey = new Map<string, Bucket>();

  for (const s of sales) {
    const ttc = Number(s.totalTTC ?? 0);
    const key = `${s.date}|${s.siteId}`;
    const b = byKey.get(key) ?? emptyBucket();
    if (!Number.isFinite(ttc) || ttc === 0) {
      b.zero += 1;
      byKey.set(key, b);
      continue;
    }
    const cents = toCents(ttc);
    if (s.source === "z-import" || s.source === "z") {
      b.importZ += cents;
    } else {
      b.tickets += 1;
      b.timbre += toCents(Math.max(0, Number(s.timbreFiscalDa ?? 0)));
      const hasExplicitMode =
        Boolean(s.paiementsDetail) ||
        Boolean(s.venteACredit) ||
        (typeof s.modePaiement === "string" && s.modePaiement.trim().length > 0);
      if (!hasExplicitMode) {
        b.inconnu += cents;
      } else {
        const bd = extractSalePaymentBreakdown({
          totalTtc: ttc,
          modePaiement: s.modePaiement,
          paiementsDetail: s.paiementsDetail,
          venteACredit: s.venteACredit,
        });
        b.especes += toCents(bd.especes);
        b.carte += toCents(bd.carte);
        b.mobile += toCents(bd.mobile);
        b.chequeVirement += toCents(bd.chequeVirement);
        b.credit += toCents(bd.credit);
        b.inconnu += toCents(bd.inconnu);
      }
    }
    byKey.set(key, b);
  }

  const out: CashReconEntry[] = [];
  for (const c of latest) {
    if (!c.caisseBilan) continue;
    const d = c.caisseBilan;
    const b = byKey.get(`${c.date}|${c.siteId}`) ?? emptyBucket();
    const fondCents = toCents(d.fondInitial ?? d.fond_ouverture ?? 0);
    const sortiesTiroirCents = toCents(d.sorties_tiroir_da ?? 0);
    // ML-10 : si le serveur a déjà enregistré `sorties_tiroir_da`, on ne double-déduit jamais `sortiesEspeces`.
    const sortiesManuellesCents =
      sortiesTiroirCents > 0 ? 0 : toCents(d.sortiesEspeces ?? 0);
    const sortiesEffectivesCents =
      sortiesTiroirCents > 0 ? sortiesTiroirCents : sortiesManuellesCents;
    const avancesCents = toCents(d.avances_salariales_da ?? 0);
    const remboursementsCents = toCents(d.remboursements_especes_da ?? 0);
    const creditsReglesCents = toCents(d.reglements_credits_especes_da ?? 0);
    const cakesInCents = toCents(d.cakes_encaissements_especes_da ?? 0);
    const cakesOutCents = toCents(d.cakes_remboursements_especes_da ?? 0);
    const cautionCents = toCents(d.cautions_net_especes_da ?? 0);
    const timbreCents = Number.isFinite(d.timbre_fiscal_da)
      ? toCents(d.timbre_fiscal_da!)
      : b.timbre;
    const compteesCents = toCents(d.especesComptees ?? d.especes_comptees ?? 0);

    // Vérité serveur canonique prioritaire (`attendu_tiroir_da`, puis `fond + especes_attendues`, puis recalcul).
    const attenduCents = Number.isFinite(d.attendu_tiroir_da)
      ? toCents(d.attendu_tiroir_da!)
      : Number.isFinite(d.especes_attendues)
        ? fondCents + toCents(d.especes_attendues!)
        : toCents(computeDrawerTotals({ fondInitialDa: fondCents / 100, ventesEspecesDa: b.especes / 100, reglementsCreditsEspecesDa: creditsReglesCents / 100, cakesEncaissementsEspecesDa: cakesInCents / 100, cakesRemboursementsEspecesDa: cakesOutCents / 100, avoirsEspecesDa: remboursementsCents / 100, sortiesTiroirDa: sortiesEffectivesCents / 100, avancesSalarialesDa: avancesCents / 100, timbreFiscalDa: timbreCents / 100, cautionsNetEspecesDa: cautionCents / 100 }).attenduTiroirDa);
    const ecartCents = compteesCents - attenduCents;
    const autreCents = b.carte + b.mobile + b.chequeVirement + b.credit;

    out.push({
      clotureId: c.id,
      date: c.date,
      siteId: c.siteId,
      revision: c.revision,
      fondInitial: fondCents / 100,
      ventesEspecesTTC: b.especes / 100,
      ventesAutreTTC: autreCents / 100,
      ventesCarteTTC: b.carte / 100,
      ventesMobileTTC: b.mobile / 100,
      ventesChequeVirementTTC: b.chequeVirement / 100,
      ventesCreditTTC: b.credit / 100,
      timbreFiscalDa: timbreCents / 100,
      cautionsNetEspecesDa: cautionCents / 100,
      reglementsCreditsEspecesDa: creditsReglesCents / 100,
      cakesEncaissementsEspecesDa: cakesInCents / 100,
      cakesRemboursementsEspecesDa: cakesOutCents / 100,
      ventesModeNonPreciseTTC: b.inconnu / 100,
      ventesImportZTTC: b.importZ / 100,
      ticketsZero: b.zero,
      sortiesEspeces: sortiesEffectivesCents / 100,
      sortiesTiroirDa: sortiesTiroirCents / 100,
      avancesSalarialesDa: avancesCents / 100,
      remboursementsEspecesDa: remboursementsCents / 100,
      motifSortie: (d.motifSortie ?? "").trim(),
      attenduTiroir: attenduCents / 100,
      especesComptees: compteesCents / 100,
      ecartEspeces: ecartCents / 100,
      nbTicketsCaisse: b.tickets,
    });
  }
  return out;
}

/** Valide un comptage de tiroir facultatif (null si aucune saisie espèces). */
export function parseCashDrawerDeclaration(raw: {
  fondInitial?: unknown;
  sortiesEspeces?: unknown;
  especesComptees?: unknown;
  motifSortie?: unknown;
}): CashDrawerDeclaration | null {
  const compteesStr = String(raw.especesComptees ?? "").trim();
  const fondStr = String(raw.fondInitial ?? "").trim();
  const sortiesStr = String(raw.sortiesEspeces ?? "").trim();
  const motif = String(raw.motifSortie ?? "").trim();

  if (compteesStr === "" && fondStr === "" && sortiesStr === "" && motif === "") {
    return null;
  }
  if (compteesStr === "") {
    throw new Error("Bilan espèces : renseignez les espèces comptées dans le tiroir (ou laissez les champs espèces vides).");
  }
  const checkAmount = (s: string, label: string): number => {
    const n = s === "" ? 0 : Number(s);
    if (!Number.isFinite(n) || n < 0 || n > 1_000_000_000) {
      throw new Error(`${label} : montant invalide (0 DA ou plus).`);
    }
    if (Math.abs(toCents(n) / 100 - n) > 1e-9) {
      throw new Error(`${label} : deux décimales maximum.`);
    }
    return toCents(n) / 100;
  };
  if (motif.length > 160) {
    throw new Error("Motif de sortie d’espèces : 160 caractères maximum.");
  }
  return {
    fondInitial: checkAmount(fondStr, "Fond de caisse initial"),
    sortiesEspeces: checkAmount(sortiesStr, "Sorties d’espèces"),
    especesComptees: checkAmount(compteesStr, "Espèces comptées"),
    ...(motif ? { motifSortie: motif } : {}),
  };
}
