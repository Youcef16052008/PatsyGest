/**
 * MOD-15 / §8.3 — export comptable.
 *
 * Format exigé par le cahier des charges : « date, pièce, compte auxiliaire,
 * HT, TVA, TTC ». Pur et testable.
 *
 * Ce que ce module prend au sérieux :
 *
 * 1. **Les avoirs sont des montants négatifs.** Les oublier ou les passer en
 *    positif gonfle le chiffre d'affaires déclaré. Ce n'est pas un détail de
 *    présentation, c'est une erreur fiscale.
 * 2. **La réconciliation se vérifie avant de livrer.** Σ HT + Σ TVA doit égaler
 *    Σ TTC au centime. Si ce n'est pas le cas, `controleEquilibre` le dit et
 *    l'export n'est pas marqué versable — un export faux vaut moins qu'aucun
 *    export, parce qu'on lui fait confiance.
 * 3. **Une ligne anormale est signalée, jamais corrigée en silence.** Si une
 *    vente arrive avec un montant non numérique, on écrit 0 *et* on lève un
 *    drapeau `anomalie` que le comptable voit.
 *
 * Ce que ce module ne fait pas, volontairement : il ne choisit pas les comptes
 * du plan comptable algérien. Le compte auxiliaire est dérivé du site, ce qui
 * est stable et lisible ; le rattachement aux comptes 70x/445x est une décision
 * du comptable conseil (cf. CDC §2, « validation fiscale »), pas la nôtre.
 */

import { calculerTimbreFiscalDz } from "./fiscalite-dz.ts";
import { centsToDa, daToCents, roundHalfUp } from "./money-dz.ts";

export type VentilationTvaCentimes = {
  tva0Cents: number;
  tva9Cents: number;
  tva19Cents: number;
};

export type LigneTvaComptable = {
  ht?: number;
  ttc?: number;
  tva?: number;
  qte?: number;
  puHT?: number;
};

export type VenteComptable = {
  id: string;
  numero: string;
  date: string;
  site: string;
  totalHT: number;
  totalTTC: number;
  tva: number;
  /** Timbre fiscal LF 2026 encaissé sur la part espèces (hors CA, reversé DGI). */
  timbreFiscal?: number;
  /** Optionnel : détail par ligne pour valider les tickets mixtes Algérie (ex: Pain 0% + Pâtisserie 19%). */
  lignes?: LigneTvaComptable[];
};

export type AvoirComptable = {
  id: string;
  numero: string;
  date: string;
  site: string;
  totalHT: number;
  totalTTC: number;
  tva: number;
};

export type EcritureComptable = {
  date: string;
  piece: string;
  compteAuxiliaire: string;
  ht: number;
  tva: number;
  ttc: number;
  timbreFiscal: number;
  /** Débit/crédit explicites : c'est ce que le comptable saisit réellement. */
  debit: number;
  credit: number;
  sens: "vente" | "avoir";
  anomalie: boolean;
  /** Ventilation TVA par taux, recalculée à partir des lignes stockées (ou de l'en-tête). */
  ventilationTva: VentilationTvaCentimes;
};

export const entetesComptables = [
  "date",
  "piece",
  "compte_auxiliaire",
  "ht",
  "tva",
  "ttc",
  "timbre_fiscal",
  "sens",
    "anomalie",
    "tva_0_da",
    "tva_9_da",
    "tva_19_da",
  ] as const;

const versCentimes = daToCents;
const depuisCentimes = centsToDa;
const arrondi2 = (n: number) => centsToDa(daToCents(n));

const TVA_RATES = [0, 9, 19] as const;
const ventilationVide = (): VentilationTvaCentimes => ({ tva0Cents: 0, tva9Cents: 0, tva19Cents: 0 });

function tauxBucket(taux: number): keyof VentilationTvaCentimes | null {
  if (taux === 0) return "tva0Cents";
  if (taux === 9) return "tva9Cents";
  if (taux === 19) return "tva19Cents";
  return null;
}

function ajouterVentilation(v: VentilationTvaCentimes, taux: number, tvaCents: number, signe: 1 | -1): void {
  const bucket = tauxBucket(taux);
  if (!bucket) return;
  v[bucket] += signe * tvaCents;
}

/** TTC attendu d'une ligne à HT et taux, au centime (half-up, pas de tolérance proportionnelle). */
function attenduTtcCents(htCents: number, taux: number): number {
  return roundHalfUp((htCents * (100 + taux)) / 100);
}

/** Compte auxiliaire stable : dérivé du site, normalisé. */
export function compteAuxiliaire(site: string): string {
  const propre = (site ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return propre ? `CLI-${propre}` : "CLI-DIVERS";
}

function ligne(
  src: {
    numero: string;
    date: string;
    site: string;
    totalHT: number;
    totalTTC: number;
    tva: number;
    timbreFiscal?: number;
    lignes?: LigneTvaComptable[];
  },
  sens: "vente" | "avoir",
): EcritureComptable {
  const signe = sens === "avoir" ? -1 : 1;
  const htBrut = Number(src.totalHT);
  const ttcBrut = Number(src.totalTTC);
  const tauxBrut = Number(src.tva);
  const timbreBrut = sens === "vente" ? Number(src.timbreFiscal ?? 0) : 0;
  const nonFini =
    !Number.isFinite(htBrut) ||
    !Number.isFinite(ttcBrut) ||
    !Number.isFinite(tauxBrut) ||
    !Number.isFinite(timbreBrut);
  const ht = nonFini ? 0 : arrondi2(htBrut);
  const ttc = nonFini ? 0 : arrondi2(ttcBrut);
  const timbreFiscal = nonFini ? 0 : arrondi2(Math.max(0, timbreBrut));

  const ventilation = ventilationVide();
  let anomalie = nonFini;
  let htFinal = ht;
  let tvaFinal = nonFini ? 0 : arrondi2(ttc - ht);
  let ttcFinal = ttc;

  if (!nonFini) {
    const detail = src.lignes ?? [];
    if (detail.length > 0) {
      let sommeHt = 0;
      let sommeTtc = 0;
      let sommeTva = 0;
      let complet = true;
      for (const l of detail) {
        const taux = typeof l.tva === "number" && Number.isFinite(l.tva) ? l.tva : null;
        const htLigne =
          typeof l.ht === "number" && Number.isFinite(l.ht)
            ? l.ht
            : typeof l.qte === "number" && typeof l.puHT === "number"
              ? l.qte * l.puHT
              : null;
        const ttcLigne = typeof l.ttc === "number" && Number.isFinite(l.ttc) ? l.ttc : null;
        if (taux === null || htLigne === null || ttcLigne === null || !TVA_RATES.some((r) => r === taux)) {
          complet = false;
          break;
        }
        const htC = daToCents(htLigne);
        const ttcC = daToCents(ttcLigne);
        if (Math.abs(attenduTtcCents(htC, taux) - ttcC) > 1) {
          complet = false;
          break;
        }
        const tvaC = ttcC - htC;
        sommeHt += htC;
        sommeTtc += ttcC;
        sommeTva += tvaC;
        ajouterVentilation(ventilation, taux, tvaC, 1);
      }
      if (complet) {
        htFinal = centsToDa(sommeHt);
        ttcFinal = centsToDa(sommeTtc);
        tvaFinal = centsToDa(sommeTva);
        if (Math.abs(daToCents(htBrut) - sommeHt) > 1 || Math.abs(daToCents(ttcBrut) - sommeTtc) > 1) {
          anomalie = true;
        }
      } else {
        anomalie = true;
      }
    } else {
      const htC = daToCents(htBrut);
      const ttcC = daToCents(ttcBrut);
      const tvaAttenduC = attenduTtcCents(htC, tauxBrut) - htC;
      if (Math.abs(attenduTtcCents(htC, tauxBrut) - ttcC) > 1) anomalie = true;
      // TVA recalculée depuis HT et le taux, pas déduite du TTC annoncé.
      tvaFinal = centsToDa(tvaAttenduC);
      htFinal = ht;
      ttcFinal = ttc;
      const bucket = tauxBucket(tauxBrut);
      if (bucket) ventilation[bucket] = tvaAttenduC;
      else anomalie = true;
    }
  }

  return {
    date: src.date,
    piece: src.numero,
    compteAuxiliaire: compteAuxiliaire(src.site),
    ht: arrondi2(signe * htFinal),
    tva: arrondi2(signe * tvaFinal),
    ttc: arrondi2(signe * ttcFinal),
    timbreFiscal,
    debit: sens === "vente" ? arrondi2(ttcFinal) : 0,
    credit: sens === "avoir" ? arrondi2(ttcFinal) : 0,
    sens,
    anomalie,
    ventilationTva: {
      tva0Cents: signe * ventilation.tva0Cents,
      tva9Cents: signe * ventilation.tva9Cents,
      tva19Cents: signe * ventilation.tva19Cents,
    },
  };
}

export type CakePaiementComptableSource = {
  id: string;
  numero?: string | null;
  site: string;
  tvaPct?: number | null;
  paiements?: unknown;
};

function dateAlgiersDepuisPaiement(item: Record<string, unknown>): string | null {
  if (typeof item.date_dz === "string" && /^\d{4}-\d{2}-\d{2}$/.test(item.date_dz)) {
    return item.date_dz;
  }
  const atRaw = typeof item.at === "string" ? item.at : null;
  if (!atRaw) return null;
  const dt = new Date(atRaw);
  if (Number.isNaN(dt.getTime())) {
    const prefix = atRaw.slice(0, 10);
    return /^\d{4}-\d{2}-\d{2}$/.test(prefix) ? prefix : null;
  }
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Algiers",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(dt);
}

/**
 * ML-17 : Transforme chaque paiement réel enregistré dans `cakes.paiements`
 * (acompte J1, solde J5, ou remboursement d'acompte) en pièce comptable datée
 * du jour d'encaissement réel — SANS JAMAIS double-compter l'acompte le jour
 * de la livraison.
 */
export function extraireEcrituresPaiementsCakes(
  cakes: readonly CakePaiementComptableSource[],
  periode?: { du?: string | null; au?: string | null },
): {
  ventes: VenteComptable[];
  avoirs: AvoirComptable[];
  paiementsDgi: Array<{
    cake_id: string;
    piece: string;
    date: string;
    type: string;
    mode_paiement: string;
    total_ht: number;
    tva_pct: number;
    total_ttc: number;
    timbre_fiscal_da: number;
  }>;
} {
  const ventes: VenteComptable[] = [];
  const avoirs: AvoirComptable[] = [];
  const paiementsDgi: Array<{
    cake_id: string;
    piece: string;
    date: string;
    type: string;
    mode_paiement: string;
    total_ht: number;
    tva_pct: number;
    total_ttc: number;
    timbre_fiscal_da: number;
  }> = [];

  const du = periode?.du ?? null;
  const au = periode?.au ?? null;

  for (const cake of cakes) {
    const rawList = Array.isArray(cake.paiements) ? cake.paiements : [];
    const baseNum = (cake.numero ?? `CAKE-${cake.id.slice(0, 8)}`).trim();
    const taux = Number.isFinite(Number(cake.tvaPct)) ? Math.max(0, Number(cake.tvaPct)) : 0;

    rawList.forEach((rawItem, idx) => {
      if (!rawItem || typeof rawItem !== "object") return;
      const item = rawItem as Record<string, unknown>;
      const montantBrut = Number(item.montant ?? item.amount ?? 0);
      if (!Number.isFinite(montantBrut) || montantBrut === 0) return;

      const datePay = dateAlgiersDepuisPaiement(item);
      if (!datePay) return;
      if (du && datePay < du) return;
      if (au && datePay > au) return;

      const typePay = String(item.type ?? (montantBrut < 0 ? "remboursement_acompte" : "acompte"))
        .trim()
        .toLowerCase();
      const modePay = String(item.mode_paiement ?? item.mode ?? "especes").trim().toLowerCase() || "especes";
      const isRefund = typePay === "remboursement_acompte" || montantBrut < 0;
      const ttc = arrondi2(Math.abs(montantBrut));
      if (ttc <= 0) return;
      const ht = taux > 0 ? arrondi2(ttc / (1 + taux / 100)) : ttc;
      const piece = isRefund ? `${baseNum}-R${idx + 1}` : `${baseNum}-P${idx + 1}`;

      const timbreDa =
        !isRefund && (modePay === "especes" || modePay === "espece" || modePay === "cash")
          ? calculerTimbreFiscalDz(ttc, "especes").montantDa
          : 0;

      if (isRefund) {
        avoirs.push({
          id: `${cake.id}-r-${idx + 1}`,
          numero: piece,
          date: datePay,
          site: cake.site,
          totalHT: ht,
          totalTTC: ttc,
          tva: taux,
        });
      } else {
        ventes.push({
          id: `${cake.id}-p-${idx + 1}`,
          numero: piece,
          date: datePay,
          site: cake.site,
          totalHT: ht,
          totalTTC: ttc,
          tva: taux,
          timbreFiscal: timbreDa,
        });
      }

      paiementsDgi.push({
        cake_id: cake.id,
        piece,
        date: datePay,
        type: isRefund ? "remboursement_acompte" : typePay,
        mode_paiement: modePay,
        total_ht: isRefund ? -ht : ht,
        tva_pct: taux,
        total_ttc: isRefund ? -ttc : ttc,
        timbre_fiscal_da: timbreDa,
      });
    });
  }

  return { ventes, avoirs, paiementsDgi };
}

/** Construit les écritures, triées par date puis par pièce. */
export function ecrituresComptables(input: {
  ventes: VenteComptable[];
  avoirs: AvoirComptable[];
}): EcritureComptable[] {
  const lignes = [
    ...(input.ventes ?? []).map((v) => ligne(v, "vente")),
    ...(input.avoirs ?? []).map((a) => ligne(a, "avoir")),
  ];
  return lignes.sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    if (a.piece !== b.piece) return a.piece < b.piece ? -1 : 1;
    return 0;
  });
}

export type LigneSyntheseG50Centimes = {
  tauxTvaPct: number | null;
  baseHtCentimes: number;
  tvaCentimes: number;
  ttcCentimes: number;
  pieces: number;
};
export type SyntheseG50Centimes = {
  /** false si une pièce n'a pas de ventilation TVA suffisamment fiable. */
  complete: boolean;
  lignes: LigneSyntheseG50Centimes[];
  /** Ventilation TVA par taux en DA (G50 : 0 %, 9 %, 19 %), dérivée des centimes. */
  tva_0_da: number;
  tva_9_da: number;
  tva_19_da: number;
  piecesNonVentilees: string[];
};

/**
 * Prépare une synthèse de CA/TVA utile à la préparation G50 (Algérie).
 * Les montants sont cumulés en centimes entiers, avoirs négatifs. Ce CSV
 * préparatoire n'est pas une déclaration DGI : les bases à 0 % doivent être
 * qualifiées (exonération/hors champ) par le comptable avant report officiel.
 */
export function construireSyntheseG50Centimes(input: {
  ventes: readonly VenteComptable[];
  avoirs: readonly AvoirComptable[];
}): SyntheseG50Centimes {
  const acc = new Map<number, { ht: number; tva: number; ttc: number; pieces: Set<string> }>();
  const nonVentilees: string[] = [];

  const ajouter = (rate: number, htDa: number, ttcDa: number, sign: 1 | -1, piece: string, pieceKey = piece) => {
    if (!TVA_RATES.some((r) => r === rate) || !Number.isFinite(htDa) || !Number.isFinite(ttcDa)) {
      nonVentilees.push(piece);
      return;
    }
    const ht = versCentimes(htDa);
    const ttc = versCentimes(ttcDa);
    if (Math.abs(attenduTtcCents(ht, rate) - ttc) > 1) {
      nonVentilees.push(piece);
      return;
    }
    const tva = ttc - ht;
    const row = acc.get(rate) ?? { ht: 0, tva: 0, ttc: 0, pieces: new Set<string>() };
    row.ht += sign * ht;
    row.tva += sign * tva;
    row.ttc += sign * ttc;
    row.pieces.add(pieceKey);
    acc.set(rate, row);
  };

  for (const v of input.ventes) {
    const detail = v.lignes ?? [];
    if (detail.length > 0) {
      let complet = true;
      for (const line of detail) {
        const rate = typeof line.tva === "number" ? line.tva : null;
        const ht =
          typeof line.ht === "number"
            ? line.ht
            : typeof line.qte === "number" && typeof line.puHT === "number"
              ? line.qte * line.puHT
              : null;
        const ttc = typeof line.ttc === "number" ? line.ttc : null;
        if (rate === null || ht === null || ttc === null || !TVA_RATES.some((r) => r === rate)) {
          complet = false;
          break;
        }
        if (Math.abs(attenduTtcCents(versCentimes(ht), rate) - versCentimes(ttc)) > 1) {
          complet = false;
          break;
        }
      }
      if (!complet) {
        nonVentilees.push(v.numero);
        continue;
      }
      for (const line of detail) {
        const rate = line.tva as number;
        const ht = (line.ht ?? (line.qte as number) * (line.puHT as number)) as number;
        const ttc = line.ttc as number;
        ajouter(rate, ht, ttc, 1, v.numero, v.id);
      }
    } else {
      ajouter(v.tva, v.totalHT, v.totalTTC, 1, v.numero);
    }
  }
  for (const a of input.avoirs) ajouter(a.tva, a.totalHT, a.totalTTC, -1, a.numero);

  const montantParTaux = (taux: number): number =>
    [...acc.entries()]
      .filter(([tauxCourant]) => tauxCourant === taux)
      .reduce((total, [, row]) => total + row.tva, 0);

  return {
    complete: nonVentilees.length === 0,
    lignes: [...acc.entries()]
      .sort(([a], [b]) => a - b)
      .map(([tauxTvaPct, row]) => ({
        tauxTvaPct,
        baseHtCentimes: row.ht,
        tvaCentimes: row.tva,
        ttcCentimes: row.ttc,
        pieces: row.pieces.size,
      })),
    tva_0_da: centsToDa(montantParTaux(0)),
    tva_9_da: centsToDa(montantParTaux(9)),
    tva_19_da: centsToDa(montantParTaux(19)),
    piecesNonVentilees: [...new Set(nonVentilees)].sort(),
  };
}

export type ControleEquilibre = {
  /** true si Σ HT + Σ TVA = Σ TTC au centime. */
  ok: boolean;
  /** true si l'export peut être remis au comptable. */
  verse: boolean;
  ecart: number;
  totalHT: number;
  totalTVA: number;
  totalTTC: number;
  totalTimbreFiscal: number;
  anomalies: number;
  /** Ventilation TVA par taux, recalculée à partir des lignes stockées (centimes). */
  ventilationTva: VentilationTvaCentimes;
};

/**
 * Vérifie que l'export tient debout avant de le livrer.
 * `verse` est faux dès qu'il y a un écart ou une anomalie : un export qu'on ne
 * peut pas justifier ne doit pas partir.
 */
export function controleEquilibre(lignes: EcritureComptable[]): ControleEquilibre {
  let htCents = 0;
  let tvaCents = 0;
  let ttcCents = 0;
  let timbreCents = 0;
  let anomalies = 0;
  const ventilationTva = ventilationVide();
  for (const l of lignes) {
    htCents += versCentimes(l.ht);
    tvaCents += versCentimes(l.tva);
    ttcCents += versCentimes(l.ttc);
    timbreCents += versCentimes(l.timbreFiscal ?? 0);
    ventilationTva.tva0Cents += l.ventilationTva?.tva0Cents ?? 0;
    ventilationTva.tva9Cents += l.ventilationTva?.tva9Cents ?? 0;
    ventilationTva.tva19Cents += l.ventilationTva?.tva19Cents ?? 0;
    if (l.anomalie) anomalies += 1;
  }
  const ht = depuisCentimes(htCents);
  const tva = depuisCentimes(tvaCents);
  const ttc = depuisCentimes(ttcCents);
  const timbre = depuisCentimes(timbreCents);
  const ecart = depuisCentimes(ttcCents - (htCents + tvaCents));
  // `ok` intègre les anomalies : une ligne incohérente ne peut pas être
  // masquée par une somme qui tombe juste par construction.
  const ok = Math.abs(ecart) < 0.005 && anomalies === 0;
  return {
    ok,
    verse: ok,
    ecart,
    totalHT: ht,
    totalTVA: tva,
    totalTTC: ttc,
    totalTimbreFiscal: timbre,
    anomalies,
    ventilationTva,
  };
}
