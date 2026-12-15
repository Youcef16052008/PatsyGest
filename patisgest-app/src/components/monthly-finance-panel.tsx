"use client";

import { logIgnoredError } from "../lib/safe-error.ts";
import Link from "next/link";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { BoutiqueSnapshot } from "@/lib/multi-boutique-analytics";
import type { WorkspaceSite } from "@/lib/workspace-data";
import { computePurchasesVsTheoreticalVariance, computeStaffAttendanceSummary, rollingSigHistory, starterDemoSigHistory, type SigMonthlySnapshot } from "@/lib/suite-pro-dz";
import { useSuitePro, useSuiteLocal } from "./suite-pro-provider";
import {
  buildMonthlySigReport,
  injectActualPurchases30Days,
  estSiteLabo,
  buildSigCsv,
  computeSiteExternalDa,
  computeSitePayrollDa,
  createDefaultMonthlyFinanceConfig,
  DEFAULT_WHAT_IF,
  emptySiteMonthlyCharges,
  LEGACY_MONTHLY_FINANCE_BRIDGE_PREFIX,
  MONTHLY_FINANCE_BRIDGE_EVENT,
  MONTHLY_FINANCE_BRIDGE_PREFIX,
  MONTHLY_FINANCE_EVENT,
  MONTHLY_FINANCE_STORAGE_PREFIX,
  parseMonthlyFinanceConfig,
  type FinanceSeverity,
  type LabAllocationMode,
  type MonthlyFinanceConfig,
  type RevenueBasis,
  type SigOverheadBridge,
  type SiteMonthlyCharges,
  type WhatIfDelta,
} from "@/lib/monthly-finance";

function da(value: number): string {
  return `${Math.round(value).toLocaleString("fr-FR")} DA`;
}

function signedDa(value: number): string {
  const rounded = Math.round(value);
  if (rounded === 0) return "0 DA";
  return `${rounded > 0 ? "+" : "−"}${Math.abs(rounded).toLocaleString("fr-FR")} DA`;
}

function pctLabel(value: number): string {
  return `${value.toFixed(1).replace(".", ",")} %`;
}

function severityColor(sev: FinanceSeverity): string {
  if (sev === "danger") return "var(--pg-bad-ink)";
  if (sev === "warning") return "var(--pg-warn-ink)";
  return "var(--pg-ok-ink)";
}

function grossMarginStatus(pct: number, rev: number): { sev: FinanceSeverity; label: string } {
  if (rev <= 0) return { sev: "warning", label: "En attente de ventes" };
  if (pct < 65) return { sev: "danger", label: "Alerte · < 65 %" };
  if (pct < 70) return { sev: "warning", label: "Vigilance · 65–70 %" };
  return { sev: "ok", label: "Sain · ≥ 70 %" };
}

function payrollStatus(pct: number, payrollDa: number): { sev: FinanceSeverity; label: string } {
  if (payrollDa <= 0) return { sev: "warning", label: "Non renseignée" };
  if (pct > 40) return { sev: "danger", label: "Alerte · > 40 %" };
  if (pct > 35) return { sev: "warning", label: "Vigilance · 35–40 %" };
  return { sev: "ok", label: "Sain · ≤ 35 %" };
}

function ebeStatus(
  ebeDa: number,
  ebePct: number,
  hasCharges: boolean,
): { sev: FinanceSeverity; label: string } {
  if (!hasCharges) return { sev: "warning", label: "Charges à saisir" };
  if (ebeDa < 0) return { sev: "danger", label: "Déficitaire" };
  if (ebePct < 10) return { sev: "warning", label: "Serré · < 10 %" };
  return { sev: "ok", label: "Rentable" };
}

function writeFinanceConfig(storageKey: string, config: MonthlyFinanceConfig) {
  try {
    window.localStorage.setItem(`${storageKey}.dirty`, "true");
    window.localStorage.setItem(storageKey, JSON.stringify(config));
    window.dispatchEvent(new Event(MONTHLY_FINANCE_EVENT));
  } catch (ignoredErr) {
    /* stockage navigateur indisponible */
    logIgnoredError("monthly-finance-panel", ignoredErr);
  }
}

function writeOverheadBridge(scopeKey: string, bridge: SigOverheadBridge) {
  try {
    const key = `${MONTHLY_FINANCE_BRIDGE_PREFIX}${scopeKey}`;
    const serialized = JSON.stringify(bridge);
    // Déduplication : ne pas réécrire ni réémettre d'événement si rien n'a changé.
    if (window.localStorage.getItem(key) === serialized) return;
    window.localStorage.setItem(key, serialized);
    window.localStorage.setItem(`${LEGACY_MONTHLY_FINANCE_BRIDGE_PREFIX}${scopeKey}`, serialized);
    window.dispatchEvent(new Event("patisgest-sig-bridge-updated"));
    window.dispatchEvent(new Event(MONTHLY_FINANCE_BRIDGE_EVENT));
  } catch (ignoredErr) {
    /* stockage navigateur indisponible */
    logIgnoredError("monthly-finance-panel", ignoredErr);
  }
}

export default function MonthlyFinancePanel({
  sites,
  allSnapshots,
  selectedSnapshots,
  periodDays,
  scopeKey,
  onSelectSingleBoutique,
  today, purchasesBySite, theoreticalMaterialsBySite, unknownMaterialsBySite, revenue30BySite,
}: {
  sites: readonly WorkspaceSite[];
  allSnapshots: readonly BoutiqueSnapshot[];
  selectedSnapshots: readonly BoutiqueSnapshot[];
  periodDays: number;
  scopeKey: string;
  onSelectSingleBoutique: (siteId: string) => void;
  today: string; purchasesBySite?: Record<string, number> | null; theoreticalMaterialsBySite: Record<string, number>; unknownMaterialsBySite: Record<string, number>; revenue30BySite: Record<string, number>;
}) {
  const suite = useSuitePro();
  const [cloudNote, setCloudNote] = useState("");

  const isDemo = scopeKey === "demo";
  const storageKey = `${MONTHLY_FINANCE_STORAGE_PREFIX}${scopeKey}`;
  const unsaved = useSuiteLocal(`${storageKey}.dirty`, MONTHLY_FINANCE_EVENT, false);

  const rawStored = useSyncExternalStore(
    (cb) => {
      window.addEventListener("storage", cb);
      window.addEventListener(MONTHLY_FINANCE_EVENT, cb);
      return () => {
        window.removeEventListener("storage", cb);
        window.removeEventListener(MONTHLY_FINANCE_EVENT, cb);
      };
    },
    () => {
      try {
        return window.localStorage.getItem(storageKey);
      } catch {
        return null;
      }
    },
    () => null,
  );

  const storedConfig = useMemo(() => parseMonthlyFinanceConfig(rawStored, sites, isDemo), [rawStored, sites, isDemo]);
  const config = useMemo(() => ({ ...storedConfig, bySite: Object.fromEntries(Object.entries(storedConfig.bySite).map(([id, charges]) => [id, charges.payrollSource === "attendance" ? { ...charges, actualPayrollDa: computeStaffAttendanceSummary(suite.attendance, today, id).totalBrutDa } : charges])) }), [storedConfig, suite.attendance, today]);

  const [editorOpen, setEditorOpen] = useState(false);
  const [editingSiteId, setEditingSiteId] = useState<string>(() => sites[0]?.id ?? "");
  const [whatIf, setWhatIf] = useState<WhatIfDelta>(DEFAULT_WHAT_IF);
  const [bridgeSavedNote, setBridgeSavedNote] = useState(false);

  const validEditingSiteId = sites.some((s) => s.id === editingSiteId)
    ? editingSiteId
    : (sites[0]?.id ?? "");

  const hasWhatIf =
    whatIf.materialsDeltaPct !== 0 ||
    whatIf.fixedChargesDeltaDa !== 0 ||
    whatIf.extraStaffCount !== 0;

  // Les snapshots contiennent bien plus que ce dont le moteur a besoin : on
  // stabilise la projection pour ne pas invalider la mémoïsation à chaque rendu.
  const financeInputs = useMemo(
    () =>
      allSnapshots.map((s) => ({
        siteId: s.siteId,
        label: s.label,
        revenuePeriodDa: s.revenuePeriodDa,
        avoirsPeriodDa: s.avoirsPeriodDa,
        drawerCashOutsExclOwnerDa: s.drawerExpensesDa,
        lossesDa: s.lossesDa,
      })),
    [allSnapshots],
  );
  const financeSelection = useMemo(
    () =>
      selectedSnapshots.map((s) => ({
        siteId: s.siteId,
        label: s.label,
        revenuePeriodDa: s.revenuePeriodDa,
        avoirsPeriodDa: s.avoirsPeriodDa,
        drawerCashOutsExclOwnerDa: s.drawerExpensesDa,
        lossesDa: s.lossesDa,
      })),
    [selectedSnapshots],
  );

  const baseReport = useMemo(
    () =>
      buildMonthlySigReport({
        sites,
        allSnapshots: financeInputs,
        selectedSnapshots: financeSelection,
        periodDays,
        config,
      }),
    [sites, financeInputs, financeSelection, periodDays, config],
  );

  const report = useMemo(
    () =>
      hasWhatIf
        ? buildMonthlySigReport({
            sites,
            allSnapshots: financeInputs,
            selectedSnapshots: financeSelection,
            periodDays,
            config,
            whatIf,
          })
        : baseReport,
    [sites, financeInputs, financeSelection, periodDays, config, whatIf, hasWhatIf, baseReport],
  );

  // Synchronise le pont vers /recettes (taux réel de charges de structure, sans simulation temporaire)
  useEffect(() => {
    writeOverheadBridge(scopeKey, {
      overheadRatePct: baseReport.overheadRatePct,
      externalRatePct: baseReport.externalRatePct,
      payrollRatePct: baseReport.payrollRatePct,
      grossMarginPct: baseReport.consolidated.grossMarginPct,
      updatedAt: today,
      breakEvenDailyDa: baseReport.consolidated.breakEvenDailyDa, siteIds: selectedSnapshots.map(s => s.siteId),
    });
  }, [
    scopeKey,
    baseReport.hasConfiguredCharges,
    baseReport.consolidated.monthlyRevenueDa,
    baseReport.overheadRatePct,
    baseReport.externalRatePct,
    baseReport.payrollRatePct,
    baseReport.consolidated.grossMarginPct, baseReport.consolidated.breakEvenDailyDa, selectedSnapshots, today,
  ]);

  function updateConfig(updater: (prev: MonthlyFinanceConfig) => MonthlyFinanceConfig) {
    const next = updater(config);
    writeFinanceConfig(storageKey, next);

  }

  function updateSiteField<K extends keyof SiteMonthlyCharges>(
    siteId: string,
    key: K,
    value: SiteMonthlyCharges[K],
  ) {
    updateConfig((prev) => ({
      ...prev,
      bySite: {
        ...prev.bySite,
        [siteId]: {
          ...(prev.bySite[siteId] ?? emptySiteMonthlyCharges()),
          [key]: value,
        },
      },
    }));
  }

  function resetCharges() {
    const fresh = createDefaultMonthlyFinanceConfig(sites, isDemo);
    writeFinanceConfig(storageKey, fresh);

  }

  function exportSigCsv() {
    const csv = buildSigCsv(report);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "patisgest-bilan-sig-mensuel.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  function publishBridgeNow() {
    writeOverheadBridge(scopeKey, {
      overheadRatePct: baseReport.overheadRatePct,
      externalRatePct: baseReport.externalRatePct,
      payrollRatePct: baseReport.payrollRatePct,
      grossMarginPct: baseReport.consolidated.grossMarginPct,
      updatedAt: today,
      breakEvenDailyDa: baseReport.consolidated.breakEvenDailyDa, siteIds: selectedSnapshots.map(s => s.siteId),
    });
    setBridgeSavedNote(true);
    setTimeout(() => setBridgeSavedNote(false), 2400);
  }

  async function saveCloudConfig(next = storedConfig) {
    const res = await suite.save("sig_config", { config: next }, "Réglages SIG");
    setCloudNote(res.ok ? res.queued ? "Réglages conservés ; synchronisation en attente." : "Réglages sauvegardés ✓" : res.erreur ?? "Échec de sauvegarde");

  }
  async function freezeMonth() {
    const c = baseReport.consolidated;
    const snapshot: SigMonthlySnapshot = { id: crypto.randomUUID(), moisIso: today.slice(0, 7), label: today.slice(0, 7), caMensuelDa: c.monthlyRevenueDa, matieresDa: c.materialsCostDa, margeBruteDa: c.grossMarginDa, margeBrutePct: c.grossMarginPct, fraisExternesDa: c.externalChargesDa, masseSalarialeDa: c.payrollDa, ebeDa: c.ebeDa, ebePct: c.ebePct, pointMortJourDa: c.breakEvenDailyDa, frozenAt: new Date().toISOString() };
    const res = await suite.save("sig_snapshot", { ...snapshot }, `SIG figé ${snapshot.moisIso}`);
    setCloudNote(res.ok ? res.queued ? "Mois figé localement ; à synchroniser." : "Mois figé ✓ (remplace le même mois, sans simulation)" : res.erreur ?? "Impossible de figer");
  }
  async function injectPurchases() {
    if (!purchasesBySite) return;
    const next = injectActualPurchases30Days(storedConfig, sites, purchasesBySite, revenue30BySite);
    writeFinanceConfig(storageKey, next); await saveCloudConfig(next);
  }
  const history = rollingSigHistory(suite.history.length ? suite.history : isDemo ? starterDemoSigHistory(today) : [], today);
  const unknownMaterialCount = selectedSnapshots.reduce((sum,b) => sum+(unknownMaterialsBySite[b.siteId] ?? 0),0);
  const purchasesReport = useMemo(() => purchasesBySite ? buildMonthlySigReport({ sites, allSnapshots: financeInputs, selectedSnapshots: financeSelection, periodDays: 30, config: injectActualPurchases30Days(storedConfig, sites, purchasesBySite, revenue30BySite) }) : null, [sites, financeInputs, financeSelection, storedConfig, purchasesBySite, revenue30BySite]);
  const purchasesVariance = computePurchasesVsTheoreticalVariance({ realPurchasesDa: purchasesReport?.consolidated.materialsCostDa ?? 0, theoreticalMaterialsDa: selectedSnapshots.reduce((s, b) => s + (theoreticalMaterialsBySite[b.siteId] ?? 0), 0) });

  const c = report.consolidated;
  const mbStatus = grossMarginStatus(c.grossMarginPct, c.monthlyRevenueDa);
  const msStatus = payrollStatus(c.payrollPct, c.payrollDa);
  const ebeStat = ebeStatus(c.ebeDa, c.ebePct, report.hasConfiguredCharges);

  const currentEditCharges = config.bySite[validEditingSiteId] ?? emptySiteMonthlyCharges();
  const currentEditSite = sites.find((s) => s.id === validEditingSiteId);
  const currentEditPayrollPreview = computeSitePayrollDa(currentEditCharges);
  const currentEditExternalPreview = computeSiteExternalDa(currentEditCharges);

  // Cascade SIG (Waterfall horizontal)
  const waterfallRows = [
    {
      id: "ca",
      label: "Chiffre d’affaires mensuel",
      sub:
        config.revenueBasis === "manual_month"
          ? "Saisi manuellement"
          : `Projeté sur ${report.daysOpenPerMonth} j (base ${periodDays} j)`,
      amount: c.monthlyRevenueDa,
      pct: c.monthlyRevenueDa > 0 ? 100 : 0,
      barColor: "var(--pg-accent)",
      emphasize: true,
    },
    {
      id: "mp",
      label: "− Matières premières & emballages",
      sub: c.labMaterialsShareDa > 0 ? `Ingrédients & emballages (dont ${da(c.labMaterialsShareDa)} part achats Labo)` : "Ingrédients, farines, beurre, chocolat, boîtes",
      amount: -c.materialsCostDa,
      pct: c.materialsRatePct,
      barColor: "#b45309",
      emphasize: false,
    },
    {
      id: "mb",
      label: "= Marge Brute",
      sub: "Repère métier : ≥ 70 % à 75 %",
      amount: c.grossMarginDa,
      pct: c.grossMarginPct,
      barColor: c.grossMarginPct >= 70 ? "var(--pg-ok-ink)" : "var(--pg-warn-ink)",
      emphasize: true,
    },
    {
      id: "aace",
      label: "− Frais généraux (AACE)",
      sub:
        c.labExternalShareDa > 0
          ? `Loyers, Sonelgaz, entretien (dont ${da(c.labExternalShareDa)} part Labo)`
          : "Loyers, Sonelgaz (élec/gaz/eau), entretien & divers",
      amount: -c.externalChargesDa,
      pct: c.externalRatePct,
      barColor: "#64748b",
      emphasize: false,
    },
    {
      id: "va",
      label: "= Valeur Ajoutée",
      sub: "Richesse disponible pour payer l’équipe et dégager le bénéfice",
      amount: c.valueAddedDa,
      pct: c.valueAddedPct,
      barColor: "#2563eb",
      emphasize: true,
    },
    {
      id: "salaires",
      label: "− Masse salariale",
      sub:
        c.labPayrollShareDa > 0
          ? `${c.staffCount} pers. éq. (dont ${da(c.labPayrollShareDa)} part Labo)`
          : `${c.staffCount} personne(s) · salaires journaliers`,
      amount: -c.payrollDa,
      pct: c.payrollPct,
      barColor: "#7c3aed",
      emphasize: false,
    },
    {
      id: "ebe",
      label: "= EBE · Bénéfice Net d’Exploitation",
      sub: "Ce qui reste réellement au propriétaire après toutes les charges",
      amount: c.ebeDa,
      pct: c.ebePct,
      barColor: c.ebeDa >= 0 ? "var(--pg-ok-ink)" : "var(--pg-bad-ink)",
      emphasize: true,
    },
  ];

  const breakEvenProgressPct =
    c.breakEvenDailyDa && c.breakEvenDailyDa > 0
      ? Math.min(160, Math.round((c.avgDailyRevenueDa / c.breakEvenDailyDa) * 100))
      : c.monthlyRevenueDa > 0
        ? 100
        : 0;

  return (
    <div id="rentabilite-sig" className="space-y-4">
      <div className="pg-notice flex flex-wrap items-center justify-between gap-3" data-kind={unsaved ? "warning" : "info"}>
        <span className="text-sm">{cloudNote || suite.status}{unsaved ? " · Réglages modifiés sur cet appareil" : ""}</span>
        <div className="flex flex-wrap gap-2"><button type="button" className="pg-button pg-button-secondary text-xs" disabled={suite.syncing} onClick={() => void saveCloudConfig()}>Enregistrer les réglages {isDemo ? "localement" : "en ligne"}</button><button type="button" className="pg-button text-xs" onClick={() => void freezeMonth()}>Figer ce mois</button></div>
      </div>
      <details className="rounded-xl border p-4" open><summary className="font-bold cursor-pointer">Achats réels · 30 jours / écart au théorique</summary>
        {purchasesBySite ? <>
          <div className="my-3 grid gap-3 sm:grid-cols-3">
            <p>Réceptions valorisées · sélection<b className="block">{da(purchasesVariance.realPurchasesDa)}</b><small className="pg-muted">Dont {da(purchasesReport?.consolidated.labMaterialsShareDa ?? 0)} quote-part labo</small></p>
            <p>Matières théoriques vendues<b className="block">{unknownMaterialCount ? "Incomplet" : da(purchasesVariance.theoreticalMaterialsDa)}</b></p>
            <p>Écart achats / théorique<b className="block" style={{ color: unknownMaterialCount ? undefined : severityColor(purchasesVariance.severity) }}>{unknownMaterialCount ? "Suspendu" : `${signedDa(purchasesVariance.varianceDa)} (${purchasesVariance.variancePct ?? "—"} %)`}</b></p>
          </div>
          <p className="pg-help">{unknownMaterialCount ? `${unknownMaterialCount} coût(s) produit/boutique manquant(s). Complétez les prix et recettes avant de conclure à une perte ; aucun coût inconnu n’est assimilé à zéro.` : purchasesVariance.diagnosis}</p>
          <p className="pg-help">Théorique aux recettes et prix actuels, hors emballage, cuisson, main-d’œuvre et frais fixes. Il ne reconstitue pas un coût matière historique certifié.</p>
          <button type="button" className="pg-button pg-button-secondary text-xs mt-3" disabled={suite.syncing} onClick={() => void injectPurchases()}>Injecter achats + CA des 30 jours (réseau)</button>
          <p className="pg-help mt-2">Remplace les montants du réseau sur la même période, sans addition aux anciennes saisies. Achats directs par boutique ; achats labo conservés à la source puis ventilés {config.labAllocationMode === "equal" ? "à parts égales" : "au prorata du CA des 30 jours"} selon la clé du SIG, hors transferts internes. Le filtre limite l’affichage, pas cette injection réseau. Consommation ≠ achats ; le stock peut expliquer l’écart.</p>
        </> : <p className="pg-help mt-2">Achats réels indisponibles : appliquez la migration 62 et autorisez le module Achats. Aucune valeur partielle injectée.</p>}
      </details>
      <details className="rounded-xl border p-4"><summary className="font-bold cursor-pointer">Historique SIG · douze mois glissants ({history.length})</summary><p className="pg-help my-2">Photographies du modèle mensuel, sans scénario temporaire. « Figer » remplace le même mois. Ce n’est pas un compte de résultat comptable certifié.{isDemo && !suite.history.length ? " Exemples fictifs de démonstration." : ""}</p><div className="overflow-x-auto"><table className="pg-table w-full"><thead><tr><th>Mois</th><th>CA</th><th>Matières</th><th>Salaires acquis/forfait</th><th>EBE</th></tr></thead><tbody>{history.map(h => <tr key={h.moisIso}><td>{h.label}</td><td>{da(h.caMensuelDa)}</td><td>{da(h.matieresDa)}</td><td>{da(h.masseSalarialeDa)}</td><td>{da(h.ebeDa)}</td></tr>)}</tbody></table></div></details>
      {Object.values(config.bySite).some(c => c.payrollSource === "attendance") && <p className="pg-notice" data-kind="info">Source paie : salaires acquis au pointage pour les sites activés, sans multiplication par 26 et sans retrancher les avances de la charge.</p>}
      {/* Barre de commandes Rentabilité & SIG */}
      <div
        className="rounded-xl border p-4 space-y-3"
        style={{ borderColor: "var(--pg-line)", background: "var(--pg-surface)" }}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h4 className="text-sm font-bold">
              Pilotage Financier Mensuel — SIG, Point Mort &amp; EBE
            </h4>
            <p className="text-xs pg-muted tabular-nums">
              {c.label} · Mode terrain Algérie (DA) · {report.daysOpenPerMonth} j d’ouverture/mois
              {report.labTotalMonthlyDa > 0 && <> · Labo central : {da(report.labTotalMonthlyDa)}/mois</>}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Base CA : Projeté 30j vs Mois saisi */}
            <div
              className="inline-flex rounded-lg border p-0.5 text-xs"
              role="group"
              aria-label="Base de chiffre d’affaires mensuel"
              style={{ borderColor: "var(--pg-line)", background: "var(--pg-subtle)" }}
            >
              {(
                [
                  { id: "projected_30d", label: `Projeté (${report.daysOpenPerMonth} j)` },
                  { id: "manual_month", label: "Mois saisi" },
                ] as { id: RevenueBasis; label: string }[]
              ).map((opt) => {
                const active = config.revenueBasis === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => updateConfig((prev) => ({ ...prev, revenueBasis: opt.id }))}
                    className="rounded-md px-2.5 py-1 font-semibold whitespace-nowrap shrink-0 transition-colors"
                    style={
                      active
                        ? { background: "var(--pg-surface)", color: "var(--pg-ink)" }
                        : { color: "var(--pg-muted)" }
                    }
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            {report.labTotalMonthlyDa > 0 && allSnapshots.length > 1 && (
              <div
                className="inline-flex rounded-lg border p-0.5 text-xs"
                role="group"
                aria-label="Répartition du laboratoire central"
                style={{ borderColor: "var(--pg-line)", background: "var(--pg-subtle)" }}
              >
                {(
                  [
                    { id: "revenue_share", label: "Labo au prorata CA" },
                    { id: "equal", label: "Labo égal" },
                  ] as { id: LabAllocationMode; label: string }[]
                ).map((opt) => {
                  const active = config.labAllocationMode === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => updateConfig((prev) => ({ ...prev, labAllocationMode: opt.id }))}
                      className="rounded-md px-2.5 py-1 font-semibold whitespace-nowrap shrink-0 transition-colors"
                      style={
                        active
                          ? { background: "var(--pg-surface)", color: "var(--pg-ink)" }
                          : { color: "var(--pg-muted)" }
                      }
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            )}

            <button
              type="button"
              onClick={() => setEditorOpen((v) => !v)}
              className="pg-button pg-button-secondary text-xs whitespace-nowrap shrink-0"
            >
              {editorOpen ? "Fermer les charges" : "Modifier mes charges"}
            </button>

            <button
              type="button"
              onClick={exportSigCsv}
              className="pg-button pg-button-secondary text-xs whitespace-nowrap shrink-0"
            >
              Exporter SIG (CSV)
            </button>
          </div>
        </div>

        {/* Éditeur de charges mensuelles (Mode terrain DZ) */}
        {editorOpen && (
          <div className="border-t pt-4 space-y-4" style={{ borderColor: "var(--pg-line)" }}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Sites à paramétrer">
                {sites.map((s) => {
                  const active = s.id === validEditingSiteId;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setEditingSiteId(s.id)}
                      className="rounded-lg border px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors"
                      style={
                        active
                          ? { background: "var(--pg-accent)", borderColor: "var(--pg-accent)", color: "#fff" }
                          : { background: "var(--pg-subtle)", borderColor: "var(--pg-line)", color: "var(--pg-ink)" }
                      }
                    >
                      {estSiteLabo(s) ? `Labo · ${s.label}` : s.label}
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center gap-3 text-xs">
                <label className="inline-flex items-center gap-1.5">
                  <span className="pg-muted whitespace-nowrap">Jours ouverts/mois :</span>
                  <input
                    type="number"
                    min={1}
                    max={31}
                    value={config.daysOpenPerMonth}
                    onChange={(e) =>
                      updateConfig((prev) => ({
                        ...prev,
                        daysOpenPerMonth: Math.min(31, Math.max(1, Math.round(Number(e.target.value) || 30))),
                      }))
                    }
                    className="pg-input w-16 py-1 text-xs tabular-nums"
                  />
                </label>
                <button
                  type="button"
                  onClick={resetCharges}
                  className="text-xs font-semibold underline whitespace-nowrap"
                  style={{ color: "var(--pg-link)" }}
                >
                  Réinitialiser
                </button>
              </div>
            </div>

            {currentEditSite && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
                  <span className="font-bold">
                    Charges mensuelles — {currentEditSite.label}
                    {estSiteLabo(currentEditSite) && (
                      <span className="font-normal pg-muted"> · réparties automatiquement sur vos boutiques</span>
                    )}
                  </span>
                  <span className="pg-muted tabular-nums">
                    Frais externes : <strong>{da(currentEditExternalPreview)}</strong> · Salaires :{" "}
                    <strong>{da(currentEditPayrollPreview)}</strong> · Total site :{" "}
                    <strong>{da(currentEditExternalPreview + currentEditPayrollPreview)}</strong>
                  </span>
                </div>

                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <label className="pg-field">
                    <span className="text-xs font-semibold">Loyer mensuel (DA)</span>
                    <input
                      type="number"
                      min={0}
                      step={1000}
                      value={currentEditCharges.rentDa}
                      onChange={(e) =>
                        updateSiteField(validEditingSiteId, "rentDa", Math.max(0, Math.round(Number(e.target.value) || 0)))
                      }
                      className="pg-input tabular-nums"
                    />
                  </label>

                  <label className="pg-field">
                    <span className="text-xs font-semibold">Sonelgaz · élec. / gaz / eau (DA)</span>
                    <input
                      type="number"
                      min={0}
                      step={500}
                      value={currentEditCharges.utilitiesDa}
                      onChange={(e) =>
                        updateSiteField(
                          validEditingSiteId,
                          "utilitiesDa",
                          Math.max(0, Math.round(Number(e.target.value) || 0)),
                        )
                      }
                      className="pg-input tabular-nums"
                    />
                  </label>

                  <label className="pg-field">
                    <span className="text-xs font-semibold">Entretien, transport &amp; divers (DA)</span>
                    <input
                      type="number"
                      min={0}
                      step={500}
                      value={currentEditCharges.otherFixedDa}
                      onChange={(e) =>
                        updateSiteField(
                          validEditingSiteId,
                          "otherFixedDa",
                          Math.max(0, Math.round(Number(e.target.value) || 0)),
                        )
                      }
                      className="pg-input tabular-nums"
                    />
                  </label>

                  <label className="pg-field">
                    <span className="text-xs font-semibold">Charges CNAS % (facultatif)</span>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step={1}
                      value={currentEditCharges.socialChargesPct}
                      onChange={(e) =>
                        updateSiteField(
                          validEditingSiteId,
                          "socialChargesPct",
                          Math.min(100, Math.max(0, Number(e.target.value) || 0)),
                        )
                      }
                      className="pg-input tabular-nums"
                    />
                  </label>

                  <label className="pg-field">
                    <span className="text-xs font-semibold">Effectif équipe (pers.)</span>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step={0.5}
                      value={currentEditCharges.staffCount}
                      onChange={(e) =>
                        updateSiteField(validEditingSiteId, "staffCount", Math.max(0, Number(e.target.value) || 0))
                      }
                      className="pg-input tabular-nums"
                    />
                  </label>

                  <label className="pg-field">
                    <span className="text-xs font-semibold">Salaire moyen / jour (DA)</span>
                    <input
                      type="number"
                      min={0}
                      step={100}
                      value={currentEditCharges.dailyWageDa}
                      onChange={(e) =>
                        updateSiteField(
                          validEditingSiteId,
                          "dailyWageDa",
                          Math.max(0, Math.round(Number(e.target.value) || 0)),
                        )
                      }
                      className="pg-input tabular-nums"
                    />
                  </label>

                  <label className="pg-field">
                    <span className="text-xs font-semibold">Jours payés / mois</span>
                    <input
                      type="number"
                      min={0}
                      max={31}
                      step={1}
                      value={currentEditCharges.workDaysPerMonth}
                      onChange={(e) =>
                        updateSiteField(
                          validEditingSiteId,
                          "workDaysPerMonth",
                          Math.min(31, Math.max(0, Math.round(Number(e.target.value) || 0))),
                        )
                      }
                      className="pg-input tabular-nums"
                    />
                  </label>

                  {estSiteLabo(currentEditSite) && (
                    <label className="pg-field">
                      <span className="text-xs font-semibold">Achats matières du labo à ventiler (DA)</span>
                      <input type="number" min={0} step={1000} className="pg-input tabular-nums" value={currentEditCharges.materialsMode === "manual" ? currentEditCharges.manualMaterialsDa : 0} onChange={e => updateConfig(prev => ({ ...prev, bySite: { ...prev.bySite, [validEditingSiteId]: { ...(prev.bySite[validEditingSiteId] ?? emptySiteMonthlyCharges()), materialsMode: "manual", manualMaterialsDa: Math.max(0, Math.round(Number(e.target.value) || 0)) } } }))} />
                      <span className="pg-help">Injecté depuis les réceptions ou saisi ici une seule fois. Répartition selon la clé labo ; ne pas ressaisir ses quotes-parts dans les achats directs des boutiques.</span>
                    </label>
                  )}
                  {!estSiteLabo(currentEditSite) && (
                    <div className="pg-field">
                      <span className="text-xs font-semibold">Matières &amp; emballages</span>
                      <div className="flex gap-1.5">
                        <select
                          aria-label="Mode de calcul des matières"
                          value={currentEditCharges.materialsMode}
                          onChange={(e) =>
                            updateSiteField(
                              validEditingSiteId,
                              "materialsMode",
                              e.target.value === "manual" ? "manual" : "ratio",
                            )
                          }
                          className="pg-input w-28 text-xs"
                        >
                          <option value="ratio">% du CA</option>
                          <option value="manual">Factures DA</option>
                        </select>
                        {currentEditCharges.materialsMode === "ratio" ? (
                          <input
                            type="number"
                            min={0}
                            max={95}
                            step={0.5}
                            aria-label="Pourcentage matières du chiffre d’affaires"
                            value={currentEditCharges.materialsRatioPct}
                            onChange={(e) =>
                              updateSiteField(
                                validEditingSiteId,
                                "materialsRatioPct",
                                Math.min(95, Math.max(0, Number(e.target.value) || 0)),
                              )
                            }
                            className="pg-input flex-1 tabular-nums"
                          />
                        ) : (
                          <input
                            type="number"
                            min={0}
                            step={1000}
                            aria-label="Montant mensuel des factures matières en DA"
                            value={currentEditCharges.manualMaterialsDa}
                            onChange={(e) =>
                              updateSiteField(
                                validEditingSiteId,
                                "manualMaterialsDa",
                                Math.max(0, Math.round(Number(e.target.value) || 0)),
                              )
                            }
                            className="pg-input flex-1 tabular-nums"
                          />
                        )}
                      </div>
                    </div>
                  )}
                </div>

                {!estSiteLabo(currentEditSite) && config.revenueBasis === "manual_month" && (
                  <div className="grid gap-3 sm:grid-cols-2 pt-1">
                    <label className="pg-field">
                      <span className="text-xs font-semibold">
                        Chiffre d’affaires mensuel saisi — {currentEditSite.label} (DA)
                      </span>
                      <input
                        type="number"
                        min={0}
                        step={5000}
                        value={currentEditCharges.manualMonthlyRevenueDa}
                        onChange={(e) =>
                          updateSiteField(
                            validEditingSiteId,
                            "manualMonthlyRevenueDa",
                            Math.max(0, Math.round(Number(e.target.value) || 0)),
                          )
                        }
                        className="pg-input tabular-nums"
                        placeholder="Ex : 450000"
                      />
                    </label>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* État vide guidé si aucune charge n'est encore renseignée (mode réel vierge) */}
      {!report.hasConfiguredCharges && !editorOpen ? (
        <div
          className="rounded-xl border p-6 text-center space-y-3"
          style={{ borderColor: "var(--pg-line)", background: "var(--pg-surface)" }}
        >
          <h4 className="text-base font-bold">
            Calculez votre vrai bénéfice net (EBE) et votre Point Mort journalier
          </h4>
          <p className="mx-auto max-w-xl text-xs pg-muted">
            Renseignez une seule fois vos charges mensuelles en Dinars (loyer, Sonelgaz, salaires journaliers et achats
            matières) pour connaître combien il vous reste réellement à la fin du mois et quel taux de charges intégrer
            dans vos fiches recettes.
          </p>
          <div>
            <button type="button" onClick={() => setEditorOpen(true)} className="pg-button text-xs">
              Renseigner mes charges mensuelles
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* 4 KPI exécutifs SIG & Point Mort */}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div
              className="rounded-xl border p-3.5"
              style={{ borderColor: "var(--pg-line)", background: "var(--pg-surface)" }}
            >
              <div className="text-xs pg-muted">Marge Brute mensuelle</div>
              <div className="mt-1 text-xl font-extrabold tabular-nums">{pctLabel(c.grossMarginPct)}</div>
              <div className="mt-1 text-xs tabular-nums flex flex-wrap items-center justify-between gap-1">
                <span className="pg-muted">{da(c.grossMarginDa)}</span>
                <span className="font-semibold" style={{ color: severityColor(mbStatus.sev) }}>
                  {mbStatus.label}
                </span>
              </div>
            </div>

            <div
              className="rounded-xl border p-3.5"
              style={{ borderColor: "var(--pg-line)", background: "var(--pg-surface)" }}
            >
              <div className="text-xs pg-muted">Masse Salariale</div>
              <div className="mt-1 text-xl font-extrabold tabular-nums">{pctLabel(c.payrollPct)}</div>
              <div className="mt-1 text-xs tabular-nums flex flex-wrap items-center justify-between gap-1">
                <span className="pg-muted">{da(c.payrollDa)}</span>
                <span className="font-semibold" style={{ color: severityColor(msStatus.sev) }}>
                  {msStatus.label}
                </span>
              </div>
            </div>

            <div
              className="rounded-xl border p-3.5"
              style={{ borderColor: "var(--pg-line)", background: "var(--pg-surface)" }}
            >
              <div className="text-xs pg-muted">Point Mort / jour</div>
              <div className="mt-1 text-xl font-extrabold tabular-nums">
                {c.breakEvenDailyDa !== null ? da(c.breakEvenDailyDa) : "Non atteint"}
              </div>
              <div className="mt-1 text-xs tabular-nums">
                {c.breakEvenDayOfMonth !== null ? (
                  <span
                    className="font-semibold"
                    style={{
                      color:
                        c.breakEvenDayOfMonth <= report.daysOpenPerMonth
                          ? "var(--pg-ok-ink)"
                          : "var(--pg-bad-ink)",
                    }}
                  >
                    {c.breakEvenDayOfMonth <= report.daysOpenPerMonth
                      ? `Couvert au jour ${c.breakEvenDayOfMonth.toFixed(1).replace(".", ",")} / ${report.daysOpenPerMonth}`
                      : `Dépassé (${c.breakEvenDayOfMonth.toFixed(0)} j requis)`}
                  </span>
                ) : (
                  <span style={{ color: "var(--pg-bad-ink)" }}>Marge brute insuffisante</span>
                )}
              </div>
            </div>

            <div
              className="rounded-xl border p-3.5"
              style={{ borderColor: "var(--pg-line)", background: "var(--pg-surface)" }}
            >
              <div className="text-xs pg-muted">EBE · Bénéfice Net / mois</div>
              <div
                className="mt-1 text-xl font-extrabold tabular-nums"
                style={{ color: c.ebeDa >= 0 ? "var(--pg-ok-ink)" : "var(--pg-bad-ink)" }}
              >
                {signedDa(c.ebeDa)}
              </div>
              <div className="mt-1 text-xs tabular-nums flex flex-wrap items-center justify-between gap-1">
                <span className="pg-muted">{pctLabel(c.ebePct)} du CA</span>
                <span className="font-semibold" style={{ color: severityColor(ebeStat.sev) }}>
                  {ebeStat.label}
                </span>
              </div>
            </div>
          </div>

          {/* Cascade SIG (7 cols) + Jauge Point Mort & Simulateur "Et si..." (5 cols) */}
          <div className="grid gap-4 lg:grid-cols-12">
            <div
              className="lg:col-span-7 rounded-xl border p-4 space-y-3"
              style={{ borderColor: "var(--pg-line)", background: "var(--pg-surface)" }}
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div>
                  <h4 className="text-sm font-bold">Cascade des Soldes Intermédiaires de Gestion (SIG)</h4>
                  <p className="text-xs pg-muted">
                    Décomposition de 100 % du chiffre d’affaires jusqu’au bénéfice net de poche.
                  </p>
                </div>
                {c.revenuePerStaffDa !== null && (
                  <span className="text-xs pg-muted tabular-nums">
                    Productivité : <strong>{da(c.revenuePerStaffDa)}</strong> / pers. / mois
                  </span>
                )}
              </div>

              <div className="space-y-2.5">
                {waterfallRows.map((row) => {
                  const widthPct = Math.min(100, Math.max(2, Math.abs(row.pct)));
                  return (
                    <div key={row.id} className={`space-y-1 ${row.emphasize ? "pt-1" : ""}`}>
                      <div className="flex items-baseline justify-between gap-3 text-xs tabular-nums">
                        <div className="min-w-0">
                          <span className={row.emphasize ? "font-bold" : "font-medium"}>{row.label}</span>
                          <span className="ml-2 pg-muted hidden sm:inline">{row.sub}</span>
                        </div>
                        <div className="shrink-0 text-right">
                          <strong
                            style={
                              row.id === "ebe"
                                ? { color: row.amount >= 0 ? "var(--pg-ok-ink)" : "var(--pg-bad-ink)" }
                                : undefined
                            }
                          >
                            {row.amount < 0 ? `−${da(Math.abs(row.amount))}` : da(row.amount)}
                          </strong>
                          <span className="ml-2 pg-muted w-14 inline-block text-right">{pctLabel(row.pct)}</span>
                        </div>
                      </div>
                      <div
                        className="h-2 w-full overflow-hidden rounded-full"
                        style={{ background: "var(--pg-subtle)" }}
                        role="img"
                        aria-label={`${row.label} : ${pctLabel(row.pct)} du chiffre d’affaires`}
                      >
                        <div
                          className="h-full rounded-full transition-all"
                          style={{
                            width: `${c.monthlyRevenueDa > 0 ? widthPct : 0}%`,
                            background: row.barColor,
                            opacity: row.emphasize ? 1 : 0.72,
                          }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>

              {report.healthFlags.length > 0 && (
                <div className="border-t pt-3 space-y-1.5" style={{ borderColor: "var(--pg-line)" }}>
                  {report.healthFlags.map((flag) => (
                    <div key={flag.id} className="text-xs flex flex-wrap items-baseline gap-x-2">
                      <strong style={{ color: severityColor(flag.severity) }}>
                        {flag.metric} · {flag.statusLabel}
                      </strong>
                      <span className="pg-muted">{flag.detail}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Jauge Point Mort + Simulateur "Et si..." */}
            <div
              className="lg:col-span-5 rounded-xl border p-4 space-y-4"
              style={{ borderColor: "var(--pg-line)", background: "var(--pg-surface)" }}
            >
              <div className="space-y-2">
                <h4 className="text-sm font-bold">Couverture du Point Mort journalier</h4>
                <div className="flex items-baseline justify-between text-xs tabular-nums">
                  <span className="pg-muted">Ventes moyennes / jour</span>
                  <strong>{da(c.avgDailyRevenueDa)} / j</strong>
                </div>
                <div className="flex items-baseline justify-between text-xs tabular-nums">
                  <span className="pg-muted">Minimum requis (Point Mort)</span>
                  <strong>{c.breakEvenDailyDa !== null ? `${da(c.breakEvenDailyDa)} / j` : "—"}</strong>
                </div>
                <div
                  className="h-2.5 w-full overflow-hidden rounded-full"
                  style={{ background: "var(--pg-subtle)" }}
                >
                  <div
                    className="h-full rounded-full transition-all"
                    style={{
                      width: `${Math.min(100, breakEvenProgressPct)}%`,
                      background:
                        c.dailyGapToBreakEvenDa !== null && c.dailyGapToBreakEvenDa >= 0
                          ? "var(--pg-ok-ink)"
                          : "var(--pg-bad-ink)",
                    }}
                  />
                </div>
                {c.dailyGapToBreakEvenDa !== null && (
                  <p className="text-xs tabular-nums">
                    {c.dailyGapToBreakEvenDa >= 0 ? (
                      <span style={{ color: "var(--pg-ok-ink)" }}>
                        <strong>+{da(c.dailyGapToBreakEvenDa)} / j</strong> au-dessus du seuil de rentabilité.
                      </span>
                    ) : (
                      <span style={{ color: "var(--pg-bad-ink)" }}>
                        Il manque <strong>{da(Math.abs(c.dailyGapToBreakEvenDa))} / j</strong> pour couvrir les
                        charges fixes.
                      </span>
                    )}
                  </p>
                )}
              </div>

              <div className="border-t pt-3.5 space-y-3" style={{ borderColor: "var(--pg-line)" }}>
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-bold">Simulateur « Et si… »</h4>
                    <p className="text-xs pg-muted">
                      Testez une hausse de matières, loyer ou recrutement sans modifier vos charges.
                    </p>
                  </div>
                  {hasWhatIf && (
                    <button
                      type="button"
                      onClick={() => setWhatIf(DEFAULT_WHAT_IF)}
                      className="text-xs font-semibold underline shrink-0"
                      style={{ color: "var(--pg-link)" }}
                    >
                      Réinitialiser
                    </button>
                  )}
                </div>

                <label className="block space-y-1 text-xs tabular-nums">
                  <div className="flex justify-between">
                    <span className="pg-muted">Variation prix matières</span>
                    <strong>
                      {whatIf.materialsDeltaPct > 0 ? `+${whatIf.materialsDeltaPct}` : whatIf.materialsDeltaPct} %
                    </strong>
                  </div>
                  <input
                    type="range"
                    min={-15}
                    max={30}
                    step={1}
                    value={whatIf.materialsDeltaPct}
                    onChange={(e) => setWhatIf((prev) => ({ ...prev, materialsDeltaPct: Number(e.target.value) }))}
                    className="w-full accent-[var(--pg-accent)]"
                  />
                </label>

                <label className="block space-y-1 text-xs tabular-nums">
                  <div className="flex justify-between">
                    <span className="pg-muted">Variation loyer / Sonelgaz</span>
                    <strong>{signedDa(whatIf.fixedChargesDeltaDa)} / mois</strong>
                  </div>
                  <input
                    type="range"
                    min={-30000}
                    max={80000}
                    step={5000}
                    value={whatIf.fixedChargesDeltaDa}
                    onChange={(e) => setWhatIf((prev) => ({ ...prev, fixedChargesDeltaDa: Number(e.target.value) }))}
                    className="w-full accent-[var(--pg-accent)]"
                  />
                </label>

                <label className="block space-y-1 text-xs tabular-nums">
                  <div className="flex justify-between">
                    <span className="pg-muted">Variation effectif</span>
                    <strong>
                      {whatIf.extraStaffCount > 0 ? `+${whatIf.extraStaffCount}` : whatIf.extraStaffCount} pers.
                    </strong>
                  </div>
                  <input
                    type="range"
                    min={-2}
                    max={4}
                    step={1}
                    value={whatIf.extraStaffCount}
                    onChange={(e) => setWhatIf((prev) => ({ ...prev, extraStaffCount: Number(e.target.value) }))}
                    className="w-full accent-[var(--pg-accent)]"
                  />
                </label>

                {hasWhatIf && (
                  <div
                    className="rounded-lg border px-3 py-2 text-xs tabular-nums space-y-0.5"
                    style={{ borderColor: "var(--pg-line)", background: "var(--pg-subtle)" }}
                  >
                    <div className="flex justify-between">
                      <span className="pg-muted">Impact sur l’EBE mensuel</span>
                      <strong
                        style={{
                          color:
                            c.ebeDa - baseReport.consolidated.ebeDa >= 0
                              ? "var(--pg-ok-ink)"
                              : "var(--pg-bad-ink)",
                        }}
                      >
                        {signedDa(c.ebeDa - baseReport.consolidated.ebeDa)}
                      </strong>
                    </div>
                    <div className="flex justify-between">
                      <span className="pg-muted">Nouvel EBE simulé</span>
                      <strong>
                        {signedDa(c.ebeDa)} ({pctLabel(c.ebePct)})
                      </strong>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Comparateur de Rentabilité Nette Multi-Boutiques */}
          {report.byBoutique.length > 1 && (
            <div
              className="rounded-xl border p-4 space-y-3"
              style={{ borderColor: "var(--pg-line)", background: "var(--pg-surface)" }}
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div>
                  <h4 className="text-sm font-bold">Comparateur de rentabilité nette par boutique</h4>
                  <p className="text-xs pg-muted">
                    Inclut les charges propres de chaque boutique et sa quote-part du Laboratoire Central. Cliquez sur une
                    boutique pour l’analyser seule.
                  </p>
                </div>
                {report.netVsRevenueInsight && (
                  <p className="text-xs font-semibold" style={{ color: "var(--pg-accent)" }}>
                    {report.netVsRevenueInsight}
                  </p>
                )}
              </div>

              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs tabular-nums">
                  <thead>
                    <tr className="border-b" style={{ borderColor: "var(--pg-line)", background: "var(--pg-subtle)" }}>
                      <th className="py-2 px-3 font-semibold">Boutique</th>
                      <th className="py-2 px-3 font-semibold text-right">CA mensuel</th>
                      <th className="py-2 px-3 font-semibold text-right">Marge brute</th>
                      <th className="py-2 px-3 font-semibold text-right">Frais + part Labo</th>
                      <th className="py-2 px-3 font-semibold text-right">Salaires</th>
                      <th className="py-2 px-3 font-semibold text-right">Point Mort / j</th>
                      <th className="py-2 px-3 font-semibold text-right">EBE Net</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.byBoutique.map((b) => (
                      <tr key={b.siteId} className="border-b last:border-b-0" style={{ borderColor: "var(--pg-line)" }}>
                        <td className="py-2.5 px-3">
                          <button
                            type="button"
                            onClick={() => onSelectSingleBoutique(b.siteId)}
                            className="font-bold text-left hover:underline"
                            style={{ color: "var(--pg-ink)" }}
                          >
                            {b.label}
                          </button>
                        </td>
                        <td className="py-2.5 px-3 text-right font-semibold">{da(b.monthlyRevenueDa)}</td>
                        <td className="py-2.5 px-3 text-right">
                          <span
                            className="font-semibold"
                            style={{
                              color: severityColor(grossMarginStatus(b.grossMarginPct, b.monthlyRevenueDa).sev),
                            }}
                          >
                            {pctLabel(b.grossMarginPct)}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          <span>{da(b.externalChargesDa)}</span>
                          {b.labExternalShareDa > 0 && (
                            <span className="block text-[11px] pg-muted">dont {da(b.labExternalShareDa)} labo</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          <span>{da(b.payrollDa)}</span>
                          <span className="block text-[11px] pg-muted">{pctLabel(b.payrollPct)}</span>
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          {b.breakEvenDailyDa !== null ? da(b.breakEvenDailyDa) : "—"}
                        </td>
                        <td
                          className="py-2.5 px-3 text-right font-bold"
                          style={{ color: b.ebeDa >= 0 ? "var(--pg-ok-ink)" : "var(--pg-bad-ink)" }}
                        >
                          <span>{signedDa(b.ebeDa)}</span>
                          <span className="block text-[11px] font-semibold">{pctLabel(b.ebePct)}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Passerelle directe vers Recettes & Coûts */}
          <div
            className="rounded-xl border p-4 flex flex-wrap items-center justify-between gap-3"
            style={{ borderColor: "var(--pg-tint-border)", background: "var(--pg-tint)" }}
          >
            <div className="space-y-0.5">
              <div className="text-sm font-bold" style={{ color: "var(--pg-ink)" }}>
                Taux réel de charges de structure :{" "}
                <span className="tabular-nums" style={{ color: "var(--pg-accent)" }}>
                  {pctLabel(baseReport.overheadRatePct)} du CA
                </span>{" "}
                <span className="text-xs font-normal pg-muted tabular-nums">
                  ({pctLabel(baseReport.externalRatePct)} frais fixes + {pctLabel(baseReport.payrollRatePct)} salaires)
                </span>
              </div>
              <p className="text-xs pg-muted">
                Appliquez automatiquement ce taux dans vos fiches Recettes &amp; Coûts pour connaître le coût complet par
                part et vos paliers de prix psychologiques en DA.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {bridgeSavedNote && (
                <span className="text-xs font-semibold" style={{ color: "var(--pg-ok-ink)" }}>
                  Taux synchronisé
                </span>
              )}
              <Link href="/simulation" onClick={publishBridgeNow} className="pg-button text-xs whitespace-nowrap shrink-0">
                Ouvrir Calcul &amp; Prix →
              </Link>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
