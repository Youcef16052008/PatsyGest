import { logIgnoredError } from "./safe-error.ts";
export type StorageMode = "local" | "cloud" | "hybrid";

export const CLOUD_MONTHLY_PRICE_DA = 1000;

export type StorageModeConfig = {
  mode: StorageMode;
  dailyAutoBackup: boolean;
  lastAutoBackupDate: string | null; // YYYY-MM-DD
  lastManualBackupAt: string | null; // ISO
};

export type DailyBackupRecord = {
  date: string; // YYYY-MM-DD
  savedAt: string; // ISO
  mode: StorageMode;
  sizeBytes: number;
};

export const STORAGE_MODE_KEY_PREFIX = "patisgest_storage_mode_v1:";
export const DAILY_SNAPSHOTS_KEY_PREFIX = "patisgest_daily_backups_v1:";
export const STORAGE_MODE_EVENT = "patisgest-storage-mode-updated";

export const DEFAULT_STORAGE_CONFIG: StorageModeConfig = {
  mode: "local",
  dailyAutoBackup: true,
  lastAutoBackupDate: null,
  lastManualBackupAt: null,
};

export function monthlyPriceForMode(mode: StorageMode): number {
  return mode === "local" ? 0 : CLOUD_MONTHLY_PRICE_DA;
}

export function usesLocalDailyBackup(mode: StorageMode): boolean {
  return mode === "local" || mode === "hybrid";
}

export function shouldRunDailyBackup(config: StorageModeConfig, today: string): boolean {
  if (!usesLocalDailyBackup(config.mode)) return false;
  if (!config.dailyAutoBackup) return false;
  return config.lastAutoBackupDate !== today;
}

export function loadStorageModeConfig(scopeKey: string): StorageModeConfig {
  if (typeof window === "undefined") return { ...DEFAULT_STORAGE_CONFIG };
  try {
    const raw = window.localStorage.getItem(`${STORAGE_MODE_KEY_PREFIX}${scopeKey}`);
    if (!raw) return { ...DEFAULT_STORAGE_CONFIG };
    const parsed = JSON.parse(raw) as Partial<StorageModeConfig>;
    const mode: StorageMode =
      parsed.mode === "local" || parsed.mode === "cloud" || parsed.mode === "hybrid"
        ? parsed.mode
        : "local";
    return {
      mode,
      dailyAutoBackup: parsed.dailyAutoBackup !== false,
      lastAutoBackupDate: typeof parsed.lastAutoBackupDate === "string" ? parsed.lastAutoBackupDate : null,
      lastManualBackupAt: typeof parsed.lastManualBackupAt === "string" ? parsed.lastManualBackupAt : null,
    };
  } catch {
    return { ...DEFAULT_STORAGE_CONFIG };
  }
}

export function saveStorageModeConfig(scopeKey: string, config: StorageModeConfig): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(`${STORAGE_MODE_KEY_PREFIX}${scopeKey}`, JSON.stringify(config));
    window.dispatchEvent(new Event(STORAGE_MODE_EVENT));
  } catch (ignoredErr) {
    /* ignore */
    logIgnoredError("storage-mode", ignoredErr);
  }
}

export function loadDailyBackupRecords(scopeKey: string): DailyBackupRecord[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(`${DAILY_SNAPSHOTS_KEY_PREFIX}${scopeKey}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as DailyBackupRecord[]) : [];
  } catch {
    return [];
  }
}

export function recordDailyLocalBackup(
  scopeKey: string,
  today: string,
  mode: StorageMode,
  sizeBytes: number,
): DailyBackupRecord[] {
  const existing = loadDailyBackupRecords(scopeKey).filter((r) => r.date !== today);
  const next: DailyBackupRecord[] = [
    { date: today, savedAt: new Date().toISOString(), mode, sizeBytes },
    ...existing,
  ].slice(0, 14);
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(`${DAILY_SNAPSHOTS_KEY_PREFIX}${scopeKey}`, JSON.stringify(next));
    } catch (ignoredErr) {
      /* ignore */
      logIgnoredError("storage-mode", ignoredErr);
    }
  }
  return next;
}
