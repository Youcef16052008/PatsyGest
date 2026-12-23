"use client";

import { logIgnoredError } from "../lib/safe-error.ts";
import { useEffect, useState, useSyncExternalStore, type FormEvent } from "react";
import {
  computeMonthlyAttendanceSummary,
  EXPRESS_ATTENDANCE_EVENT,
  EXPRESS_ATTENDANCE_STORAGE_PREFIX,
  loadExpressAttendance,
  mergeExpressAttendance,
  normalizeWorkerKey,
  saveExpressAttendance,
  type ExpressAttendanceEntry,
  type ExpressAttendanceStatus,
} from "@/lib/dz-terrain-engine";
import {
  loadDzTerrainCloudAction,
  upsertExpressAttendanceCloudAction,
} from "@/lib/actions-dz-terrain";
import { PRICING_HUB_STORAGE_PREFIX } from "@/lib/pricing-hub-engine";

type RosterWorker = {
  workerKey: string;
  workerName: string;
  roleLabel?: string;
};

const DEFAULT_ROSTER: RosterWorker[] = [
  { workerKey: "chef-patissier", workerName: "Chef pâtissier", roleLabel: "Labo" },
  { workerKey: "aide-patissier", workerName: "Aide-pâtissier", roleLabel: "Labo" },
  { workerKey: "vendeuse-comptoir", workerName: "Vendeuse comptoir", roleLabel: "Boutique" },
];

const EXTRA_ROSTER_PREFIX = "patisgest-attendance-roster-v1-";

function readCombinedRoster(scopeKey: string, attendanceEntries: readonly ExpressAttendanceEntry[]): RosterWorker[] {
  const byKey = new Map<string, RosterWorker>();

  if (typeof window !== "undefined") {
    try {
      // 1. Travailleurs déclarés dans Calcul & Prix (noms uniquement — AUCUN salaire lu ou exposé ici).
      //    Lecture strictement cloisonnée au scope courant (client_id) : jamais les autres ateliers.
      const rawHub = window.localStorage.getItem(`${PRICING_HUB_STORAGE_PREFIX}${scopeKey}`);
      if (rawHub) {
        const parsed = JSON.parse(rawHub) as { workers?: { id?: string; name?: string; role?: string; roleLabel?: string }[] };
        for (const w of parsed.workers ?? []) {
          const name = String(w.name ?? "").trim();
          if (!name) continue;
          const wk = normalizeWorkerKey(w.id || name);
          const role = w.roleLabel ?? w.role;
          byKey.set(wk, { workerKey: wk, workerName: name, roleLabel: role ? String(role) : undefined });
        }
      }
      // 2. Noms ajoutés manuellement au pointage
      const rawExtra = window.localStorage.getItem(`${EXTRA_ROSTER_PREFIX}${scopeKey}`);
      if (rawExtra) {
        const list = JSON.parse(rawExtra) as RosterWorker[];
        for (const w of list) {
          if (w?.workerKey && w?.workerName) byKey.set(w.workerKey, w);
        }
      }
    } catch (ignoredErr) {
      /* ignore */
      logIgnoredError("express-attendance-panel", ignoredErr);
    }
  }

  for (const e of attendanceEntries) {
    if (!byKey.has(e.workerKey)) {
      byKey.set(e.workerKey, { workerKey: e.workerKey, workerName: e.workerName });
    }
  }

  if (byKey.size === 0) {
    for (const d of DEFAULT_ROSTER) byKey.set(d.workerKey, d);
  }

  return [...byKey.values()];
}

function saveExtraRosterWorker(scopeKey: string, worker: RosterWorker) {
  if (typeof window === "undefined") return;
  try {
    const raw = window.localStorage.getItem(`${EXTRA_ROSTER_PREFIX}${scopeKey}`);
    const prev: RosterWorker[] = raw ? JSON.parse(raw) : [];
    const next = [...prev.filter((w) => w.workerKey !== worker.workerKey), worker];
    window.localStorage.setItem(`${EXTRA_ROSTER_PREFIX}${scopeKey}`, JSON.stringify(next));
    window.dispatchEvent(new CustomEvent(EXPRESS_ATTENDANCE_EVENT, { detail: { scopeKey } }));
  } catch (ignoredErr) {
    /* ignore */
    logIgnoredError("express-attendance-panel", ignoredErr);
  }
}

export default function ExpressAttendancePanel({
  scopeKey,
  todayIso,
  mode,
  role,
}: {
  scopeKey: string;
  todayIso: string;
  mode: "demo" | "supabase";
  role: "proprietaire" | "labo";
}) {
  const [selectedDate, setSelectedDate] = useState(todayIso);
  const [newName, setNewName] = useState("");
  const [syncNote, setSyncNote] = useState<string | null>(null);
  const [savingKey, setSavingKey] = useState<string | null>(null);

  const storageSnapshot = useSyncExternalStore(
    (cb) => {
      window.addEventListener("storage", cb);
      window.addEventListener(EXPRESS_ATTENDANCE_EVENT, cb);
      return () => {
        window.removeEventListener("storage", cb);
        window.removeEventListener(EXPRESS_ATTENDANCE_EVENT, cb);
      };
    },
    () => {
      try {
        return `${window.localStorage.getItem(`${EXPRESS_ATTENDANCE_STORAGE_PREFIX}${scopeKey}`) ?? ""}::${window.localStorage.getItem(`${EXTRA_ROSTER_PREFIX}${scopeKey}`) ?? ""}`;
      } catch {
        return "";
      }
    },
    () => "",
  );

  // Hydratation cloud Supabase au montage (sans setState synchrone dans l'effet)
  useEffect(() => {
    if (mode !== "supabase") return;
    let active = true;
    void loadDzTerrainCloudAction().then((snap) => {
      if (!active || !snap.ok) return;
      const local = loadExpressAttendance(scopeKey);
      const merged = mergeExpressAttendance(snap.attendance, local);
      saveExpressAttendance(scopeKey, merged);
    });
    return () => {
      active = false;
    };
  }, [mode, scopeKey]);

  // Lecture réactive dépendante de storageSnapshot
  const entries = storageSnapshot !== undefined ? loadExpressAttendance(scopeKey) : [];
  const roster = readCombinedRoster(scopeKey, entries);
  const monthPrefix = selectedDate.slice(0, 7);
  const summary = computeMonthlyAttendanceSummary(entries, monthPrefix, selectedDate);

  const statusByWorkerForDay = new Map<string, ExpressAttendanceStatus>();
  for (const e of entries) {
    if (e.date === selectedDate) {
      statusByWorkerForDay.set(e.workerKey, e.status);
    }
  }

  async function markAttendance(worker: RosterWorker, status: ExpressAttendanceStatus) {
    const id = `${selectedDate}::${worker.workerKey}`;
    const updatedAt = new Date().toISOString();
    const nextEntry: ExpressAttendanceEntry = {
      id,
      date: selectedDate,
      workerKey: worker.workerKey,
      workerName: worker.workerName,
      status,
      updatedAt,
    };

    const current = loadExpressAttendance(scopeKey);
    const updated = [nextEntry, ...current.filter((e) => e.id !== id)];
    saveExpressAttendance(scopeKey, updated);

    if (mode === "supabase") {
      setSavingKey(worker.workerKey);
      const res = await upsertExpressAttendanceCloudAction({
        date: selectedDate,
        workerKey: worker.workerKey,
        workerName: worker.workerName,
        status,
      });
      setSavingKey(null);
      setSyncNote(
        res.ok
          ? "Synchronisé avec le téléphone du patron"
          : "Enregistré localement (hors-ligne ou synchronisation en attente)",
      );
    } else {
      setSyncNote("Pointage enregistré");
    }
  }

  function handleAddWorker(e: FormEvent) {
    e.preventDefault();
    const clean = newName.trim();
    if (clean.length < 2) return;
    saveExtraRosterWorker(scopeKey, {
      workerKey: normalizeWorkerKey(clean),
      workerName: clean.slice(0, 80),
    });
    setNewName("");
  }

  return (
    <section
      id="pointage-express"
      className="pg-card pg-card-pad pg-stack"
      aria-label="Pointage express de l’équipe"
    >
      <div className="pg-card-head">
        <div>
          <p className="text-xs font-medium pg-muted">
            Pointage 10 secondes · {role === "labo" ? "Mode Chef Labo (sans salaires)" : "Relié automatiquement à Calcul & Prix → Équipe"}
          </p>
          <h3>Pointage Express du jour</h3>
          <p className="text-xs pg-muted tabular-nums mt-0.5">
            {summary.todayPresentCount} présent(s) · {summary.todayHalfCount} demi-journée · {summary.todayAbsentCount} absent(s)
            {syncNote ? ` · ${syncNote}` : ""}
          </p>
        </div>
        <label className="text-xs flex items-center gap-2 shrink-0">
          <span className="pg-muted">Date</span>
          <input
            type="date"
            className="pg-input py-1.5 text-xs tabular-nums"
            style={{ width: "auto" }}
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.target.value || todayIso)}
          />
        </label>
      </div>

      <div className="divide-y divide-[var(--pg-border)] border-t border-b border-[var(--pg-border)]">
        {roster.map((worker) => {
          const currentStatus = statusByWorkerForDay.get(worker.workerKey);
          const monthStats =
            summary.byWorkerKey[worker.workerKey] ??
            summary.byWorkerName[worker.workerName.trim().toLowerCase()];
          const isSaving = savingKey === worker.workerKey;

          return (
            <div
              key={worker.workerKey}
              className="flex flex-wrap items-center justify-between gap-3 py-3"
            >
              <div className="min-w-[160px]">
                <strong className="text-sm block">{worker.workerName}</strong>
                <span className="text-xs pg-muted tabular-nums">
                  {worker.roleLabel ? `${worker.roleLabel} · ` : ""}
                  {monthStats
                    ? `${monthStats.workedDays} j pointés (${monthPrefix})`
                    : `Aucun pointage (${monthPrefix})`}
                </span>
              </div>

              <div
                className="flex items-center gap-1.5"
                role="group"
                aria-label={`Pointage de ${worker.workerName}`}
              >
                {(
                  [
                    { key: "present", label: "Présent", activeColor: "#16a34a" },
                    { key: "demi", label: "½ journée", activeColor: "#d97706" },
                    { key: "absent", label: "Absent", activeColor: "#dc2626" },
                  ] as const
                ).map((opt) => {
                  const active = currentStatus === opt.key;
                  return (
                    <button
                      key={opt.key}
                      type="button"
                      disabled={isSaving}
                      onClick={() => void markAttendance(worker, opt.key)}
                      className="min-h-[40px] px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      style={
                        active
                          ? {
                              background: opt.activeColor,
                              borderColor: opt.activeColor,
                              color: "#ffffff",
                            }
                          : {
                              background: "var(--pg-surface)",
                              borderColor: "var(--pg-border)",
                              color: "var(--pg-ink)",
                            }
                      }
                      aria-pressed={active}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      <form onSubmit={handleAddWorker} className="flex flex-wrap items-center gap-2 pt-1">
        <input
          type="text"
          className="pg-input text-xs flex-1 min-w-[180px]"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          placeholder="Ajouter un ouvrier ou extra (ex. Amine journalier)…"
          maxLength={80}
        />
        <button
          type="submit"
          className="pg-button pg-button-secondary text-xs min-h-[40px] whitespace-nowrap shrink-0"
        >
          + Ajouter à la liste
        </button>
      </form>
    </section>
  );
}
