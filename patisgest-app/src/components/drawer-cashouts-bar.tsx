"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { canDeleteDrawerCashOut } from "@/lib/permissions";
import {
  DRAWER_CASHOUT_LABELS,
  DRAWER_CASHOUTS_EVENT,
  DRAWER_CASHOUTS_STORAGE_PREFIX,
  loadDrawerCashOuts,
  mergeDrawerCashOuts,
  sanitizeDrawerCashOuts,
  saveDrawerCashOuts,
  summarizeDrawerCashOutsForDay,
  type DrawerCashOutEntry,
  type DrawerCashOutKind,
} from "@/lib/dz-terrain-engine";
import {
  deleteDrawerCashOutCloudAction,
  loadDzTerrainCloudAction,
  upsertDrawerCashOutCloudAction,
} from "@/lib/actions-dz-terrain";
import {
  PRICING_HUB_EVENT,
  PRICING_HUB_STORAGE_PREFIX,
  type FlexibleWorkerEntry,
} from "@/lib/pricing-hub-engine";
import { dinars, jourLocal, type WorkspaceSite } from "@/lib/workspace-data";

function subscribeCashOuts(cb: () => void) {
  window.addEventListener("storage", cb);
  window.addEventListener(DRAWER_CASHOUTS_EVENT, cb);
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener(DRAWER_CASHOUTS_EVENT, cb);
  };
}

function subscribeWorkers(cb: () => void) {
  window.addEventListener("storage", cb);
  window.addEventListener(PRICING_HUB_EVENT, cb);
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener(PRICING_HUB_EVENT, cb);
  };
}

const EMPTY_CASHOUTS: DrawerCashOutEntry[] = [];

/** Hook réactif historique (Caisse rapide & clôture aveugle vendeur). */
export function useDrawerCashOuts(scope: string): DrawerCashOutEntry[] {
  const raw = useSyncExternalStore(
    subscribeCashOuts,
    () => {
      try {
        return window.localStorage.getItem(`${DRAWER_CASHOUTS_STORAGE_PREFIX}${scope}`) ?? "[]";
      } catch {
        return "[]";
      }
    },
    () => "[]",
  );
  return useMemo(() => {
    try {
      return sanitizeDrawerCashOuts(JSON.parse(raw));
    } catch {
      return EMPTY_CASHOUTS;
    }
  }, [raw]);
}

type Props = {
  scopeKey: string;
  mode?: "demo" | "supabase";
  date?: string;
  compact?: boolean;
  /** En mode Clôture : affiche le récapitulatif prêt à reporter dans « Sorties espèces ». */
  reconcileMode?: boolean;
  /** Boutique ciblée (Caisse rapide / clôture vendeur) : filtre et horodate les sorties par site. */
  siteId?: string;
  sites?: WorkspaceSite[];
  /** Clôture aveugle vendeur : lecture seule, aucune saisie ni suppression. */
  readOnly?: boolean;
  /**
   * Rôle de la session. Seul le propriétaire peut retirer une sortie déjà
   * saisie (une sortie masque un manquant de tiroir). Le vendeur garde la
   * création, jamais la suppression — cohérent avec la RLS migration 66.
   */
  role?: "proprietaire" | "labo" | "vendeur";
};

export default function DrawerCashOutsBar({
  scopeKey,
  mode,
  date,
  compact = false,
  reconcileMode = false,
  siteId,
  sites = [],
  readOnly = false,
  role,
}: Props) {
  // Sans rôle fourni (mode démo, écrans historiques), l'ancien comportement
  // « Retirer dès que ce n'est pas readOnly » est conservé pour ne rien casser.
  // Sinon la règle vient de `permissions.ts`, pas d'une comparaison locale :
  // une règle de sécurité ne doit exister qu'à un seul endroit.
  const peutRetirer = !readOnly && (role === undefined || canDeleteDrawerCashOut(role));
  const effectiveMode = mode ?? (scopeKey === "demo" ? "demo" : "supabase");
  const activeDate = date || jourLocal();

  useEffect(() => {
    if (effectiveMode !== "supabase") return;
    let active = true;
    void loadDzTerrainCloudAction().then((snap) => {
      if (!active || !snap.ok) return;
      const local = loadDrawerCashOuts(scopeKey);
      saveDrawerCashOuts(scopeKey, mergeDrawerCashOuts(snap.drawerCashOuts, local));
    });
    return () => {
      active = false;
    };
  }, [effectiveMode, scopeKey]);

  const rawEntries = useSyncExternalStore(
    subscribeCashOuts,
    () => {
      try {
        return window.localStorage.getItem(`${DRAWER_CASHOUTS_STORAGE_PREFIX}${scopeKey}`) ?? "[]";
      } catch {
        return "[]";
      }
    },
    () => "[]",
  );

  const rawHub = useSyncExternalStore(
    subscribeWorkers,
    () => {
      try {
        return window.localStorage.getItem(`${PRICING_HUB_STORAGE_PREFIX}${scopeKey}`) ?? "";
      } catch {
        return "";
      }
    },
    () => "",
  );

  const entries = useMemo<DrawerCashOutEntry[]>(() => {
    try {
      return sanitizeDrawerCashOuts(JSON.parse(rawEntries));
    } catch {
      return [];
    }
  }, [rawEntries]);

  const workers = useMemo<Pick<FlexibleWorkerEntry, "id" | "name" | "roleLabel" | "siteId">[]>(() => {
    if (!rawHub) return [];
    try {
      const parsed = JSON.parse(rawHub) as { workers?: FlexibleWorkerEntry[] };
      if (!Array.isArray(parsed.workers)) return [];
      return parsed.workers
        .filter((w) => w && w.active !== false && typeof w.name === "string" && w.name.trim())
        .filter((w) => !siteId || !w.siteId || w.siteId === siteId)
        .map((w) => ({ id: w.id, name: w.name, roleLabel: w.roleLabel, siteId: w.siteId }));
    } catch {
      return [];
    }
  }, [rawHub, siteId]);

  const daySummary = useMemo(
    () => summarizeDrawerCashOutsForDay(entries, activeDate, siteId),
    [entries, activeDate, siteId],
  );

  const [openKind, setOpenKind] = useState<DrawerCashOutKind | null>(null);
  const [amountVal, setAmountVal] = useState("");
  const [labelVal, setLabelVal] = useState("");
  const [selectedWorkerId, setSelectedWorkerId] = useState("");
  const [customWorkerName, setCustomWorkerName] = useState("");
  const [feedback, setFeedback] = useState<string | null>(null);
  const [ownerPin, setOwnerPin] = useState("");

  function openForm(kind: DrawerCashOutKind) {
    setFeedback(null);
    if (openKind === kind) {
      setOpenKind(null);
      return;
    }
    setOpenKind(kind);
    setAmountVal("");
    setLabelVal(
      kind === "achat_marche"
        ? "Œufs / fruits marché"
        : kind === "retrait_patron"
          ? "Retrait patron caisse"
          : "Avance sur salaire",
    );
    if (kind === "avance_ouvrier" && workers.length > 0 && !selectedWorkerId) {
      setSelectedWorkerId(workers[0].id);
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!openKind) return;
    const amt = Math.round(Number(amountVal));
    if (!Number.isFinite(amt) || amt <= 0) {
      setFeedback("Indiquez un montant valide en DA.");
      return;
    }

    let workerId: string | undefined;
    let workerName: string | undefined;
    if (openKind === "avance_ouvrier") {
      const found = workers.find((w) => w.id === selectedWorkerId);
      if (found) {
        workerId = found.id;
        workerName = found.name;
      } else if (customWorkerName.trim()) {
        workerName = customWorkerName.trim().slice(0, 80);
      } else {
        setFeedback("Choisissez ou saisissez le nom de l’employé.");
        return;
      }
    }

    const created: DrawerCashOutEntry = {
      id: typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `dc-${Date.now()}`,
      date: activeDate,
      createdAt: new Date().toISOString(),
      kind: openKind,
      amountDa: amt,
      label:
        labelVal.trim().slice(0, 120) ||
        (workerName ? `Avance ${workerName}` : DRAWER_CASHOUT_LABELS[openKind]),
      workerId,
      workerName,
      siteId: siteId || undefined,
    };

    if (effectiveMode === "supabase" && !navigator.onLine) { setFeedback("Connexion requise pour une sortie tiroir. Aucune sortie enregistrée."); return; }
    if (effectiveMode === "supabase") {
      const res = await upsertDrawerCashOutCloudAction(created, ownerPin.trim() || undefined);
      if (!res.ok) { setFeedback(res.erreur ?? "Sortie refusée. Rien n’a été enregistré."); return; }
    }
    if (effectiveMode === "demo") saveDrawerCashOuts(scopeKey, [created, ...entries]);
    else {
      try { saveDrawerCashOuts(scopeKey, [created, ...entries]); } catch { setFeedback("Sortie confirmée côté serveur, cache local indisponible."); }
    }
    setOwnerPin("");
    setOpenKind(null);
    setAmountVal("");
    setLabelVal("");
    setCustomWorkerName("");
    setFeedback(
      openKind === "avance_ouvrier"
        ? `Avance de ${dinars(amt, false)} enregistrée pour ${workerName} (déduite automatiquement dans Calcul & Prix → Équipe).`
        : `${DRAWER_CASHOUT_LABELS[openKind]} de ${dinars(amt, false)} noté pour la clôture du soir.`,
    );
  }

  async function handleDelete(id: string) {
    if (effectiveMode === "supabase") {
      const res = await deleteDrawerCashOutCloudAction(id);
      if (!res.ok) { setFeedback(res.erreur ?? "Retrait refusé."); return; }
    }
    saveDrawerCashOuts(scopeKey, entries.filter((e) => e.id !== id));
  }

  const siteLabel = siteId ? (sites.find((s) => s.id === siteId)?.label ?? siteId) : null;

  return (
    <section
      className={compact ? "rounded-xl border p-3.5 space-y-3" : "pg-card pg-card-pad pg-stack"}
      style={compact ? { background: "var(--pg-subtle)" } : undefined}
      aria-label="Sorties tiroir rapides"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs pg-muted">
            Tiroir du {activeDate}{siteLabel ? ` · ${siteLabel}` : ""} · Lié à la clôture du soir et aux avances de salaire
          </p>
          <h3 className="text-base font-bold">
            {reconcileMode
              ? "Sorties tiroir notées aujourd’hui (justificatifs d’écart)"
              : "Sorties tiroir rapides (2 clics)"}
          </h3>
        </div>
        <div className="text-end tabular-nums">
          <span className="text-xs pg-muted block">Total sorties du jour</span>
          <strong className="text-lg">
            {dinars(daySummary.totalDa, false)}
          </strong>
        </div>
      </div>

      {/* Les 3 boutons terrain algérien */}
      {!readOnly && (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => openForm("achat_marche")}
            className={openKind === "achat_marche" ? "pg-button text-xs whitespace-nowrap" : "pg-button pg-button-secondary text-xs whitespace-nowrap"}
          >
            + Achat marché express
          </button>
          <button
            type="button"
            onClick={() => openForm("avance_ouvrier")}
            className={openKind === "avance_ouvrier" ? "pg-button text-xs whitespace-nowrap" : "pg-button pg-button-secondary text-xs whitespace-nowrap"}
          >
            + Avance ouvrier (liée paie)
          </button>
          {role !== "vendeur" && <button
            type="button"
            onClick={() => openForm("retrait_patron")}
            className={openKind === "retrait_patron" ? "pg-button text-xs whitespace-nowrap" : "pg-button pg-button-secondary text-xs whitespace-nowrap"}
          >
            + Retrait patron
          </button>}
        </div>
      )}

      {!readOnly && openKind && (
        <form
          onSubmit={handleSave}
          className="grid gap-3 rounded-xl border p-3.5 sm:grid-cols-3 items-end"
          style={{ background: "var(--pg-surface)" }}
        >
          <label className="pg-field">
            Montant pris du tiroir (DA)
            <input
              type="number"
              min={50}
              max={5000000}
              step={50}
              required
              autoFocus
              className="pg-input tabular-nums"
              placeholder="Ex : 2000"
              value={amountVal}
              onChange={(e) => setAmountVal(e.target.value)}
            />
          </label>

          {openKind === "avance_ouvrier" ? (
            workers.length > 0 ? (
              <label className="pg-field">
                Employé (liste Calcul &amp; Prix)
                <select
                  className="pg-input"
                  value={selectedWorkerId}
                  onChange={(e) => setSelectedWorkerId(e.target.value)}
                >
                  {workers.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name} · {w.roleLabel}
                    </option>
                  ))}
                  <option value="__other__">Autre employé…</option>
                </select>
              </label>
            ) : (
              <label className="pg-field">
                Nom de l’employé
                <input
                  type="text"
                  required
                  className="pg-input"
                  placeholder="Ex : Karim (Aide labo)"
                  value={customWorkerName}
                  onChange={(e) => setCustomWorkerName(e.target.value)}
                />
              </label>
            )
          ) : (
            <label className="pg-field">
              Motif court
              <input
                type="text"
                maxLength={120}
                className="pg-input"
                value={labelVal}
                onChange={(e) => setLabelVal(e.target.value)}
              />
            </label>
          )}

          {openKind === "avance_ouvrier" && selectedWorkerId === "__other__" && (
            <label className="pg-field sm:col-span-2">
              Prénom / nom de l’employé
              <input
                type="text"
                required
                className="pg-input"
                placeholder="Ex : Yacine"
                value={customWorkerName}
                onChange={(e) => setCustomWorkerName(e.target.value)}
              />
            </label>
          )}

          {role === "vendeur" && <label className="pg-field sm:col-span-2">PIN patron (si plafond dépassé)<input type="password" className="pg-input" value={ownerPin} onChange={e => setOwnerPin(e.target.value)} autoComplete="off" maxLength={32} /></label>}
          <div className="flex gap-2">
            <button type="submit" className="pg-button text-xs whitespace-nowrap">
              Enregistrer ({DRAWER_CASHOUT_LABELS[openKind]})
            </button>
            <button
              type="button"
              onClick={() => setOpenKind(null)}
              className="pg-button pg-button-secondary text-xs"
            >
              Annuler
            </button>
          </div>
        </form>
      )}

      {feedback && (
        <p role="status" className="text-xs font-semibold" style={{ color: "var(--pg-ok)" }}>
          {feedback}
        </p>
      )}

      {daySummary.items.length > 0 && (
        <div className="space-y-1.5 border-t pt-2.5">
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs pg-muted tabular-nums">
            <span>Marché : <strong>{dinars(daySummary.achatMarcheDa, false)}</strong></span>
            <span>·</span>
            <span>Avances équipe : <strong>{dinars(daySummary.avanceOuvrierDa, false)}</strong></span>
            <span>·</span>
            <span>Retraits patron : <strong>{dinars(daySummary.retraitPatronDa, false)}</strong></span>
          </div>
          <ul className="divide-y text-sm">
            {daySummary.items.map((item) => (
              <li key={item.id} className="flex items-center justify-between gap-2 py-1.5">
                <div className="min-w-0">
                  <span className="font-semibold">{DRAWER_CASHOUT_LABELS[item.kind]}</span>
                  <span className="text-xs pg-muted">
                    {" · "}
                    {item.workerName ? `${item.workerName} — ` : ""}
                    {item.label}
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0 tabular-nums">
                  <strong>−{dinars(item.amountDa, false)}</strong>
                  {peutRetirer && (
                    <button
                      type="button"
                      onClick={() => handleDelete(item.id)}
                      className="text-xs pg-muted hover:underline"
                      aria-label={`Supprimer ${item.label}`}
                    >
                      Retirer
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
