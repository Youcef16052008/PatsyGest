"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import { DEFAULT_HACCP_COLD_UNITS, evaluateColdReading } from "@/lib/four-trades-engine";
import { addTemperature, addNc } from "@/lib/actions-haccp";
import { addTemperature as addDemoTemperature, addIncident, type State } from "@/lib/patisgest-store";
import { logIgnoredError } from "@/lib/safe-error";
import { jourLocal } from "@/lib/workspace-data";
import { useLocale } from "./locale-provider";
import { Icon } from "./workspace-icons";

type ColdReading = {
  id: string;
  at: string;
  unitId: string;
  unitName: string;
  tempC: number;
  minC: number;
  maxC: number;
  status: "ok" | "alert";
  reasonFr: string;
  agent: string;
  corrective?: string;
};

const READINGS_KEY = "patisgest-haccp-readings-v1";
const READINGS_EVENT = "patisgest-haccp-readings";

const CORRECTIVE_ACTIONS = [
  "Régler le thermostat / vérifier la porte",
  "Transférer les produits vers un froid conforme",
  "Appeler la maintenance (frio)",
  "Déclarer une non-conformité (NC)",
] as const;

function parseReadings(raw: string): ColdReading[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as ColdReading[]) : [];
  } catch {
    return [];
  }
}

/**
 * Fiches froid HACCP en un geste : cartes ±0,5 °C par équipement froid,
 * actions correctives guidées, registre mensuel imprimable A4.
 * Mode démo : écritures dans le store local (`addTemperature`/`addIncident`).
 * Mode connecté : relevés via l'action serveur `addTemperature` (table réelle).
 */
export default function HaccpOneTapPanel({
  scopeKey = "demo",
  demoState = null,
  onDemoSave,
  canEdit = true,
  today,
}: {
  scopeKey?: string;
  /** State démo : si fourni, les relevés sont also écrits dans le store local. */
  demoState?: State | null;
  onDemoSave?: (state: State) => boolean;
  canEdit?: boolean;
  today?: string;
}) {
  const { locale } = useLocale();
  const now = today ?? jourLocal();
  const storageKey = `${READINGS_KEY}:${scopeKey}`;

  const readingsRaw = useSyncExternalStore(
    (cb) => {
      if (typeof window === "undefined") return () => {};
      window.addEventListener("storage", cb);
      window.addEventListener(READINGS_EVENT, cb);
      return () => {
        window.removeEventListener("storage", cb);
        window.removeEventListener(READINGS_EVENT, cb);
      };
    },
    () => {
      try {
        return window.localStorage.getItem(storageKey) ?? "[]";
      } catch {
        return "[]";
      }
    },
    () => "[]",
  );
  const readings = useMemo(() => parseReadings(readingsRaw), [readingsRaw]);

  const [temps, setTemps] = useState<Record<string, number>>({});
  const [agent, setAgent] = useState("");
  const [pendingUnit, setPendingUnit] = useState<string | null>(null);
  const [correctiveFor, setCorrectiveFor] = useState<ColdReading | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  function persist(next: ColdReading[]) {
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(next));
      window.dispatchEvent(new Event(READINGS_EVENT));
    } catch (err) {
      logIgnoredError("haccp-one-tap-panel", err);
    }
  }

  function stepTemp(unitId: string, delta: number) {
    setTemps((prev) => {
      const preset = DEFAULT_HACCP_COLD_UNITS.find((u) => u.id === unitId);
      const base = prev[unitId] ?? preset?.defaultTempC ?? 3;
      return { ...prev, [unitId]: Math.round((base + delta) * 10) / 10 };
    });
  }

  function setTempManual(unitId: string, value: string) {
    const n = Number(value);
    if (Number.isFinite(n)) setTemps((prev) => ({ ...prev, [unitId]: Math.round(n * 10) / 10 }));
    else
      setTemps((prev) => {
        const copy = { ...prev };
        delete copy[unitId];
        return copy;
      });
  }

  async function oneTap(unit: (typeof DEFAULT_HACCP_COLD_UNITS)[number]) {
    if (!canEdit) return;
    setPendingUnit(unit.id);
    setFeedback(null);
    const tempC = temps[unit.id] ?? unit.defaultTempC;
    const evaluation = evaluateColdReading(tempC, unit.minC, unit.maxC);
    const reading: ColdReading = {
      id: crypto.randomUUID(),
      at: new Date().toISOString(),
      unitId: unit.id,
      unitName: locale === "ar" ? unit.nameAr : locale === "en" ? unit.nameEn : unit.nameFr,
      tempC,
      minC: unit.minC,
      maxC: unit.maxC,
      status: evaluation.status,
      reasonFr: evaluation.reasonFr,
      agent: agent.trim(),
    };
    persist([reading, ...readings].slice(0, 400));

    if (demoState && onDemoSave) {
      try {
        const next = addDemoTemperature(demoState, {
          date: now,
          equipment: reading.unitName,
          max: unit.maxC,
          temperature: tempC,
          agent: reading.agent,
        });
        onDemoSave(next);
      } catch (err) {
        setFeedback(err instanceof Error ? err.message : "Relevé local non enregistré.");
      }
    } else {
      const fd = new FormData();
      fd.set("date", now);
      fd.set("frigoId", unit.id);
      fd.set("frigoNom", reading.unitName);
      fd.set("seuilMax", String(unit.maxC));
      fd.set("temperature", String(tempC));
      fd.set("agent", reading.agent);
      const res = await addTemperature({}, fd);
      if (res.erreur) setFeedback(res.erreur);
    }

    if (evaluation.status === "alert") {
      setCorrectiveFor(reading);
      setFeedback(
        locale === "ar"
          ? `تحذير: ${reading.unitName} خارج النطاق (${tempC} °C). اختر إجراءً تصحيحياً.`
          : locale === "en"
            ? `Alert: ${reading.unitName} out of range (${tempC} °C). Pick a corrective action.`
            : `Alerte : ${reading.unitName} hors seuils (${tempC} °C). Choisissez une action corrective.`,
      );
    } else {
      setFeedback(
        locale === "ar"
          ? `تم تسجيل القياس ${reading.unitName} : ${tempC} °C — مطابق ✓`
          : locale === "en"
            ? `Reading saved for ${reading.unitName}: ${tempC} °C — in range ✓`
            : `Relevé ${reading.unitName} enregistré : ${tempC} °C — conforme ✓`,
      );
    }
    setPendingUnit(null);
  }

  async function confirmCorrective(reading: ColdReading, action: string) {
    const updated = { ...reading, corrective: action };
    persist(readings.map((r) => (r.id === reading.id ? updated : r)));
    if (demoState && onDemoSave) {
      try {
        const next = addIncident(demoState, {
          date: now,
          type: "Température",
          description: `${reading.unitName} · ${reading.tempC} °C (${reading.reasonFr})`,
          lotId: "",
          action,
        });
        onDemoSave(next);
      } catch (err) {
        setFeedback(err instanceof Error ? err.message : "NC locale non enregistrée.");
      }
    } else {
      const fd = new FormData();
      fd.set("date", now);
      fd.set("type", "Température");
      fd.set("description", `${reading.unitName} · ${reading.tempC} °C (${reading.reasonFr})`);
      fd.set("lotNumero", "");
      fd.set("action", action);
      const res = await addNc({}, fd);
      if (res.erreur) setFeedback(res.erreur);
    }
    setCorrectiveFor(null);
    setFeedback(
      locale === "ar"
        ? "تم تسجيل الإجراء التصحيحي."
        : locale === "en"
          ? "Corrective action recorded."
          : "Action corrective enregistrée.",
    );
  }

  // ---- Registre mensuel ----
  const monthPrefix = now.slice(0, 7);
  const monthReadings = readings.filter((r) => r.at.slice(0, 7) === monthPrefix);
  const alertCount = monthReadings.filter((r) => r.status === "alert").length;
  const withCorrective = monthReadings.filter((r) => r.corrective).length;

  return (
    <section
      className="pg-card pg-card-pad pg-stack"
      aria-label="Fiches froid HACCP en un geste"
      data-testid="haccp-one-tap-panel"
    >
      <div className="pg-card-head">
        <div>
          <p className="pg-kicker">HACCP · ZÉRO PAPIER</p>
          <h2>
            {locale === "ar"
              ? "بطاقات التبريد بلمسة واحدة (±0.5 °C)"
              : locale === "en"
                ? "One-tap cold-chain cards (±0.5 °C)"
                : "Fiches froid en un geste (±0,5 °C)"}
          </h2>
          <p className="pg-help">
            {locale === "ar"
              ? "سجّل قراءة كل ثلاجة بلمسة واحدة؛ أي خروج عن النطاق يقترح إجراءً تصحيحياً."
              : locale === "en"
                ? "Log each fridge reading in one tap; out-of-range triggers a guided corrective action."
                : "Relevez chaque froid d'un geste ; hors seuils → action corrective guidée."}
          </p>
        </div>
        <label className="pg-field text-xs w-40">
          Agent
          <input
            className="pg-input py-1.5 text-xs"
            maxLength={80}
            value={agent}
            onChange={(e) => setAgent(e.target.value)}
            placeholder="Nom"
          />
        </label>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {DEFAULT_HACCP_COLD_UNITS.map((unit) => {
          const temp = temps[unit.id] ?? unit.defaultTempC;
          const evaluation = evaluateColdReading(temp, unit.minC, unit.maxC);
          return (
            <div
              key={unit.id}
              className="rounded-xl border p-3 space-y-2"
              style={{
                background: evaluation.status === "alert" ? "color-mix(in srgb, #f59e0b 10%, var(--pg-subtle))" : "var(--pg-subtle)",
              }}
            >
              <strong className="block text-sm leading-tight">
                {locale === "ar" ? unit.nameAr : locale === "en" ? unit.nameEn : unit.nameFr}
              </strong>
              <span className="block text-[11px] pg-muted tabular-nums">
                Cible {unit.minC} à {unit.maxC} °C
              </span>
              <div className="flex items-center justify-center gap-2">
                <button
                  type="button"
                  className="pg-icon-button"
                  aria-label={`Diminuer ${unit.nameFr} de 0,5 °C`}
                  disabled={!canEdit}
                  onClick={() => stepTemp(unit.id, -0.5)}
                >
                  <Icon name="minus" size={15} />
                </button>
                <input
                  type="number"
                  step="0.1"
                  className="pg-input w-20 py-1 text-center text-lg font-extrabold tabular-nums"
                  aria-label={`Température ${unit.nameFr}`}
                  value={temp}
                  disabled={!canEdit}
                  onChange={(e) => setTempManual(unit.id, e.target.value)}
                />
                <button
                  type="button"
                  className="pg-icon-button"
                  aria-label={`Augmenter ${unit.nameFr} de 0,5 °C`}
                  disabled={!canEdit}
                  onClick={() => stepTemp(unit.id, 0.5)}
                >
                  <Icon name="plus" size={15} />
                </button>
              </div>
              <span
                className={`block text-center text-[11px] font-bold ${evaluation.status === "alert" ? "text-amber-700" : "text-emerald-700"}`}
              >
                {evaluation.status === "alert" ? `⚠ ${evaluation.reasonFr}` : "✓ Conforme"}
              </span>
              <button
                type="button"
                className="pg-button w-full text-xs"
                disabled={!canEdit || pendingUnit === unit.id}
                onClick={() => oneTap(unit)}
                data-testid={`haccp-one-tap-${unit.id}`}
              >
                {pendingUnit === unit.id ? "…" : "Relever (1 geste)"}
              </button>
            </div>
          );
        })}
      </div>

      {feedback && (
        <p role="status" className="pg-notice text-xs" data-testid="haccp-feedback">
          {feedback}
        </p>
      )}

      {correctiveFor && (
        <div
          className="rounded-xl border p-3 space-y-2"
          style={{ background: "color-mix(in srgb, #f59e0b 12%, var(--pg-subtle))" }}
          data-testid="haccp-corrective"
        >
          <p className="text-sm font-bold">
            Action corrective — {correctiveFor.unitName} ({correctiveFor.tempC} °C)
          </p>
          <div className="flex flex-wrap gap-2">
            {CORRECTIVE_ACTIONS.map((action) => (
              <button
                key={action}
                type="button"
                className="pg-button pg-button-secondary text-xs"
                onClick={() => confirmCorrective(correctiveFor, action)}
              >
                {action}
              </button>
            ))}
          </div>
        </div>
      )}

      <details className="rounded-xl border p-3 pg-a4-sheet" data-testid="haccp-month-register">
        <summary className="cursor-pointer text-sm font-bold no-print">
          <Icon name="list" size={15} /> Registre DCP du mois — {monthPrefix} ({monthReadings.length} relevés ·{" "}
          {alertCount} alerte{alertCount > 1 ? "s" : ""} · {withCorrective} action
          {withCorrective > 1 ? "s" : ""} corrective{withCorrective > 1 ? "s" : ""})
        </summary>
        <h3 className="mt-2 text-sm font-extrabold">
          PâtisGest · Registre des températures (DCP) — {monthPrefix}
        </h3>
        <table className="mt-2 text-xs">
          <thead>
            <tr className="border-b text-left">
              <th className="py-1">Date / heure</th>
              <th>Équipement</th>
              <th className="text-right">Temp.</th>
              <th className="text-right">Seuil</th>
              <th>Statut</th>
              <th>Action</th>
              <th>Agent</th>
            </tr>
          </thead>
          <tbody>
            {monthReadings.map((r) => (
              <tr key={r.id} className="border-b">
                <td className="py-1 tabular-nums">{r.at.replace("T", " ").slice(0, 16)}</td>
                <td>{r.unitName}</td>
                <td className="text-right tabular-nums font-semibold">{r.tempC} °C</td>
                <td className="text-right tabular-nums">
                  {r.minC} à {r.maxC} °C
                </td>
                <td className={r.status === "alert" ? "font-bold text-amber-700" : ""}>
                  {r.status === "alert" ? "HORS SEUIL" : "OK"}
                </td>
                <td>{r.corrective ?? "—"}</td>
                <td>{r.agent || "—"}</td>
              </tr>
            ))}
            {monthReadings.length === 0 && (
              <tr>
                <td colSpan={7} className="py-2 pg-muted">
                  Aucun relevé ce mois-ci.
                </td>
              </tr>
            )}
          </tbody>
        </table>
        <p className="mt-2 text-[11px]">
          Visa responsable : _________ · Les relevés hors seuils exigent une action corrective tracée.
        </p>
        <button type="button" className="pg-button no-print mt-2 text-xs" onClick={() => window.print()}>
          <Icon name="print" size={14} /> Imprimer le registre A4
        </button>
      </details>
    </section>
  );
}