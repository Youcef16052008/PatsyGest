"use client";

import { useMemo, useState, useTransition, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { discardBoutiqueStockAction, recordDailyProductionAction } from "@/lib/actions-stock";
import {
  computeDailyProductionAnalytics,
  type DailyProductInput,
  type DailyProductionEntry,
  type DailySaleInput,
} from "@/lib/daily-production";
import {
  dateLisible,
  dinars,
  plusJours,
  quantite,
  type StockLot,
} from "@/lib/workspace-data";
import { FOURNEE_WAVES, type FourneeWaveSlot } from "@/lib/four-trades-engine";
import { SecondaryLabel, useShopProfile } from "./shop-profile-provider";
import { EmptyState, Notice } from "./workspace-ui";
import { Icon } from "./workspace-icons";
import { Tabs, buttonClasses } from "./ui";

/**
 * Page spéciale « Production du jour » (Pains, Viennoiseries, Gâteaux & Tartes).
 * - Se renouvelle automatiquement chaque matin (`today`).
 * - Adapte ses boutons rapides (+50/+100/+200, +12/+24/+48, +6/+12/+20) au profil métier.
 * - Chaque fournée saisie alimente immédiatement le stock Boutique de la caisse
 *   et peut déduire automatiquement les matières premières (FEFO).
 */
export default function DailyProductionPanel({
  mode,
  scopeKey,
  today,
  canViewMoney,
  authorName,
  products,
  lots,
  boutiqueSites,
  sales,
  entries = [],
  onDemoRecord,
  onDemoDiscard,
  onDemoCreateProduct,
  bakeryContent,
}: {
  mode: "demo" | "supabase";
  scopeKey: string;
  today: string;
  canViewMoney: boolean;
  authorName: string;
  products: DailyProductInput[];
  lots: StockLot[];
  boutiqueSites: { id: string; label: string }[];
  sales: DailySaleInput[];
  entries?: DailyProductionEntry[];
  onDemoRecord?: (input: {
    articleId: string;
    qty: number;
    date: string;
    dlcDays?: number;
    waveSlot?: FourneeWaveSlot;
    deductRawMaterials?: boolean;
  }) => void;
  onDemoDiscard?: (articleId: string) => void;
  onDemoCreateProduct?: (input: { nom: string; prixTtc: number; seuil: number }) => void;
  /** Contenu boulangerie optionnel (hub fournées/viennoiserie/B2B). */
  bakeryContent?: ReactNode;
}) {
  const router = useRouter();
  const { presets } = useShopProfile(scopeKey);
  const [selectedDate, setSelectedDate] = useState(today);
  const [siteId, setSiteId] = useState(boutiqueSites[0]?.id ?? "Boutique");
  const [customQtys, setCustomQtys] = useState<Record<string, string>>({});
  const [dlcDays, setDlcDays] = useState(presets.hasBoul && !presets.hasPat ? 0 : 2);
  const [waveSlot, setWaveSlot] = useState<FourneeWaveSlot>("05:00");
  const [autoDeductRaw, setAutoDeductRaw] = useState(true);
  const [search, setSearch] = useState("");
  const [showNewForm, setShowNewForm] = useState(false);
  const [newNom, setNewNom] = useState("");
  const [newPrix, setNewPrix] = useState("");
  const [newSeuil, setNewSeuil] = useState("6");
  const [feedback, setFeedback] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [busyArticleId, setBusyArticleId] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  // En mode démo comme en mode connecté (lots `PROD-%` lus en base), `entries`
  // est la source de vérité partagée entre appareils sans risque de doublon local.
  void authorName;
  const allEntries = entries;

  const boutiqueSiteIds = useMemo(
    () => boutiqueSites.map((s) => s.id),
    [boutiqueSites],
  );

  const summary = useMemo(
    () =>
      computeDailyProductionAnalytics({
        date: selectedDate,
        products,
        entries: allEntries,
        lots,
        sales,
        boutiqueSiteIds,
      }),
    [selectedDate, products, allEntries, lots, sales, boutiqueSiteIds],
  );

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return summary.rows;
    return summary.rows.filter((r) => `${r.nom} ${r.code}`.toLowerCase().includes(q));
  }, [summary.rows, search]);

  const isToday = selectedDate === today;
  const yesterday = plusJours(today, -1);

  function addProduction(articleId: string, nom: string, unite: string, qty: number) {
    if (!Number.isFinite(qty) || qty <= 0) {
      setFeedback({ kind: "error", text: "Entrez une quantité positive à mettre en boutique." });
      return;
    }

    if (mode === "demo") {
      onDemoRecord?.({
        articleId,
        qty,
        date: selectedDate,
        dlcDays,
        waveSlot,
        deductRawMaterials: autoDeductRaw,
      });
      setCustomQtys((prev) => ({ ...prev, [articleId]: "" }));
      setFeedback({
        kind: "success",
        text: `Fournée ${waveSlot} : +${quantite(qty, unite)} de ${nom} mis en boutique${autoDeductRaw ? " (matières déduites)" : ""} — disponible en caisse.`,
      });
      return;
    }

    const targetSite = siteId || boutiqueSites[0]?.id;
    if (!targetSite) {
      setFeedback({ kind: "error", text: "Aucune boutique configurée pour recevoir la production." });
      return;
    }

    setBusyArticleId(articleId);
    startTransition(async () => {
      const fd = new FormData();
      fd.set("articleId", articleId);
      fd.set("siteId", targetSite);
      fd.set("qty", String(qty));
      fd.set("date", selectedDate);
      fd.set("dlc", plusJours(selectedDate, dlcDays));
      fd.set("waveSlot", waveSlot);
      fd.set("deductRawMaterials", autoDeductRaw ? "1" : "0");
      const res = await recordDailyProductionAction({}, fd);
      setBusyArticleId(null);
      if (res.erreur) {
        setFeedback({ kind: "error", text: res.erreur });
      } else {
        setCustomQtys((prev) => ({ ...prev, [articleId]: "" }));
        setFeedback({
          kind: "success",
          text: res.succes ?? `Fournée ${waveSlot} : +${quantite(qty, unite)} de ${nom} ajouté en boutique — disponible en caisse.`,
        });
        router.refresh();
      }
    });
  }

  function submitNewProduct(e: FormEvent) {
    e.preventDefault();
    const nom = newNom.trim();
    const prixTtc = Number(newPrix || 0);
    const seuil = Number(newSeuil || 0);
    if (!nom) return;
    onDemoCreateProduct?.({ nom, prixTtc: Number.isFinite(prixTtc) ? prixTtc : 0, seuil: Number.isFinite(seuil) ? seuil : 0 });
    setNewNom("");
    setNewPrix("");
    setNewSeuil("6");
    setShowNewForm(false);
    setFeedback({ kind: "success", text: `Produit « ${nom} » ajouté à la liste de production du jour.` });
  }

  function discardStock(articleId: string, nom: string) {
    setFeedback(null);
    if (mode === "demo") {
      onDemoDiscard?.(articleId);
      setFeedback({
        kind: "success",
        text: `${nom} retiré du comptoir et de la caisse.`,
      });
      return;
    }
    setBusyArticleId(articleId);
    startTransition(async () => {
      try {
        const fd = new FormData();
        fd.set("articleId", articleId);
        fd.set("siteId", siteId);
        const res = await discardBoutiqueStockAction({}, fd);
        if (res.erreur) {
          setFeedback({ kind: "error", text: res.erreur });
        } else {
          setFeedback({
            kind: "success",
            text: res.succes ?? `${nom} retiré du comptoir et de la caisse.`,
          });
          router.refresh();
        }
      } catch {
        setFeedback({ kind: "error", text: "Impossible de retirer ces gâteaux du comptoir." });
      } finally {
        setBusyArticleId(null);
      }
    });
  }

  return (
    <div className="pg-stack">
      {/* Barre de journée (renouvellement quotidien automatique) */}
      <section className="pg-card pg-card-pad pg-stack" aria-label="Production quotidienne">
        <div className="pg-card-head">
          <div>
            <p className="pg-kicker">RENOUVELÉ CHAQUE JOUR · {dateLisible(selectedDate, "full")}</p>
            <h2>Mise en production — Gâteaux &amp; Tartes</h2>
            <p>
              Notez ce qui sort du four aujourd’hui : la quantité s’ajoute aussitôt au stock de la caisse.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Tabs
              tabs={[
                { id: today, label: "Aujourd’hui" },
                { id: yesterday, label: "Hier" },
              ]}
              value={isToday ? today : selectedDate === yesterday ? yesterday : today}
              onChange={(nextDate) => setSelectedDate(nextDate)}
              ariaLabel="Choisir aujourd’hui ou hier"
              variant="segmented"
              idPrefix="prod-day"
            />
            <input
              type="date"
              aria-label="Choisir une journée"
              className="pg-input w-auto"
              value={selectedDate}
              max={today}
              onChange={(e) => e.target.value && setSelectedDate(e.target.value)}
            />
          </div>
        </div>

        {/* Indicateurs analytiques du jour */}
        <div className="pg-kpi-strip" aria-label="Indicateurs de production du jour">
          <div className="pg-kpi-tile" data-tone="accent">
            <span className="pg-kpi-label">Fabriqué ce jour</span>
            <strong className="pg-kpi-value">{quantite(summary.totalProduced, "pcs")}</strong>
            <span className="pg-kpi-sub">
              {isToday ? "Compteur remis à 0 chaque matin" : `Bilan du ${dateLisible(selectedDate)}`}
            </span>
          </div>

          <div className="pg-kpi-tile">
            <span className="pg-kpi-label">Vendu en caisse</span>
            <strong className="pg-kpi-value">{quantite(summary.totalSold, "pcs")}</strong>
            <span className="pg-kpi-sub">
              {summary.sellThroughPct !== null
                ? `${summary.sellThroughPct} % écoulé sur le stock du jour`
                : "Aucune vente enregistrée ce jour"}
            </span>
          </div>

          <div className="pg-kpi-tile" data-tone={summary.outOfStockCount > 0 ? "warning" : undefined}>
            <span className="pg-kpi-label">Restant en boutique</span>
            <strong className="pg-kpi-value">{quantite(summary.totalRemaining, "pcs")}</strong>
            <span className="pg-kpi-sub">
              {summary.outOfStockCount > 0
                ? `${summary.outOfStockCount} produit${summary.outOfStockCount > 1 ? "s" : ""} à 0 en caisse`
                : "Tous les produits sont en vitrine"}
            </span>
          </div>

          {canViewMoney && (
            <div className="pg-kpi-tile" data-tone="success">
              <span className="pg-kpi-label">Gagné ce jour</span>
              <strong className="pg-kpi-value">{dinars(summary.totalRevenueDa, false)}</strong>
              <span className="pg-kpi-sub">
                Valeur restante : {dinars(summary.totalRemainingValueDa, false)}
              </span>
            </div>
          )}
        </div>

        {/* Options simples (site boutique, DLC par défaut, recherche) */}
        <div className="flex flex-wrap items-end justify-between gap-3 border-t border-[var(--pg-line)] pt-3">
          <div className="flex flex-wrap items-end gap-3">
            <label className="pg-field min-w-[200px]">
              Recherche
              <span className="pg-search">
                <Icon name="search" size={16} />
                <input
                  type="search"
                  className="pg-input"
                  placeholder="Chercher un produit…"
                  aria-label="Chercher un produit à produire"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </span>
            </label>
            {boutiqueSites.length > 1 && (
              <label className="pg-field">
                Boutique destinataire
                <select
                  className="pg-input"
                  value={siteId}
                  onChange={(e) => setSiteId(e.target.value)}
                >
                  {boutiqueSites.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="pg-field">
              Vague / Fournée
              <select
                className="pg-input"
                value={waveSlot}
                onChange={(e) => setWaveSlot(e.target.value as FourneeWaveSlot)}
              >
                {FOURNEE_WAVES.map((w) => (
                  <option key={w} value={w}>Fournée {w}</option>
                ))}
              </select>
            </label>
            <label className="pg-field">
              Combien de temps ça se garde ?
              <select
                className="pg-input"
                value={dlcDays}
                onChange={(e) => setDlcDays(Number(e.target.value))}
              >
                <option value={0}>Jour même · pain chaud (6 h)</option>
                <option value={1}>1 jour · viennoiserie</option>
                <option value={2}>2 jours · pâtisserie fraîche</option>
                <option value={3}>3 jours · tartes &amp; gâteaux</option>
                <option value={7}>7 jours · gâteaux secs &amp; orientaux</option>
              </select>
            </label>
            <label className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-[var(--pg-line)] bg-[var(--pg-subtle)] px-3 text-xs font-semibold text-[var(--pg-ink)] cursor-pointer">
              <input
                type="checkbox"
                checked={autoDeductRaw}
                onChange={(e) => setAutoDeductRaw(e.target.checked)}
              />
              <span>Enlever les ingrédients du stock automatiquement</span>
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {onDemoCreateProduct ? (
              <button
                type="button"
                className={buttonClasses({ variant: "secondary", size: "md" })}
                onClick={() => setShowNewForm((v) => !v)}
              >
                <Icon name="plus" size={16} /> Nouveau gâteau / tarte
              </button>
            ) : (
              <Link href="/recettes" className={buttonClasses({ variant: "secondary", size: "md" })}>
                <Icon name="plus" size={16} /> Nouvelle recette
              </Link>
            )}
            {canViewMoney && (
              <Link href="/caisse" className={buttonClasses({ variant: "primary", size: "md" })}>
                Voir la caisse <Icon name="arrow" size={16} />
              </Link>
            )}
          </div>
        </div>

        {bakeryContent}

        {showNewForm && onDemoCreateProduct && (
          <form onSubmit={submitNewProduct} className="pg-stock-form">
            <p className="pg-stock-form-title">Ajouter un nouveau gâteau / tarte</p>
            <div className="pg-stock-form-row">
              <label className="pg-field pg-stock-form-wide">
                Nom du produit
                <input
                  className="pg-input"
                  required
                  placeholder="Ex : Tarte fraise, Mille-feuille…"
                  value={newNom}
                  onChange={(e) => setNewNom(e.target.value)}
                />
              </label>
              <label className="pg-field">
                {canViewMoney ? "Prix de vente (DA)" : "Prix suggéré (DA)"}
                <input
                  type="number"
                  min={0}
                  step="any"
                  className="pg-input"
                  placeholder="250"
                  value={newPrix}
                  onChange={(e) => setNewPrix(e.target.value)}
                />
              </label>
              <label className="pg-field">
                Seuil minimum
                <input
                  type="number"
                  min={0}
                  step="any"
                  className="pg-input"
                  value={newSeuil}
                  onChange={(e) => setNewSeuil(e.target.value)}
                />
              </label>
            </div>
            <div className="pg-stock-form-actions">
              <button type="submit" className="pg-button">
                Ajouter au catalogue
              </button>
              <button
                type="button"
                className="pg-button pg-button-secondary"
                onClick={() => setShowNewForm(false)}
              >
                Annuler
              </button>
            </div>
          </form>
        )}

        {feedback && <Notice kind={feedback.kind}>{feedback.text}</Notice>}

        {/* Liste de saisie rapide par produit */}
        {filteredRows.length === 0 ? (
          <EmptyState
            icon="cake"
            title={products.length === 0 ? "Aucune recette — production maison en pause" : "Aucun produit trouvé"}
            text={
              products.length === 0
                ? "Créez d’abord une recette dans « Mes recettes & mes prix » : elle apparaîtra ici automatiquement. Les produits achetés prêts à revendre (ex : Baklawa en boîte de 20 kg) se vendent directement en caisse depuis « Mes stocks → Achat-revente »."
                : "Essayez un autre nom."
            }
            action={
              products.length === 0 ? (
                <Link href="/recettes" className="pg-button">
                  Créer une recette <Icon name="arrow" size={16} />
                </Link>
              ) : undefined
            }
          />
        ) : (
          <ul className="space-y-2.5">
            {filteredRows.map((row) => {
              const isBusy = pending && busyArticleId === row.articleId;
              const stockTone =
                row.currentBoutiqueStock <= 0
                  ? "danger"
                  : row.seuil > 0 && row.currentBoutiqueStock <= row.seuil
                    ? "warning"
                    : "success";
              const customVal = customQtys[row.articleId] ?? "";
              return (
                <li
                  key={row.articleId}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3.5"
                  style={{ background: "var(--pg-surface)" }}
                >
                  <div className="min-w-[200px] flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <strong className="text-base">{row.nom}</strong>
                      <span className="pg-badge" data-tone={stockTone}>
                        {row.currentBoutiqueStock <= 0
                          ? "0 en caisse · rupture"
                          : `${quantite(row.currentBoutiqueStock, row.unite)} en caisse`}
                      </span>
                    </div>
                    <SecondaryLabel name={row.nom} scopeKey={scopeKey} />
                    <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs pg-muted">
                      <span>
                        Fait ce jour : <b className="text-slate-900">{quantite(row.producedToday, row.unite)}</b>
                      </span>
                      <span>
                        Vendu : <b className="text-slate-900">{quantite(row.soldToday, row.unite)}</b>
                      </span>
                      <span>
                        Conservé / reste : <b className="text-slate-900">{quantite(row.keptRemaining, row.unite)}</b>
                      </span>
                      {canViewMoney && row.prixTTC > 0 && (
                        <span>
                          Gagné : <b className="text-emerald-800">{dinars(row.revenueTodayDa, false)}</b>
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {presets.productionPresets.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        disabled={isBusy}
                        className="pg-button pg-button-secondary px-3 py-1.5 text-xs tabular-nums"
                        onClick={() => addProduction(row.articleId, row.nom, row.unite, preset)}
                      >
                        +{preset}
                      </button>
                    ))}
                    <form
                      className="flex items-center gap-1.5"
                      onSubmit={(e) => {
                        e.preventDefault();
                        addProduction(row.articleId, row.nom, row.unite, Number(customVal));
                      }}
                    >
                      <input
                        type="number"
                        min={1}
                        step="any"
                        placeholder="Qté"
                        aria-label={`Quantité produite pour ${row.nom}`}
                        className="pg-input w-20"
                        value={customVal}
                        onChange={(e) =>
                          setCustomQtys((prev) => ({ ...prev, [row.articleId]: e.target.value }))
                        }
                      />
                      <button
                        type="submit"
                        disabled={isBusy || !customVal}
                        className="pg-button whitespace-nowrap px-3.5 py-2 text-xs"
                      >
                        {isBusy ? "…" : "En boutique"}
                      </button>
                    </form>
                    {row.currentBoutiqueStock > 0 && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => discardStock(row.articleId, row.nom)}
                        className="pg-button pg-button-secondary pg-danger whitespace-nowrap px-3 py-1.5 text-xs"
                        title="Retirer les gâteaux restants du comptoir et de la caisse (invendus d’hier ou abîmés)"
                      >
                        Retirer du comptoir
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Tableau analytique complet de la journée */}
      {summary.rows.length > 0 && (
        <section className="pg-card pg-card-pad pg-stack" aria-label="Analyse boutique du jour">
          <div className="pg-card-head">
            <div>
              <h2>Bilan boutique du {dateLisible(selectedDate)}</h2>
              <p>
                Suivi simple par produit : ce qui a été fabriqué, vendu, et ce qui reste en vitrine.
              </p>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-start text-sm">
              <thead>
                <tr className="border-b text-xs text-slate-600">
                  <th className="py-2 pe-3">Produit</th>
                  <th className="py-2 pe-3 text-end">Fabriqué</th>
                  <th className="py-2 pe-3 text-end">Vendu</th>
                  <th className="py-2 pe-3 text-end">Restant</th>
                  {canViewMoney && <th className="py-2 pe-3 text-end">Gagné (DA)</th>}
                  {canViewMoney && <th className="py-2 text-end">Valeur restante</th>}
                </tr>
              </thead>
              <tbody>
                {summary.rows.map((row) => (
                  <tr key={row.articleId} className="border-b last:border-b-0">
                    <td className="py-2 pe-3 font-semibold">{row.nom}</td>
                    <td className="py-2 pe-3 text-end">{quantite(row.producedToday, row.unite)}</td>
                    <td className="py-2 pe-3 text-end">{quantite(row.soldToday, row.unite)}</td>
                    <td className="py-2 pe-3 text-end font-semibold">
                      {quantite(row.keptRemaining, row.unite)}
                    </td>
                    {canViewMoney && (
                      <td className="py-2 pe-3 text-end font-semibold text-emerald-800">
                        {dinars(row.revenueTodayDa, false)}
                      </td>
                    )}
                    {canViewMoney && (
                      <td className="py-2 text-end pg-muted">
                        {dinars(row.remainingValueDa, false)}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t font-bold">
                  <td className="pt-2.5 pe-3">Total du jour</td>
                  <td className="pt-2.5 pe-3 text-end">{quantite(summary.totalProduced, "pcs")}</td>
                  <td className="pt-2.5 pe-3 text-end">{quantite(summary.totalSold, "pcs")}</td>
                  <td className="pt-2.5 pe-3 text-end">{quantite(summary.totalRemaining, "pcs")}</td>
                  {canViewMoney && (
                    <td className="pt-2.5 pe-3 text-end text-emerald-800">
                      {dinars(summary.totalRevenueDa, false)}
                    </td>
                  )}
                  {canViewMoney && (
                    <td className="pt-2.5 text-end">
                      {dinars(summary.totalRemainingValueDa, false)}
                    </td>
                  )}
                </tr>
              </tfoot>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
