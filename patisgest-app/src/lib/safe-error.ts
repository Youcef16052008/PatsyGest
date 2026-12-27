/**
 * Réceptacle des erreurs volontairement ignorées (invariant « alerte, jamais
 * blocage »). S01-F007/S13-F001 : en production, les erreurs avalées du
 * middleware, des replis auth et des actions étaient TOTALEMENT invisibles —
 * une panne d'auth massive était indiagnosable à 3 h du matin.
 *
 * Nouveau contrat :
 *  - en développement : `console.debug` détaillé (comportement conservé) ;
 *  - en production : `console.warn` **échantillonné** — la première occurrence
 *    d'une source est toujours émise, puis une seule ligne par source toutes
 *    les 5 minutes ; l'intention « zéro log verbeux » est gardée ;
 *  - quel que soit l'environnement : un compteur en mémoire par source,
 *    exposé par `compteurErreursIgnorees()` pour la sonde d'exploitation
 *    (`/api/health/stack` et les tests).
 *
 * Module volontairement sans dépendance : importable partout (proxy, RSC,
 * actions, client).
 */

/** Compteur d'erreurs ignorées, par source. */
const COMPTAGE = new Map<string, number>();

/** Dernière émission production par source (échantillonnage). */
const DERNIERE_EMISSION_MS = new Map<string, number>();

/** Fenêtre de silence entre deux émissions production d'une même source. */
const FENETRE_ECHANTILLON_MS = 5 * 60_000;

/** Bornage mémoire : au-delà de 256 sources distinctes, la plus ancienne tombe. */
const MAX_SOURCES = 256;

function comptabiliser(scope: string): number {
  const n = (COMPTAGE.get(scope) ?? 0) + 1;
  COMPTAGE.set(scope, n);
  if (COMPTAGE.size > MAX_SOURCES) {
    const plusAncienne = COMPTAGE.keys().next().value;
    if (plusAncienne !== undefined) {
      COMPTAGE.delete(plusAncienne);
      DERNIERE_EMISSION_MS.delete(plusAncienne);
    }
  }
  return n;
}

/**
 * Compteur courant (lecture seule) : `{ "proxy": 12, "auth:onboarding-lookup": 3 }`.
 * Sert aux sondes et aux tests ; ne mute jamais le comptage.
 */
export function compteurErreursIgnorees(): Record<string, number> {
  return Object.fromEntries(COMPTAGE);
}

/**
 * Réinitialise l'état du réceptacle (tests uniquement). `fenetreTestMs` permet
 * de raccourcir la fenêtre d'échantillonnage pour rendre un test déterministe.
 */
export function reinitialiserJournalErreursIgnorees(fenetreTestMs?: number): void {
  COMPTAGE.clear();
  DERNIERE_EMISSION_MS.clear();
  if (fenetreTestMs !== undefined) {
    // Réécriture de la constante par mutation du module de test : la fenêtre
    // de production reste 5 minutes par défaut.
    fenetreCouranteMs = Math.max(0, Math.floor(fenetreTestMs));
  } else {
    fenetreCouranteMs = FENETRE_ECHANTILLON_MS;
  }
}

let fenetreCouranteMs = FENETRE_ECHANTILLON_MS;

export function logIgnoredError(scope: string, error: unknown): void {
  const compteur = comptabiliser(scope);
  const developpement =
    typeof process !== "undefined" && process.env.NODE_ENV === "development";
  if (developpement) {
    if (typeof console !== "undefined" && typeof console.debug === "function") {
      console.debug(`[patisgest:${scope}]`, error);
    }
    return;
  }
  // Production : émission bornée (première occurrence + 1 ligne / fenêtre / source).
  const maintenant = Date.now();
  const derniere = DERNIERE_EMISSION_MS.get(scope) ?? Number.NEGATIVE_INFINITY;
  if (maintenant - derniere >= fenetreCouranteMs) {
    DERNIERE_EMISSION_MS.set(scope, maintenant);
    if (typeof console !== "undefined" && typeof console.warn === "function") {
      console.warn(
        `[patisgest:${scope}] erreur ignorée (échantillonnée, occurrences=${compteur})`,
        error,
      );
    }
  }
}
