"use client";

/**
 * Guide Étape 9 — Panneau de minuteries four (Web Audio, 12 profils)
 * + modale de pesée des ingrédients.
 *
 * `OvenTimerPanel` est exporté séparément pour être monté aussi dans
 * « Production du jour » (démo & réel) en plus de la page Recettes.
 * Les minuteries sont persistées (localStorage) et survivent à la fermeture
 * de la modale ; l'alarme sonde en boucle jusqu'à stop manuel.
 */
import { useEffect, useRef, useState } from "react";
import type { FreeRecipe } from "@/lib/free-recipes";
import {
  findOvenAlarmProfile,
  OVEN_ALARM_PROFILES,
  playOvenAlarm,
  type OvenAlarmHandle,
  type OvenAlarmProfile,
} from "@/lib/oven-alarms";
import { useSuiteLocal, writeSuiteLocal } from "./suite-pro-provider";
import PromptDialog from "./prompt-dialog";

type OvenTimer = {
  id: string;
  label: string;
  deadline: number;
  /** Profil d'alarme sélectionné (id OVEN_ALARM_PROFILES). */
  alarmId?: string;
  /** Boost de volume 50 %–150 %. */
  volumeBoost?: number;
  /** Minuterie en pause : reste sauvegardée mais ne sonne pas. */
  paused?: boolean;
  /** Deadline décalée (pause/reprise) : conservée pour compatibilité. */
  remainingMs?: number;
};

const EMPTY: OvenTimer[] = [];
const timerLabel = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

function WeighingDialog({ recipe, onClose }: { recipe: FreeRecipe; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [multiplier, setMultiplier] = useState(1);
  const [checked, setChecked] = useState<string[]>([]);
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const node = dialog.current;
    node?.showModal();
    return () => {
      node?.close();
      previous?.focus();
    };
  }, []);
  // La fermeture native du cleanup (y compris StrictMode) n'est pas une
  // demande utilisateur : ne pas la renvoyer au parent via l'événement close.
  return (
    <dialog
      ref={dialog}
      onCancel={onClose}
      aria-labelledby="weighing-title"
      className="w-[min(94vw,48rem)] max-h-[90dvh] rounded-3xl border p-5 backdrop:bg-black/60"
      style={{ background: "var(--pg-surface)", color: "var(--pg-ink)" }}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="pg-eyebrow">Mode mains farinées · pesée</p>
          <h2 id="weighing-title" className="text-2xl font-bold">{recipe.nom}</h2>
        </div>
        <button autoFocus onClick={onClose} type="button" className="pg-button pg-button-secondary min-h-14">Fermer ✕</button>
      </div>
      <div className="my-5 flex flex-wrap items-center gap-2">
        {[0.5, 1, 2, 3, 5].map((n) => (
          <button type="button" key={n} aria-pressed={multiplier === n} className={`pg-button min-h-16 min-w-16 text-xl ${multiplier !== n ? "pg-button-secondary" : ""}`} onClick={() => { setMultiplier(n); setChecked([]); }}>×{n}</button>
        ))}
        <label className="pg-field">
          Multiplicateur
          <input className="pg-input text-lg" style={{ width: "4.5rem" }} type="number" min={0.01} max={1000} step="any" value={multiplier} onChange={(e) => { setMultiplier(Math.max(0.01, Math.min(1000, Number(e.target.value) || 1))); setChecked([]); }} />
        </label>
        <strong>{Number((recipe.portions * multiplier).toFixed(3))} {recipe.unitePortion}</strong>
      </div>
      <p role="status" className="pg-help mb-3">{checked.length}/{recipe.ingredients.length} ingrédients pesés · touchez une ligne pour la cocher.</p>
      <ul className="space-y-3">
        {recipe.ingredients.map((line) => (
          <li key={line.id}>
            <label className="flex min-h-24 cursor-pointer items-center gap-4 rounded-2xl border p-4" style={{ background: checked.includes(line.id) ? "var(--pg-ok-bg)" : "var(--pg-subtle)" }}>
              <input type="checkbox" className="h-8 w-8 shrink-0" checked={checked.includes(line.id)} onChange={(e) => setChecked(e.target.checked ? [...checked, line.id] : checked.filter((id) => id !== line.id))} />
              <span className="flex-1 text-xl font-semibold">
                {line.nom}
                {line.subRecipeId && <small className="block text-xs pg-muted">Base préparée / sous-recette</small>}
              </span>
              <strong className="text-3xl tabular-nums">{Number((line.qty * multiplier).toFixed(3))}<small className="ml-1 text-base">{line.unite}</small></strong>
            </label>
          </li>
        ))}
      </ul>
      {recipe.notes && <p className="pg-notice mt-4 whitespace-pre-wrap">{recipe.notes}</p>}
    </dialog>
  );
}

/* ── Panneau minuteries + alarmes (guide Étape 9) ─────────────────────────── */

/**
 * Horodatage isolé au niveau module : appelé uniquement par les handlers
 * d'évènement et les effets (jamais pendant le rendu), conforme à la règle
 * `react-hooks/purity` du lint React Compiler.
 */
function horodatage(): number {
  return Date.now();
}

export function OvenTimerPanel({ scopeKey, title = "Minuteries de four" }: { scopeKey: string; title?: string }) {
  const key = `patisgest.oven_timers.v1.${scopeKey}`;
  const timers = useSuiteLocal(key, "patisgest-oven-timers-updated", EMPTY);
  const [label, setLabel] = useState("Four 1");
  const [minutes, setMinutes] = useState(20);
  const [alarmId, setAlarmId] = useState<string>(OVEN_ALARM_PROFILES[0].id);
  const [volumeBoost, setVolumeBoost] = useState(1);
  const [now, setNow] = useState(0);
  const [error, setError] = useState("");
  // Minuterie dont on corrige la durée : saisie dans un dialogue en application
  // (window.prompt est bloqué en PWA/kiosque et laissait le bouton inerte).
  const [minuterieEnEdition, setMinuterieEnEdition] = useState<{ id: string; minutes: string } | null>(null);
  const [testingProfileId, setTestingProfileId] = useState<string | null>(null);
  const [stoppedAlarmIds, setStoppedAlarmIds] = useState<readonly string[]>([]);
  const audio = useRef<AudioContext | null>(null);
  const handles = useRef(new Map<string, OvenAlarmHandle>());
  const testHandle = useRef<OvenAlarmHandle | null>(null);

  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(interval);
  }, []);

  const due = timers.filter((t) => !t.paused && now > 0 && t.deadline <= now);

  // Alarmes continues : une boucle par minuterie échu, stoppée manuellement.
  useEffect(() => {
    for (const timer of due) {
      if (handles.current.has(timer.id)) continue;
      const ctx = audio.current;
      if (!ctx || ctx.state !== "running") continue;
      const profile = findOvenAlarmProfile(timer.alarmId ?? "") ?? OVEN_ALARM_PROFILES[0];
      handles.current.set(timer.id, playOvenAlarm(ctx, profile, { volumeBoost: timer.volumeBoost ?? 1 }));
    }
    for (const [id, handle] of handles.current) {
      const stillDue = due.some((t) => t.id === id);
      if (!stillDue) {
        handle.stop();
        handles.current.delete(id);
      }
    }
  }, [due]);

  useEffect(
    () => () => {
      for (const handle of handles.current.values()) handle.stop();
      handles.current.clear();
      testHandle.current?.stop();
      void audio.current?.close();
    },
    [],
  );

  function write(next: OvenTimer[]) {
    try {
      writeSuiteLocal(key, "patisgest-oven-timers-updated", next);
      setError("");
    } catch {
      setError("Minuterie non enregistrée : stockage indisponible.");
    }
  }

  async function ensureAudio(): Promise<AudioContext | null> {
    try {
      audio.current ??= new AudioContext();
      await audio.current.resume();
      return audio.current;
    } catch {
      setError("Son indisponible : surveillez l'alerte visuelle.");
      return null;
    }
  }

  async function addTimer() {
    if (!label.trim() || !Number.isFinite(minutes) || minutes <= 0 || minutes > 1440 || timers.length >= 8) {
      setError("Nom et durée de 1 à 1 440 min requis, 8 minuteries maximum.");
      return;
    }
    // Le son est best-effort : la minuterie DOIT toujours démarrer, même si
    // l'AudioContext échoue (Chromium headless, lecture automatique bloquée…).
    // L'alerte visuelle et la sonde à l'échéance restent garanties ;
    // ensureAudio affiche sinon « Son indisponible ».
    await ensureAudio();
    write([
      ...timers,
      { id: crypto.randomUUID(), label: label.trim(), deadline: horodatage() + minutes * 60_000, alarmId, volumeBoost },
    ]);
  }

  function pauseTimer(id: string) {
    const timer = timers.find((t) => t.id === id);
    if (!timer || timer.paused) return;
    const remaining = Math.max(0, timer.deadline - horodatage());
    write(timers.map((t) => (t.id === id ? { ...t, paused: true, remainingMs: remaining } : t)));
  }

  function resumeTimer(id: string) {
    const timer = timers.find((t) => t.id === id);
    if (!timer || !timer.paused) return;
    setStoppedAlarmIds((current) => current.filter((x) => x !== id));
    write(timers.map((t) => (t.id === id ? { ...t, paused: false, deadline: horodatage() + (t.remainingMs ?? 60_000), remainingMs: undefined } : t)));
  }

  function extendTimer(id: string, ms: number) {
    setStoppedAlarmIds((current) => (current.includes(id) ? current.filter((x) => x !== id) : current));
    write(timers.map((t) => (t.id === id ? { ...t, deadline: Math.max(horodatage() + 1000, t.deadline + ms) } : t)));
  }

  function editTimer(id: string) {
    const timer = timers.find((t) => t.id === id);
    if (!timer) return;
    setMinuterieEnEdition({
      id,
      minutes: String(Math.max(1, Math.round((timer.deadline - horodatage()) / 60_000))),
    });
  }

  function appliquerDuree(id: string, brut: string) {
    const minutesValue = Number(brut.replace(",", "."));
    if (!Number.isFinite(minutesValue) || minutesValue <= 0 || minutesValue > 1440) {
      setError("Durée invalide (1 à 1 440 min).");
      return;
    }
    setError("");
    setStoppedAlarmIds((current) => current.filter((x) => x !== id));
    write(timers.map((t) => (t.id === id ? { ...t, deadline: horodatage() + minutesValue * 60_000, paused: false, remainingMs: undefined } : t)));
    setMinuterieEnEdition(null);
  }

  function removeTimer(id: string) {
    handles.current.get(id)?.stop();
    handles.current.delete(id);
    setStoppedAlarmIds((current) => current.filter((x) => x !== id));
    write(timers.filter((t) => t.id !== id));
  }

  function stopAlarm(id: string) {
    handles.current.get(id)?.stop();
    handles.current.delete(id);
    setStoppedAlarmIds((current) => (current.includes(id) ? current : [...current, id]));
    // La minuterie échu reste affichée jusqu'à suppression explicite.
  }

  async function testProfile(profile: OvenAlarmProfile) {
    const ctx = await ensureAudio();
    if (!ctx) return;
    testHandle.current?.stop();
    testHandle.current = playOvenAlarm(ctx, profile, { volumeBoost });
    setTestingProfileId(profile.id);
    window.setTimeout(() => {
      testHandle.current?.stop();
      testHandle.current = null;
      setTestingProfileId((current) => (current === profile.id ? null : current));
    }, 3200);
  }

  return (
    <details className="pg-card pg-card-pad" open={timers.length > 0 || undefined}>
      <summary className="cursor-pointer font-bold">
        ⏱ {title} {timers.length ? `(${timers.length})` : ""}
      </summary>
      <p className="pg-help mt-2">
        Laissez cet écran ouvert pour le son. L’échéance reste sauvegardée ; l’alarme sonde en boucle
        jusqu’à stop manuel. Aucun réveil sonore n’est garanti en arrière-plan ou écran verrouillé.
      </p>
      <div className="my-3 flex flex-wrap items-end gap-3">
        <label className="pg-field">
          Four / fournée
          <input className="pg-input" maxLength={60} value={label} onChange={(e) => setLabel(e.target.value)} />
        </label>
        <label className="pg-field">
          Minutes
          <input className="pg-input" style={{ width: "4.5rem" }} type="number" min={1} max={1440} value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} />
        </label>
        <label className="pg-field">
          Alarme
          <select className="pg-input" value={alarmId} onChange={(e) => setAlarmId(e.target.value)}>
            {OVEN_ALARM_PROFILES.map((p) => (
              <option key={p.id} value={p.id}>
                {p.intensite === "forte" ? "🔊" : "🔉"} {p.label}
              </option>
            ))}
          </select>
        </label>
        <label className="pg-field">
          Volume {Math.round(volumeBoost * 100)} %
          <input type="range" min={0.5} max={1.5} step={0.05} value={volumeBoost} onChange={(e) => setVolumeBoost(Number(e.target.value))} />
        </label>
        <button className="pg-button min-h-12" type="button" onClick={() => void addTimer()}>
          Activer le son & démarrer
        </button>
      </div>

      {/* Test rapide des 12 profils */}
      <details className="pg-order-details">
        <summary>▶ Tester les 12 alarmes (6 fortes · 6 douces)</summary>
        <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {OVEN_ALARM_PROFILES.map((p) => (
            <div key={p.id} className="flex items-center justify-between gap-2 rounded-xl border p-2" style={{ background: "var(--pg-subtle)" }}>
              <div className="min-w-0">
                <b className="block truncate text-sm">{p.intensite === "forte" ? "🔊" : "🔉"} {p.label}</b>
                <small className="block text-xs pg-muted">{p.description}</small>
              </div>
              <button
                type="button"
                className={`pg-button min-h-10 text-xs ${testingProfileId === p.id ? "" : "pg-button-secondary"}`}
                onClick={() => void testProfile(p)}
              >
                {testingProfileId === p.id ? "Stop" : "▶ Tester"}
              </button>
            </div>
          ))}
        </div>
      </details>

      {error && <p role="alert">{error}</p>}

      <div className="grid gap-3 sm:grid-cols-2">
        {timers.map((timer) => {
          const finished = !timer.paused && now > 0 && timer.deadline <= now;
          const alarming = finished && !stoppedAlarmIds.includes(timer.id);
          return (
            <div
              key={timer.id}
              role={finished ? "alert" : undefined}
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4"
              style={{ background: finished ? "var(--pg-warn-bg)" : timer.paused ? "var(--pg-subtle)" : "var(--pg-subtle)" }}
            >
              <div>
                <strong>
                  {timer.label}
                  {timer.paused ? " · ⏸ pause" : ""}
                  {timer.alarmId ? ` · ${findOvenAlarmProfile(timer.alarmId)?.label ?? "alarme"}` : ""}
                </strong>
                <p className="text-3xl font-bold tabular-nums">
                  {finished ? "Four prêt !" : now ? timerLabel(Math.max(0, Math.ceil(((timer.paused ? (timer.remainingMs ?? 0) : timer.deadline - now) ) / 1000))) : "…"}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {finished ? (
                  <button type="button" className="pg-button min-h-12" onClick={() => stopAlarm(timer.id)}>
                    {alarming ? "🔇 Stopper l'alarme" : "Arrêter l'alarme"}
                  </button>
                ) : timer.paused ? (
                  <button type="button" className="pg-button pg-button-secondary min-h-12" onClick={() => resumeTimer(timer.id)}>
                    ▶ Reprendre
                  </button>
                ) : (
                  <>
                    <button type="button" className="pg-button pg-button-secondary min-h-12" onClick={() => pauseTimer(timer.id)}>⏸ Pause</button>
                    <button type="button" className="pg-button pg-button-secondary min-h-12" onClick={() => extendTimer(timer.id, 60_000)}>+1 min</button>
                    <button type="button" className="pg-button pg-button-secondary min-h-12" onClick={() => extendTimer(timer.id, 300_000)}>+5 min</button>
                    <button type="button" className="pg-button pg-button-secondary min-h-12" onClick={() => editTimer(timer.id)}>Modifier</button>
                  </>
                )}
                <button type="button" className="pg-button pg-button-danger min-h-12" onClick={() => removeTimer(timer.id)}>
                  Supprimer
                </button>
              </div>
            </div>
          );
        })}
      </div>

      <PromptDialog
        open={minuterieEnEdition !== null}
        titre="Durée de la minuterie"
        message="La nouvelle durée repart de maintenant et réarme l’alarme."
        label="Durée (minutes)"
        type="number"
        min={1}
        max={1440}
        step={1}
        initial={minuterieEnEdition?.minutes ?? ""}
        libelleConfirmer="Réarmer"
        valider={(valeur) => {
          const n = Number(valeur.replace(",", "."));
          return Number.isFinite(n) && n > 0 && n <= 1440 ? null : "Durée invalide (1 à 1 440 min).";
        }}
        onConfirm={(valeur) => {
          if (minuterieEnEdition) appliquerDuree(minuterieEnEdition.id, valeur);
        }}
        onCancel={() => setMinuterieEnEdition(null)}
      />
    </details>
  );
}

/** Les minuteries sont montées hors de la modale et survivent à sa fermeture et au rechargement. */
export default function RecipeWeighingModal({ recipe, onClose, scopeKey }: { recipe: FreeRecipe | null; onClose: () => void; scopeKey: string }) {
  return (
    <>
      <OvenTimerPanel scopeKey={scopeKey} />
      {recipe && <WeighingDialog key={recipe.id} recipe={recipe} onClose={onClose} />}
    </>
  );
}