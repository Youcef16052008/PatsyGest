"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { applySuiteProOperation, loadSuiteProCloud, type SuiteProCloudData } from "@/lib/actions-suite-pro";
import { EMPTY_OFFLINE_OPS_SNAPSHOT, enqueueOfflineOp, projectableOfflineOps, scopedOfflineOps, snapshotOfflineOpsNavigateur, subscribeOfflineOps, syncOfflineOps, type OfflineOpKind, type OfflineQueuedOp, type OpsIdentity } from "@/lib/offline-ops-queue";
import { projectSuiteProOperation, validSuiteLocalValue } from "@/lib/suite-pro-cache";
import {
  ATTENDANCE_EVENT, ATTENDANCE_KEY_PREFIX, BANK_BALANCE_EVENT, BANK_BALANCE_KEY_PREFIX, CRM_EVENT, CRM_KEY_PREFIX,
  SIG_HISTORY_EVENT, SIG_HISTORY_KEY_PREFIX, SUPPLIER_DEBTS_EVENT, SUPPLIER_DEBTS_KEY_PREFIX,
  TRANSFER_SLIPS_EVENT, TRANSFER_SLIPS_KEY_PREFIX, VITRINE_ALERTS_EVENT, VITRINE_ALERTS_KEY_PREFIX,
  type CustomerCrmRecord, type SigMonthlySnapshot, type SignedTransferSlip, type StaffAttendanceAdvanceEntry, type SupplierDebtEntry, type VitrineRestockAlert,
} from "@/lib/suite-pro-dz";
import { MONTHLY_FINANCE_EVENT, MONTHLY_FINANCE_STORAGE_PREFIX, type MonthlyFinanceConfig } from "@/lib/monthly-finance";
import { DemoWorkspaceProvider, useOptionalDemoWorkspace } from "./demo-workspace";
import { applyDemoSuiteClosing, applyDemoSuitePurchaseReceipt } from "@/lib/suite-pro-demo";
import { snapshotAttenteClotureNavigateur } from "@/lib/file-attente-cloture";

export function writeSuiteLocal(key: string, event: string, value: unknown) {
  const previous = window.localStorage.getItem(key);
  if (previous !== null) {
    try { if (!validSuiteLocalValue(key,JSON.parse(previous))) throw new Error(); }
    catch { throw new Error("Cache local illisible conservé sans écrasement. Faites vérifier cet appareil."); }
  }
  if (!validSuiteLocalValue(key,value)) throw new Error("Données locales incomplètes : enregistrement refusé.");
  window.localStorage.setItem(key, JSON.stringify(value));
  window.dispatchEvent(new Event(event));
}
/** Un cache corrompu reste intact sur disque ; ce n'est pas une liste vide à sauvegarder. */
export function useSuiteLocal<T>(key: string, event: string, fallback: T): T {
  const subscribe = useCallback((cb: () => void) => {
    const onStorage = (e: StorageEvent) => { if (e.key === null || e.key === key) cb(); };
    window.addEventListener("storage", onStorage); window.addEventListener(event, cb);
    return () => { window.removeEventListener("storage", onStorage); window.removeEventListener(event, cb); };
  }, [key, event]);
  const read = useCallback(() => { try { return localStorage.getItem(key); } catch { return null; } }, [key]);
  const raw = useSyncExternalStore(subscribe, read, () => null);
  return useMemo(() => {
    if (raw === null) return fallback;
    try {
      const parsed = JSON.parse(raw);
      if (!validSuiteLocalValue(key,parsed)) return fallback;
      if (Array.isArray(fallback) && (!Array.isArray(parsed) || !parsed.every(r => r && typeof r === "object" && typeof r.id === "string"))) return fallback;
      if (fallback !== null && !Array.isArray(fallback) && typeof parsed !== typeof fallback) return fallback;
      return parsed as T;
    } catch { return fallback; }
  }, [raw, fallback, key]);
}
const EMPTY: SuiteProCloudData = { config: null, targets: {}, bankBalanceDa: 0, history: [], attendance: [], debts: [], alerts: [], transfers: [], crm: [] };
type SaveResult = { ok: boolean; queued?: boolean; erreur?: string };
type SuiteContext = SuiteProCloudData & {
  scopeKey: string; identity: OpsIdentity; mode: "demo" | "supabase"; role: string; userName: string;
  status: string; pending: number; queuedOps: readonly OfflineQueuedOp[]; syncing: boolean; storageError: string | null;
  save: (kind: OfflineOpKind, payload: Record<string, unknown>, label: string) => Promise<SaveResult>;
  sync: () => Promise<void>; refresh: () => Promise<void>;
};
const Context = createContext<SuiteContext | null>(null);

type ProviderProps = { children: ReactNode; identity: OpsIdentity; mode: "demo" | "supabase"; role: string; userName: string };
export function SuiteProProvider(props: ProviderProps) {
  return props.mode === "demo" ? <DemoWorkspaceProvider><SuiteProProviderInner {...props} /></DemoWorkspaceProvider> : <SuiteProProviderInner {...props} />;
}
function SuiteProProviderInner({ children, identity: identityProp, mode, role, userName }: ProviderProps) {
  const router = useRouter();
  const demo = useOptionalDemoWorkspace();
  const { clientId, authUserId } = identityProp;
  const identity = useMemo(() => ({ clientId, authUserId }), [clientId, authUserId]);
  const scopeKey = mode === "demo" ? "demo" : clientId;
  const attendance = useSuiteLocal<StaffAttendanceAdvanceEntry[]>(`${ATTENDANCE_KEY_PREFIX}${scopeKey}`, ATTENDANCE_EVENT, EMPTY.attendance);
  const history = useSuiteLocal<SigMonthlySnapshot[]>(`${SIG_HISTORY_KEY_PREFIX}${scopeKey}`, SIG_HISTORY_EVENT, EMPTY.history);
  const debts = useSuiteLocal<SupplierDebtEntry[]>(`${SUPPLIER_DEBTS_KEY_PREFIX}${scopeKey}`, SUPPLIER_DEBTS_EVENT, EMPTY.debts);
  const alerts = useSuiteLocal<VitrineRestockAlert[]>(`${VITRINE_ALERTS_KEY_PREFIX}${scopeKey}`, VITRINE_ALERTS_EVENT, EMPTY.alerts);
  const transfers = useSuiteLocal<SignedTransferSlip[]>(`${TRANSFER_SLIPS_KEY_PREFIX}${scopeKey}`, TRANSFER_SLIPS_EVENT, EMPTY.transfers);
  const crm = useSuiteLocal<CustomerCrmRecord[]>(`${CRM_KEY_PREFIX}${scopeKey}`, CRM_EVENT, EMPTY.crm);
  const configCache = useSuiteLocal<MonthlyFinanceConfig | null>(`${MONTHLY_FINANCE_STORAGE_PREFIX}${scopeKey}`, MONTHLY_FINANCE_EVENT, null);
  const config = configCache && configCache.version === 1 && configCache.bySite && typeof configCache.bySite === "object" ? configCache : null;
  const targets = useSuiteLocal<Record<string, number>>(`patisgest-shop-targets-${scopeKey}`, "patisgest-targets-updated", EMPTY.targets);
  const bankBalanceDa = useSuiteLocal(`${BANK_BALANCE_KEY_PREFIX}${scopeKey}`, BANK_BALANCE_EVENT, 0);
  const queue = useSyncExternalStore(subscribeOfflineOps, snapshotOfflineOpsNavigateur, () => EMPTY_OFFLINE_OPS_SNAPSHOT);
  const queuedOps = useMemo(() => scopedOfflineOps(queue, identity), [queue, identity]);
  const [status, setStatus] = useState(mode === "demo" ? "Démonstration locale" : "Connexion au cloud…");
  const [syncing, setSyncing] = useState(false);
  const [storageError, setStorageError] = useState<string | null>(null);
  const current = useRef<SuiteProCloudData>({ attendance, history, debts, alerts, transfers, crm, config, targets, bankBalanceDa });
  useEffect(() => { current.current = { attendance, history, debts, alerts, transfers, crm, config, targets, bankBalanceDa }; }, [attendance, history, debts, alerts, transfers, crm, config, targets, bankBalanceDa]);

  const cache = useCallback((next: SuiteProCloudData, preserveDirtyConfig = false) => {
    const dirtyKey = `${MONTHLY_FINANCE_STORAGE_PREFIX}${scopeKey}.dirty`;
    const dirty = preserveDirtyConfig && localStorage.getItem(dirtyKey) === "true";
    const previous = current.current;
    current.current = { ...next, config: dirty ? previous.config : next.config };
    const write = (prefix: string, event: string, data: unknown) => writeSuiteLocal(`${prefix}${scopeKey}`, event, data);
    if (role === "proprietaire") {
      if (next.attendance !== previous.attendance) write(ATTENDANCE_KEY_PREFIX, ATTENDANCE_EVENT, next.attendance);
      if (next.history !== previous.history) write(SIG_HISTORY_KEY_PREFIX, SIG_HISTORY_EVENT, next.history);
      if (next.debts !== previous.debts) write(SUPPLIER_DEBTS_KEY_PREFIX, SUPPLIER_DEBTS_EVENT, next.debts);
      if (next.crm !== previous.crm) write(CRM_KEY_PREFIX, CRM_EVENT, next.crm);
      if (next.config && !dirty && next.config !== previous.config) write(MONTHLY_FINANCE_STORAGE_PREFIX, MONTHLY_FINANCE_EVENT, next.config);
      if (next.targets !== previous.targets) writeSuiteLocal(`patisgest-shop-targets-${scopeKey}`, "patisgest-targets-updated", next.targets);
      if (next.bankBalanceDa !== previous.bankBalanceDa) write(BANK_BALANCE_KEY_PREFIX, BANK_BALANCE_EVENT, next.bankBalanceDa);
    }
    if (next.alerts !== previous.alerts) write(VITRINE_ALERTS_KEY_PREFIX, VITRINE_ALERTS_EVENT, next.alerts);
    if (next.transfers !== previous.transfers) write(TRANSFER_SLIPS_KEY_PREFIX, TRANSFER_SLIPS_EVENT, next.transfers);
  }, [scopeKey, role]);

  const refresh = useCallback(async () => {
    if (mode !== "supabase" || !navigator.onLine) return;
    const res = await loadSuiteProCloud(clientId, authUserId);
    if (!res.ok || !res.data) { setStatus(res.erreur ?? "Cloud indisponible — cache local conservé"); return; }
    const snapshot = snapshotOfflineOpsNavigateur();
    if (snapshot.error) { setStorageError(snapshot.error); setStatus("File locale illisible — cache conservé"); return; }
    const q = scopedOfflineOps(snapshot, identity);
    const projectable = projectableOfflineOps(snapshot, identity);
    // Rejouer les intentions sur le dernier état serveur évite de perdre une modification
    // locale si le cache a échoué (quota) ou si une autre caisse a écrit entre-temps.
    const projected = projectable.reduce((data, op) => projectSuiteProOperation(data, op.kind, op.payload, op.createdAt, userName), res.data);
    try { cache(projected, true); setStorageError(null); }
    catch { setStorageError("Cache local non actualisé : stockage plein ou indisponible. La file durable est conservée."); }
    setStatus(q.length ? q[0].lastError ?? `${q.length} opération(s) à synchroniser` : "Cloud à jour ✓");
  }, [mode, clientId, authUserId, identity, userName, cache]);

  const sync = useCallback(async () => {
    if (mode !== "supabase") return;
    if (!navigator.onLine) { setStatus("Hors ligne — les opérations restent sur cet appareil"); return; }
    setSyncing(true);
    try {
      const result = await syncOfflineOps(identity, async op => {
        const sales = snapshotAttenteClotureNavigateur(identity);
        if (op.kind === "cloture" && (sales.tickets || sales.illisible)) return { ok: false, erreur: "Synchronisez les tickets de caisse avant la clôture. Comptage conservé." };
        return applySuiteProOperation(op);
      });
      await refresh();
      if (result.synced > 0) router.refresh();
    } catch (e) { setStatus(e instanceof Error ? e.message : "Synchronisation interrompue, file conservée"); }
    finally { setSyncing(false); }
  }, [identity, mode, refresh, router]);
  useEffect(() => {
    const initial = window.setTimeout(() => {
      const q = projectableOfflineOps(snapshotOfflineOpsNavigateur(), identity);
      if (q.length) {
        try { cache(q.reduce((data, op) => projectSuiteProOperation(data, op.kind, op.payload, op.createdAt, userName), current.current), true); }
        catch { setStorageError("Cache incomplet : opérations toujours conservées dans la file durable."); }
      }
      void sync();
    }, 0);
    const online = () => { void sync(); };
    window.addEventListener("online", online); window.addEventListener("patisgest-suite-refresh", online);
    const interval = window.setInterval(() => { if (document.visibilityState === "visible") void refresh(); }, 45000);
    return () => { window.clearTimeout(initial); window.removeEventListener("online", online); window.removeEventListener("patisgest-suite-refresh", online); window.clearInterval(interval); };
  }, [sync, refresh, cache, identity, userName]);

  async function save(kind: OfflineOpKind, payload: Record<string, unknown>, label: string): Promise<SaveResult> {
    const id = typeof payload.id === "string" ? payload.id : crypto.randomUUID();
    let data = { ...payload, id } as Record<string, unknown>, at = new Date().toISOString();
    let entry: OfflineQueuedOp | null = null;
    try {
      if (mode === "supabase") {
        entry = await enqueueOfflineOp({ kind, label, payload: data, scopeKey: clientId, authUserId });
        data = entry.payload; at = entry.createdAt;
        if (entry.status === "failed") {
          const erreur = entry.lastError ?? "Cette opération a été refusée. Réessayez ou retirez-la dans la file.";
          setStatus(erreur); return { ok: false, erreur };
        }
      }
    } catch (e) {
      const erreur = e instanceof Error ? e.message : "Écriture locale impossible : opération non enregistrée.";
      setStorageError(erreur); return { ok: false, erreur };
    }
    try {
      if (mode === "demo" && (kind === "cloture" || (kind === "reception" && data.type === "achat"))) {
        if (!demo?.data) throw new Error("État de démonstration non chargé.");
        const next = kind === "cloture" ? applyDemoSuiteClosing(demo.data,data,current.current.attendance) : applyDemoSuitePurchaseReceipt(demo.data,data);
        if (!demo.save(next)) throw new Error("Enregistrement local impossible : aucun comptage ni stock confirmé.");
        setStatus("Enregistré sur cet appareil (démo)"); setStorageError(null);
        return {ok:true,queued:false};
      }
      if (mode === "demo" && kind === "pointage" && demo?.data?.closings.some(c => c.site === data.siteId && c.date === data.date && c.caisseBilan)) throw new Error("Tiroir déjà clôturé : corrigez la clôture avant le pointage.");
      if (kind === "sig_config" && data.config) writeSuiteLocal(`${MONTHLY_FINANCE_STORAGE_PREFIX}${scopeKey}.dirty`, MONTHLY_FINANCE_EVENT, false);
      cache(projectSuiteProOperation(current.current, kind, data, at, userName), true);
      setStorageError(null);
    } catch (error) {
      const erreur = error instanceof Error ? error.message : "Cache non actualisé : stockage plein ou indisponible.";
      setStorageError(erreur);
      // Après une écriture durable réussie, ne jamais inviter à recréer un UUID.
      if (!entry) return { ok: false, erreur };
    }
    if (mode === "demo") { setStatus("Enregistré sur cet appareil (démo)"); return { ok: true, queued: false }; }
    setStatus("Enregistré sur cet appareil — confirmation serveur en attente");
    await sync();
    const snapshot = snapshotOfflineOpsNavigateur();
    const queued = Boolean(snapshot.error) || snapshot.items.some(op => op.id === entry!.id);
    return { ok: true, queued };
  }
  return <Context.Provider value={{ scopeKey, identity, mode, role, userName, config:role === "proprietaire" ? config : null, targets:role === "proprietaire" ? targets : EMPTY.targets, bankBalanceDa:role === "proprietaire" ? bankBalanceDa : 0, history:role === "proprietaire" ? history : EMPTY.history, attendance:role === "proprietaire" ? attendance : EMPTY.attendance, debts:role === "proprietaire" ? debts : EMPTY.debts, alerts, transfers, crm:role === "proprietaire" ? crm : EMPTY.crm, status, pending: queuedOps.length, queuedOps, syncing, storageError: storageError ?? queue.error, save, sync, refresh }}>{children}</Context.Provider>;
}
export function useSuitePro() {
  const context = useContext(Context);
  if (!context) throw new Error("Suite Pro doit être montée dans l’espace authentifié.");
  return context;
}
export function useOptionalSuitePro() { return useContext(Context); }
