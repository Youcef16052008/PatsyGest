/**
 * File de ventes hors-ligne (caisse) : le ticket (mono- ou multiproduit) est
 * d'abord écrit dans la file locale avec son UUID stable, ses prix figés et sa
 * date métier d'origine (Africa/Algiers), puis synchronisé (idempotence par
 * ticket côté serveur : rejouer après coupure ou fermeture du navigateur ne
 * crée jamais de doublon).
 * Cœur pur testable + adaptateurs localStorage gardés minces.
 */

import { logIgnoredError } from "./safe-error";
import { isPaymentMode, isValidCartQty, MAX_CART_LINES, type PaymentMode } from "./pos-cart.ts";

export type QueuedSaleLine = {
  articleId: string;
  articleLabel: string;
  unit?: string;
  qte: number;
  /** Prix unitaire HT figé au moment de la vente hors-ligne (ML-20). */
  puFige?: number;
  /** Prix unitaire TTC figé au moment de la vente hors-ligne (ML-20). */
  prixTtcFige?: number;
};

export type QueuedSaleCredit = { nomDebiteur: string; telephone: string; typeCompte: "particulier" | "cafe_entreprise" };

export type QueuedSale = {
  /** UUID de ticket — identifiant d'idempotence côté serveur (conservé à la reprise). */
  ticket: string;
  /** Premier produit (compatibilité avec les anciennes entrées mono-produit). */
  articleId: string;
  articleLabel: string;
  siteId: string;
  siteLabel: string;
  qte: number;
  /** Lignes complètes du panier (1..50 produits). */
  lignes?: QueuedSaleLine[];
  /** Mode de règlement enregistré pour le rapprochement tiroir. */
  modePaiement?: PaymentMode;
  loyaltyTelephone?: string;
  credit?: QueuedSaleCredit;
  discountDa?: number;
  packagingId?: string;
  packagingDa?: number;
  packagingLabel?: string;
  splitPaymentJson?: string;
  /** Compatibilité des tickets mixtes de la branche précédente. */
  splitDetail?: string;
  emballageDa?: number;
  emballageLibelle?: string;
  paiementsDetail?: { mode: string; amountDa: number }[];
  /** Date métier d'origine (YYYY-MM-DD, Africa/Algiers) pour attribution journalière exacte (ML-20). */
  dateVenteOriginale?: string;
  queuedAt: string;
};

export type StorageLike = Pick<Storage, "getItem" | "setItem">;
export type EnumerableStorageLike = Pick<Storage, "getItem" | "key" | "length">;

export const PREFIXE_FILE_V1 = "patisgest.saleQueue.v1";
export const PREFIXE_FILE_V2 = "patisgest.saleQueue.v2.";
const KEY = PREFIXE_FILE_V1;
const MAX = 200;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Date métier courante à Alger (YYYY-MM-DD), sans dépendre du fuseau du poste. */
export function dateAlgiersIso(date: Date = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Africa/Algiers",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(date);
    const y = parts.find((p) => p.type === "year")?.value;
    const m = parts.find((p) => p.type === "month")?.value;
    const d = parts.find((p) => p.type === "day")?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch (ignoredErr) {
    // Repli UTC+1 (Algérie sans changement d'heure)
    logIgnoredError("sale-queue", ignoredErr);
  }
  return new Date(date.getTime() + 60 * 60 * 1000).toISOString().slice(0, 10);
}

/**
 * Reconnaît les clés réellement écrites par cette application. Une clé `v2`
 * d'une forme inconnue n'est PAS ignorée : elle doit être signalée comme
 * illisible plutôt que faire croire à une file vide.
 */
export type CategorieCleFile = "v1" | "v2" | "inconnue" | null;
export function categorieCleFileVente(cle: string): CategorieCleFile {
  if (cle === KEY || cle.startsWith(`${KEY}.`)) return "v1";
  if (!cle.startsWith(PREFIXE_FILE_V2)) return null;
  try {
    const identite: unknown = JSON.parse(cle.slice(PREFIXE_FILE_V2.length));
    return Array.isArray(identite) &&
      identite.length === 2 &&
      typeof identite[0] === "string" && identite[0].length > 0 &&
      typeof identite[1] === "string" && identite[1].length > 0
      ? "v2"
      : "inconnue";
  } catch {
    return "inconnue";
  }
}

/**
 * Compte toutes les ventes en attente sur cet appareil pour un même établissement
 * (`clientId`), tous caissiers confondus — empêche qu'un ticket d'un autre vendeur
 * reste invisible après changement de session (ML-20).
 */
export function countPendingSalesForClient(
  storage: EnumerableStorageLike,
  clientId: string,
  currentAuthUserId?: string,
): { total: number; own: number; otherCashiers: number; unreadableQueues: number } {
  let own = 0;
  let otherCashiers = 0;
  let unreadableQueues = 0;
  if (!clientId) return { total: 0, own: 0, otherCashiers: 0, unreadableQueues: 0 };
  for (let i = 0; i < storage.length; i++) {
    const cle = storage.key(i);
    if (!cle || !cle.startsWith(PREFIXE_FILE_V2)) continue;
    let identite: unknown;
    try {
      identite = JSON.parse(cle.slice(PREFIXE_FILE_V2.length));
    } catch {
      continue;
    }
    if (
      !Array.isArray(identite) ||
      identite.length !== 2 ||
      identite[0] !== clientId ||
      typeof identite[1] !== "string"
    ) {
      continue;
    }
    const queueAuthUserId = identite[1];
    try {
      const sales = readQueueStrict(storage, cle);
      if (currentAuthUserId && queueAuthUserId === currentAuthUserId) {
        own += sales.length;
      } else {
        otherCashiers += sales.length;
      }
    } catch {
      unreadableQueues += 1;
    }
  }
  return { total: own + otherCashiers, own, otherCashiers, unreadableQueues };
}

/** Retourne toujours la liste normalisée des lignes d'un ticket en file. */
export function queuedSaleLines(sale: QueuedSale): QueuedSaleLine[] {
  if (Array.isArray(sale.lignes) && sale.lignes.length > 0) {
    return sale.lignes;
  }
  return [{ articleId: sale.articleId, articleLabel: sale.articleLabel, qte: sale.qte }];
}

/** Résumé lisible d'un ticket en attente (ex. « Éclair chocolat × 2 + 1 article »). */
export function queuedSaleSummary(sale: QueuedSale): string {
  const lines = queuedSaleLines(sale);
  const first = lines[0];
  if (!first) return "Ticket";
  if (lines.length === 1) return `${first.articleLabel} × ${first.qte}`;
  return `${first.articleLabel} × ${first.qte} + ${lines.length - 1} produit${lines.length > 2 ? "s" : ""}`;
}

/** Construit une entrée de file pour un panier multiproduit avec UUID conservé. */
export function createQueuedCartSale(params: {
  ticket: string;
  siteId: string;
  siteLabel: string;
  lignes: QueuedSaleLine[];
  modePaiement?: PaymentMode;
  loyaltyTelephone?: string;
  credit?: QueuedSaleCredit;
  discountDa?: number;
  packagingId?: string;
  packagingDa?: number;
  packagingLabel?: string;
  splitPaymentJson?: string;
  /** Compatibilité des tickets mixtes de la branche précédente. */
  splitDetail?: string;
  emballageDa?: number;
  emballageLibelle?: string;
  paiementsDetail?: { mode: string; amountDa: number }[];
  dateVenteOriginale?: string;
  queuedAt?: string;
}): QueuedSale {
  const { ticket, siteId, siteLabel, lignes, modePaiement = "especes" } = params;
  if (!ticket.trim() || !siteId.trim()) {
    throw new Error("Ticket ou site manquant pour la file.");
  }
  if (!Array.isArray(lignes) || lignes.length < 1 || lignes.length > MAX_CART_LINES) {
    throw new Error("Panier vide ou trop volumineux pour la file.");
  }
  const clean: QueuedSaleLine[] = lignes.map((l) => {
    if (!l.articleId?.trim() || !l.articleLabel?.trim() || !isValidCartQty(l.qte)) {
      throw new Error("Ligne de panier incomplète pour la file.");
    }
    const puFige =
      typeof l.puFige === "number" && Number.isFinite(l.puFige) && l.puFige > 0
        ? Math.round(l.puFige * 10_000) / 10_000
        : undefined;
    const prixTtcFige =
      typeof l.prixTtcFige === "number" && Number.isFinite(l.prixTtcFige) && l.prixTtcFige > 0
        ? Math.round(l.prixTtcFige * 100) / 100
        : undefined;
    return {
      articleId: l.articleId.trim(),
      articleLabel: l.articleLabel.trim(),
      ...(l.unit ? { unit: l.unit } : {}),
      qte: l.qte,
      ...(puFige !== undefined ? { puFige } : {}),
      ...(prixTtcFige !== undefined ? { prixTtcFige } : {}),
    };
  });
  const totalQte = Math.round(clean.reduce((s, l) => s + l.qte, 0) * 10_000) / 10_000;
  const discountDa = params.discountDa != null && Number.isFinite(params.discountDa) && params.discountDa > 0 ? Math.round(params.discountDa * 100) / 100 : undefined;
  const packagingDa = params.packagingDa != null && Number.isFinite(params.packagingDa) && params.packagingDa > 0 ? Math.round(params.packagingDa * 100) / 100 : undefined;
  const queuedAt = params.queuedAt ?? new Date().toISOString();
  const dateVenteOriginale = params.dateVenteOriginale && ISO_DATE_RE.test(params.dateVenteOriginale) ? params.dateVenteOriginale : undefined;
  return {
    ticket: ticket.trim(),
    articleId: clean[0].articleId,
    articleLabel: clean[0].articleLabel,
    siteId: siteId.trim(),
    siteLabel: siteLabel.trim(),
    qte: clean.length === 1 ? clean[0].qte : totalQte,
    lignes: clean,
    modePaiement: isPaymentMode(modePaiement) ? modePaiement : "especes",
    ...(params.loyaltyTelephone ? { loyaltyTelephone: params.loyaltyTelephone } : {}),
    ...(params.credit ? { credit: { ...params.credit } } : {}),
    ...(discountDa ? { discountDa } : {}),
    ...(params.packagingId && params.packagingId !== "none" ? { packagingId: params.packagingId } : {}),
    ...(packagingDa ? { packagingDa } : {}),
    ...(params.packagingLabel ? { packagingLabel: params.packagingLabel } : {}),
    ...(params.splitPaymentJson ? { splitPaymentJson: params.splitPaymentJson } : {}),
    ...(params.splitDetail ? { splitDetail: params.splitDetail } : {}),
    ...(params.emballageDa ? { emballageDa: params.emballageDa } : {}),
    ...(params.emballageLibelle ? { emballageLibelle: params.emballageLibelle } : {}),
    ...(params.paiementsDetail ? { paiementsDetail: params.paiementsDetail } : {}),
    ...(dateVenteOriginale ? { dateVenteOriginale } : {}),
    queuedAt,
  };
}

/** Ajoute une vente ou un panier à la file (dédup par ticket, plafond 200). */
export function enqueueSale(queue: QueuedSale[], sale: QueuedSale): QueuedSale[] {
  const lines = queuedSaleLines(sale);
  if (
    !sale.ticket ||
    !sale.siteId ||
    lines.length < 1 ||
    lines.length > MAX_CART_LINES ||
    lines.some((l) => !l.articleId || !(l.qte > 0))
  ) {
    throw new Error("Vente incomplète pour la file.");
  }
  const existing = queue.find((q) => q.ticket === sale.ticket);
  if (existing) {
    const signature = (s: QueuedSale) => JSON.stringify({
      siteId: s.siteId, mode: s.modePaiement ?? "especes", credit: s.credit ?? null, loyaltyTelephone: s.loyaltyTelephone ?? null,
      lignes: queuedSaleLines(s).map(({ articleId, qte, puFige, prixTtcFige }) => ({ articleId, qte, puFige, prixTtcFige })),
      discountDa: s.discountDa ?? 0, packagingDa: s.packagingDa ?? s.emballageDa ?? 0, paiementsDetail: s.paiementsDetail ?? [], dateVenteOriginale: s.dateVenteOriginale ?? null,
    });
    if (signature(existing) !== signature(sale)) throw new Error("Référence de ticket déjà utilisée pour une autre vente.");
    return queue;
  }
  if (queue.length >= MAX) throw new Error("File pleine : synchronisez les tickets avant une nouvelle vente.");
  return [...queue, sale];
}

/** Retire une vente après confirmation ou vérification manuelle explicite. */
export function removeSale(queue: QueuedSale[], ticket: string): QueuedSale[] {
  return queue.filter((q) => q.ticket !== ticket);
}

export function findSale(queue: QueuedSale[], ticket: string): QueuedSale | undefined {
  return queue.find((q) => q.ticket === ticket);
}

function isValidStoredLine(x: unknown): x is QueuedSaleLine {
  if (!x || typeof x !== "object") return false;
  const l = x as Partial<QueuedSaleLine>;
  if (
    typeof l.articleId !== "string" ||
    l.articleId.length === 0 ||
    typeof l.articleLabel !== "string" ||
    typeof l.qte !== "number" ||
    !isValidCartQty(l.qte)
  ) {
    return false;
  }
  if (l.puFige !== undefined && (typeof l.puFige !== "number" || !Number.isFinite(l.puFige) || l.puFige <= 0)) {
    return false;
  }
  if (l.prixTtcFige !== undefined && (typeof l.prixTtcFige !== "number" || !Number.isFinite(l.prixTtcFige) || l.prixTtcFige <= 0)) {
    return false;
  }
  return true;
}

function isValidStoredSale(q: unknown): q is QueuedSale {
  if (!q || typeof q !== "object") return false;
  const s = q as Partial<QueuedSale>;
  if (
    typeof s.ticket !== "string" ||
    !s.ticket ||
    typeof s.articleId !== "string" ||
    !s.articleId ||
    typeof s.articleLabel !== "string" ||
    typeof s.siteId !== "string" ||
    !s.siteId ||
    typeof s.siteLabel !== "string" ||
    typeof s.queuedAt !== "string" ||
    !Number.isFinite(Date.parse(s.queuedAt)) ||
    typeof s.qte !== "number" ||
    !Number.isFinite(s.qte) || s.qte <= 0
  ) {
    return false;
  }
  if (s.credit !== undefined && (!s.credit || typeof s.credit !== "object" || typeof s.credit.nomDebiteur !== "string" || !s.credit.nomDebiteur.trim() || s.credit.nomDebiteur.length > 140 || typeof s.credit.telephone !== "string" || s.credit.telephone.length > 40 || !["particulier", "cafe_entreprise"].includes(s.credit.typeCompte) || s.modePaiement !== "cheque_virement")) return false;
  if (s.loyaltyTelephone !== undefined && (typeof s.loyaltyTelephone !== "string" || !/^213[567]\d{8}$/.test(s.loyaltyTelephone))) return false;
  if (s.lignes !== undefined) {
    if (!Array.isArray(s.lignes) || s.lignes.length < 1 || s.lignes.length > MAX_CART_LINES) return false;
    if (!s.lignes.every(isValidStoredLine)) return false;
  }
  if (s.discountDa !== undefined && (typeof s.discountDa !== "number" || !Number.isFinite(s.discountDa) || s.discountDa < 0)) return false;
  if (s.packagingDa !== undefined && (typeof s.packagingDa !== "number" || !Number.isFinite(s.packagingDa) || s.packagingDa < 0)) return false;
  if (s.packagingId !== undefined && typeof s.packagingId !== "string") return false;
  if (s.packagingLabel !== undefined && typeof s.packagingLabel !== "string") return false;
  if (s.splitPaymentJson !== undefined && typeof s.splitPaymentJson !== "string") return false;
  if (s.splitDetail !== undefined && typeof s.splitDetail !== "string") return false;
  if (s.emballageDa !== undefined && (typeof s.emballageDa !== "number" || !Number.isFinite(s.emballageDa) || s.emballageDa < 0)) return false;
  if (s.emballageLibelle !== undefined && typeof s.emballageLibelle !== "string") return false;
  if (s.paiementsDetail !== undefined && (!Array.isArray(s.paiementsDetail) || !s.paiementsDetail.every((p) => p && typeof p.mode === "string" && typeof p.amountDa === "number" && Number.isFinite(p.amountDa) && p.amountDa >= 0))) return false;
  if (s.dateVenteOriginale !== undefined && (typeof s.dateVenteOriginale !== "string" || !ISO_DATE_RE.test(s.dateVenteOriginale))) return false;
  if (s.modePaiement !== undefined && !isPaymentMode(s.modePaiement)) return false;
  return true;
}

// Le stockage local n'est pas une frontière de confidentialité : toute personne
// ayant accès au profil navigateur peut inspecter les clés de tous les comptes.
// Les clés séparées empêchent seulement l'affichage/rejeu accidentel par l'app.
export type QueueIdentity = { clientId: string; authUserId: string };
export type QueueSnapshot = { sales: QueuedSale[]; error: string | null; legacy: boolean };
type LockProvider = { request<T>(name: string, callback: () => Promise<T>): Promise<T> };
type QueueEnvironment = { storage: StorageLike; locks: LockProvider; notify?: () => void };
export const emptyQueueSnapshot: QueueSnapshot = { sales: [], error: null, legacy: false };

export function scopedQueueKey(identity: QueueIdentity): string {
  if (!identity.clientId || !identity.authUserId) throw new Error("Identité de caisse manquante.");
  return `${PREFIXE_FILE_V2}${JSON.stringify([identity.clientId, identity.authUserId])}`;
}

/** Une file corrompue ne doit jamais être filtrée ni écrasée silencieusement. */
export function readQueueStrict(storage: Pick<Storage, "getItem">, key: string): QueuedSale[] {
  const raw = storage.getItem(key);
  if (raw === null) return [];
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { throw new Error("File locale illisible : ne l'effacez pas, contactez le support."); }
  if (!Array.isArray(parsed) || parsed.length > MAX || !parsed.every(isValidStoredSale)) {
    throw new Error("File locale invalide : ne l'effacez pas, contactez le support.");
  }
  if (new Set(parsed.map((s) => s.ticket)).size !== parsed.length) {
    throw new Error("Références en double dans la file locale : contactez le support.");
  }
  return parsed;
}

/**
 * Sérialise lecture, envoi et écriture entre onglets du même profil. Si les
 * verrous Web ou le stockage sont indisponibles, refuser plutôt que prétendre
 * avoir conservé un ticket. Les anciens clients v1 ne coopèrent pas : leurs
 * tickets restent intacts et ne sont jamais rejoués automatiquement ici.
 */
export async function withSaleQueue<T>(identity: QueueIdentity, environment: QueueEnvironment, work: (queue: {
  read: () => QueuedSale[];
  write: (sales: QueuedSale[]) => void;
}) => Promise<T>): Promise<T> {
  const key = scopedQueueKey(identity);
  return environment.locks.request(key, async () => {
    const read = () => readQueueStrict(environment.storage, key);
    // Tester la lecture avant toute opération, même si work n'appelle pas read.
    read();
    const write = (sales: QueuedSale[]) => {
      if (sales.length > MAX || !sales.every(isValidStoredSale) || new Set(sales.map((s) => s.ticket)).size !== sales.length) {
        throw new Error("File invalide ou pleine : aucun ticket n'a été supprimé.");
      }
      environment.storage.setItem(key, JSON.stringify(sales));
      // Une notification UI défaillante ne doit pas masquer une écriture réussie.
      try { environment.notify?.(); } catch (ignoredErr) { /* l'état reste durable dans le stockage */ logIgnoredError("sale-queue", ignoredErr); }
    };
    return work({ read, write });
  });
}

export function createSaleQueueStore(identity: QueueIdentity) {
  const key = scopedQueueKey(identity);
  let lastRaw: string | null | undefined;
  let lastLegacy: string | null | undefined;
  let snapshot: QueueSnapshot = emptyQueueSnapshot;
  const getSnapshot = (): QueueSnapshot => {
    try {
      const storage = window.localStorage;
      const raw = storage.getItem(key);
      const legacy = storage.getItem(KEY);
      if (raw === lastRaw && legacy === lastLegacy && snapshot.error === null) return snapshot;
      const sales = readQueueStrict(storage, key);
      // Même une ancienne file corrompue ne doit pas être effacée ni reprise.
      const hasLegacy = legacy !== null && legacy !== "[]";
      snapshot = { sales, error: null, legacy: hasLegacy };
      lastRaw = raw; lastLegacy = legacy;
    } catch {
      if (snapshot.error === null) snapshot = { sales: [], error: "Stockage ou file locale indisponible. Ne l'effacez pas ; contactez le support.", legacy: false };
    }
    return snapshot;
  };
  const subscribe = (cb: () => void) => {
    const changed = () => cb();
    window.addEventListener("storage", changed);
    window.addEventListener("patisgest-sale-queue", changed);
    return () => { window.removeEventListener("storage", changed); window.removeEventListener("patisgest-sale-queue", changed); };
  };
  const transact = async <T,>(work: Parameters<typeof withSaleQueue<T>>[2]): Promise<T> => {
    if (typeof navigator === "undefined" || !navigator.locks) {
      throw new Error("Impossible de sécuriser la file locale : verrou navigateur indisponible.");
    }
    return withSaleQueue(identity, {
      storage: window.localStorage,
      locks: navigator.locks,
      notify: () => window.dispatchEvent(new Event("patisgest-sale-queue")),
    }, work);
  };
  return { getSnapshot, subscribe, transact };
}
