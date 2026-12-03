"use client";
import { useState } from "react";
import {
  DRAWER_CASHOUTS_STORAGE_PREFIX,
  DRAWER_CASHOUTS_EVENT,
  DRAWER_CASHOUT_LABELS,
  sanitizeDrawerCashOuts,
  saveDrawerCashOuts,
  loadDrawerCashOuts,
  summarizeDrawerCashOutsForDay,
  type DrawerCashOutKind,
  type DrawerCashOutEntry,
} from "@/lib/dz-terrain-engine";
import {
  parsePricingHubConfig,
  PRICING_HUB_STORAGE_PREFIX,
  PRICING_HUB_EVENT,
} from "@/lib/pricing-hub-engine";
import { useSuiteLocal } from "./suite-pro-provider";
import { dinars, type WorkspaceSite } from "@/lib/workspace-data";
const EMPTY: DrawerCashOutEntry[] = [];
export function useDrawerCashOuts(scope: string) {
  return sanitizeDrawerCashOuts(
    useSuiteLocal<DrawerCashOutEntry[]>(
      DRAWER_CASHOUTS_STORAGE_PREFIX + scope,
      DRAWER_CASHOUTS_EVENT,
      EMPTY,
    ),
  );
}
export default function DrawerCashoutsBar({
  scopeKey,
  date,
  siteId,
  sites = [],
  readOnly = false,
}: {
  scopeKey: string;
  date: string;
  siteId: string;
  sites?: WorkspaceSite[];
  readOnly?: boolean;
}) {
  const entries = useDrawerCashOuts(scopeKey),
    raw = useSuiteLocal<unknown>(
      PRICING_HUB_STORAGE_PREFIX + scopeKey,
      PRICING_HUB_EVENT,
      null,
    ),
    workers = parsePricingHubConfig(
      raw ? JSON.stringify(raw) : null,
      sites,
      scopeKey === "demo",
    ).workers.filter((w) => w.active && w.siteId === siteId),
    summary = summarizeDrawerCashOutsForDay(entries, date, siteId);
  const [kind, setKind] = useState<DrawerCashOutKind>("achat_marche"),
    [amount, setAmount] = useState(""),
    [label, setLabel] = useState(""),
    [workerId, setWorkerId] = useState(""),
    [message, setMessage] = useState("");
  function add() {
    const n = Number(amount),
      worker = workers.find((w) => w.id === workerId);
    if (
      !siteId ||
      !Number.isFinite(n) ||
      n <= 0 ||
      n > 5e7 ||
      !label.trim() ||
      (kind === "avance_ouvrier" && !worker)
    ) {
      setMessage(
        "Montant positif, motif, site et employé (pour une avance) requis.",
      );
      return;
    }
    const entry: DrawerCashOutEntry = {
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
      date,
      siteId,
      kind,
      amountDa: n,
      label: label.trim(),
      ...(kind === "avance_ouvrier"
        ? { workerId: worker!.id, workerName: worker!.name }
        : {}),
    };
    if (
      saveDrawerCashOuts(scopeKey, [...loadDrawerCashOuts(scopeKey), entry])
    ) {
      setAmount("");
      setLabel("");
      setMessage("Sortie enregistrée localement.");
    } else setMessage("Échec du stockage : sortie non enregistrée.");
  }
  return (
    <details className="pg-card pg-card-pad">
      <summary>
        Sorties du tiroir · {dinars(summary.totalDa)} · {date}
      </summary>
      <p>
        Journal local à cet appareil et à ce site. Ces montants sont ajoutés
        automatiquement à la clôture sur cet appareil : ne pas les ressaisir
        dans les sorties manuelles ni dans les avances de pointage.
      </p>
      {!readOnly && (
        <div className="grid gap-3 sm:grid-cols-2">
          <label>
            Nature
            <select
              className="pg-input"
              value={kind}
              onChange={(e) => setKind(e.target.value as DrawerCashOutKind)}
            >
              {Object.entries(DRAWER_CASHOUT_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <label>
            Montant DA
            <input
              className="pg-input"
              type="number"
              min="0.01"
              max="50000000"
              step="0.01"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </label>
          <label>
            Motif
            <input
              className="pg-input"
              maxLength={120}
              value={label}
              onChange={(e) => setLabel(e.target.value)}
            />
          </label>
          {kind === "avance_ouvrier" && (
            <label>
              Employé du site
              <select
                className="pg-input"
                value={workerId}
                onChange={(e) => setWorkerId(e.target.value)}
              >
                <option value="">Choisir dans Calcul & Prix</option>
                {workers.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <button
            className="pg-button"
            type="button"
            disabled={!siteId}
            onClick={add}
          >
            Enregistrer la sortie
          </button>
        </div>
      )}
      <ul>
        {summary.items.map((e) => (
          <li key={e.id}>
            {DRAWER_CASHOUT_LABELS[e.kind]} · {e.label} {e.workerName ?? ""} ·{" "}
            {dinars(e.amountDa)}
          </li>
        ))}
      </ul>
      <p role="status">{message}</p>
    </details>
  );
}
