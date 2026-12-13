import { logIgnoredError } from "./safe-error.ts";

/** File PWA durable et cloisonnée par tenant/compte. Aucun retrait avant accusé serveur. */
export const OFFLINE_OPS_STORAGE_KEY = "patisgest.offline_ops.v1";
export const OFFLINE_OPS_EVENT = "patisgest-offline-ops-updated";
export const OFFLINE_OP_KINDS = ["cloture", "transfert", "reception", "alerte_vitrine", "sig_config", "sig_snapshot", "pointage", "dette", "crm"] as const;
export type OfflineOpKind = typeof OFFLINE_OP_KINDS[number];
export type OpsIdentity = { clientId: string; authUserId: string };
export type OfflineQueuedOp = {
  id: string; kind: OfflineOpKind; label: string; payload: Record<string, unknown>;
  scopeKey: string; authUserId: string; createdAt: string; attempts: number; lastError?: string; status?: "pending" | "failed";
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
      if (typeof r.id !== "string" || !r.id || ids.has(r.id) || !OFFLINE_OP_KINDS.includes(r.kind) || typeof r.scopeKey !== "string" || !r.scopeKey || typeof r.authUserId !== "string" || !r.authUserId || typeof r.label !== "string" || !r.payload || Array.isArray(r.payload) || typeof r.payload !== "object" || typeof r.createdAt !== "string" || !Number.isFinite(Date.parse(r.createdAt)) || !Number.isInteger(r.attempts) || r.attempts < 0 || (r.status !== undefined && r.status !== "pending" && r.status !== "failed")) return INVALID;
      ids.add(r.id); byKind[r.kind]++;
    }
    return rows.length ? { total: rows.length, byKind, items: rows as OfflineQueuedOp[], error: null } : EMPTY_OFFLINE_OPS_SNAPSHOT;
  } catch (error) { logIgnoredError("offline-ops:parse", error); return INVALID; }
}
let cachedRaw: string | null | undefined;
let cachedSnapshot = EMPTY_OFFLINE_OPS_SNAPSHOT;
export function snapshotOfflineOpsNavigateur(): OfflineOpsSnapshot {
  if (typeof window === "undefined") return EMPTY_OFFLINE_OPS_SNAPSHOT;
  try {
    const raw = window.localStorage.getItem(OFFLINE_OPS_STORAGE_KEY);
    if (raw !== cachedRaw) { cachedRaw = raw; cachedSnapshot = parseOfflineOps(raw); }
    return cachedSnapshot;
  } catch (error) { logIgnoredError("offline-ops:snapshot", error); return INVALID; }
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
  const failedTransfers = new Set(snapshot.items.filter(op => op.scopeKey === identity.clientId && op.kind === "transfert" && op.status === "failed" && typeof op.payload.id === "string").map(op => op.payload.id));
  const failedEntities = new Set<string>();
  const result: OfflineQueuedOp[] = [];
  for (const op of snapshot.items) {
    if (op.scopeKey !== identity.clientId) continue;
    const entity = typeof op.payload.id === "string" ? JSON.stringify([op.kind, op.payload.id]) : null;
    const naturalKey = offlineOpEntityKey(op.kind, op.payload);
    if (op.status === "failed") {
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
  storage.setItem(OFFLINE_OPS_STORAGE_KEY, JSON.stringify(rows));
  if (typeof window !== "undefined" && storage === window.localStorage) window.dispatchEvent(new Event(OFFLINE_OPS_EVENT));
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
  // Seul l'identifiant de l'opération racine peut changer lors d'une reprise.
  // Les identifiants imbriqués (articles, lots…) font partie de l'intention.
  const { id: _rootId, ...content } = payload;
  void _rootId;
  return JSON.stringify(canonical(content));
}
export async function enqueueOfflineOp(op: Omit<OfflineQueuedOp, "id" | "createdAt" | "attempts"> & { id?: string }, storage?: Store): Promise<OfflineQueuedOp> {
  const entry: OfflineQueuedOp = { ...op, id: op.id ?? crypto.randomUUID(), createdAt: new Date().toISOString(), attempts: 0 };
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
export type OfflineOpAck = { ok: boolean; operationId?: string; erreur?: string; transient?: boolean; permanent?: boolean };

/** Les opérations rejetées restent durables et peuvent être retentées par leur auteur. */
export async function retryOfflineOp(identity: OpsIdentity, opId: string, storage?: Store): Promise<boolean> {
  return locked(storage, async s => {
    const rows = readStrict(s);
    const op = rows.find(r => r.id === opId && r.scopeKey === identity.clientId && r.authUserId === identity.authUserId);
    if (!op || op.status !== "failed") return false;
    write(s, rows.map(r => r.id === opId ? { ...r, status: "pending", lastError: undefined } : r));
    return true;
  });
}

/** Une suppression est volontaire, limitée aux refus confirmés ; jamais sur un résultat inconnu. */
export async function dismissOfflineOp(identity: OpsIdentity, opId: string, storage?: Store): Promise<boolean> {
  return locked(storage, async s => {
    const rows = readStrict(s);
    const op = rows.find(r => r.id === opId && r.scopeKey === identity.clientId && r.authUserId === identity.authUserId);
    if (!op || op.status !== "failed") return false;
    if (op.kind === "transfert" && typeof op.payload.id === "string" && rows.some(r =>
      r.scopeKey === op.scopeKey && r.kind === "reception" && r.payload.type === "bon" && r.payload.id === op.payload.id
    )) throw new Error("Cette réception dépend du transfert : traitez-la avant de retirer le départ.");
    write(s, rows.filter(r => r.id !== opId));
    return true;
  });
}

/** Exécuté sous verrou inter-onglets ; un résultat inconnu conserve l'ordre et l'UUID. */
export async function syncOfflineOps(identity: OpsIdentity, send: (op: OfflineQueuedOp) => Promise<OfflineOpAck>, storage?: Store) {
  return locked(storage, async s => {
    let synced = 0;
    let failed = 0;
    const snapshot = readStrict(s);
    for (const [index, op] of snapshot.entries()) {
      if (op.scopeKey !== identity.clientId || op.authUserId !== identity.authUserId || op.status === "failed") continue;
      const current = readStrict(s);
      // Un bon ne peut précéder son départ encore en file, même si un autre compte l'a créé.
      if (op.kind === "reception" && op.payload.type === "bon" && typeof op.payload.id === "string" && current.some(r =>
        r.scopeKey === op.scopeKey && r.kind === "transfert" && r.payload.id === op.payload.id
      )) continue;
      // Des modifications de la même entité restent ordonnées derrière une opération isolée.
      const previousIds = new Set(snapshot.slice(0, index).map(row => row.id));
      const entity = typeof op.payload.id === "string" ? op.payload.id : null;
      if (entity && current.some(r => r.scopeKey === op.scopeKey && r.kind === op.kind && r.payload.id === entity && previousIds.has(r.id))) continue;
      let ack: OfflineOpAck;
      try { ack = await send(op); }
      catch (error) {
        logIgnoredError("offline-ops:sync", error);
        ack = { ok: false, transient: true, erreur: "Réseau indisponible ou résultat inconnu." };
      }
      const rows = readStrict(s);
      if (ack.ok && ack.operationId === op.id) { write(s, rows.filter(r => r.id !== op.id)); synced++; }
      else {
        // Seul un refus explicitement confirmé est isolé ; ne jamais inférer depuis le texte.
        const permanent = !ack.ok && ack.permanent === true && ack.transient !== true;
        write(s, rows.map(r => r.id === op.id ? { ...r, status: permanent ? "failed" : "pending", attempts: r.attempts + 1, lastError: ack.erreur ?? "Accusé serveur non confirmé." } : r));
        if (permanent) failed++;
        else break;
      }
    }
    return { synced, failed, remaining: readStrict(s).filter(op => op.scopeKey === identity.clientId && op.authUserId === identity.authUserId).length };
  });
}
