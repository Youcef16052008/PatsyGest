"use client";

import { useState } from "react";
import {
  PAY_MODE_LABELS,
  computeWorkerCostForHorizon,
  computeWorkerMonthlyDa,
  type FlexibleWorkerEntry,
  type PricingHubConfig,
  type PricingHubSummary,
  type SeasonalPeriod,
  type WorkerPayMode,
} from "@/lib/pricing-hub-engine";
import {
  buildWhatsAppPayrollSlipMessage,
  computeMonthlyAttendanceSummary,
  normalizeWorkerKey,
} from "@/lib/dz-terrain-engine";
import type { WorkspaceSite } from "@/lib/workspace-data";
import { whatsappUrl } from "@/lib/whatsapp";
import { PAY_MODES, ROLE_PRESETS, formatDa, makeId } from "./pricing-helpers";

type MonthlyAdvances = {
  byWorkerId: Record<string, number>;
  byWorkerName: Record<string, number>;
  totalAdvancesDa: number;
};

type Props = {
  sites: WorkspaceSite[];
  config: PricingHubConfig;
  updateConfig: (updater: (prev: PricingHubConfig) => PricingHubConfig) => void;
  horizonLabel: string;
  summary: PricingHubSummary;
  workerCountByMode: { daily: number; monthly: number; seasonal: number };
  defaultSiteId: string;
  siteLabel: (siteId: string) => string;
  monthPrefix: string;
  monthlyAdvances: MonthlyAdvances;
  monthlyAttendance: ReturnType<typeof computeMonthlyAttendanceSummary>;
};

export function PricingEquipeTab({
  sites,
  config,
  updateConfig,
  horizonLabel,
  summary,
  workerCountByMode,
  defaultSiteId,
  siteLabel,
  monthPrefix,
  monthlyAdvances,
  monthlyAttendance,
}: Props) {
  // Formulaire d'ajout d'employé flexible
  const [newWorkerName, setNewWorkerName] = useState("");
  const [newWorkerRole, setNewWorkerRole] = useState("Pâtissier / Tourier");
  const [newWorkerSite, setNewWorkerSite] = useState(defaultSiteId);
  const [newWorkerMode, setNewWorkerMode] = useState<WorkerPayMode>("daily");
  const [newWorkerDailyRate, setNewWorkerDailyRate] = useState("2500");
  const [newWorkerDaysMonth, setNewWorkerDaysMonth] = useState("26");
  const [newWorkerMonthlySalary, setNewWorkerMonthlySalary] = useState("55000");
  const [newWorkerSeasonalAmount, setNewWorkerSeasonalAmount] = useState("70000");
  const [newWorkerSeasonalPeriod, setNewWorkerSeasonalPeriod] = useState<SeasonalPeriod>("quarter");
  const [newWorkerCnasPct, setNewWorkerCnasPct] = useState("0");

  const handleAddWorker = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newWorkerName.trim()) return;
    const worker: FlexibleWorkerEntry = {
      id: makeId("wrk"),
      name: newWorkerName.trim().slice(0, 80),
      roleLabel: newWorkerRole.trim().slice(0, 60) || "Équipe",
      siteId: newWorkerSite || defaultSiteId,
      payMode: newWorkerMode,
      dailyRateDa: Math.max(0, Number(newWorkerDailyRate) || 0),
      daysPerMonth: Math.max(1, Math.min(31, Number(newWorkerDaysMonth) || 26)),
      monthlySalaryDa: Math.max(0, Number(newWorkerMonthlySalary) || 0),
      seasonalAmountDa: Math.max(0, Number(newWorkerSeasonalAmount) || 0),
      seasonalPeriod: newWorkerSeasonalPeriod,
      socialChargesPct: Math.max(0, Math.min(100, Number(newWorkerCnasPct) || 0)),
      active: true,
    };
    updateConfig((prev) => ({ ...prev, workers: [...prev.workers, worker] }));
    setNewWorkerName("");
  };

  const handleUpdateWorker = (id: string, patch: Partial<FlexibleWorkerEntry>) => {
    updateConfig((prev) => ({
      ...prev,
      workers: prev.workers.map((w) => (w.id === id ? { ...w, ...patch } : w)),
    }));
  };

  const handleDeleteWorker = (id: string) => {
    updateConfig((prev) => ({
      ...prev,
      workers: prev.workers.filter((w) => w.id !== id),
    }));
  };

  return (
    <div className="space-y-5">
      <section className="space-y-4 rounded-xl border border-[var(--pg-border)] bg-[var(--pg-bg-card)] p-4 sm:p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h3 className="text-base font-semibold text-[var(--pg-text)]">
              Équipe &amp; rémunérations à la carte (vous choisissez par personne)
            </h3>
            <p className="text-xs text-[var(--pg-text-muted)]">
              Payez certains employés à la journée, d’autres au mois fixe, et vos renforts Ramadan /
              Aïd / mariages au trimestre ou à l’année.
            </p>
          </div>
          <p className="text-sm font-bold tabular-nums text-[var(--pg-text)]">
            Total équipe ({horizonLabel}) : {formatDa(summary.totalPayrollPeriodDa)}
          </p>
        </div>

        {/* Sous-totaux par mode de rémunération */}
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          <div className="rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg-soft)] px-3.5 py-2.5">
            <p className="text-[11px] text-[var(--pg-text-muted)]">
              Journaliers ({workerCountByMode.daily})
            </p>
            <p className="text-base font-semibold tabular-nums text-[var(--pg-text)]">
              {formatDa(summary.payrollByMode.daily)}
            </p>
          </div>
          <div className="rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg-soft)] px-3.5 py-2.5">
            <p className="text-[11px] text-[var(--pg-text-muted)]">
              Salariés au mois ({workerCountByMode.monthly})
            </p>
            <p className="text-base font-semibold tabular-nums text-[var(--pg-text)]">
              {formatDa(summary.payrollByMode.monthly)}
            </p>
          </div>
          <div className="rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg-soft)] px-3.5 py-2.5">
            <p className="text-[11px] text-[var(--pg-text-muted)]">
              Saisonniers / Extras ({workerCountByMode.seasonal})
            </p>
            <p className="text-base font-semibold tabular-nums text-[var(--pg-text)]">
              {formatDa(summary.payrollByMode.seasonal)}
            </p>
          </div>
        </div>

        {/* Formulaire d'ajout d'employé */}
        <form
          onSubmit={handleAddWorker}
          className="space-y-3 rounded-xl border border-[var(--pg-border)] bg-[var(--pg-bg-soft)] p-4"
        >
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            <label>
              <span className="mb-1 block text-[11px] font-medium text-[var(--pg-text-muted)]">
                Prénom / Poste
              </span>
              <input
                type="text"
                required
                value={newWorkerName}
                onChange={(e) => setNewWorkerName(e.target.value)}
                placeholder="Ex: Karim (Chef)"
                className="min-h-[42px] w-full rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg-card)] px-3 text-sm text-[var(--pg-text)] focus:border-[var(--pg-accent)] focus:outline-none"
              />
            </label>

            <label>
              <span className="mb-1 block text-[11px] font-medium text-[var(--pg-text-muted)]">
                Rôle
              </span>
              <input
                type="text"
                list="pricing-worker-roles"
                value={newWorkerRole}
                onChange={(e) => setNewWorkerRole(e.target.value)}
                className="min-h-[42px] w-full rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg-card)] px-3 text-sm text-[var(--pg-text)] focus:border-[var(--pg-accent)] focus:outline-none"
              />
              <datalist id="pricing-worker-roles">
                {ROLE_PRESETS.map((r) => (
                  <option key={r} value={r} />
                ))}
              </datalist>
            </label>

            <label>
              <span className="mb-1 block text-[11px] font-medium text-[var(--pg-text-muted)]">
                Mode de paiement choisi
              </span>
              <select
                value={newWorkerMode}
                onChange={(e) => setNewWorkerMode(e.target.value as WorkerPayMode)}
                className="min-h-[42px] w-full rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg-card)] px-2.5 text-sm font-medium text-[var(--pg-text)] focus:border-[var(--pg-accent)] focus:outline-none"
              >
                {PAY_MODES.map((m) => (
                  <option key={m} value={m}>
                    {PAY_MODE_LABELS[m]}
                  </option>
                ))}
              </select>
            </label>

            <label>
              <span className="mb-1 block text-[11px] font-medium text-[var(--pg-text-muted)]">
                Site
              </span>
              <select
                value={newWorkerSite}
                onChange={(e) => setNewWorkerSite(e.target.value)}
                className="min-h-[42px] w-full rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg-card)] px-2.5 text-sm text-[var(--pg-text)]"
              >
                {sites.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {/* Champs dynamiques selon le mode choisi par le propriétaire */}
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-4">
            {newWorkerMode === "daily" && (
              <>
                <label>
                  <span className="mb-1 block text-[11px] font-medium text-[var(--pg-text-muted)]">
                    Tarif / jour (DA)
                  </span>
                  <input
                    type="number"
                    min="0"
                    step="100"
                    value={newWorkerDailyRate}
                    onChange={(e) => setNewWorkerDailyRate(e.target.value)}
                    className="min-h-[42px] w-full rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg-card)] px-3 text-right text-sm font-semibold tabular-nums text-[var(--pg-text)]"
                  />
                </label>
                <label>
                  <span className="mb-1 block text-[11px] font-medium text-[var(--pg-text-muted)]">
                    Jours travaillés / mois
                  </span>
                  <input
                    type="number"
                    min="1"
                    max="31"
                    value={newWorkerDaysMonth}
                    onChange={(e) => setNewWorkerDaysMonth(e.target.value)}
                    className="min-h-[42px] w-full rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg-card)] px-3 text-right text-sm font-semibold tabular-nums text-[var(--pg-text)]"
                  />
                </label>
              </>
            )}

            {newWorkerMode === "monthly" && (
              <label className="sm:col-span-2">
                <span className="mb-1 block text-[11px] font-medium text-[var(--pg-text-muted)]">
                  Salaire mensuel fixe (DA / mois)
                </span>
                <input
                  type="number"
                  min="0"
                  step="1000"
                  value={newWorkerMonthlySalary}
                  onChange={(e) => setNewWorkerMonthlySalary(e.target.value)}
                  className="min-h-[42px] w-full rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg-card)] px-3 text-right text-sm font-semibold tabular-nums text-[var(--pg-text)]"
                />
              </label>
            )}

            {newWorkerMode === "seasonal" && (
              <>
                <label>
                  <span className="mb-1 block text-[11px] font-medium text-[var(--pg-text-muted)]">
                    Forfait saison / extra (DA)
                  </span>
                  <input
                    type="number"
                    min="0"
                    step="1000"
                    value={newWorkerSeasonalAmount}
                    onChange={(e) => setNewWorkerSeasonalAmount(e.target.value)}
                    className="min-h-[42px] w-full rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg-card)] px-3 text-right text-sm font-semibold tabular-nums text-[var(--pg-text)]"
                  />
                </label>
                <label>
                  <span className="mb-1 block text-[11px] font-medium text-[var(--pg-text-muted)]">
                    Période du forfait
                  </span>
                  <select
                    value={newWorkerSeasonalPeriod}
                    onChange={(e) => setNewWorkerSeasonalPeriod(e.target.value as SeasonalPeriod)}
                    className="min-h-[42px] w-full rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg-card)] px-2.5 text-sm text-[var(--pg-text)]"
                  >
                    <option value="quarter">Par trimestre (3 mois)</option>
                    <option value="year">Par an (12 mois)</option>
                  </select>
                </label>
              </>
            )}

            <label>
              <span className="mb-1 block text-[11px] font-medium text-[var(--pg-text-muted)]">
                CNAS / charges (%)
              </span>
              <input
                type="number"
                min="0"
                max="100"
                step="1"
                value={newWorkerCnasPct}
                onChange={(e) => setNewWorkerCnasPct(e.target.value)}
                className="min-h-[42px] w-full rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg-card)] px-3 text-right text-sm font-semibold tabular-nums text-[var(--pg-text)]"
              />
            </label>

            <div className="flex flex-col justify-end">
              <button
                type="submit"
                className="min-h-[42px] w-full rounded-lg bg-[var(--pg-accent)] px-3 text-xs font-semibold text-white hover:opacity-95"
              >
                + Ajouter à l’équipe
              </button>
            </div>
          </div>
        </form>

        {monthlyAdvances.totalAdvancesDa > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300/60 bg-amber-50/70 px-3.5 py-2.5 text-xs dark:border-amber-800/50 dark:bg-amber-950/20">
            <span className="text-amber-900 dark:text-amber-200">
              <strong>Avances ouvriers prises au tiroir ({monthPrefix}) :</strong>{" "}
              déduites automatiquement du reste à payer de chaque employé ci-dessous.
            </span>
            <strong className="tabular-nums text-amber-900 dark:text-amber-200">
              −{formatDa(monthlyAdvances.totalAdvancesDa)}
            </strong>
          </div>
        )}

        {/* Liste de l'équipe */}
        {config.workers.length === 0 ? (
          <div className="rounded-lg border border-dashed border-[var(--pg-border)] p-6 text-center text-sm text-[var(--pg-text-muted)]">
            Aucun membre d’équipe saisi. Ajoutez votre chef pâtissier, vos vendeuses ou vos extras
            ci-dessus, ou chargez le modèle pâtisserie DZ.
          </div>
        ) : (
          <div className="space-y-2.5">
            {config.workers.map((w) => {
              const monthlyDa = computeWorkerMonthlyDa(w);
              const horizonDa = computeWorkerCostForHorizon(w, config.horizon);
              const advanceDa =
                (monthlyAdvances.byWorkerId[w.id] ?? 0) ||
                (monthlyAdvances.byWorkerName[w.name.trim().toLowerCase()] ?? 0);
              const netRemainingDa = Math.max(0, monthlyDa - advanceDa);
              const attStat =
                monthlyAttendance.byWorkerKey[normalizeWorkerKey(w.id)] ??
                monthlyAttendance.byWorkerKey[normalizeWorkerKey(w.name)] ??
                monthlyAttendance.byWorkerName[w.name.trim().toLowerCase()] ??
                null;
              const workedDays = attStat?.workedDays ?? 0;
              const paySlipFr = buildWhatsAppPayrollSlipMessage({
                shopName: siteLabel(w.siteId),
                workerName: w.name,
                monthLabel: monthPrefix,
                workedDays:
                  workedDays > 0 ? workedDays : w.payMode === "daily" ? w.daysPerMonth : null,
                grossDa: monthlyDa,
                advancesDa: advanceDa,
                netToPayDa: netRemainingDa,
                lang: "fr",
              });
              const paySlipAr = buildWhatsAppPayrollSlipMessage({
                shopName: siteLabel(w.siteId),
                workerName: w.name,
                monthLabel: monthPrefix,
                workedDays:
                  workedDays > 0 ? workedDays : w.payMode === "daily" ? w.daysPerMonth : null,
                grossDa: monthlyDa,
                advancesDa: advanceDa,
                netToPayDa: netRemainingDa,
                lang: "ar",
              });
              return (
                <div
                  key={w.id}
                  className={`rounded-xl border border-[var(--pg-border)] bg-[var(--pg-bg-card)] p-3.5 ${
                    w.active ? "" : "opacity-55"
                  }`}
                >
                  <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[var(--pg-text)]">
                        {w.name}
                        <span className="font-normal text-[var(--pg-text-muted)]">
                          {" "}
                          · {w.roleLabel} · {siteLabel(w.siteId)}
                        </span>
                      </p>
                      <p className="mt-0.5 text-xs tabular-nums text-[var(--pg-text-muted)]">
                        Éq. mensuel : {formatDa(monthlyDa)} · Coût sur {horizonLabel} :{" "}
                        <strong className="text-[var(--pg-text)]">{formatDa(horizonDa)}</strong>
                        {w.socialChargesPct > 0 ? ` (CNAS +${w.socialChargesPct}% incl.)` : ""}
                        {workedDays > 0 && (
                          <span className="text-emerald-700 dark:text-emerald-300">
                            {" · "}Pointé ({monthPrefix}) : <strong>{workedDays} j</strong>
                          </span>
                        )}
                        {advanceDa > 0 && (
                          <span className="text-amber-700 dark:text-amber-300">
                            {" · "}Avances tiroir : −{formatDa(advanceDa)} ·{" "}
                            <strong>Reste net ce mois : {formatDa(netRemainingDa)}</strong>
                          </span>
                        )}
                      </p>
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        {w.payMode === "daily" &&
                          workedDays > 0 &&
                          workedDays !== w.daysPerMonth && (
                            <button
                              type="button"
                              onClick={() =>
                                handleUpdateWorker(w.id, {
                                  daysPerMonth: Math.max(
                                    1,
                                    Math.min(31, Math.round(workedDays * 2) / 2),
                                  ),
                                })
                              }
                              className="min-h-[32px] rounded-md border border-emerald-300 bg-emerald-50 px-2.5 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200"
                            >
                              Appliquer {workedDays} j pointés
                            </button>
                          )}
                        <a
                          href={whatsappUrl("", paySlipFr)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex min-h-[32px] items-center rounded-md border border-[var(--pg-border)] bg-[var(--pg-bg-soft)] px-2.5 text-[11px] font-semibold text-[var(--pg-text)] hover:border-[var(--pg-accent)]"
                        >
                          Reçu paie WhatsApp (FR)
                        </a>
                        <a
                          href={whatsappUrl("", paySlipAr)}
                          target="_blank"
                          rel="noopener noreferrer"
                          dir="rtl"
                          className="inline-flex min-h-[32px] items-center rounded-md border border-[var(--pg-border)] bg-[var(--pg-bg-soft)] px-2.5 text-[11px] font-semibold text-[var(--pg-text)] hover:border-[var(--pg-accent)]"
                        >
                          وصل الأجرة (عربي)
                        </a>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        aria-label={`Mode de paiement ${w.name}`}
                        value={w.payMode}
                        onChange={(e) =>
                          handleUpdateWorker(w.id, { payMode: e.target.value as WorkerPayMode })
                        }
                        className="min-h-[38px] rounded-md border border-[var(--pg-border)] bg-[var(--pg-bg-soft)] px-2 text-xs font-medium text-[var(--pg-text)]"
                      >
                        {PAY_MODES.map((m) => (
                          <option key={m} value={m}>
                            {PAY_MODE_LABELS[m]}
                          </option>
                        ))}
                      </select>

                      {w.payMode === "daily" && (
                        <>
                          <input
                            type="number"
                            min="0"
                            step="100"
                            aria-label={`Tarif journalier ${w.name}`}
                            value={w.dailyRateDa}
                            onChange={(e) =>
                              handleUpdateWorker(w.id, {
                                dailyRateDa: Math.max(0, Number(e.target.value) || 0),
                              })
                            }
                            className="min-h-[38px] w-24 rounded-md border border-[var(--pg-border)] bg-[var(--pg-bg-card)] px-2 text-right text-xs font-semibold tabular-nums text-[var(--pg-text)]"
                          />
                          <span className="text-[11px] text-[var(--pg-text-muted)]">DA/j ×</span>
                          <input
                            type="number"
                            min="1"
                            max="31"
                            aria-label={`Jours par mois ${w.name}`}
                            value={w.daysPerMonth}
                            onChange={(e) =>
                              handleUpdateWorker(w.id, {
                                daysPerMonth: Math.max(
                                  1,
                                  Math.min(31, Number(e.target.value) || 26),
                                ),
                              })
                            }
                            className="min-h-[38px] w-14 rounded-md border border-[var(--pg-border)] bg-[var(--pg-bg-card)] px-2 text-right text-xs font-semibold tabular-nums text-[var(--pg-text)]"
                          />
                          <span className="text-[11px] text-[var(--pg-text-muted)]">j</span>
                        </>
                      )}

                      {w.payMode === "monthly" && (
                        <>
                          <input
                            type="number"
                            min="0"
                            step="1000"
                            aria-label={`Salaire mensuel ${w.name}`}
                            value={w.monthlySalaryDa}
                            onChange={(e) =>
                              handleUpdateWorker(w.id, {
                                monthlySalaryDa: Math.max(0, Number(e.target.value) || 0),
                              })
                            }
                            className="min-h-[38px] w-28 rounded-md border border-[var(--pg-border)] bg-[var(--pg-bg-card)] px-2 text-right text-xs font-semibold tabular-nums text-[var(--pg-text)]"
                          />
                          <span className="text-[11px] text-[var(--pg-text-muted)]">DA/mois</span>
                        </>
                      )}

                      {w.payMode === "seasonal" && (
                        <>
                          <input
                            type="number"
                            min="0"
                            step="1000"
                            aria-label={`Forfait saisonnier ${w.name}`}
                            value={w.seasonalAmountDa}
                            onChange={(e) =>
                              handleUpdateWorker(w.id, {
                                seasonalAmountDa: Math.max(0, Number(e.target.value) || 0),
                              })
                            }
                            className="min-h-[38px] w-28 rounded-md border border-[var(--pg-border)] bg-[var(--pg-bg-card)] px-2 text-right text-xs font-semibold tabular-nums text-[var(--pg-text)]"
                          />
                          <select
                            aria-label={`Période saisonnière ${w.name}`}
                            value={w.seasonalPeriod}
                            onChange={(e) =>
                              handleUpdateWorker(w.id, {
                                seasonalPeriod: e.target.value as SeasonalPeriod,
                              })
                            }
                            className="min-h-[38px] rounded-md border border-[var(--pg-border)] bg-[var(--pg-bg-soft)] px-2 text-xs text-[var(--pg-text)]"
                          >
                            <option value="quarter">/ trimestre</option>
                            <option value="year">/ an</option>
                          </select>
                        </>
                      )}

                      <button
                        type="button"
                        onClick={() => handleUpdateWorker(w.id, { active: !w.active })}
                        className="min-h-[38px] rounded-md border border-[var(--pg-border)] px-2.5 text-[11px] font-medium text-[var(--pg-text-muted)] hover:text-[var(--pg-text)]"
                      >
                        {w.active ? "Actif" : "En pause"}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteWorker(w.id)}
                        className="min-h-[38px] rounded-md border border-rose-200 px-2.5 text-[11px] font-medium text-rose-700 hover:bg-rose-50 dark:border-rose-900/50 dark:text-rose-300"
                      >
                        Suppr.
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
