/**
 * Mode « tout gratuit » — interrupteur de licence / abonnement (RT-07).
 *
 * Par sécurité fail-closed, le mode gratuit est **désactivé par défaut**
 * (`false`) : la licence / l'essai / le paiement s'appliquent dès que la
 * variable n'est pas explicitement activée.
 *
 * Pour activer le mode tout gratuit sur un environnement pilote, définir
 * explicitement `NEXT_PUBLIC_PATISGEST_MODE_GRATUIT=1` (ou `true`).
 *
 * Un seul endroit décide : les layouts, le bandeau d'essai et l'espace Master
 * lisent tous `modeGratuit()` — jamais une variable d'environnement brute.
 */

/** Valeurs qui activent explicitement le mode gratuit (opt-in strict). */
const VALEURS_ACTIVEES_GRATUIT = new Set(["1", "true", "oui", "on", "gratuit"]);

/**
 * Vrai uniquement lorsque le mode gratuit a été explicitement activé via
 * `NEXT_PUBLIC_PATISGEST_MODE_GRATUIT`. Par défaut : `false` (fail-closed).
 */
export function modeGratuit(): boolean {
  const brut = typeof process !== "undefined" ? process.env.NEXT_PUBLIC_PATISGEST_MODE_GRATUIT : undefined;
  if (!brut) return false;
  return VALEURS_ACTIVEES_GRATUIT.has(brut.trim().toLowerCase());
}

/** Le paiement en ligne est-il proposé ? Actif par défaut sauf opt-in mode gratuit. */
export function paiementActif(): boolean {
  return !modeGratuit();
}

/** L'essai daté (60–90 jours) est-il appliqué ? Actif par défaut sauf opt-in mode gratuit. */
export function essaiActif(): boolean {
  return !modeGratuit();
}
