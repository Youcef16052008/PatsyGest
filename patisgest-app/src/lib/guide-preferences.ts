/**
 * Gestion centralisée de la visibilité du Guide interactif et de la carte
 * d'onboarding :
 * - Par défaut (`mode: "auto"`), le guide est visible pendant les 30 premiers
 *   jours d'utilisation du compte, puis disparaît automatiquement une fois
 *   30 jours dépassés (> 30 jours).
 * - Dans Paramètres, l'utilisateur peut à tout moment activer (`"enabled"`) ou
 *   désactiver (`"disabled"`) le guide, quel que soit l'âge du compte.
 */

import { logIgnoredError } from "./safe-error.ts";
export const GUIDE_AUTO_HIDE_DAYS = 30;
export const GUIDE_PREFS_KEY_PREFIX = "patisgest.guide_prefs.v1.";
export const GUIDE_PREFS_EVENT = "patisgest-guide-prefs-updated";

export type GuideMode = "auto" | "enabled" | "disabled";

export type GuidePrefs = {
  mode: GuideMode;
  firstSeenIso: string | null;
};

export type GuideVisibilityReason =
  | "active_within_30d"
  | "expired_30d"
  | "enabled_by_user"
  | "disabled_by_user";

export type GuideVisibility = {
  visible: boolean;
  reason: GuideVisibilityReason;
  mode: GuideMode;
  daysUsed: number;
  daysRemaining: number;
  autoHideDays: number;
};

const MS_PER_DAY = 24 * 60 * 60 * 1000;

function parseIsoMs(iso: string | null | undefined): number | null {
  if (!iso || typeof iso !== "string") return null;
  const trimmed = iso.trim();
  if (!trimmed) return null;
  const ms = Date.parse(trimmed);
  return Number.isFinite(ms) ? ms : null;
}

export function defaultGuidePrefs(): GuidePrefs {
  return { mode: "auto", firstSeenIso: null };
}

export function sanitizeGuidePrefs(raw: string | null): GuidePrefs {
  if (!raw) return defaultGuidePrefs();
  try {
    const parsed = JSON.parse(raw) as Partial<GuidePrefs>;
    const mode: GuideMode =
      parsed.mode === "enabled" || parsed.mode === "disabled" || parsed.mode === "auto"
        ? parsed.mode
        : "auto";
    const firstSeenIso =
      typeof parsed.firstSeenIso === "string" && parseIsoMs(parsed.firstSeenIso) !== null
        ? parsed.firstSeenIso
        : null;
    return { mode, firstSeenIso };
  } catch {
    return defaultGuidePrefs();
  }
}

/**
 * Calcule de manière pure si le Guide interactif doit être affiché.
 * Règle métier :
 *  - `mode === "disabled"` -> masqué.
 *  - `mode === "enabled"` -> affiché (même au-delà de 30 jours).
 *  - `mode === "auto"` -> affiché tant que `daysUsed <= autoHideDays`,
 *    masqué automatiquement dès que `daysUsed > autoHideDays` (> 30 jours).
 */
export function computeGuideVisibility(input: {
  mode: GuideMode;
  firstSeenIso?: string | null;
  accountCreatedAtIso?: string | null;
  nowIso?: string;
  autoHideDays?: number;
}): GuideVisibility {
  const autoHideDays =
    typeof input.autoHideDays === "number" && Number.isFinite(input.autoHideDays) && input.autoHideDays >= 1
      ? Math.floor(input.autoHideDays)
      : GUIDE_AUTO_HIDE_DAYS;

  const nowMs = parseIsoMs(input.nowIso) ?? Date.now();
  const createdMs = parseIsoMs(input.accountCreatedAtIso);
  const firstSeenMs = parseIsoMs(input.firstSeenIso);

  let anchorMs: number | null = null;
  if (createdMs !== null && firstSeenMs !== null) {
    anchorMs = Math.min(createdMs, firstSeenMs);
  } else {
    anchorMs = createdMs ?? firstSeenMs;
  }

  const rawDays = anchorMs !== null ? Math.floor((nowMs - anchorMs) / MS_PER_DAY) : 0;
  const daysUsed = Math.max(0, rawDays);
  const daysRemaining = Math.max(0, autoHideDays - daysUsed);

  if (input.mode === "disabled") {
    return {
      visible: false,
      reason: "disabled_by_user",
      mode: "disabled",
      daysUsed,
      daysRemaining: 0,
      autoHideDays,
    };
  }

  if (input.mode === "enabled") {
    return {
      visible: true,
      reason: "enabled_by_user",
      mode: "enabled",
      daysUsed,
      daysRemaining,
      autoHideDays,
    };
  }

  if (daysUsed > autoHideDays) {
    return {
      visible: false,
      reason: "expired_30d",
      mode: "auto",
      daysUsed,
      daysRemaining: 0,
      autoHideDays,
    };
  }

  return {
    visible: true,
    reason: "active_within_30d",
    mode: "auto",
    daysUsed,
    daysRemaining,
    autoHideDays,
  };
}

export function guidePrefsStorageKey(scopeKey: string): string {
  return `${GUIDE_PREFS_KEY_PREFIX}${scopeKey || "demo"}`;
}

export function readGuidePrefsSnapshot(scopeKey: string): string {
  if (typeof window === "undefined") return "";
  try {
    return window.localStorage.getItem(guidePrefsStorageKey(scopeKey)) ?? "";
  } catch {
    return "";
  }
}

export function readGuidePrefs(scopeKey: string): GuidePrefs {
  return sanitizeGuidePrefs(readGuidePrefsSnapshot(scopeKey) || null);
}

export function ensureGuideFirstSeen(scopeKey: string, nowIso?: string): GuidePrefs {
  const current = readGuidePrefs(scopeKey);
  if (current.firstSeenIso) return current;
  const next: GuidePrefs = {
    ...current,
    firstSeenIso: nowIso ?? new Date().toISOString(),
  };
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(guidePrefsStorageKey(scopeKey), JSON.stringify(next));
      window.dispatchEvent(new Event(GUIDE_PREFS_EVENT));
    } catch (ignoredErr) {
      /* ignore */
      logIgnoredError("guide-preferences", ignoredErr);
    }
  }
  return next;
}

export function writeGuideMode(scopeKey: string, mode: GuideMode, nowIso?: string): GuidePrefs {
  const current = readGuidePrefs(scopeKey);
  const next: GuidePrefs = {
    mode,
    firstSeenIso: current.firstSeenIso ?? nowIso ?? new Date().toISOString(),
  };
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(guidePrefsStorageKey(scopeKey), JSON.stringify(next));
      window.dispatchEvent(new Event(GUIDE_PREFS_EVENT));
    } catch (ignoredErr) {
      /* ignore */
      logIgnoredError("guide-preferences", ignoredErr);
    }
  }
  return next;
}