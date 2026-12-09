/**
 * Conformité fiscale & légale Algérie (LF 2025 / LF 2026 / LF 2027,
 * CTCA Art. 51 bis, Loi 18-07 / Loi 25-11 ANPDP, Loi 18-05 e-commerce).
 *
 * Module 100 % pur (sans dépendance serveur ni base) afin d'être partagé entre
 * l'interface, les routes d'export DGI/DCP et les tests unitaires.
 */

export const SEUIL_EXONERATION_TIMBRE_DA = 300;
export const MINIMUM_TIMBRE_FISCAL_DA = 5;
export const PLAFOND_TIMBRE_FISCAL_LF2027_DA = 10_000;
export const GENESIS_HASH_FISCAL = "0".repeat(64);

export type ResultatTimbreFiscalDz = {
  applicable: boolean;
  tauxPct: number;
  montantBrutDa: number;
  montantDa: number;
  plafonne: boolean;
  motif: string;
};

const MODES_ESPECES = new Set(["especes", "espèces", "cash", "liquide"]);

function arrondi2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Calcule le droit de timbre sur paiement en espèces selon le barème progressif
 * algérien (Code du Timbre Art. 100, LF 2025/2026 et plafonnement LF 2027) :
 * - Paiements scripturaux (CIB, Edahabia, BaridiMob, chèque, virement, crédit) : 0 DA.
 * - Espèces < 300 DA : 0 DA (exonéré).
 * - Espèces 300 DA à 30 000 DA : 1 % (minimum 5 DA).
 * - Espèces 30 000,01 DA à 100 000 DA : 1,5 %.
 * - Espèces > 100 000 DA : 2 %, plafonné à 10 000 DA (LF 2027).
 *
 * Formule rigoureusement identique à la fonction SQL `public.patisgest_timbre_fiscal_dz`.
 */
export function calculerTimbreFiscalDz(
  montantEspecesDa: number,
  modePaiement: string = "especes",
): ResultatTimbreFiscalDz {
  const mode = String(modePaiement ?? "").trim().toLowerCase();
  if (!MODES_ESPECES.has(mode)) {
    return {
      applicable: false,
      tauxPct: 0,
      montantBrutDa: 0,
      montantDa: 0,
      plafonne: false,
      motif: "Paiement non-espèces exonéré du droit de timbre.",
    };
  }
  const montant = Number.isFinite(montantEspecesDa) ? arrondi2(montantEspecesDa) : 0;
  if (montant < SEUIL_EXONERATION_TIMBRE_DA) {
    return {
      applicable: false,
      tauxPct: 0,
      montantBrutDa: 0,
      montantDa: 0,
      plafonne: false,
      motif: `Montant espèces inférieur à ${SEUIL_EXONERATION_TIMBRE_DA} DA (exonéré).`,
    };
  }

  const tauxPct = montant <= 30_000 ? 1 : montant <= 100_000 ? 1.5 : 2;
  const brut = arrondi2(Math.max(MINIMUM_TIMBRE_FISCAL_DA, Math.ceil((montant * tauxPct) / 100)));
  const plafonne = brut > PLAFOND_TIMBRE_FISCAL_LF2027_DA;
  const montantDa = plafonne ? PLAFOND_TIMBRE_FISCAL_LF2027_DA : brut;

  return {
    applicable: true,
    tauxPct,
    montantBrutDa: brut,
    montantDa,
    plafonne,
    motif: plafonne
      ? `Barème espèces ${tauxPct} % plafonné à ${PLAFOND_TIMBRE_FISCAL_LF2027_DA.toLocaleString("fr-DZ")} DA (LF 2027).`
      : `Barème espèces ${tauxPct} % (Code du Timbre Art. 100).`,
  };
}

export type IdentiteEditeurDz = {
  raisonSociale: string;
  statutJuridique: string;
  rc: string;
  nif: string;
  nis: string;
  ai: string;
  adresse: string;
  email: string;
  telephone: string;
  hebergeur: string;
  domaine: string;
  anpdpRef: string;
  complet: boolean;
  champsManquants: string[];
};

const VALEUR_A_COMPLETER = "À renseigner avant commercialisation (.env)";

function lireChamp(val: string | undefined): string {
  return (val ?? "").trim();
}

export function lireIdentiteEditeur(
  env: Record<string, string | undefined> = process.env,
): IdentiteEditeurDz {
  const raisonSociale = lireChamp(env.NEXT_PUBLIC_EDITEUR_RAISON_SOCIALE);
  const statutJuridique = lireChamp(env.NEXT_PUBLIC_EDITEUR_STATUT);
  const rc = lireChamp(env.NEXT_PUBLIC_EDITEUR_RC);
  const nif = lireChamp(env.NEXT_PUBLIC_EDITEUR_NIF);
  const nis = lireChamp(env.NEXT_PUBLIC_EDITEUR_NIS);
  const ai = lireChamp(env.NEXT_PUBLIC_EDITEUR_AI);
  const adresse = lireChamp(env.NEXT_PUBLIC_EDITEUR_ADRESSE);
  const email = lireChamp(env.NEXT_PUBLIC_EDITEUR_EMAIL);
  const telephone = lireChamp(env.NEXT_PUBLIC_EDITEUR_TEL);
  const hebergeur =
    lireChamp(env.NEXT_PUBLIC_HEBERGEUR_NOM) ||
    "Hostarts — Datacenter Alger, Algérie (hébergement souverain Loi 18-07)";
  const domaine = lireChamp(env.PATISGEST_DOMAINE) || "patisgest.com.dz";
  const anpdpRef = lireChamp(env.NEXT_PUBLIC_ANPDP_REF);

  const requis: Array<[string, string]> = [
    ["Raison sociale / Nom commercial", raisonSociale],
    ["RC ou Carte Auto-Entrepreneur (ANAE)", rc],
    ["NIF", nif],
    ["NIS", nis],
    ["Adresse légale en Algérie", adresse],
    ["Email de contact", email],
  ];
  const champsManquants = requis.filter(([, v]) => !v).map(([label]) => label);

  return {
    raisonSociale: raisonSociale || "PâtisGest Algérie",
    statutJuridique: statutJuridique || "Éditeur logiciel (ANAE / RC Algérie)",
    rc: rc || VALEUR_A_COMPLETER,
    nif: nif || VALEUR_A_COMPLETER,
    nis: nis || VALEUR_A_COMPLETER,
    ai: ai || "Optionnel (selon régime fiscal)",
    adresse: adresse || VALEUR_A_COMPLETER,
    email: email || VALEUR_A_COMPLETER,
    telephone: telephone || VALEUR_A_COMPLETER,
    hebergeur,
    domaine,
    anpdpRef: anpdpRef || "Déclaration préalable ANPDP en cours / à référencer",
    complet: champsManquants.length === 0,
    champsManquants,
  };
}

export type MaillonChaineFiscale = {
  chaine_seq: number;
  hash_precedent: string;
  hash_courant: string;
};

export type RapportIntegriteChaine = {
  ok: boolean;
  total: number;
  ruptures: number;
  dernierHash: string;
  anomalies: string[];
};

/**
 * Vérifie localement la continuité séquentielle (`chaine_seq` strictement
 * croissant à partir de 1 et `hash_precedent === hash_courant` précédent)
 * d'une liste de pièces fiscales scellées (`ventes`, `avoirs`, `clotures`).
 */
export function verifierContinuiteChaine(
  table: string,
  maillons: readonly MaillonChaineFiscale[],
): RapportIntegriteChaine {
  const tries = [...maillons].sort((a, b) => a.chaine_seq - b.chaine_seq);
  const anomalies: string[] = [];
  let prevHash = GENESIS_HASH_FISCAL;
  let expectedSeq = 1;

  for (const m of tries) {
    if (!Number.isInteger(m.chaine_seq) || m.chaine_seq !== expectedSeq) {
      anomalies.push(`${table}#${m.chaine_seq} : séquence attendue ${expectedSeq}`);
    }
    if (!/^[0-9a-f]{64}$/i.test(m.hash_courant ?? "")) {
      anomalies.push(`${table}#${m.chaine_seq} : empreinte SHA-256 invalide`);
    }
    if ((m.hash_precedent ?? "").toLowerCase() !== prevHash.toLowerCase()) {
      anomalies.push(`${table}#${m.chaine_seq} : rupture de chaînage cryptographique`);
    }
    prevHash = (m.hash_courant ?? "").toLowerCase();
    expectedSeq = m.chaine_seq + 1;
  }

  return {
    ok: anomalies.length === 0,
    total: tries.length,
    ruptures: anomalies.length,
    dernierHash: prevHash,
    anomalies,
  };
}
