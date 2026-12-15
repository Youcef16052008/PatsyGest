"use client";

import { logIgnoredError } from "../lib/safe-error.ts";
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
  appMode = "supabase",
  paiementOuvert = false,
}: {
  scopeKey: string;
  shopName: string;
  today: string;
  appMode?: "demo" | "supabase";
  paiementOuvert?: boolean;
}) {
  const defaultMode: StorageMode = appMode === "supabase" ? "hybrid" : "local";
  const [config, setConfig] = useState<StorageModeConfig>({ ...DEFAULT_STORAGE_CONFIG, mode: defaultMode });
  const [history, setHistory] = useState<DailyBackupRecord[]>([]);
  const [feedback, setFeedback] = useState("");
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    const rawLoaded = loadStorageModeConfig(scopeKey);
    const hasSaved = typeof window !== "undefined" && Boolean(window.localStorage.getItem(`patisgest_storage_mode_v1:${scopeKey}`));
    const loaded: StorageModeConfig = hasSaved ? rawLoaded : { ...rawLoaded, mode: defaultMode };
    const loadedHistory = loadDailyBackupRecords(scopeKey);
    const timer = window.setTimeout(() => {
      if (!shouldRunDailyBackup(loaded, today)) { setConfig(loaded); setHistory(loadedHistory); return; }
      const payload = JSON.stringify(collectLocalWorkspacePayload(scopeKey, shopName, loaded.mode));
      const nextRecords = recordDailyLocalBackup(scopeKey, today, loaded.mode, payload.length);
      const updated: StorageModeConfig = { ...loaded, lastAutoBackupDate: today };
      saveStorageModeConfig(scopeKey, updated);
      setConfig(updated);
      setHistory(nextRecords);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [scopeKey, shopName, today, defaultMode]);

  function selectMode(mode: StorageMode) {
    const next: StorageModeConfig = {
      ...config,
      mode,
      dailyAutoBackup: usesLocalDailyBackup(mode) ? true : config.dailyAutoBackup,
    };
    saveStorageModeConfig(scopeKey, next);
    setConfig(next);
    if (mode === "local") {
      setFeedback(
        appMode === "supabase"
          ? "Préférence locale activée : copie quotidienne sur ce PC en complément de votre base Supabase active."
          : "Mode Manuel (PC) activé : sauvegarde automatique chaque jour sur cet ordinateur (gratuit).",
      );
    } else if (mode === "cloud") {
      setFeedback(
        paiementOuvert
          ? `Mode En ligne (Supabase) sélectionné : ${CLOUD_MONTHLY_PRICE_DA.toLocaleString("fr-FR")} DA / mois.`
          : "Mode En ligne (Supabase) actif : vos données sont synchronisées en ligne (inclus gratuitement).",
      );
    } else {
      setFeedback(
        paiementOuvert
          ? `Mode Hybride activé : copie quotidienne sur ce PC + en ligne sur Supabase (${CLOUD_MONTHLY_PRICE_DA.toLocaleString("fr-FR")} DA / mois).`
          : "Mode Hybride activé : sauvegarde sur ce PC + synchronisation en ligne sur Supabase (inclus gratuitement).",
      );
    }
  }

  async function handleDownloadBackup() {
    setDownloading(true);
    try {
      if (appMode === "supabase") {
        const res = await fetch("/api/sauvegarde", { cache: "no-store" });
        if (!res.ok) {
          let errMsg = "Impossible de télécharger la sauvegarde Supabase.";
          try {
            const body = (await res.json()) as { erreur?: string };
            if (body.erreur) errMsg = body.erreur;
          } catch (ignoredErr) {
            /* ignore */
            logIgnoredError("storage-mode-settings", ignoredErr);
          }
          setFeedback(errMsg);
          return;
        }
        const json = await res.text();
        const disposition = res.headers.get("Content-Disposition") ?? "";
        const match = /filename="([^"]+)"/.exec(disposition);
        const filename = match?.[1] ?? `patisgest-sauvegarde-${today}.json`;
        const blob = new Blob([json], { type: "application/json; charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = filename;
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
        setFeedback(`Sauvegarde complète de la base Supabase téléchargée (${filename}).`);
        return;
      }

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
      setFeedback(`Sauvegarde locale téléchargée sur ce PC (patisgest-sauvegarde-${today}.json).`);
    } catch {
      setFeedback("Erreur réseau lors du téléchargement de la sauvegarde.");
    } finally {
      setDownloading(false);
    }
  }

  const price = paiementOuvert ? monthlyPriceForMode(config.mode) : 0;
  const cloudBadge = paiementOuvert ? `${CLOUD_MONTHLY_PRICE_DA.toLocaleString("fr-FR")} DA / mois` : "Inclus · Gratuit";

  return (
    <section className="pg-card pg-card-pad pg-stack" aria-label="Mode de stockage et sauvegarde des données">
      <div className="pg-card-head">
        <div>
          <h2>Stockage actif &amp; copie de sauvegarde</h2>
          <p>
            {appMode === "supabase"
              ? "Votre boutique enregistre automatiquement ses données en ligne sur Supabase. Les options ci-dessous règlent uniquement votre préférence de copie locale (.json) sur cet appareil."
              : "En mode démonstration, vos données sont enregistrées localement dans ce navigateur. Téléchargez une copie JSON à tout moment ou connectez Supabase pour synchroniser plusieurs appareils."}
          </p>
        </div>
        <span className="pg-badge" data-tone={appMode === "supabase" ? "success" : "warning"}>
          {appMode === "supabase"
            ? price === 0
              ? "Stockage actif : Supabase (en ligne)"
              : `Supabase actif · ${price.toLocaleString("fr-FR")} DA / mois`
            : "Mode démo : stockage navigateur"}
        </span>
      </div>

      {feedback && <Notice kind="info">{feedback}</Notice>}

      <div className="grid gap-3 md:grid-cols-3">
        <button
          type="button"
          onClick={() => selectMode("local")}
          className={`rounded-xl border p-4 text-start transition ${
            config.mode === "local" ? "border-[var(--pg-accent)] bg-[var(--pg-tint)]" : "hover:bg-slate-50"
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <b className="text-sm">Rappel copie PC quotidienne</b>
            <span className="pg-badge" data-tone="success">Gratuit</span>
          </div>
          <p className="mt-2 text-xs pg-muted">
            {appMode === "supabase"
              ? "Garde un suivi quotidien des téléchargements de sauvegarde JSON sur cet ordinateur (votre base Supabase reste active)."
              : "Sauvegarde locale dans ce navigateur avec rappel de téléchargement JSON chaque jour."}
          </p>
        </button>

        <button
          type="button"
          onClick={() => selectMode("cloud")}
          className={`rounded-xl border p-4 text-start transition ${
            config.mode === "cloud" ? "border-[var(--pg-accent)] bg-[var(--pg-tint)]" : "hover:bg-slate-50"
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <b className="text-sm">En ligne uniquement (Supabase)</b>
            <span className="pg-badge" data-tone={paiementOuvert ? "warning" : "success"}>{cloudBadge}</span>
          </div>
          <p className="mt-2 text-xs pg-muted">
            {appMode === "supabase"
              ? "Synchronisation en ligne active sans rappel de copie locale quotidienne."
              : "Requiert un projet Supabase configuré (.env) pour synchroniser téléphone, labo et boutiques."}
          </p>
        </button>

        <button
          type="button"
          onClick={() => selectMode("hybrid")}
          className={`rounded-xl border p-4 text-start transition ${
            config.mode === "hybrid" ? "border-[var(--pg-accent)] bg-[var(--pg-tint)]" : "hover:bg-slate-50"
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <b className="text-sm">Recommandé : En ligne + Copie PC</b>
            <span className="pg-badge" data-tone={paiementOuvert ? "warning" : "success"}>{cloudBadge}</span>
          </div>
          <p className="mt-2 text-xs pg-muted">
            Base en ligne Supabase pour le travail multi-appareils + copie JSON régulière téléchargée sur ce PC.
          </p>
        </button>
      </div>

      {(usesLocalDailyBackup(config.mode) || appMode === "supabase") && (
        <div className="rounded-xl border p-4 space-y-3" style={{ background: "var(--pg-subtle)" }}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-sm">
              <b>{appMode === "supabase" ? "Copie locale de la base Supabase (PC)" : "Sauvegarde automatique quotidienne (PC)"}</b>
              <div className="text-xs pg-muted">
                {config.lastManualBackupAt
                  ? `Dernier téléchargement manuel : ${config.lastManualBackupAt.slice(0, 10)}`
                  : config.lastAutoBackupDate
                    ? `Dernier pointage local : ${config.lastAutoBackupDate}`
                    : "Aucune copie téléchargée aujourd’hui."}
              </div>
            </div>
            <button
              type="button"
              disabled={downloading}
              onClick={() => { void handleDownloadBackup(); }}
              className="pg-button pg-button-secondary text-xs"
            >
              {downloading
                ? "Préparation…"
                : appMode === "supabase"
                  ? "Télécharger la sauvegarde Supabase (.json)"
                  : "Sauvegarder maintenant sur ce PC (.json)"}
            </button>
          </div>

          {history.length > 0 && (
            <div className="text-xs pg-muted">
              Sauvegardes enregistrées :{" "}
              <b>{history.slice(0, 5).map((h) => h.date).join(" · ")}</b>
            </div>
          )}
        </div>
      )}

      {paiementOuvert && (config.mode === "cloud" || config.mode === "hybrid") && (
        <div className="rounded-xl border p-3 text-xs pg-muted">
          <b>Abonnement sauvegarde en ligne Supabase :</b> {CLOUD_MONTHLY_PRICE_DA.toLocaleString("fr-FR")} DA / mois pour conserver et synchroniser vos données sur Internet en toute sécurité.
        </div>
      )}
    </section>
  );
}