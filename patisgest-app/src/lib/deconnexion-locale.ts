/**
 * Nettoyage local à la déconnexion.
 *
 * Module PUR : `oublierCetAppareil()` vit dans `catalogue-cache.ts` (qui
 * importe le stockage navigateur) — trop lourd à importer directement dans
 * un test. Cette fonction est le seul point qui décide QUOI effacer, et elle
 * est testée avec un faux `Storage` (voir `tests/deconnexion-locale.test.mjs`).
 *
 * Pourquoi c'est nécessaire : sur une tablette partagée, le cache hors-ligne
 * et l'identité (`patisgest.session.v1`) survivent à la déconnexion. Le
 * serveur efface bien les cookies, mais le navigateur conserve la coquille et
 * le catalogue du compte précédent. `oublierCetAppareil` existait… sans
 * aucun appelant (revue 11/01, W1-C).
 *
 * S11-F001/F002 : au-delà de ces deux clés, l'application en écrit une
 * vingtaine d'autres (`patisgest.ofQueue.v1`, `patisgest.saleQueue.v2.<client>`,
 * `patisgest_staff_access_v1:<client>`, photos produits, brouillons…). Elles
 * contiennent des ventes, des crédits et des noms de clients. On balaie donc
 * les caches privés. Les files DURABLES non confirmées restent sur cet appareil,
 * cloisonnées par client + compte : une déconnexion ne doit jamais perdre une vente.
 * Le compte suivant ne peut ni les afficher ni les envoyer. Le stockage local
 * n’est toutefois pas chiffré : ne partagez pas le profil système avec un tiers.
 */
import { oublierCetAppareil } from "./catalogue-cache";
import { categorieCleFileVente } from "./sale-queue";
import { OFFLINE_OPS_STORAGE_KEY } from "./offline-ops-queue";
import { purgeSensitiveStorage } from "./client-storage-isolation";
import { logIgnoredError } from "./safe-error";

/** Préférences d'affichage : elles ne révèlent rien du compte précédent. */
const PREFERENCES_CONSERVEES = new Set(["patisgest.lang", "patisgest.theme"]);

type StockageMinimal = {
  length?: number;
  key?: (index: number) => string | null;
  getItem?: (k: string) => string | null;
  setItem?: (k: string, v: string) => void;
  removeItem?: (k: string) => void;
};

function listerCles(st: StockageMinimal): string[] {
  const cles = new Set<string>();
  try {
    if (typeof st.key === "function" && typeof st.length === "number") {
      for (let i = 0; i < st.length; i += 1) {
        const cle = st.key(i);
        if (cle) cles.add(cle);
      }
    }
  } catch (err) {
    /* stockage capricieux : on continue avec l'énumération d'objet */
    logIgnoredError("deconnexion.listerCles", err);
  }
  if (cles.size === 0) {
    try {
      for (const cle of Object.keys(st)) cles.add(cle);
    } catch (err) {
      /* rien d'énumérable */
      logIgnoredError("deconnexion.objectKeys", err);
    }
  }
  return [...cles];
}

/** Efface les caches de session, jamais une opération métier sans accusé serveur. */
export function oublierDonneesLocalesDeSession(
  storage?: Parameters<typeof oublierCetAppareil>[0],
): void {
  try {
    oublierCetAppareil(storage);
  } catch (err) {
    // Un stockage indisponible ne doit jamais empêcher de se déconnecter.
    logIgnoredError("deconnexion.oublierCetAppareil", err);
  }

  let st: StockageMinimal | undefined = storage;
  if (!st) {
    try {
      st =
        typeof window !== "undefined" && window.localStorage
          ? window.localStorage
          : undefined;
    } catch {
      st = undefined;
    }
  }
  if (!st) return;

  for (const cle of listerCles(st)) {
    if (!/^patisgest/i.test(cle)) continue;
    if (PREFERENCES_CONSERVEES.has(cle)) continue;
    if (cle === OFFLINE_OPS_STORAGE_KEY || categorieCleFileVente(cle) !== null) continue;
    try {
      if (typeof st.removeItem === "function") st.removeItem(cle);
      else if (typeof st.setItem === "function") st.setItem(cle, "");
    } catch (err) {
      /* une clé récalcitrante ne bloque pas la déconnexion */
      logIgnoredError("deconnexion.removeItem", err);
    }
  }

  // RT-06 : purge aussi sessionStorage (chat PATI patron scopé, etc.) si disponible dans le navigateur.
  if (!storage && typeof window !== "undefined") {
    try {
      if (window.sessionStorage) purgeSensitiveStorage(window.sessionStorage);
    } catch (err) {
      logIgnoredError("deconnexion.sessionStorage", err);
    }
  }
}
