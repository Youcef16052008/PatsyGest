"use client";

import { useMemo, useState, useSyncExternalStore, useTransition, type FormEvent } from "react";
import Link from "next/link";
import { discardBoutiqueStockAction, recordDailyProductionAction } from "@/lib/actions-stock";
import {
  computeDailyProductionAnalytics,
  DAILY_PROD_STORAGE_KEY_PREFIX,
  sanitizeDailyProdEntries,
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

function readLocalDailyEntries(scopeKey: string): DailyProductionEntry[] {
  try {
    return sanitizeDailyProdEntries(
      window.localStorage.getItem(`${DAILY_PROD_STORAGE_KEY_PREFIX}${scopeKey}`),
    );
  } catch {
    return [];
  }
}

function appendLocalDailyEntry(scopeKey: string, entry: DailyProductionEntry) {
  try {
    const existing = readLocalDailyEntries(scopeKey);
    const next = [entry, ...existing].slice(0, 500);
    window.localStorage.setItem(
      `${DAILY_PROD_STORAGE_KEY_PREFIX}${scopeKey}`,
      JSON.stringify(next),
    );
    window.dispatchEvent(new Event("patisgest-daily-prod-updated"));
  } catch {
    /* ignore storage errors */
  }
}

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
  }) => void;
  onDemoDiscard?: (articleId: string) => void;
  onDemoCreateProduct?: (input: { nom: string; prixTtc: number; seuil: number }) => void;
}) {
  const [selectedDate, setSelectedDate] = useState(today);
  const [siteId, setSiteId] = useState(boutiqueSites[0]?.id ?? "Boutique");
  const [customQtys, setCustomQtys] = useState<Record<string, string>>({});
  const [dlcDays, setDlcDays] = useState(2);
  const [search, setSearch] = useState("");
  const [showNewForm, setShowNewForm] = useState(false);
  const [newNom, setNewNom] = useState("");
  const [newPrix, setNewPrix] = useState("");
  const [newSeuil, setNewSeuil] = useState("6");
  const [feedback, setFeedback] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [busyArticleId, setBusyArticleId] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const localEntriesRaw = useSyncExternalStore(
    (cb) => {
      window.addEventListener("storage", cb);
      window.addEventListener("patisgest-daily-prod-updated", cb);
      return () => {
        window.removeEventListener("storage", cb);
        window.removeEventListener("patisgest-daily-prod-updated", cb);
      };
    },
    () => {
      try {
        return window.localStorage.getItem(`${DAILY_PROD_STORAGE_KEY_PREFIX}${scopeKey}`) ?? "[]";
      } catch {
        return "[]";
      }
    },
    () => "[]",
  );

  const allEntries = useMemo(() => {
    if (mode === "demo") return entries;
    const local = sanitizeDailyProdEntries(localEntriesRaw);
    const seen = new Set(entries.map((e) => e.id));
    return [...entries, ...local.filter((e) => !seen.has(e.id))];
  }, [mode, entries, localEntriesRaw]);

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
      onDemoRecord?.({ articleId, qty, date: selectedDate, dlcDays });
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
        appendLocalDailyEntry(scopeKey, {
          id: crypto.randomUUID(),
          date: selectedDate,
          articleId,
          qtyProduced: qty,
          recordedAt: new Date().toISOString(),
          recordedBy: authorName,
        });
        setCustomQtys((prev) => ({ ...prev, [articleId]: "" }));
        setFeedback({
          kind: "success",
          text: `+${quantite(qty, unite)} de ${nom} ajouté en boutique — disponible en caisse.`,
        });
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
        <div className={`grid gap-3 ${canViewMoney ? "sm:grid-cols-2 lg:grid-cols-4" : "sm:grid-cols-3"}`}>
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
                onChange={(e) => setDlcDays(Number(e.target.value))}
              >
                <option value={1}>1 jour (jour même / lendemain)</option>
                <option value={2}>2 jours (pâtisserie fraîche)</option>
                <option value={3}>3 jours (tartes &amp; gâteaux)</option>
                <option value={7}>7 jours (secs &amp; orientaux)</option>
              </select>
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
                    {[6, 12, 20].map((preset) => (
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
