import { jourLocal } from "./workspace-data.ts";

/**
 * MOD-15 — Export CSV (US-15.2 « export complet, aucune donnée prisonnière »).
 *
 * Pur et testable. Contraintes du terrain prises en compte :
 *  - **Excel FR** : le séparateur attendu est `;` (la virgule est le séparateur
 *    décimal) et les accents/symboles exigent un BOM UTF-8, sinon `é` devient
 *    `Ã©` et le comptable ne peut pas exploiter le fichier.
 *  - **RFC 4180** : un champ contenant `;`, `"`, un saut de ligne ou un espace
 *    significatif est entouré de guillemets, les guillemets internes doublés.
 *  - **Injection de formule** (OWASP CSV injection) : un champ commençant par
 *    `=`, `+`, `-`, `@`, tabulation ou retour chariot est exécuté par Excel.
 *    On le préfixe d'une apostrophe. Un nom de client tapé au comptoir ne doit
 *    pas pouvoir devenir une formule dans le poste du comptable.
 *  - **Nombres** : jamais de séparateur de milliers, virgule décimale pour
 *    Excel FR ; un montant `null` devient une cellule vide, pas `NaN`.
 */

export const CSV_SEPARATEUR = ";";
export const CSV_BOM = "\uFEFF";

/** Délimiteurs qui déclenchent l'échappement RFC 4180. */
const A_ESCAPER = /["\n\r;]/;
/**
 * Préfixes interprétés comme formules par Excel / LibreOffice.
 *
 * `\s` ne couvre PAS les caractères de largeur nulle (U+200B, U+200C, U+200D,
 * U+2060) ni les contrôles bidirectionnels (U+202A–U+202E, U+2066–U+2069).
 * Mesuré : `"\u200B-2"` et `"\u202E=1+1"` sortaient bruts et Excel les
 * exécutait — c'est exactement l'usage malveillant du RTL override.
 * On énumère donc explicitement la classe « invisible ».
 */
const INVISIBLES = "\u0000-\u0020\u00A0\uFEFF\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069";
const FORMULE = new RegExp(`^[${INVISIBLES}]*[=+\\-@\\t\\r]`);

export type ValeurCsv = string | number | boolean | null | undefined | Date | readonly ValeurCsv[] | { readonly [cle: string]: ValeurCsv };

/**
 * S12-F007 — contrôles bidirectionnels Unicode (U+202A–U+202E, U+2066–U+2069).
 * Un U+202E (RTL override) glissé dans un nom d'article masque visuellement ce
 * qui suit dans Excel — falsification interne du comptable. Ils sont
 * SUPPRIMÉS de toute cellule texte à l'export (le texte arabe légitime n'en a
 * pas besoin : Excel gère le RTL par le contenu).
 */
const BIDI = /[\u202A-\u202E\u2066-\u2069]/g;

function echapper(valeur: string): string {
  let s = valeur.replace(BIDI, "");
  if (FORMULE.test(s)) {
    // OWASP : l'apostrophe empêche Excel d'exécuter la formule. On double
    // l'apostrophe d'une valeur qui en possédait déjà une : sinon `=1+1` et
    // `'=1+1` produiraient exactement la même cellule (`'=1+1`).
    s = "'" + s;
  } else if (s.startsWith("'")) {
    s = "'" + s;
  }
  if (A_ESCAPER.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
  return s;
}

/** Une valeur → une cellule CSV. Les dates sont rendues en ISO (tri lexicographique). */
export function cellule(valeur: ValeurCsv): string {
  if (valeur === null || valeur === undefined) return "";
  if (valeur instanceof Date) return Number.isNaN(valeur.getTime()) ? "" : valeur.toISOString();
  // JSON et tableaux doivent rester reconstructibles, y compris les objets
  // imbriqués des lignes de vente. Ne jamais les convertir via String().
  if (typeof valeur === "object") {
    return echapper(JSON.stringify(valeur, (_cle, item: unknown) => {
      if (item && typeof item === "object" && !Array.isArray(item)) {
        const objet = item as Record<string, unknown>;
        return Object.fromEntries(Object.keys(objet).sort().map((cle) => [cle, objet[cle]]));
      }
      return item;
    }));
  }
  if (typeof valeur === "number") {
    if (!Number.isFinite(valeur)) return "";
    // Excel FR : virgule décimale, pas de séparateur de milliers.
    return String(valeur).replace(".", ",");
  }
  if (typeof valeur === "boolean") return valeur ? "oui" : "non";
  return echapper(String(valeur));
}

/** Assemble un CSV complet (entête + lignes) avec BOM et CRLF. */
export function versCsv(
  entetes: readonly string[],
  lignes: readonly (readonly ValeurCsv[])[],
): string {
  const out: string[] = [entetes.map((h) => echapper(h)).join(CSV_SEPARATEUR)];
  for (const ligne of lignes) {
    out.push(ligne.map(cellule).join(CSV_SEPARATEUR));
  }
  return CSV_BOM + out.join("\r\n") + "\r\n";
}

/** Nom de fichier sûr et horodaté : `patisgest-ventes-2026-11-17.csv`. */
export function nomFichier(prefixe: string, date = new Date()): string {
  const jour = jourLocal(date);
  const base = prefixe
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();
  return `patisgest-${base || "export"}-${jour}.csv`;
}

/**
 * Tables exportables et leur rôle minimum. `cout: true` = la table porte des
 * données de coût : réservée à propriétaire/labo (cf. migration 17).
 */
export type TableExport = {
  cle: string;
  table: string;
  titre: string;
  cout?: boolean;
  /** F-15 : colonne de date pour le filtre de période (absente = pas de filtre). */
  colonneDate?: string;
};

export const TABLES_EXPORT: readonly TableExport[] = [
  { cle: "ventes", table: "ventes", titre: "Ventes", colonneDate: "date_vente" },
  { cle: "mouvements", table: "mouvements", titre: "Mouvements de stock", colonneDate: "date_mvt" },
  { cle: "lots", table: "lots", titre: "Lots", colonneDate: "date_reception" },
  { cle: "articles", table: "articles", titre: "Articles" },
  { cle: "clotures", table: "clotures", titre: "Clôtures", colonneDate: "date_cloture" },
  { cle: "transferts", table: "transferts", titre: "Transferts", colonneDate: "date_transfert" },
  { cle: "ordres", table: "ordres_fabrication", titre: "Ordres de fabrication" },
  { cle: "z-imports", table: "z_imports", titre: "Imports Z" },
  { cle: "cakes", table: "cakes", titre: "Cake design" },
  { cle: "recettes", table: "recette_versions", titre: "Versions de recettes", cout: true },
  { cle: "couts", table: "parametres_couts", titre: "Paramètres de coûts", cout: true },
] as const;

/** Une table de coût n'est exportable que par les rôles qui lisent les coûts. */
export function tableExportable(cle: string, peutLireCouts: boolean): boolean {
  const t = TABLES_EXPORT.find((x) => x.cle === cle);
  if (!t) return false;
  return t.cout ? peutLireCouts : true;
}

const DATE_ISO = /^\d{4}-\d{2}-\d{2}$/;

/**
 * F-15 : période d'export `du` / `au` (AAAA-MM-JJ, bornes incluses).
 * Renvoie les bornes valides, ou un message pour la réponse 400.
 */
export function interpreterPeriode(
  du: string | null,
  au: string | null,
): { ok: true; du?: string; au?: string } | { ok: false; message: string } {
  const valide = (v: string) => DATE_ISO.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
  if (du !== null && !valide(du)) return { ok: false, message: "Période : « du » doit être une date AAAA-MM-JJ valide." };
  if (au !== null && !valide(au)) return { ok: false, message: "Période : « au » doit être une date AAAA-MM-JJ valide." };
  if (du !== null && au !== null && du > au) return { ok: false, message: "Période : « du » est postérieur à « au »." };
  return { ok: true, ...(du !== null ? { du } : {}), ...(au !== null ? { au } : {}) };
}
