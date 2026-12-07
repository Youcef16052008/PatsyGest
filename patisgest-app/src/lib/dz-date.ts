/**
 * Fuseau métier unique de PâtisGest : `Africa/Algiers` (UTC+1, aucun
 * changement d'heure depuis 1981). Toutes les journées métier — ventes,
 * clôtures, sorties de tiroir, pointages, fêtes — se découpent sur ce fuseau,
 * jamais sur celui du navigateur ni sur UTC.
 *
 * Ce module est **pur** (aucune dépendance Supabase, aucun `server-only`) :
 * il s'importe aussi bien côté serveur que dans un composant client ou un
 * Service Worker. `at time zone 'Africa/Algiers'` reste la vérité côté SQL ;
 * les fonctions ci-dessous en sont le miroir exact côté TypeScript.
 */

/** Identifiant IANA du fuseau métier. */
export const FUSEAU_METIER = "Africa/Algiers" as const;

const FORMAT_DATE = new Intl.DateTimeFormat("en-CA", {
  timeZone: FUSEAU_METIER,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const FORMAT_HEURE = new Intl.DateTimeFormat("en-GB", {
  timeZone: FUSEAU_METIER,
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function parties(date: Date): { year: number; month: number; day: number } {
  const morceaux = FORMAT_DATE.formatToParts(date);
  const lire = (type: string): number => Number(morceaux.find((m) => m.type === type)?.value ?? "0");
  return { year: lire("year"), month: lire("month"), day: lire("day") };
}

function complet(n: number): string {
  return String(n).padStart(2, "0");
}

/**
 * Journée métier `YYYY-MM-DD` d'un instant.
 *
 * 22:30 UTC un 5 décembre = 23:30 à Alger le même jour ; 23:30 UTC = 00:30
 * le lendemain. C'est cette date-là qui doit numéroter la vente, la clôture
 * et la sortie de tiroir.
 */
export function jourLocal(maintenant: Date | string | number = new Date()): string {
  const date = maintenant instanceof Date ? maintenant : new Date(maintenant);
  if (Number.isNaN(date.getTime())) throw new RangeError("Date invalide.");
  const { year, month, day } = parties(date);
  return `${year}-${complet(month)}-${complet(day)}`;
}

/** Heure métier `HH:MM` (24 h) d'un instant. */
export function heureLocale(maintenant: Date | string | number = new Date()): string {
  const date = maintenant instanceof Date ? maintenant : new Date(maintenant);
  if (Number.isNaN(date.getTime())) throw new RangeError("Date invalide.");
  return FORMAT_HEURE.format(date);
}

/**
 * Horodatage complet `YYYY-MM-DD HH:MM` prêt pour un ticket ESC/POS, un reçu
 * WhatsApp ou un journal terrain — sans dépendre de la locale du poste.
 */
export function horodatageLocal(maintenant: Date | string | number = new Date()): string {
  return `${jourLocal(maintenant)} ${heureLocale(maintenant)}`;
}

/**
 * Ajoute (ou retire) des jours à une journée métier `YYYY-MM-DD`.
 *
 * Calcul en UTC sur la date seule : aucun décalage d'heure ne peut faire
 * perdre ou dupliquer un jour, même autour d'un changement d'heure (il n'y
 * en a pas à Alger, mais la règle reste sûre si un autre fuseau arrive).
 */
export function ajouterJours(jour: string, jours: number): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(jour)) throw new RangeError(`Journée invalide : ${jour}`);
  const base = new Date(`${jour}T00:00:00Z`);
  if (Number.isNaN(base.getTime())) throw new RangeError(`Journée invalide : ${jour}`);
  base.setUTCDate(base.getUTCDate() + Math.trunc(jours));
  return base.toISOString().slice(0, 10);
}

/**
 * Vrai si la journée demandée est le jour métier courant ou une journée
 * passée : les clôtures et pointages n'acceptent jamais une date future.
 */
export function jourPasseeOuAujourdhui(jour: string, maintenant: Date | string | number = new Date()): boolean {
  return jour <= jourLocal(maintenant);
}

/**
 * Libellé de créneau de clôture (`clotures.shift_label`, migration 66).
 * `journee` est la valeur par défaut historique : une clôture de fin de
 * journée n'a pas besoin d'être étiquetée.
 */
export const SHIFTS_CLOTURE = ["journee", "matin", "soir", "ramadan_nuit"] as const;
export type ShiftCloture = (typeof SHIFTS_CLOTURE)[number];

/** Ramène une valeur libre à un créneau de clôture valide. */
export function normaliserShiftCloture(valeur: unknown): ShiftCloture {
  return (SHIFTS_CLOTURE as readonly string[]).includes(String(valeur))
    ? (String(valeur) as ShiftCloture)
    : "journee";
}
