"use client";

import { useCallback, useEffect, useSyncExternalStore } from "react";
import {
  computeGuideVisibility,
  ensureGuideFirstSeen,
  GUIDE_PREFS_EVENT,
  guidePrefsStorageKey,
  readGuidePrefsSnapshot,
  sanitizeGuidePrefs,
  type GuidePrefs,
  type GuideVisibility,
} from "./guide-preferences";

export function useGuidePreferences(
  scopeKey: string,
  accountCreatedAtIso?: string | null,
  nowIso?: string,
): { prefs: GuidePrefs; visibility: GuideVisibility } {
  const key = scopeKey || "demo";
  const subscribe = useCallback(
    (cb: () => void) => {
      const onStorage = (event: StorageEvent) => {
        if (event.key === null || event.key === guidePrefsStorageKey(key)) cb();
      };
      window.addEventListener("storage", onStorage);
      window.addEventListener(GUIDE_PREFS_EVENT, cb);
      return () => {
        window.removeEventListener("storage", onStorage);
        window.removeEventListener(GUIDE_PREFS_EVENT, cb);
      };
    },
    [key],
  );
  const snapshot = useSyncExternalStore(
    subscribe,
    () => readGuidePrefsSnapshot(key),
    () => "",
  );
  const prefs = sanitizeGuidePrefs(snapshot || null);

  useEffect(() => {
    ensureGuideFirstSeen(key);
  }, [key]);

  const visibility = computeGuideVisibility({
    mode: prefs.mode,
    firstSeenIso: prefs.firstSeenIso,
    accountCreatedAtIso,
    nowIso,
  });

  return { prefs, visibility };
}