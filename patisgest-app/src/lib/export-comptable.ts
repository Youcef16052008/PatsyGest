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
// Conversions monétaires centraux : on réutilise money-dz (arithmétique exacte
// en centime, BigInt) plutôt que de re-implémenter la logique ici — un
// export comptable ne doit pas diverger du reste de l'app pour le même centime.
import {
  daToCents as versCentimes,
  centsToDa as depuisCentimes,
  roundHalfUp as arrondi2,
} from "./money-dz.ts";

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
] as const;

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
  // La TVA est ce qui a été encaissé en plus du HT : TTC − HT. C'est la seule
  // valeur qu'on puisse affirmer (le taux peut avoir changé en cours de mois).
  const tva = nonFini ? 0 : depuisCentimes(versCentimes(ttc) - versCentimes(ht));
  // Contrôle indépendant :
  //  - Si le ticket mélange plusieurs taux (ex: Baguette 0 % + Gâteau 19 %),
  //    on vérifie l'équilibre ligne par ligne ou via l'encadrement [minTva, maxTva].
  //  - Sinon (taux unique), on tolère l'écart d'arrondi cumulé multi-lignes
  //    (ML-16 : 0,01 DA × nb_lignes) ou on vérifie la somme exacte des TTC lignes.
  let anomalie = nonFini;
  if (!nonFini) {
    const nbLignes = src.lignes?.length ?? 0;
    const tauxDistincts = Array.from(
      new Set(
        (src.lignes ?? [])
          .map((l) => l.tva)
          .filter((t): t is number => typeof t === "number" && Number.isFinite(t)),
      ),
    );
    if (tauxDistincts.length > 1) {
      let sommeLignesTTC = 0;
      let toutesChiffrees = true;
      for (const l of src.lignes ?? []) {
        const lineTva = typeof l.tva === "number" && Number.isFinite(l.tva) ? l.tva : 0;
        const lineHt =
          typeof l.ht === "number" && Number.isFinite(l.ht)
            ? l.ht
            : typeof l.qte === "number" && typeof l.puHT === "number"
              ? l.qte * l.puHT
              : null;
        if (typeof l.ttc === "number" && Number.isFinite(l.ttc)) {
          sommeLignesTTC += l.ttc;
        } else if (lineHt !== null) {
          sommeLignesTTC += lineHt * (1 + lineTva / 100);
        } else {
          toutesChiffrees = false;
        }
      }
      if (toutesChiffrees && nbLignes > 0) {
        const tolMultiTaux = Math.max(0.05, arrondi2(0.01 * nbLignes));
        anomalie = Math.abs(arrondi2(sommeLignesTTC - ttc)) > tolMultiTaux;
      } else {
        const minTTC = arrondi2(ht * (1 + Math.min(...tauxDistincts) / 100));
        const maxTTC = arrondi2(ht * (1 + Math.max(...tauxDistincts) / 100));
        const tolMultiTaux = Math.max(0.02, arrondi2(0.01 * nbLignes));
        anomalie = ttc < minTTC - tolMultiTaux || ttc > maxTTC + tolMultiTaux;
      }
    } else {
      const attenduTTC = arrondi2(ht * (1 + tauxBrut / 100));
      const ecartGlobal = Math.abs(arrondi2(attenduTTC - ttc));
      // ML-16 : sur un ticket multi-lignes au même taux, chaque ligne est arrondie
      // au centime indépendamment ; la somme des TTC peut différer de round(ΣHT*(1+tva))
      // jusqu'à 0,01 DA par ligne sans être une anomalie comptable.
      const toleranceArrondi = nbLignes > 1 ? arrondi2(0.01 * nbLignes) : 0.01;
      if (ecartGlobal <= toleranceArrondi) {
        anomalie = false;
      } else if (nbLignes > 1) {
        let sommeLignesTTC = 0;
        let toutesLignesTtc = true;
        for (const l of src.lignes ?? []) {
          if (typeof l.ttc === "number" && Number.isFinite(l.ttc)) {
            sommeLignesTTC += l.ttc;
          } else {
            toutesLignesTtc = false;
            break;
          }
        }
        anomalie = !(toutesLignesTtc && Math.abs(arrondi2(sommeLignesTTC - ttc)) <= 0.01);
      } else {
        anomalie = true;
      }
    }
  }
  return {
    date: src.date,
    piece: src.numero,
    compteAuxiliaire: compteAuxiliaire(src.site),
    ht: arrondi2(signe * ht),
    tva: arrondi2(signe * tva),
    ttc: arrondi2(signe * ttc),
    timbreFiscal,
    debit: sens === "vente" ? arrondi2(ttc) : 0,
    credit: sens === "avoir" ? arrondi2(ttc) : 0,
    sens,
    anomalie,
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
    if (![0, 9, 19].includes(rate) || !Number.isFinite(htDa) || !Number.isFinite(ttcDa)) {
      nonVentilees.push(piece);
      return;
    }
    const ht = versCentimes(htDa), ttc = versCentimes(ttcDa), tva = ttc - ht;
    const row = acc.get(rate) ?? { ht: 0, tva: 0, ttc: 0, pieces: new Set<string>() };
    row.ht += sign * ht; row.tva += sign * tva; row.ttc += sign * ttc; row.pieces.add(pieceKey);
    acc.set(rate, row);
  };
  for (const v of input.ventes) {
    const detail = v.lignes ?? [];
    const rates = [...new Set(detail.map((x) => x.tva).filter((x): x is number => typeof x === "number" && Number.isFinite(x)))];
    if (rates.length > 1) {
      let complete = true;
      for (const line of detail) {
        const ht = typeof line.ht === "number" ? line.ht : typeof line.qte === "number" && typeof line.puHT === "number" ? line.qte * line.puHT : null;
        if (typeof line.tva !== "number" || ht === null || typeof line.ttc !== "number") { complete = false; break; }
        ajouter(line.tva, ht, line.ttc, 1, v.numero, v.id);
      }
      if (!complete) nonVentilees.push(v.numero);
    } else {
      const rate = rates[0] ?? v.tva;
      ajouter(rate, v.totalHT, v.totalTTC, 1, v.numero);
    }
  }
  for (const a of input.avoirs) ajouter(a.tva, a.totalHT, a.totalTTC, -1, a.numero);
  return {
    complete: nonVentilees.length === 0,
    lignes: [...acc.entries()].sort(([a], [b]) => a - b).map(([tauxTvaPct, row]) => ({ tauxTvaPct, baseHtCentimes: row.ht, tvaCentimes: row.tva, ttcCentimes: row.ttc, pieces: row.pieces.size })),
    tva_0_da: depuisCentimes(acc.get(0)?.tva ?? 0),
    tva_9_da: depuisCentimes(acc.get(9)?.tva ?? 0),
    tva_19_da: depuisCentimes(acc.get(19)?.tva ?? 0),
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
  for (const l of lignes) {
    htCents += versCentimes(l.ht);
    tvaCents += versCentimes(l.tva);
    ttcCents += versCentimes(l.ttc);
    timbreCents += versCentimes(l.timbreFiscal ?? 0);
    if (l.anomalie) anomalies += 1;
  }
  const ht = depuisCentimes(htCents);
  const tva = depuisCentimes(tvaCents);
  const ttc = depuisCentimes(ttcCents);
  const timbre = depuisCentimes(timbreCents);
  const ecart = depuisCentimes(ttcCents - (htCents + tvaCents));
  // Deux conditions distinctes, et il faut les tenir séparées :
  //  * `ok`      : la somme tient (Σ HT + Σ TVA = Σ TTC) ;
  //  * `verse`   : l'export est remettable au comptable, donc la somme tient
  //                ET aucune ligne n'est incohérente avec son taux de TVA.
  // Un export qui « tient » arithmétiquement parce qu'on a déduit la TVA du TTC
  // peut malgré tout contenir une ligne fausse. C'est `verse` qui bloque.
  const ok = Math.abs(ecart) < 0.005;
  return {
    ok,
    verse: ok && anomalies === 0,
    ecart,
    totalHT: ht,
    totalTVA: tva,
    totalTTC: ttc,
    totalTimbreFiscal: timbre,
    anomalies,
  };
}
