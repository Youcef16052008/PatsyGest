/**
 * Isolation stricte du stockage navigateur sur poste partagé (RT-06).
 *
 * - Toutes les clés locales sont scopées par `${clientId}:${authUserId}:${role}`.
 * - Aucune donnée financière patron (salaires, SIG, solde bancaire, historique chat patron)
 *   ne doit persister en clair dans `localStorage` entre deux sessions.
 * - La déconnexion et le changement d'utilisateur purgent toutes les clés sensibles.
 */

import { logIgnoredError } from "./safe-error.ts";

export interface StorageScope {
  clientId?: string | null;
  authUserId?: string | null;
  role?: string | null;
}

export const SENSITIVE_STORAGE_PREFIXES = [
  "patisgest_pati_history",
  "patisgest.assistant.",
  "patisgest_pricing_hub",
  "patisgest-pricing-hub",
  "patisgest-monthly-finance",
  "patisgest-finance-sig-bridge",
  "patisgest_express_attendance",
  "patisgest-express-attendance",
  "patisgest-attendance",
  "patisgest-drawer-cashouts",
  "patisgest-bank-balance",
  "patisgest-sig-history",
  "patisgest-supplier-debts",
  "patisgest-crm",
  "patisgest-shop-targets",
  "patisgest_suite_pro",
  "patisgest_pos_queue",
  "patisgest_closing_queue",
  "patisgest_avoir_queue",
  "patisgest_cash_drawer_outs",
  "patisgest_dz_terrain",
  "patisgest_owner_",
  "patisgest_sig_",
  "patisgest_salaires_",
] as const;

function sanitizeSegment(raw: string | null | undefined, fallback: string): string {
  const clean = (raw ?? "").trim().replace(/[^a-zA-Z0-9_-]/g, "");
  return clean || fallback;
}

export function scopedStorageKey(prefix: string, scope: StorageScope): string {
  const c = sanitizeSegment(scope.clientId, "anon-client");
  const u = sanitizeSegment(scope.authUserId, "anon-user");
  const r = sanitizeSegment(scope.role, "unknown");
  return `${prefix}:${c}:${u}:${r}`;
}

export function isSensitiveStorageKey(key: string): boolean {
  const lower = key.toLowerCase();
  return SENSITIVE_STORAGE_PREFIXES.some((prefix) =>
    lower.startsWith(prefix.toLowerCase())
  );
}

export interface StorageLike {
  readonly length: number;
  key(index: number): string | null;
  removeItem(key: string): void;
}

/**
 * Supprime toutes les clés sensibles (scopées ou legacy) d'un stockage navigateur.
 * Retourne la liste des clés supprimées pour audit/tests.
 */
export function purgeSensitiveStorage(storage: StorageLike | null | undefined): string[] {
  if (!storage) return [];
  const toDelete: string[] = [];
  for (let i = 0; i < storage.length; i += 1) {
    const key = storage.key(i);
    if (!key) continue;
    if (isSensitiveStorageKey(key)) {
      toDelete.push(key);
    }
  }
  for (const key of toDelete) {
    try {
      storage.removeItem(key);
    } catch (err) {
      logIgnoredError("client-storage-isolation:removeItem", err);
    }
  }
  return toDelete;
}

/**
 * Retire les champs financiers confidentiels patron (salaires, solde bancaire, SIG)
 * avant toute sérialisation locale sur un poste partagé.
 */
export function stripOwnerSecretsForLocalCache<T extends Record<string, unknown>>(
  state: T
): T {
  const clone: Record<string, unknown> = { ...state };
  if ("bankBalanceDa" in clone) clone.bankBalanceDa = 0;
  if ("employees" in clone && Array.isArray(clone.employees)) {
    clone.employees = clone.employees.map((emp) => {
      if (!emp || typeof emp !== "object") return emp;
      const rec = { ...(emp as Record<string, unknown>) };
      if ("baseSalaryDa" in rec) rec.baseSalaryDa = 0;
      if ("salaireBaseDa" in rec) rec.salaireBaseDa = 0;
      return rec;
    });
  }
  if ("monthlySalariesDa" in clone) clone.monthlySalariesDa = 0;
  return clone as T;
}
