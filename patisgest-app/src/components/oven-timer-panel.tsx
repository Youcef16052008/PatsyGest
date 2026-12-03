"use client";

import { useEffect, useRef, useState } from "react";
import { useSuiteLocal, writeSuiteLocal } from "./suite-pro-provider";

type OvenTimer = { id: string; label: string; deadline: number };
const EMPTY: OvenTimer[] = [];
const timerLabel = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

/**
 * Minuteries de cuisson (four) persistées localement. Le composant peut être
 * monté dans un panneau repliable : les échéances survivent à la fermeture et
 * au rechargement, et une alerte sonore retentit tant que l'écran reste ouvert.
 */
export default function OvenTimerPanel({ scopeKey }: { scopeKey: string }) {
  const key = `patisgest.oven_timers.v1.${scopeKey}`;
  const timers = useSuiteLocal(key, "patisgest-oven-timers-updated", EMPTY);
  const [label, setLabel] = useState("Four 1");
  const [minutes, setMinutes] = useState(20);
  const [now, setNow] = useState(0);
  const [error, setError] = useState("");
  const audio = useRef<AudioContext | null>(null);

  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(interval);
  }, []);

  const due = timers.filter((t) => now > 0 && t.deadline <= now).length;
  useEffect(() => {
    if (!due) return;
    const beep = () => {
      const ctx = audio.current;
      if (!ctx || ctx.state !== "running") return;
      const oscillator = ctx.createOscillator();
      const gain = ctx.createGain();
      oscillator.frequency.value = 880;
      gain.gain.value = 0.15;
      oscillator.connect(gain);
      gain.connect(ctx.destination);
      oscillator.start();
      oscillator.stop(ctx.currentTime + 0.3);
    };
    beep();
    const interval = window.setInterval(beep, 2000);
    return () => window.clearInterval(interval);
  }, [due]);

  useEffect(() => () => { void audio.current?.close(); }, []);

  function write(next: OvenTimer[]) {
    try {
      writeSuiteLocal(key, "patisgest-oven-timers-updated", next);
      setError("");
    } catch {
      setError("Minuterie non enregistrée : stockage indisponible.");
    }
  }

  async function addTimer() {
    if (!label.trim() || !Number.isFinite(minutes) || minutes <= 0 || minutes > 1440 || timers.length >= 8) {
      setError("Nom et durée de 1 à 1 440 min requis, 8 minuteries maximum.");
      return;
    }
    try {
      audio.current ??= new AudioContext();
      await audio.current.resume();
    } catch {
      setError("Son indisponible : surveillez l’alerte visuelle.");
    }
    write([...timers, { id: crypto.randomUUID(), label: label.trim(), deadline: Date.now() + minutes * 60000 }]);
  }

  return (
    <div className="pg-stack">
      <p className="pg-help">
        Laissez cet écran ouvert pour le son. L’échéance reste sauvegardée ; aucun réveil sonore n’est garanti en arrière-plan ou écran verrouillé.
      </p>
      <div className="flex flex-wrap items-end gap-3">
        <label className="pg-field">
          Four / fournée
          <input className="pg-input" maxLength={60} value={label} onChange={(e) => setLabel(e.target.value)} />
        </label>
        <label className="pg-field">
          Minutes
          <input
            className="pg-input"
            style={{ width: "4.5rem" }}
            type="number"
            min={1}
            max={1440}
            value={minutes}
            onChange={(e) => setMinutes(Number(e.target.value))}
          />
        </label>
        <button className="pg-button min-h-12" type="button" onClick={() => void addTimer()}>
          Activer le son &amp; démarrer
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        {timers.map((timer) => {
          const finished = now > 0 && timer.deadline <= now;
          return (
            <div
              key={timer.id}
              role={finished ? "alert" : undefined}
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4"
              style={{ background: finished ? "var(--pg-warn-bg)" : "var(--pg-subtle)" }}
            >
              <div>
                <strong>{timer.label}</strong>
                <p className="text-3xl font-bold tabular-nums">
                  {finished ? "Four prêt !" : now ? timerLabel(Math.max(0, Math.ceil((timer.deadline - now) / 1000))) : "…"}
                </p>
              </div>
              <button
                type="button"
                className="pg-button pg-button-secondary min-h-14"
                onClick={() => write(timers.filter((t) => t.id !== timer.id))}
              >
                {finished ? "Arrêter l’alarme" : "Annuler"}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
