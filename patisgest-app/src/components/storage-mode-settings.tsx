"use client";

import { useEffect, useState } from "react";
import {
  CLOUD_MONTHLY_PRICE_DA,
  DEFAULT_STORAGE_CONFIG,
  loadDailyBackupRecords,
  loadStorageModeConfig,
  monthlyPriceForMode,
  recordDailyLocalBackup,
  saveStorageModeConfig,
  shouldRunDailyBackup,
  usesLocalDailyBackup,
  type DailyBackupRecord,
  type StorageMode,
  type StorageModeConfig,
} from "@/lib/storage-mode";
import { Notice } from "./workspace-ui";

function collectLocalWorkspacePayload(scopeKey: string, shopName: string, mode: StorageMode) {
  const keys: Record<string, string> = {};
  if (typeof window !== "undefined") {
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (k && k.startsWith("patisgest")) {
        const v = window.localStorage.getItem(k);
        if (v !== null) keys[k] = v;
      }
    }
  }
  return {
    app: "PâtisGest",
    version: 1,
    scopeKey,
    shopName,
    storageMode: mode,
    exportedAt: new Date().toISOString(),
    data: keys,
  };
}

export default function StorageModeSettings({
  scopeKey,
  shopName,
  today,
}: {
  scopeKey: string;
  shopName: string;
  today: string;
}) {
  const [config, setConfig] = useState<StorageModeConfig>(() =>
    typeof window === "undefined" ? DEFAULT_STORAGE_CONFIG : loadStorageModeConfig(scopeKey),
  );
  const [history, setHistory] = useState<DailyBackupRecord[]>(() =>
    typeof window === "undefined" ? [] : loadDailyBackupRecords(scopeKey),
  );
  const [feedback, setFeedback] = useState("");

  useEffect(() => {
    const loaded = loadStorageModeConfig(scopeKey);
    if (!shouldRunDailyBackup(loaded, today)) return;
    const timer = window.setTimeout(() => {
      const payload = JSON.stringify(collectLocalWorkspacePayload(scopeKey, shopName, loaded.mode));
      const nextRecords = recordDailyLocalBackup(scopeKey, today, loaded.mode, payload.length);
      const updated: StorageModeConfig = { ...loaded, lastAutoBackupDate: today };
      saveStorageModeConfig(scopeKey, updated);
      setConfig(updated);
      setHistory(nextRecords);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [scopeKey, shopName, today]);

  function selectMode(mode: StorageMode) {
    const next: StorageModeConfig = {
      ...config,
      mode,
      dailyAutoBackup: usesLocalDailyBackup(mode) ? true : config.dailyAutoBackup,
    };
    saveStorageModeConfig(scopeKey, next);
    setConfig(next);
    if (mode === "local") {
      setFeedback("Mode Manuel (PC) activé : sauvegarde automatique chaque jour sur cet ordinateur (gratuit).");
    } else if (mode === "cloud") {
      setFeedback(`Mode En ligne (Supabase) sélectionné : ${CLOUD_MONTHLY_PRICE_DA.toLocaleString("fr-FR")} DA / mois.`);
    } else {
      setFeedback(
        `Mode Hybride activé : sauvegarde quotidienne sur ce PC + en ligne sur Supabase (${CLOUD_MONTHLY_PRICE_DA.toLocaleString("fr-FR")} DA / mois).`,
      );
    }
  }

  function handleDownloadBackup() {
    const payloadObj = collectLocalWorkspacePayload(scopeKey, shopName, config.mode);
    const json = JSON.stringify(payloadObj, null, 2);
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `patisgest-sauvegarde-${today}.json`;
    a.click();
    URL.revokeObjectURL(url);

    const nextRecords = recordDailyLocalBackup(scopeKey, today, config.mode, json.length);
    const updated: StorageModeConfig = {
      ...config,
      lastAutoBackupDate: today,
      lastManualBackupAt: new Date().toISOString(),
    };
    saveStorageModeConfig(scopeKey, updated);
    setConfig(updated);
    setHistory(nextRecords);
    setFeedback(`Sauvegarde téléchargée sur ce PC (patisgest-sauvegarde-${today}.json).`);
  }

  const price = monthlyPriceForMode(config.mode);

  return (
    <section className="pg-card pg-card-pad pg-stack" aria-label="Mode de stockage et sauvegarde des données">
      <div className="pg-card-head">
        <div>
          <h2>Stockage &amp; sauvegarde des données</h2>
          <p>
            Choisissez où enregistrer les données de votre boutique : sur ce PC, en ligne (Supabase), ou les deux (Hybride).
          </p>
        </div>
        <span className="pg-badge" data-tone={price === 0 ? "success" : "warning"}>
          {price === 0 ? "Gratuit · Local PC" : `${price.toLocaleString("fr-FR")} DA / mois`}
        </span>
      </div>

      {feedback && <Notice kind="info">{feedback}</Notice>}

      <div className="grid gap-3 md:grid-cols-3">
        <button
          type="button"
          onClick={() => selectMode("local")}
          className={`rounded-xl border p-4 text-left transition ${
            config.mode === "local" ? "border-violet-600 bg-violet-50/60 ring-2 ring-violet-200" : "hover:bg-slate-50"
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <b className="text-sm">Mode Manuel (Ce PC)</b>
            <span className="pg-badge" data-tone="success">Gratuit</span>
          </div>
          <p className="mt-2 text-xs pg-muted">
            Données enregistrées sur cet ordinateur avec sauvegarde automatique chaque jour. Le tableau de bord fonctionne selon vos sauvegardes locales.
          </p>
        </button>

        <button
          type="button"
          onClick={() => selectMode("cloud")}
          className={`rounded-xl border p-4 text-left transition ${
            config.mode === "cloud" ? "border-violet-600 bg-violet-50/60 ring-2 ring-violet-200" : "hover:bg-slate-50"
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <b className="text-sm">En ligne (Supabase)</b>
            <span className="pg-badge" data-tone="warning">1 000 DA / mois</span>
          </div>
          <p className="mt-2 text-xs pg-muted">
            Sauvegarde automatique en ligne sur Supabase, accessible depuis votre téléphone ou n’importe quel ordinateur.
          </p>
        </button>

        <button
          type="button"
          onClick={() => selectMode("hybrid")}
          className={`rounded-xl border p-4 text-left transition ${
            config.mode === "hybrid" ? "border-violet-600 bg-violet-50/60 ring-2 ring-violet-200" : "hover:bg-slate-50"
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <b className="text-sm">Mode Hybride (PC + Net)</b>
            <span className="pg-badge" data-tone="warning">1 000 DA / mois</span>
          </div>
          <p className="mt-2 text-xs pg-muted">
            Les deux à la fois : sauvegarde quotidienne automatique sur ce PC + synchronisation en ligne sur Supabase.
          </p>
        </button>
      </div>

      {usesLocalDailyBackup(config.mode) && (
        <div className="rounded-xl border p-4 space-y-3" style={{ background: "var(--pg-subtle)" }}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-sm">
              <b>Sauvegarde automatique quotidienne (PC)</b>
              <div className="text-xs pg-muted">
                {config.lastAutoBackupDate
                  ? `Dernière sauvegarde automatique : ${config.lastAutoBackupDate}`
                  : "En attente de la première sauvegarde du jour."}
              </div>
            </div>
            <button type="button" onClick={handleDownloadBackup} className="pg-button pg-button-secondary text-xs">
              Sauvegarder maintenant sur ce PC (.json)
            </button>
          </div>

          {history.length > 0 && (
            <div className="text-xs pg-muted">
              Sauvegardes quotidiennes enregistrées :{" "}
              <b>{history.slice(0, 5).map((h) => h.date).join(" · ")}</b>
            </div>
          )}
        </div>
      )}

      {(config.mode === "cloud" || config.mode === "hybrid") && (
        <div className="rounded-xl border p-3 text-xs pg-muted">
          <b>Abonnement sauvegarde en ligne Supabase :</b> 1 000 DA / mois pour conserver et synchroniser vos données sur Internet en toute sécurité.
        </div>
      )}
    </section>
  );
}
