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
          ? "Copie locale activée : une copie est enregistrée chaque jour sur cet ordinateur, en plus de votre sauvegarde en ligne."
          : "Mode manuel activé : une copie est enregistrée chaque jour sur cet ordinateur (gratuit).",
      );
    } else if (mode === "cloud") {
      setFeedback(
        paiementOuvert
          ? `Sauvegarde en ligne sélectionnée : ${CLOUD_MONTHLY_PRICE_DA.toLocaleString("fr-FR")} DA / mois.`
          : "Sauvegarde en ligne active : vos données sont enregistrées en ligne (inclus gratuitement).",
      );
    } else {
      setFeedback(
        paiementOuvert
          ? `Mode complet activé : copie quotidienne sur cet ordinateur + sauvegarde en ligne (${CLOUD_MONTHLY_PRICE_DA.toLocaleString("fr-FR")} DA / mois).`
          : "Mode complet activé : copie sur cet ordinateur + sauvegarde en ligne (inclus gratuitement).",
      );
    }
  }

  async function handleDownloadBackup() {
    setDownloading(true);
    try {
      if (appMode === "supabase") {
        const res = await fetch("/api/sauvegarde", { cache: "no-store" });
        if (!res.ok) {
          let errMsg = "Impossible de télécharger la copie de vos données pour le moment.";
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
        setFeedback(`Copie complète de vos données téléchargée (${filename}).`);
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
      setFeedback(`Copie de vos données téléchargée sur cet ordinateur.`);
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
          <h2>Sauvegarde de vos données</h2>
          <p>
            {appMode === "supabase"
              ? "Vos ventes, stocks et comptes sont sauvegardés automatiquement en ligne, même si internet coupe. Les options ci-dessous règlent la copie de secours sur cet appareil."
              : "En mode essai, vos données restent sur cet appareil. Vous pouvez télécharger une copie à tout moment, ou connecter votre vrai compte boutique pour retrouver vos données sur plusieurs appareils."}
          </p>
        </div>
        <span className="pg-badge" data-tone={appMode === "supabase" ? "success" : "warning"}>
          {appMode === "supabase"
            ? price === 0
              ? "Sauvegarde en ligne active"
              : `Sauvegarde en ligne · ${price.toLocaleString("fr-FR")} DA / mois`
            : "Mode essai : sur cet appareil"}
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
              ? "Rappelle chaque jour de télécharger une copie de vos données sur cet ordinateur (votre sauvegarde en ligne reste active)."
              : "Copie locale sur cet appareil avec rappel de téléchargement chaque jour."}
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
            <b className="text-sm">Sauvegarde en ligne uniquement</b>
            <span className="pg-badge" data-tone={paiementOuvert ? "warning" : "success"}>{cloudBadge}</span>
          </div>
          <p className="mt-2 text-xs pg-muted">
            {appMode === "supabase"
              ? "Synchronisation en ligne active sans rappel de copie locale quotidienne."
              : "Permet de retrouver vos données sur le téléphone, au labo et dans vos boutiques."}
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
            Sauvegarde en ligne pour travailler sur plusieurs appareils + copie régulière téléchargée sur cet ordinateur.
          </p>
        </button>
      </div>

      {(usesLocalDailyBackup(config.mode) || appMode === "supabase") && (
        <div className="rounded-xl border p-4 space-y-3" style={{ background: "var(--pg-subtle)" }}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-sm">
              <b>{appMode === "supabase" ? "Copie de secours sur cet ordinateur" : "Copie automatique chaque jour"}</b>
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
                  ? "Télécharger une copie de mes données"
                  : "Télécharger la copie d’essai"}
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
          <b>Abonnement sauvegarde en ligne :</b> {CLOUD_MONTHLY_PRICE_DA.toLocaleString("fr-FR")} DA / mois pour conserver et synchroniser vos données sur Internet en toute sécurité.
        </div>
      )}
    </section>
  );
}