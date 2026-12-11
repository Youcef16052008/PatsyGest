"use client";

import { useState, type ReactNode } from "react";
import {
  CHARGE_CATEGORY_LABELS,
  FREQUENCY_LABELS,
  computeChargeCostForHorizon,
  computeChargeMonthlyDa,
  type ChargeCategory,
  type ChargeFrequency,
  type MultiPeriodChargeEntry,
  type PricingHubConfig,
  type PricingHubSummary,
} from "@/lib/pricing-hub-engine";
import { jourLocal, type WorkspaceSite } from "@/lib/workspace-data";
import type { ExpenseBillCategory, ExpenseBillEntry } from "@/lib/patisgest-store";
import { CHARGE_CATEGORIES, FREQUENCIES, formatDa, makeId } from "./pricing-helpers";

type Props = {
  mode: "supabase" | "demo";
  sites: WorkspaceSite[];
  config: PricingHubConfig;
  updateConfig: (updater: (prev: PricingHubConfig) => PricingHubConfig) => void;
  horizonLabel: string;
  summary: PricingHubSummary;
  defaultSiteId: string;
  siteLabel: (siteId: string) => string;
  chargesScannerSlot?: ReactNode;
  chargesHistorySlot?: ReactNode;
  demoExpenses: ExpenseBillEntry[];
  onDemoAddExpense?: (entry: Omit<ExpenseBillEntry, "id">) => void;
  onDemoDeleteExpense?: (id: string) => void;
};

export function PricingChargesTab({
  mode,
  sites,
  config,
  updateConfig,
  horizonLabel,
  summary,
  defaultSiteId,
  siteLabel,
  chargesScannerSlot,
  chargesHistorySlot,
  demoExpenses,
  onDemoAddExpense,
  onDemoDeleteExpense,
}: Props) {
  // Formulaire d'ajout de charge récurrente
  const [newChargeLabel, setNewChargeLabel] = useState("");
  const [newChargeCat, setNewChargeCat] = useState<ChargeCategory>("electricite");
  const [newChargeFreq, setNewChargeFreq] = useState<ChargeFrequency>("quarterly");
  const [newChargeAmount, setNewChargeAmount] = useState("");
  const [newChargeSite, setNewChargeSite] = useState(defaultSiteId);

  // Formulaire facture démo
  const [demoBillCategory, setDemoBillCategory] = useState<ExpenseBillCategory>("electricite");
  const [demoBillProvider, setDemoBillProvider] = useState("Sonelgaz");
  const [demoBillPeriod, setDemoBillPeriod] = useState("Trimestre en cours");
  const [demoBillAmount, setDemoBillAmount] = useState("");

  const handleAddCharge = (e: React.FormEvent) => {
    e.preventDefault();
    const amount = Number(newChargeAmount);
    if (!newChargeLabel.trim() || !Number.isFinite(amount) || amount < 0) return;
    const item: MultiPeriodChargeEntry = {
      id: makeId("chg"),
      label: newChargeLabel.trim().slice(0, 100),
      category: newChargeCat,
      siteId: newChargeSite || defaultSiteId,
      amountDa: Math.round(amount),
      frequency: newChargeFreq,
      active: true,
    };
    updateConfig((prev) => ({ ...prev, charges: [...prev.charges, item] }));
    setNewChargeLabel("");
    setNewChargeAmount("");
  };

  const handleUpdateCharge = (id: string, patch: Partial<MultiPeriodChargeEntry>) => {
    updateConfig((prev) => ({
      ...prev,
      charges: prev.charges.map((c) => (c.id === id ? { ...c, ...patch } : c)),
    }));
  };

  const handleDeleteCharge = (id: string) => {
    updateConfig((prev) => ({
      ...prev,
      charges: prev.charges.filter((c) => c.id !== id),
    }));
  };

  const handleAddDemoBill = (e: React.FormEvent) => {
    e.preventDefault();
    const amount = Number(demoBillAmount);
    if (!onDemoAddExpense || !Number.isFinite(amount) || amount <= 0) return;
    onDemoAddExpense({
      date: jourLocal(),
      category: demoBillCategory,
      label: demoBillProvider.trim() || "Fournisseur",
      provider: demoBillProvider.trim() || "Fournisseur",
      period: demoBillPeriod.trim() || "Période en cours",
      amountDa: Math.round(amount),
      source: "saisie",
      recordedAt: new Date().toISOString(),
    });
    setDemoBillAmount("");
  };

  return (
    <div className="space-y-5">
      <section className="space-y-4 rounded-xl border border-[var(--pg-border)] bg-[var(--pg-bg-card)] p-4 sm:p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h3 className="text-base font-semibold text-[var(--pg-text)]">
              Charges récurrentes (Sonelgaz, loyer, eau, emballages, taxes…)
            </h3>
            <p className="text-xs text-[var(--pg-text-muted)]">
              Choisissez la fréquence réelle de chaque facture (mensuelle, trimestrielle Sonelgaz,
              annuelle IFU) : le calcul s’ajuste automatiquement sur {horizonLabel}.
            </p>
          </div>
          <p className="text-sm font-bold tabular-nums text-[var(--pg-text)]">
            Total {horizonLabel} : {formatDa(summary.totalChargesPeriodDa)}
          </p>
        </div>

        {/* Formulaire d'ajout rapide */}
        <form
          onSubmit={handleAddCharge}
          className="grid grid-cols-1 gap-2.5 rounded-xl border border-[var(--pg-border)] bg-[var(--pg-bg-soft)] p-3.5 sm:grid-cols-2 lg:grid-cols-6"
        >
          <label className="lg:col-span-2">
            <span className="mb-1 block text-[11px] font-medium text-[var(--pg-text-muted)]">
              Libellé de la charge
            </span>
            <input
              type="text"
              required
              value={newChargeLabel}
              onChange={(e) => setNewChargeLabel(e.target.value)}
              placeholder="Ex: Sonelgaz Électricité Labo"
              className="min-h-[42px] w-full rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg-card)] px-3 text-sm text-[var(--pg-text)] focus:border-[var(--pg-accent)] focus:outline-none"
            />
          </label>

          <label>
            <span className="mb-1 block text-[11px] font-medium text-[var(--pg-text-muted)]">
              Catégorie
            </span>
            <select
              value={newChargeCat}
              onChange={(e) => setNewChargeCat(e.target.value as ChargeCategory)}
              className="min-h-[42px] w-full rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg-card)] px-2.5 text-sm text-[var(--pg-text)] focus:border-[var(--pg-accent)] focus:outline-none"
            >
              {CHARGE_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {CHARGE_CATEGORY_LABELS[cat]}
                </option>
              ))}
            </select>
          </label>

          <label>
            <span className="mb-1 block text-[11px] font-medium text-[var(--pg-text-muted)]">
              Fréquence facture
            </span>
            <select
              value={newChargeFreq}
              onChange={(e) => setNewChargeFreq(e.target.value as ChargeFrequency)}
              className="min-h-[42px] w-full rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg-card)] px-2.5 text-sm text-[var(--pg-text)] focus:border-[var(--pg-accent)] focus:outline-none"
            >
              {FREQUENCIES.map((f) => (
                <option key={f} value={f}>
                  {FREQUENCY_LABELS[f]}
                </option>
              ))}
            </select>
          </label>

          <label>
            <span className="mb-1 block text-[11px] font-medium text-[var(--pg-text-muted)]">
              Montant (DA)
            </span>
            <input
              type="number"
              required
              min="0"
              step="100"
              value={newChargeAmount}
              onChange={(e) => setNewChargeAmount(e.target.value)}
              placeholder="Ex: 42000"
              className="min-h-[42px] w-full rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg-card)] px-3 text-right text-sm font-semibold tabular-nums text-[var(--pg-text)] focus:border-[var(--pg-accent)] focus:outline-none"
            />
          </label>

          <div className="flex flex-col justify-end">
            <button
              type="submit"
              className="min-h-[42px] w-full rounded-lg bg-[var(--pg-accent)] px-3 text-xs font-semibold text-white hover:opacity-95"
            >
              + Ajouter la charge
            </button>
          </div>

          {sites.length > 1 && (
            <label className="sm:col-span-2 lg:col-span-2">
              <span className="mb-1 block text-[11px] font-medium text-[var(--pg-text-muted)]">
                Site concerné
              </span>
              <select
                value={newChargeSite}
                onChange={(e) => setNewChargeSite(e.target.value)}
                className="min-h-[40px] w-full rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg-card)] px-2.5 text-xs text-[var(--pg-text)]"
              >
                {sites.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
          )}
        </form>

        {/* Liste des charges */}
        {config.charges.length === 0 ? (
          <div className="rounded-lg border border-dashed border-[var(--pg-border)] p-6 text-center text-sm text-[var(--pg-text-muted)]">
            Aucune charge saisie. Ajoutez votre loyer, vos factures Sonelgaz (gaz / électricité) et
            vos charges ci-dessus, ou cliquez sur « Charger modèle pâtisserie DZ ».
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] border-collapse text-sm">
              <thead>
                <tr className="border-b border-[var(--pg-border)] text-left text-[11px] uppercase tracking-wide text-[var(--pg-text-muted)]">
                  <th className="py-2 pr-3 font-medium">Poste &amp; site</th>
                  <th className="px-2 py-2 font-medium">Fréquence</th>
                  <th className="px-2 py-2 text-right font-medium">Montant saisi</th>
                  <th className="px-2 py-2 text-right font-medium">Éq. / mois</th>
                  <th className="px-2 py-2 text-right font-medium">Coût ({horizonLabel})</th>
                  <th className="py-2 pl-2 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--pg-border)]">
                {config.charges.map((line) => {
                  const eqMonth = computeChargeMonthlyDa(line);
                  const horizonCost = computeChargeCostForHorizon(line, config.horizon);
                  return (
                    <tr key={line.id} className={line.active ? "" : "opacity-50"}>
                      <td className="py-2.5 pr-3">
                        <p className="font-medium text-[var(--pg-text)]">{line.label}</p>
                        <p className="text-[11px] text-[var(--pg-text-muted)]">
                          {CHARGE_CATEGORY_LABELS[line.category]} · {siteLabel(line.siteId)}
                        </p>
                      </td>
                      <td className="px-2 py-2.5">
                        <select
                          aria-label={`Fréquence ${line.label}`}
                          value={line.frequency}
                          onChange={(e) =>
                            handleUpdateCharge(line.id, {
                              frequency: e.target.value as ChargeFrequency,
                            })
                          }
                          className="min-h-[36px] rounded-md border border-[var(--pg-border)] bg-[var(--pg-bg-soft)] px-2 text-xs text-[var(--pg-text)]"
                        >
                          {FREQUENCIES.map((f) => (
                            <option key={f} value={f}>
                              {FREQUENCY_LABELS[f]}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-2 py-2.5 text-right">
                        <input
                          type="number"
                          min="0"
                          step="100"
                          aria-label={`Montant ${line.label}`}
                          value={line.amountDa}
                          onChange={(e) =>
                            handleUpdateCharge(line.id, {
                              amountDa: Math.max(0, Number(e.target.value) || 0),
                            })
                          }
                          className="min-h-[36px] w-28 rounded-md border border-[var(--pg-border)] bg-[var(--pg-bg-card)] px-2 text-right text-xs font-semibold tabular-nums text-[var(--pg-text)]"
                        />
                      </td>
                      <td className="px-2 py-2.5 text-right text-xs tabular-nums text-[var(--pg-text-muted)]">
                        {formatDa(eqMonth)}
                      </td>
                      <td className="px-2 py-2.5 text-right text-xs font-semibold tabular-nums text-[var(--pg-text)]">
                        {formatDa(horizonCost)}
                      </td>
                      <td className="py-2.5 pl-2 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleUpdateCharge(line.id, { active: !line.active })}
                            className="rounded-md border border-[var(--pg-border)] px-2 py-1 text-[11px] font-medium text-[var(--pg-text-muted)] hover:text-[var(--pg-text)]"
                          >
                            {line.active ? "Actif" : "En pause"}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteCharge(line.id)}
                            className="rounded-md border border-rose-200 px-2 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-50 dark:border-rose-900/50 dark:text-rose-300 dark:hover:bg-rose-950/30"
                          >
                            Suppr.
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Scanner OCR & archive des factures réelles (Sonelgaz, SEAAL/ADE, loyer) déplacés depuis Stocks */}
      {mode === "supabase" ? (
        <section className="space-y-4 rounded-xl border border-[var(--pg-border)] bg-[var(--pg-bg-card)] p-4 sm:p-5">
          <div>
            <h3 className="text-base font-semibold text-[var(--pg-text)]">
              Factures enregistrées &amp; lecture OCR locale (Gaz, Électricité, Eau, Loyer)
            </h3>
            <p className="text-xs text-[var(--pg-text-muted)]">
              Scannez ou saisissez vos factures Sonelgaz / SEAAL ici : elles ne sont plus dispersées
              dans Stocks.
            </p>
          </div>
          {chargesScannerSlot}
          {chargesHistorySlot}
        </section>
      ) : (
        <section className="space-y-4 rounded-xl border border-[var(--pg-border)] bg-[var(--pg-bg-card)] p-4 sm:p-5">
          <div>
            <h3 className="text-base font-semibold text-[var(--pg-text)]">
              Journal des factures payées (Sonelgaz, eau, loyer)
            </h3>
            <p className="text-xs text-[var(--pg-text-muted)]">
              Archivez vos quittances payées directement dans Calcul &amp; Prix.
            </p>
          </div>
          {onDemoAddExpense && (
            <form
              onSubmit={handleAddDemoBill}
              className="grid grid-cols-1 gap-2.5 rounded-xl border border-[var(--pg-border)] bg-[var(--pg-bg-soft)] p-3.5 sm:grid-cols-5"
            >
              <select
                value={demoBillCategory}
                onChange={(e) => setDemoBillCategory(e.target.value as ExpenseBillCategory)}
                className="min-h-[42px] rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg-card)] px-2.5 text-sm text-[var(--pg-text)]"
              >
                <option value="electricite">Électricité</option>
                <option value="gaz">Gaz</option>
                <option value="eau">Eau</option>
                <option value="loyer">Loyer</option>
                <option value="autre">Autre facture</option>
              </select>
              <input
                type="text"
                value={demoBillProvider}
                onChange={(e) => setDemoBillProvider(e.target.value)}
                placeholder="Fournisseur (Sonelgaz...)"
                className="min-h-[42px] rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg-card)] px-3 text-sm text-[var(--pg-text)]"
              />
              <input
                type="text"
                value={demoBillPeriod}
                onChange={(e) => setDemoBillPeriod(e.target.value)}
                placeholder="Période (T1 2026...)"
                className="min-h-[42px] rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg-card)] px-3 text-sm text-[var(--pg-text)]"
              />
              <input
                type="number"
                min="1"
                step="100"
                required
                value={demoBillAmount}
                onChange={(e) => setDemoBillAmount(e.target.value)}
                placeholder="Montant DA"
                className="min-h-[42px] rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg-card)] px-3 text-right text-sm font-semibold tabular-nums text-[var(--pg-text)]"
              />
              <button
                type="submit"
                className="min-h-[42px] rounded-lg bg-[var(--pg-accent)] px-3 text-xs font-semibold text-white"
              >
                Enregistrer la facture
              </button>
            </form>
          )}
          {demoExpenses.length > 0 && (
            <div className="divide-y divide-[var(--pg-border)] rounded-lg border border-[var(--pg-border)]">
              {demoExpenses.map((bill) => (
                <div
                  key={bill.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-sm"
                >
                  <div>
                    <p className="font-medium text-[var(--pg-text)]">
                      {bill.provider} · {bill.period}
                    </p>
                    <p className="text-xs text-[var(--pg-text-muted)]">
                      {bill.date} · {bill.category}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="font-semibold tabular-nums text-[var(--pg-text)]">
                      {formatDa(bill.amountDa)}
                    </span>
                    {onDemoDeleteExpense && (
                      <button
                        type="button"
                        onClick={() => onDemoDeleteExpense(bill.id)}
                        className="text-xs font-medium text-rose-700 hover:underline dark:text-rose-300"
                      >
                        Suppr.
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
