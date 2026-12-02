"use client";

import { useCallback, useSyncExternalStore } from "react";
import {
  readSoftwareSettings,
  readSoftwareSettingsSnapshot,
  sanitizeSoftwareSettings,
  SOFTWARE_SETTINGS_EVENT,
  type SoftwareSettings,
} from "./software-settings";

/** Abonnement réactif aux préférences logicielles d’un établissement. */
export function useSoftwareSettings(scopeKey: string): SoftwareSettings {
  const key = scopeKey || "demo";
  const subscribe = useCallback(
    (cb: () => void) => {
      const onStorage = (event: StorageEvent) => {
        if (event.key === null || event.key.startsWith("patisgest.software_settings.v1.")) cb();
      };
      window.addEventListener("storage", onStorage);
      window.addEventListener(SOFTWARE_SETTINGS_EVENT, cb);
      return () => {
        window.removeEventListener("storage", onStorage);
        window.removeEventListener(SOFTWARE_SETTINGS_EVENT, cb);
      };
    },
    [],
  );
  const snapshot = useSyncExternalStore(
    subscribe,
    () => readSoftwareSettingsSnapshot(key),
    () => "",
  );
  return sanitizeSoftwareSettings(snapshot || null);
}

/** Lecture ponctuelle, utile aux gestionnaires d’événements. */
export function readSoftwareSettingsFor(scopeKey: string): SoftwareSettings {
  return readSoftwareSettings(scopeKey || "demo");
}