/** File PWA durable et cloisonnée par tenant/compte. Aucun retrait avant accusé serveur. */
export const OFFLINE_OPS_STORAGE_KEY = "patisgest.offline_ops.v1";
export const OFFLINE_OPS_EVENT = "patisgest-offline-ops-updated";
export const OFFLINE_OP_KINDS = ["cloture", "transfert", "reception", "alerte_vitrine", "sig_config", "sig_snapshot", "pointage", "dette", "crm"] as const;
export type OfflineOpKind = typeof OFFLINE_OP_KINDS[number];
export type OpsIdentity = { clientId: string; authUserId: string };
export type OfflineQueuedOp = {
  id: string; kind: OfflineOpKind; label: string; payload: Record<string, unknown>;
  scopeKey: string; authUserId: string; createdAt: string; attempts: number; lastError?: string;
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
      if (typeof r.id !== "string" || !r.id || ids.has(r.id) || !OFFLINE_OP_KINDS.includes(r.kind) || typeof r.scopeKey !== "string" || !r.scopeKey || typeof r.authUserId !== "string" || !r.authUserId || typeof r.label !== "string" || !r.payload || Array.isArray(r.payload) || typeof r.payload !== "object" || typeof r.createdAt !== "string" || !Number.isFinite(Date.parse(r.createdAt)) || !Number.isInteger(r.attempts) || r.attempts < 0) return INVALID;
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
  const canonical = (value: unknown): unknown => Array.isArray(value) ? value.map(canonical) : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).filter(([k]) => k !== "id").sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, canonical(v)])) : value;
  return JSON.stringify(canonical(payload));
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
export type OfflineOpAck = { ok: boolean; operationId?: string; erreur?: string };
/** Exécuté sous verrou inter-onglets. Un timeout ou un refus conserve l’entrée et son UUID. */
export async function syncOfflineOps(identity: OpsIdentity, send: (op: OfflineQueuedOp) => Promise<OfflineOpAck>, storage?: Store) {
  return locked(storage, async s => {
    let synced = 0;
    for (const op of readStrict(s)) {
      if (op.scopeKey !== identity.clientId || op.authUserId !== identity.authUserId) continue;
      let ack: OfflineOpAck;
      try { ack = await send(op); } catch { ack = { ok: false, erreur: "Réseau indisponible ou résultat inconnu." }; }
      const rows = readStrict(s);
      if (ack.ok && ack.operationId === op.id) { write(s, rows.filter(r => r.id !== op.id)); synced++; }
      else {
        write(s, rows.map(r => r.id === op.id ? { ...r, attempts: r.attempts + 1, lastError: ack.erreur ?? "Accusé serveur non confirmé." } : r));
        // Respecter les dépendances (départ avant réception, création avant mise à jour).
        break;
      }
    }
    return { synced, remaining: readStrict(s).filter(op => op.scopeKey === identity.clientId && op.authUserId === identity.authUserId).length };
  });
}
