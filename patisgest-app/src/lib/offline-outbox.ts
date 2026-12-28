/** File PWA durable et cloisonnée par tenant/compte. Aucun retrait avant accusé serveur. */
export const OFFLINE_OPS_STORAGE_KEY = "patisgest.offline_ops.v1";
export const OFFLINE_OPS_EVENT = "patisgest-offline-ops-updated";
/**
 * S06-F004/S11-F003 : plafond d'essais d'une opération non confirmée. Au-delà,
 * l'opération passe en dead-letter `failed` (visible, inspectable, rejouable
 * manuellement) au lieu de rester `pending` indéfiniment — la file ne grossit
 * plus à l'infini quand le serveur ne renvoie jamais d'accusé complet.
 */
export const MAX_TENTATIVES_SYNC = 10;
export const MESSAGE_NON_CONFIRMEE_FINALE = "Synchronisation non confirmée après plusieurs tentatives : vérifiez côté serveur (paramètres) avant de rejouer, sinon risque de doublon.";
export const OFFLINE_OP_KINDS = ["cloture", "transfert", "reception", "alerte_vitrine", "sig_config", "sig_snapshot", "pointage", "dette", "crm"] as const;
export type OfflineOpKind = typeof OFFLINE_OP_KINDS[number];
export type OpsIdentity = { clientId: string; authUserId: string };
export type OfflineOpStatus = "pending" | "failed" | "paused_auth";
export type OfflineQueuedOp = {
  id: string; kind: OfflineOpKind; label: string; payload: Record<string, unknown>;
  scopeKey: string; authUserId: string; createdAt: string; attempts: number;
  status?: OfflineOpStatus;
  lastError?: string;
  /** Un refus confirmé a été remis en attente explicitement par son auteur. */
  retryOfConfirmedFailure?: boolean;
};
export type OfflineOpsSnapshot = {
  total: number; byKind: Record<OfflineOpKind, number>; items: readonly OfflineQueuedOp[]; error: string | null;
};
type Store = Pick<Storage, "getItem" | "setItem">;
const counts = () => Object.fromEntries(OFFLINE_OP_KINDS.map(k => [k, 0])) as Record<OfflineOpKind, number>;
export const EMPTY_OFFLINE_OPS_SNAPSHOT: OfflineOpsSnapshot = Object.freeze({ total: 0, byKind: Object.freeze(counts()), items: Object.freeze([]), error: null });
const INVALID = Object.freeze({ ...EMPTY_OFFLINE_OPS_SNAPSHOT, error: "File locale illisible : aucun élément effacé. Faites vérifier cet appareil." });

export function parseOfflineOps(raw: string | null): OfflineOpsSnapshot {
  if (raw === null) return EMPTY_OFFLINE_OPS_SNAPSHOT;
  try {
    const rows: unknown = JSON.parse(raw);
    if (!Array.isArray(rows) || rows.length > 1000) return INVALID;
    const byKind = counts();
    const ids = new Set<string>();
    for (const row of rows) {
      if (!row || typeof row !== "object") return INVALID;
      const r = row as OfflineQueuedOp;
      if (
        typeof r.id !== "string" || !r.id || ids.has(r.id) ||
        !OFFLINE_OP_KINDS.includes(r.kind) ||
        typeof r.scopeKey !== "string" || !r.scopeKey ||
        typeof r.authUserId !== "string" || !r.authUserId ||
        typeof r.label !== "string" ||
        !r.payload || Array.isArray(r.payload) || typeof r.payload !== "object" ||
        typeof r.createdAt !== "string" || !Number.isFinite(Date.parse(r.createdAt)) ||
        !Number.isInteger(r.attempts) || r.attempts < 0 ||
        (r.status !== undefined && r.status !== "pending" && r.status !== "failed" && r.status !== "paused_auth") ||
        (r.retryOfConfirmedFailure !== undefined && typeof r.retryOfConfirmedFailure !== "boolean")
      ) return INVALID;
      ids.add(r.id); byKind[r.kind]++;
    }
    return rows.length ? { total: rows.length, byKind, items: rows as OfflineQueuedOp[], error: null } : EMPTY_OFFLINE_OPS_SNAPSHOT;
  } catch { return INVALID; }
}

let cachedRaw: string | null | undefined;
let cachedSnapshot = EMPTY_OFFLINE_OPS_SNAPSHOT;
export function snapshotOfflineOpsNavigateur(): OfflineOpsSnapshot {
  if (typeof window === "undefined") return EMPTY_OFFLINE_OPS_SNAPSHOT;
  try {
    const raw = window.localStorage.getItem(OFFLINE_OPS_STORAGE_KEY);
    if (raw !== cachedRaw) { cachedRaw = raw; cachedSnapshot = parseOfflineOps(raw); }
    return cachedSnapshot;
  } catch { return INVALID; }
}

export function subscribeOfflineOps(cb: () => void) {
  window.addEventListener("storage", cb); window.addEventListener(OFFLINE_OPS_EVENT, cb);
  return () => { window.removeEventListener("storage", cb); window.removeEventListener(OFFLINE_OPS_EVENT, cb); };
}

export function scopedOfflineOps(snapshot: OfflineOpsSnapshot, identity: OpsIdentity) {
  return snapshot.items.filter(op => op.scopeKey === identity.clientId && op.authUserId === identity.authUserId);
}

/** Ne projette pas un refus ni une intention dépendant d'un refus dans le cache cloud. */
export function projectableOfflineOps(snapshot: OfflineOpsSnapshot, identity: OpsIdentity) {
  const failedTransfers = new Set(snapshot.items.filter(op => op.scopeKey === identity.clientId && op.kind === "transfert" && (op.status === "failed" || op.status === "paused_auth") && typeof op.payload.id === "string").map(op => op.payload.id));
  const failedEntities = new Set<string>();
  const result: OfflineQueuedOp[] = [];
  for (const op of snapshot.items) {
    if (op.scopeKey !== identity.clientId) continue;
    const entity = typeof op.payload.id === "string" ? JSON.stringify([op.kind, op.payload.id]) : null;
    const naturalKey = offlineOpEntityKey(op.kind, op.payload);
    if ((op.status === "failed" || op.status === "paused_auth")) {
      if (entity) failedEntities.add(entity);
      if (naturalKey) failedEntities.add(naturalKey);
      continue;
    }
    if (op.authUserId !== identity.authUserId || (entity && failedEntities.has(entity)) || (naturalKey && failedEntities.has(naturalKey))) continue;
    if (op.kind === "reception" && op.payload.type === "bon" && failedTransfers.has(op.payload.id)) continue;
    result.push(op);
  }
  return result;
}

function readStrict(storage: Store) {
  const snap = parseOfflineOps(storage.getItem(OFFLINE_OPS_STORAGE_KEY));
  if (snap.error) throw new Error(snap.error);
  return [...snap.items];
}

function write(storage: Store, rows: OfflineQueuedOp[]) {
  try {
    storage.setItem(OFFLINE_OPS_STORAGE_KEY, JSON.stringify(rows));
  } catch (erreur: unknown) {
    // S11-F001 : un refus de quota qui reste brut (DOMException QuotaExceededError)
    // arrive jusqu'au composant sans contexte et est avalé en silence. On le
    // traduit en erreur explicite, visible par l'opérateur : l'opération
    // courante n'est PAS enregistrée.
    const nom = (erreur as { name?: string } | null)?.name ?? "";
    const code = (erreur as { code?: number } | null)?.code;
    if (nom === "QuotaExceededError" || nom === "NS_ERROR_DOM_QUOTA_REACHED" || code === 22) {
      throw new Error("Stockage local de l'appareil plein : synchronisez les opérations en attente ou libérez de l'espace navigateur. La dernière opération n'est PAS enregistrée.");
    }
    throw erreur;
  }
  if (typeof window !== "undefined" && storage === window.localStorage) window.dispatchEvent(new Event(OFFLINE_OPS_EVENT));
}

/**
 * S11-F001 : demande de persistance durable du stockage (une fois par session
 * navigateur). Sans elle, Safari ITP peut purger le localStorage après 7 jours
 * d'inactivité du site. Best-effort : le refus n'est pas bloquant, l'écriture
 * explicite du refus de quota (ci-dessus) reste le filet de sécurité.
 */
export function demanderPersistanceStockage(): boolean {
  if (typeof navigator === "undefined") return false;
  const stockage = (navigator as Navigator & { storage?: { persist?: () => Promise<boolean> } }).storage;
  if (typeof stockage?.persist !== "function") return false;
  try {
    void stockage.persist().catch(() => false);
    return true;
  } catch {
    return false;
  }
}

async function locked<T>(store: Store | undefined, work: (s: Store) => Promise<T>): Promise<T> {
  if (store) return work(store); // Dépendance explicite pour les tests unitaires.
  if (typeof window === "undefined" || !navigator.locks) throw new Error("Stockage/verrou local indisponible : opération non enregistrée.");
  return navigator.locks.request(OFFLINE_OPS_STORAGE_KEY, () => work(window.localStorage));
}

/** Une clôture / réception déjà en attente ne doit pas renaître avec un nouvel UUID après rechargement. */
export function offlineOpEntityKey(kind: OfflineOpKind, payload: Record<string, unknown>): string | null {
  if (kind === "cloture") return JSON.stringify([kind, payload.type ?? "tiroir", payload.siteId, payload.date]);
  if (kind === "reception") return JSON.stringify([kind, payload.type, payload.type === "achat" ? payload.commandeId : payload.id]);
  return null;
}

function contentSignature(payload: Record<string, unknown>) {
  const canonical = (value: unknown): unknown => Array.isArray(value) ? value.map(canonical) : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, canonical(v)])) : value;
  const { id: _rootId, ...content } = payload; void _rootId;
  return JSON.stringify(canonical(content));
}

export async function enqueueOfflineOp(op: Omit<OfflineQueuedOp, "id" | "createdAt" | "attempts"> & { id?: string }, storage?: Store): Promise<OfflineQueuedOp> {
  demanderPersistanceStockage();
  const entry: OfflineQueuedOp = { ...op, id: op.id ?? crypto.randomUUID(), createdAt: new Date().toISOString(), attempts: 0, status: "pending" };
  return locked(storage, async s => {
    const rows = readStrict(s), previous = rows.find(r => r.id === entry.id);
    if (previous) {
      if (JSON.stringify([previous.kind, previous.payload, previous.scopeKey, previous.authUserId]) !== JSON.stringify([entry.kind, entry.payload, entry.scopeKey, entry.authUserId])) throw new Error("Référence d’opération déjà utilisée.");
      return previous;
    }
    const entityKey = offlineOpEntityKey(entry.kind, entry.payload);
    const pending = entityKey && rows.find(r => r.scopeKey === entry.scopeKey && r.authUserId === entry.authUserId && offlineOpEntityKey(r.kind, r.payload) === entityKey);
    if (pending) {
      if (contentSignature(pending.payload) !== contentSignature(entry.payload)) throw new Error("Une opération pour ce comptage ou cette réception est déjà en attente. Synchronisez-la avant de la corriger.");
      return pending;
    }
    if (rows.length >= 1000) throw new Error("File pleine : synchronisez avant de continuer.");
    write(s, [...rows, entry]); return entry;
  });
}

export type OfflineOpAck = {
  ok: boolean;
  operationId?: string;
  erreur?: string;
  transient?: boolean;
  permanent?: boolean;
  authExpired?: boolean;
};

/**
 * Détecte une expiration de session / reconnexion requise (Lot 3).
 * Ne doit JAMAIS classer l'opération en dead-letter `failed`, ni la supprimer :
 * la file passe en `paused_auth` jusqu'à reconnexion.
 */
export function isAuthExpiredFailure(ack: OfflineOpAck): boolean {
  if (ack.authExpired === true) return true;
  if (ack.ok || !ack.erreur?.trim()) return false;
  const msg = ack.erreur.toLowerCase();
  return (
    msg.includes("session") ||
    msg.includes("reconnecter") ||
    msg.includes("reconnectez") ||
    msg.includes("session expir") ||
    msg.includes("session supabase requise") ||
    msg.includes("non authentifi") ||
    msg.includes("jwt expired") ||
    msg.includes("401")
  );
}

function isTransientFailure(ack: OfflineOpAck): boolean {
  if (ack.transient === true) return true;
  if (ack.permanent === true) return false;
  // Un accusé ok avec operationId incohérent/manquant ou une erreur vide n'est pas un refus métier définitif.
  if (ack.ok || !ack.erreur?.trim()) return true;
  const msg = ack.erreur.toLowerCase();
  return !ack.permanent && (
    msg.includes("réseau") ||
    msg.includes("reseau") ||
    msg.includes("indisponible") ||
    msg.includes("inaccessible") ||
    msg.includes("timeout") ||
    msg.includes("tickets de caisse")
  );
}

/** Remet une opération en échec (dead-letter) ou en pause auth dans la file active pour nouvelle tentative. */
export async function retryOfflineOp(identity: OpsIdentity, opId: string, storage?: Store): Promise<boolean> {
  return locked(storage, async s => {
    const rows = readStrict(s);
    let updated = false;
    const next = rows.map(r => {
      if (r.id === opId && r.scopeKey === identity.clientId && r.authUserId === identity.authUserId && (r.status === "failed" || r.status === "paused_auth" || r.retryOfConfirmedFailure === true)) {
        updated = true;
        return { ...r, status: "pending" as const, lastError: undefined, retryOfConfirmedFailure: r.status === "failed" || r.retryOfConfirmedFailure === true ? true : undefined };
      }
      return r;
    });
    if (updated) write(s, next);
    return updated;
  });
}

/** Remet toutes les opérations `paused_auth` de cet utilisateur en `pending` après reconnexion. */
export async function resumeAuthPausedOps(identity: OpsIdentity, storage?: Store): Promise<number> {
  return locked(storage, async s => {
    const rows = readStrict(s);
    let resumed = 0;
    const next = rows.map(r => {
      if (r.scopeKey === identity.clientId && r.authUserId === identity.authUserId && r.status === "paused_auth") {
        resumed++;
        return { ...r, status: "pending" as const, lastError: undefined };
      }
      return r;
    });
    if (resumed > 0) write(s, next);
    return resumed;
  });
}

/** Ignore et retire explicitement une opération (action manuelle de l'utilisateur). */
export async function dismissOfflineOp(identity: OpsIdentity, opId: string, storage?: Store): Promise<boolean> {
  return locked(storage, async s => {
    const rows = readStrict(s);
    const target = rows.find(r => r.id === opId && r.scopeKey === identity.clientId && r.authUserId === identity.authUserId);
    if (!target || (target.status !== "failed" && !(target.status === "pending" && target.retryOfConfirmedFailure === true))) return false;
    if (target.kind === "transfert" && typeof target.payload.id === "string" && rows.some(r => r.kind === "reception" && r.payload.type === "bon" && r.payload.id === target.payload.id && r.scopeKey === identity.clientId)) throw new Error("Une réception dépend de ce transfert. Retraitez ou ignorez-la d’abord.");
    const next = rows.filter(r => !(r.id === opId && r.scopeKey === identity.clientId && r.authUserId === identity.authUserId));
    if (next.length !== rows.length) {
      write(s, next);
      return true;
    }
    return false;
  });
}

/**
 * Exécuté sous verrou inter-onglets.
 * - Une erreur d'authentification / session expirée passe les opérations en attente en `paused_auth`
 *   (jamais dead-letter, jamais supprimées) et interrompt la boucle jusqu'à reconnexion.
 * - Une erreur réseau / transitoire interrompt la boucle et laisse l'opération en `pending`.
 * - Un refus métier permanent isole l'opération en `failed` (dead-letter) et poursuit
 *   la synchronisation des autres opérations indépendantes (zéro blocage Head-of-Line).
 */
export async function syncOfflineOps(
  identity: OpsIdentity,
  send: (op: OfflineQueuedOp) => Promise<OfflineOpAck>,
  storage?: Store,
  options?: { resumeAuthPaused?: boolean },
) {
  return locked(storage, async s => {
    let synced = 0;
    let failed = 0;
    let pausedAuth = 0;
    let snapshot = readStrict(s);
    if (options?.resumeAuthPaused) {
      let changed = false;
      snapshot = snapshot.map(r => {
        if (r.scopeKey === identity.clientId && r.authUserId === identity.authUserId && r.status === "paused_auth") {
          changed = true;
          return { ...r, status: "pending" as const, lastError: undefined };
        }
        return r;
      });
      if (changed) write(s, snapshot);
    }
    const blockedTransferIds = new Set<string>();
    for (const existing of snapshot) {
      if (
        existing.scopeKey === identity.clientId &&
        existing.kind === "transfert" &&
        (existing.status === "failed" || ((existing.status === "pending" || existing.status === undefined) && existing.authUserId !== identity.authUserId)) &&
        typeof existing.payload?.id === "string"
      ) {
        blockedTransferIds.add(existing.payload.id);
      }
    }
    for (const op of snapshot) {
      if (op.scopeKey !== identity.clientId || op.authUserId !== identity.authUserId) continue;
      if (op.status === "failed" || op.status === "paused_auth") continue;
      if (
        op.kind === "reception" &&
        op.payload?.type === "bon" &&
        typeof op.payload?.id === "string" &&
        blockedTransferIds.has(op.payload.id)
      ) {
        continue;
      }
      let ack: OfflineOpAck;
      try {
        ack = await send(op);
      } catch {
        ack = { ok: false, transient: true, erreur: "Réseau indisponible ou résultat inconnu." };
      }
      const rows = readStrict(s);
      if (ack.ok && ack.operationId === op.id) {
        write(s, rows.filter(r => r.id !== op.id));
        synced++;
        if (op.kind === "transfert" && typeof op.payload.id === "string") blockedTransferIds.delete(op.payload.id);
      } else if (isAuthExpiredFailure(ack)) {
        const msg = ack.erreur ?? "Session expirée — reconnectez-vous pour reprendre la synchronisation.";
        const nextRows = rows.map(r => {
          if (r.scopeKey !== identity.clientId || r.authUserId !== identity.authUserId) return r;
          if (r.status === "failed") return r;
          pausedAuth++;
          return {
            ...r,
            status: "paused_auth" as const,
            attempts: r.id === op.id ? r.attempts + 1 : r.attempts,
            lastError: msg,
            retryOfConfirmedFailure: undefined,
          };
        });
        write(s, nextRows);
        break;
      } else if (isTransientFailure(ack)) {
        const essais = op.attempts + 1;
        const terminale = essais >= MAX_TENTATIVES_SYNC;
        if (terminale) failed++;
        write(s, rows.map(r => r.id === op.id ? { ...r, status: terminale ? "failed" as const : "pending", attempts: essais, lastError: terminale ? MESSAGE_NON_CONFIRMEE_FINALE : (ack.erreur ?? "Accusé serveur non confirmé."), retryOfConfirmedFailure: undefined } : r));
        break;
      } else if (ack.permanent !== true && (ack.permanent === false || !/doublon\s+métier|refus\s+métier|opération\s+déjà\s+enregistrée/i.test(ack.erreur ?? ""))) {
        const essais = op.attempts + 1;
        const terminale = essais >= MAX_TENTATIVES_SYNC;
        if (terminale) failed++;
        write(s, rows.map(r => r.id === op.id ? { ...r, status: terminale ? "failed" as const : "pending", attempts: essais, lastError: terminale ? MESSAGE_NON_CONFIRMEE_FINALE : (ack.erreur ?? "Résultat non confirmé."), retryOfConfirmedFailure: undefined } : r));
        break;
      } else {
        // Dead-letter : isole l'opération rejetée définitivement sans bloquer la suite de la file.
        if (op.kind === "transfert" && typeof op.payload?.id === "string") {
          blockedTransferIds.add(op.payload.id);
        }
        write(s, rows.map(r => r.id === op.id ? { ...r, status: "failed", attempts: r.attempts + 1, lastError: ack.erreur ?? "Opération refusée par le serveur.", retryOfConfirmedFailure: undefined } : r));
        failed++;
      }
    }
    const finalScoped = readStrict(s).filter(op => op.scopeKey === identity.clientId && op.authUserId === identity.authUserId);
    return {
      synced,
      failed,
      pausedAuth: finalScoped.filter(op => op.status === "paused_auth").length,
      remaining: finalScoped.length,
    };
  });
}
