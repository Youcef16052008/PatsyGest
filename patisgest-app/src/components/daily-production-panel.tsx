"use client";

import { useMemo, useState, useSyncExternalStore, useTransition, type FormEvent, type ReactNode } from "react";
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
import { EmptyState, Notice } from "./workspace-ui";
import { Icon } from "./workspace-icons";
import { useSoftwareSettings } from "@/lib/use-software-settings";
import { logIgnoredError } from "@/lib/safe-error";
import {
  DEFAULT_SHOP_PROFILE,
  FOURNEE_WAVES,
  SHOP_PROFILE_EVENT,
  SHOP_PROFILE_STORAGE_PREFIX,
  resolveTradePresets,
  sanitizeShopProfile,
} from "@/lib/four-trades-engine";

/**
 * Page spéciale « Production du jour » (Gâteaux, Tartes & Viennoiseries).
 * - Se renouvelle automatiquement chaque matin (`today`).
 * - Chaque fournée saisie alimente immédiatement le stock Boutique de la caisse.
 * - Calcule l’analyse du jour : fabriqué, vendu, restant/conservé en boutique,
 *   et recettes en DA (réservées au Propriétaire uniquement).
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
    /** Fournée Boulangerie / Viennoiserie : vague horaire + déduction matières optionnelle. */
    wave?: string;
    deductRawMaterials?: boolean;
  }) => void;
  onDemoDiscard?: (articleId: string) => void;
  onDemoCreateProduct?: (input: { nom: string; prixTtc: number; seuil: number }) => void;
  /** Contenu boulangerie optionnel (hub fournées/viennoiserie/B2B) — affiché si fourni. */
  bakeryContent?: ReactNode;
}) {
  const router = useRouter();
  const settings = useSoftwareSettings(scopeKey);
  // Phase 3 : préréglages de production adaptatifs (selon les métiers actifs du profil boutique)
  const profileRaw = useSyncExternalStore(
    (cb) => {
      window.addEventListener("storage", cb);
      window.addEventListener(SHOP_PROFILE_EVENT, cb);
      return () => {
        window.removeEventListener("storage", cb);
        window.removeEventListener(SHOP_PROFILE_EVENT, cb);
      };
    },
    () => {
      try {
        return window.localStorage.getItem(`${SHOP_PROFILE_STORAGE_PREFIX}${scopeKey}`);
      } catch (err) {
        logIgnoredError("daily-production-panel", err);
        return null;
      }
    },
    () => null,
  );
  const tradePresets = useMemo(() => {
    try {
      const profile = profileRaw ? sanitizeShopProfile(JSON.parse(profileRaw)) : DEFAULT_SHOP_PROFILE;
      return resolveTradePresets(profile.trades);
    } catch (err) {
      logIgnoredError("daily-production-panel", err);
      return resolveTradePresets(DEFAULT_SHOP_PROFILE.trades);
    }
  }, [profileRaw]);
  const [selectedDate, setSelectedDate] = useState(today);
  const [siteId, setSiteId] = useState(boutiqueSites[0]?.id ?? "Boutique");
  const [customQtys, setCustomQtys] = useState<Record<string, string>>({});
  const [dlcDaysDraft, setDlcDaysDraft] = useState<number | null>(null);
  const [waveSlot, setWaveSlot] = useState("");
  const [deductRaw, setDeductRaw] = useState(true);
  const dlcDays = dlcDaysDraft ?? settings.dlcAlertDays;
  const [search, setSearch] = useState("");
  const [rowFilter, setRowFilter] = useState<"tous" | "a_produire" | "en_caisse" | "rupture">("tous");
  const [showNewForm, setShowNewForm] = useState(false);
  const [newNom, setNewNom] = useState("");
  const [newPrix, setNewPrix] = useState("");
  const [newSeuil, setNewSeuil] = useState("6");
  const [feedback, setFeedback] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [busyArticleId, setBusyArticleId] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  // En mode démo comme en mode connecté (lots `PROD-%` lus en base), `entries`
  // est la source de vérité partagée entre appareils sans risque de doublon local.
  void scopeKey;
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
    return summary.rows.filter((r) => {
      if (rowFilter === "a_produire" && r.producedToday > 0) return false;
      if (rowFilter === "en_caisse" && r.currentBoutiqueStock <= 0) return false;
      if (rowFilter === "rupture" && r.currentBoutiqueStock > 0) return false;
      if (!q) return true;
      return `${r.nom} ${r.code}`.toLowerCase().includes(q);
    });
  }, [summary.rows, search, rowFilter]);

  const isToday = selectedDate === today;
  const yesterday = plusJours(today, -1);

  function addProduction(articleId: string, nom: string, unite: string, qty: number) {
    if (!Number.isFinite(qty) || qty <= 0) {
      setFeedback({ kind: "error", text: "Entrez une quantité positive à mettre en boutique." });
      return;
    }

    if (mode === "demo") {
      onDemoRecord?.({ articleId, qty, date: selectedDate, dlcDays, wave: waveSlot || undefined, deductRawMaterials: deductRaw });
      setCustomQtys((prev) => ({ ...prev, [articleId]: "" }));
      setFeedback({
        kind: "success",
        text: `+${quantite(qty, unite)} de ${nom} mis en boutique — disponible immédiatement en caisse.`,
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
      if (dlcDays > 0) fd.set("dlc", plusJours(selectedDate, dlcDays));
      const res = await recordDailyProductionAction({}, fd);
      setBusyArticleId(null);
      if (res.erreur) {
        setFeedback({ kind: "error", text: res.erreur });
      } else {
        setCustomQtys((prev) => ({ ...prev, [articleId]: "" }));
        setFeedback({
          kind: "success",
          text: `+${quantite(qty, unite)} de ${nom} ajouté en boutique — disponible en caisse.`,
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
            <button
              type="button"
              className="pg-filter"
              aria-pressed={isToday}
              onClick={() => setSelectedDate(today)}
            >
              Aujourd’hui
            </button>
            <button
              type="button"
              className="pg-filter"
              aria-pressed={selectedDate === yesterday}
              onClick={() => setSelectedDate(yesterday)}
            >
              Hier
            </button>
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
        <div
          className={`grid gap-3 ${canViewMoney ? "sm:grid-cols-2 lg:grid-cols-4" : "sm:grid-cols-3"}`}
          aria-label="Indicateurs de production"
          data-testid="production-kpis"
        >
          <div className="rounded-xl border p-3.5" style={{ background: "var(--pg-subtle)" }}>
            <div className="text-xs font-semibold uppercase tracking-wide pg-muted">Fabriqué ce jour</div>
            <div className="mt-1 text-2xl font-extrabold">{quantite(summary.totalProduced, "pcs")}</div>
            <div className="mt-0.5 text-xs pg-muted">
              {isToday ? "Compteur remis à 0 chaque matin" : `Bilan du ${dateLisible(selectedDate)}`}
            </div>
          </div>

          <div className="rounded-xl border p-3.5" style={{ background: "var(--pg-subtle)" }}>
            <div className="text-xs font-semibold uppercase tracking-wide pg-muted">Vendu en caisse</div>
            <div className="mt-1 text-2xl font-extrabold">{quantite(summary.totalSold, "pcs")}</div>
            <div className="mt-0.5 text-xs pg-muted">
              {summary.sellThroughPct !== null
                ? `${summary.sellThroughPct} % écoulé sur le stock du jour`
                : "Aucune vente enregistrée ce jour"}
            </div>
          </div>

          <div className="rounded-xl border p-3.5" style={{ background: "var(--pg-subtle)" }}>
            <div className="text-xs font-semibold uppercase tracking-wide pg-muted">Restant en boutique</div>
            <div className="mt-1 text-2xl font-extrabold">{quantite(summary.totalRemaining, "pcs")}</div>
            <div className="mt-0.5 text-xs">
              {summary.outOfStockCount > 0 ? (
                <span className="font-semibold text-amber-800">
                  {summary.outOfStockCount} produit{summary.outOfStockCount > 1 ? "s" : ""} à 0 en caisse
                </span>
              ) : (
                <span className="text-emerald-700">Tous les produits sont en vitrine</span>
              )}
            </div>
          </div>

          {canViewMoney && (
            <div className="rounded-xl border p-3.5" style={{ background: "var(--pg-ok-bg)" }}>
              <div className="text-xs font-semibold uppercase tracking-wide" style={{ color: "var(--pg-ok-ink)" }}>
                Gagné ce jour
              </div>
              <div className="mt-1 text-2xl font-extrabold" style={{ color: "var(--pg-ok-ink)" }}>
                {dinars(summary.totalRevenueDa, false)}
              </div>
              <div className="mt-0.5 text-xs" style={{ color: "var(--pg-ok-ink)" }}>
                Valeur restante : {dinars(summary.totalRemainingValueDa, false)}
              </div>
            </div>
          )}
        </div>

        {/* Options simples (site boutique, DLC par défaut, recherche) */}
        <div className="flex flex-wrap items-end justify-between gap-3 pt-1">
          <div className="flex flex-wrap items-end gap-3">
            <div className="pg-search min-w-[220px]">
              <Icon name="search" size={16} />
              <input
                type="search"
                className="pg-input"
                placeholder="Chercher un produit…"
                aria-label="Chercher un produit à produire"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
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
              Fraîcheur (DLC)
              <select
                className="pg-input"
                value={dlcDays}
                onChange={(e) => setDlcDaysDraft(Number(e.target.value))}
              >
                {[...new Set([0, 1, 2, 3, 7, settings.dlcAlertDays])].sort((a, b) => a - b).map((days) => (
                  <option key={days} value={days}>
                    {days === 0 ? "0 · pain chaud du jour" : `${days} jour${days > 1 ? "s" : ""}`}
                    {days === settings.dlcAlertDays ? " (préférence)" : ""}
                  </option>
                ))}
              </select>
            </label>
            <label className="pg-field">
              Fournée (heure de sortie)
              <select
                className="pg-input"
                value={waveSlot}
                onChange={(e) => setWaveSlot(e.target.value)}
              >
                <option value="">Sans vague</option>
                {FOURNEE_WAVES.map((w) => (
                  <option key={w} value={w}>
                    Fournée {w}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-2 text-xs font-semibold pg-muted">
              <input
                type="checkbox"
                checked={deductRaw}
                onChange={(e) => setDeductRaw(e.target.checked)}
              />
              Déduire les matières premières
            </label>
          </div>
          <div className="flex flex-wrap gap-2">
            {onDemoCreateProduct ? (
              <button
                type="button"
                className="pg-button pg-button-secondary"
                onClick={() => setShowNewForm((v) => !v)}
              >
                <Icon name="plus" size={16} /> Nouveau gâteau / tarte
              </button>
            ) : (
              <Link href="/recettes" className="pg-button pg-button-secondary">
                <Icon name="plus" size={16} /> Nouvelle recette
              </Link>
            )}
            {canViewMoney && (
              <Link href="/caisse" className="pg-button">
                Voir la caisse <Icon name="arrow" size={16} />
              </Link>
            )}
          </div>
        </div>

        {bakeryContent}

        <div className="pg-filter-row" role="group" aria-label="Filtrer la production">
          {[
            { id: "tous", label: "Tous les produits" },
            { id: "a_produire", label: "À produire" },
            { id: "en_caisse", label: "En caisse" },
            { id: "rupture", label: "Rupture" },
          ].map((f) => (
            <button
              key={f.id}
              type="button"
              className="pg-filter"
              aria-pressed={rowFilter === f.id}
              onClick={() => setRowFilter(f.id as typeof rowFilter)}
            >
              {f.label}
            </button>
          ))}
        </div>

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
                    {tradePresets.productionPresets.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        disabled={isBusy}
                        className="pg-button pg-button-secondary px-3 py-1.5 text-xs"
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
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b text-xs text-slate-600">
                  <th className="py-2 pr-3">Produit</th>
                  <th className="py-2 pr-3 text-right">Fabriqué</th>
                  <th className="py-2 pr-3 text-right">Vendu</th>
                  <th className="py-2 pr-3 text-right">Restant</th>
                  {canViewMoney && <th className="py-2 pr-3 text-right">Gagné (DA)</th>}
                  {canViewMoney && <th className="py-2 text-right">Valeur restante</th>}
                </tr>
              </thead>
              <tbody>
                {summary.rows.map((row) => (
                  <tr key={row.articleId} className="border-b last:border-b-0">
                    <td className="py-2 pr-3 font-semibold">{row.nom}</td>
                    <td className="py-2 pr-3 text-right">{quantite(row.producedToday, row.unite)}</td>
                    <td className="py-2 pr-3 text-right">{quantite(row.soldToday, row.unite)}</td>
                    <td className="py-2 pr-3 text-right font-semibold">
                      {quantite(row.keptRemaining, row.unite)}
                    </td>
                    {canViewMoney && (
                      <td className="py-2 pr-3 text-right font-semibold text-emerald-800">
                        {dinars(row.revenueTodayDa, false)}
                      </td>
                    )}
                    {canViewMoney && (
                      <td className="py-2 text-right pg-muted">
                        {dinars(row.remainingValueDa, false)}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t font-bold">
                  <td className="pt-2.5 pr-3">Total du jour</td>
                  <td className="pt-2.5 pr-3 text-right">{quantite(summary.totalProduced, "pcs")}</td>
                  <td className="pt-2.5 pr-3 text-right">{quantite(summary.totalSold, "pcs")}</td>
                  <td className="pt-2.5 pr-3 text-right">{quantite(summary.totalRemaining, "pcs")}</td>
                  {canViewMoney && (
                    <td className="pt-2.5 pr-3 text-right text-emerald-800">
                      {dinars(summary.totalRevenueDa, false)}
                    </td>
                  )}
                  {canViewMoney && (
                    <td className="pt-2.5 text-right">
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