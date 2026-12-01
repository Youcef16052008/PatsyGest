"use client";

import { useEffect, useRef, useState } from "react";
import type { FreeRecipe } from "@/lib/free-recipes";
import { useSuiteLocal, writeSuiteLocal } from "./suite-pro-provider";

type OvenTimer = { id: string; label: string; deadline: number };
const EMPTY: OvenTimer[] = [];
const timerLabel = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
function WeighingDialog({ recipe, onClose }: { recipe: FreeRecipe; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [multiplier, setMultiplier] = useState(1);
  const [checked, setChecked] = useState<string[]>([]);
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const node = dialog.current;
    node?.showModal();
    return () => { node?.close(); previous?.focus(); };
  }, []);
  // La fermeture native du cleanup (y compris StrictMode) n'est pas une
  // demande utilisateur : ne pas la renvoyer au parent via l'événement close.
  return <dialog ref={dialog} onCancel={onClose} aria-labelledby="weighing-title" className="w-[min(94vw,48rem)] max-h-[90dvh] rounded-3xl border p-5 backdrop:bg-black/60" style={{ background: "var(--pg-surface)", color: "var(--pg-ink)" }}>
    <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="pg-eyebrow">Mode mains farinées · pesée</p><h2 id="weighing-title" className="text-2xl font-bold">{recipe.nom}</h2></div><button autoFocus onClick={onClose} type="button" className="pg-button pg-button-secondary min-h-14">Fermer ✕</button></div>
    <div className="my-5 flex flex-wrap items-center gap-2">
      {[.5, 1, 2, 3, 5].map(n => <button type="button" key={n} aria-pressed={multiplier === n} className={`pg-button min-h-16 min-w-16 text-xl ${multiplier !== n ? "pg-button-secondary" : ""}`} onClick={() => { setMultiplier(n); setChecked([]); }}>×{n}</button>)}
      <label className="pg-field">Multiplicateur<input className="pg-input text-lg" style={{ width: "4.5rem" }} type="number" min={.01} max={1000} step="any" value={multiplier} onChange={e => { setMultiplier(Math.max(.01, Math.min(1000, Number(e.target.value) || 1))); setChecked([]); }} /></label>
      <strong>{Number((recipe.portions * multiplier).toFixed(3))} {recipe.unitePortion}</strong>
    </div>
    <p role="status" className="pg-help mb-3">{checked.length}/{recipe.ingredients.length} ingrédients pesés · touchez une ligne pour la cocher.</p>
    <ul className="space-y-3">{recipe.ingredients.map(line => <li key={line.id}><label className="flex min-h-24 cursor-pointer items-center gap-4 rounded-2xl border p-4" style={{ background: checked.includes(line.id) ? "var(--pg-ok-bg)" : "var(--pg-subtle)" }}><input type="checkbox" className="h-8 w-8 shrink-0" checked={checked.includes(line.id)} onChange={e => setChecked(e.target.checked ? [...checked, line.id] : checked.filter(id => id !== line.id))} /><span className="flex-1 text-xl font-semibold">{line.nom}{line.subRecipeId && <small className="block text-xs pg-muted">Base préparée / sous-recette</small>}</span><strong className="text-3xl tabular-nums">{Number((line.qty * multiplier).toFixed(3))}<small className="ml-1 text-base">{line.unite}</small></strong></label></li>)}</ul>
    {recipe.notes && <p className="pg-notice mt-4 whitespace-pre-wrap">{recipe.notes}</p>}
  </dialog>;
}
/** Les minuteries sont montées hors de la modale et survivent à sa fermeture et au rechargement. */
export default function RecipeWeighingModal({ recipe, onClose, scopeKey }: { recipe: FreeRecipe | null; onClose: () => void; scopeKey: string }) {
  const key = `patisgest.oven_timers.v1.${scopeKey}`;
  const timers = useSuiteLocal(key, "patisgest-oven-timers-updated", EMPTY);
  const [label, setLabel] = useState("Four 1");
  const [minutes, setMinutes] = useState(20);
  const [now, setNow] = useState(0);
  const [error, setError] = useState("");
  const audio = useRef<AudioContext | null>(null);
  useEffect(() => { const interval = window.setInterval(() => setNow(Date.now()), 500); return () => window.clearInterval(interval); }, []);
  const due = timers.filter(t => now > 0 && t.deadline <= now).length;
  useEffect(() => {
    if (!due) return;
    const beep = () => {
      const ctx = audio.current;
      if (!ctx || ctx.state !== "running") return;
      const oscillator = ctx.createOscillator(), gain = ctx.createGain();
      oscillator.frequency.value = 880; gain.gain.value = .15;
      oscillator.connect(gain); gain.connect(ctx.destination); oscillator.start(); oscillator.stop(ctx.currentTime + .3);
    };
    beep(); const interval = window.setInterval(beep, 2000); return () => window.clearInterval(interval);
  }, [due]);
  useEffect(() => () => { void audio.current?.close(); }, []);
  function write(next: OvenTimer[]) { try { writeSuiteLocal(key, "patisgest-oven-timers-updated", next); setError(""); } catch { setError("Minuterie non enregistrée : stockage indisponible."); } }
  async function addTimer() {
    if (!label.trim() || !Number.isFinite(minutes) || minutes <= 0 || minutes > 1440 || timers.length >= 8) { setError("Nom et durée de 1 à 1 440 min requis, 8 minuteries maximum."); return; }
    try { audio.current ??= new AudioContext(); await audio.current.resume(); } catch { setError("Son indisponible : surveillez l’alerte visuelle."); }
    write([...timers, { id: crypto.randomUUID(), label: label.trim(), deadline: Date.now() + minutes * 60000 }]);
  }
  return <>
    <details className="pg-card pg-card-pad" open={timers.length > 0 || undefined}><summary className="cursor-pointer font-bold">⏱ Minuteries de four {timers.length ? `(${timers.length})` : ""}</summary>
      <p className="pg-help mt-2">Laissez cet écran ouvert pour le son. L’échéance reste sauvegardée ; aucun réveil sonore n’est garanti en arrière-plan ou écran verrouillé.</p>
      <div className="my-3 flex flex-wrap items-end gap-3"><label className="pg-field">Four / fournée<input className="pg-input" maxLength={60} value={label} onChange={e => setLabel(e.target.value)} /></label><label className="pg-field">Minutes<input className="pg-input" style={{ width: "4.5rem" }} type="number" min={1} max={1440} value={minutes} onChange={e => setMinutes(Number(e.target.value))} /></label><button className="pg-button min-h-12" type="button" onClick={() => void addTimer()}>Activer le son & démarrer</button></div>
      {error && <p role="alert">{error}</p>}
      <div className="grid gap-3 sm:grid-cols-2">{timers.map(timer => { const finished = now > 0 && timer.deadline <= now; return <div key={timer.id} role={finished ? "alert" : undefined} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4" style={{ background: finished ? "var(--pg-warn-bg)" : "var(--pg-subtle)" }}><div><strong>{timer.label}</strong><p className="text-3xl font-bold tabular-nums">{finished ? "Four prêt !" : now ? timerLabel(Math.max(0, Math.ceil((timer.deadline - now) / 1000))) : "…"}</p></div><button type="button" className="pg-button pg-button-secondary min-h-14" onClick={() => write(timers.filter(t => t.id !== timer.id))}>{finished ? "Arrêter l’alarme" : "Annuler"}</button></div>; })}</div>
    </details>
    {recipe && <WeighingDialog key={recipe.id} recipe={recipe} onClose={onClose} />}
  </>;
}
