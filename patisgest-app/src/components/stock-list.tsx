"use client";

import { logIgnoredError } from "../lib/safe-error.ts";
import { useId, useMemo, useState, useSyncExternalStore, useTransition } from "react";
import Link from "next/link";
import { updateArticleAlertAction } from "@/lib/actions-stock";
import {
  ALERT_DAYS_STORAGE_KEY_PREFIX,
  normalizeAlertSettings,
  sanitizeAlertDaysMap,
} from "@/lib/daily-production";
import { correspond, dateLisible, indexLots, ordreLots, plusJours, quantite, stockArticle, type StockArticle, type StockLot, type WorkspaceSite } from "@/lib/workspace-data";
import { EmptyState, Notice } from "./workspace-ui";
import { stockAlertRank, stockOverview } from "@/lib/stock-overview";
import { isManagedInStockInventory, isResaleArticle } from "@/lib/recipe-linkage";
import { Icon } from "./workspace-icons";
import { useSoftwareSettings } from "@/lib/use-software-settings";

const allFilters = [
  { id: "tous", label: "Tout" }, { id: "alerte", label: "À racheter" },
  { id: "dlc", label: "DLC proche" },
  { id: "matiere", label: "Ingrédients" }, { id: "revente", label: "Achat-revente" },
] as const;
const sellerFilters = [
  { id: "tous", label: "Tous les produits" }, { id: "alerte", label: "Stock bas / rupture" },
  { id: "dlc", label: "DLC proche" },
] as const;
const nomType = (value: string) => value === "produit" ? "Gâteau / produit fini" : value === "matiere" ? "Ingrédient" : "Autre article";
const LIMIT = 12;

function saveAlertDaysLocal(scopeKey: string, articleId: string, jours: number) {
  try {
    const raw = window.localStorage.getItem(`${ALERT_DAYS_STORAGE_KEY_PREFIX}${scopeKey}`);
    const map = sanitizeAlertDaysMap(raw);
    map[articleId] = jours;
    window.localStorage.setItem(`${ALERT_DAYS_STORAGE_KEY_PREFIX}${scopeKey}`, JSON.stringify(map));
    window.dispatchEvent(new Event("patisgest-alert-days-updated"));
  } catch (ignoredErr) {
    /* ignore */
    logIgnoredError("stock-list", ignoredErr);
  }
}

export default function StockList({
  articles,
  lots,
  sites,
  today,
  filtre,
  canEditAlerts = false,
  sellerMode = false,
  mode = "supabase",
  scopeKey = "demo",
  onDemoUpdateAlert,
}: {
  articles: StockArticle[] | null;
  lots: StockLot[] | null;
  sites: WorkspaceSite[] | null;
  today: string;
  filtre?: string;
  canEditAlerts?: boolean;
  sellerMode?: boolean;
  mode?: "demo" | "supabase";
  scopeKey?: string;
  onDemoUpdateAlert?: (articleId: string, seuil: number, alerteJours: number) => void;
}) {
  const id = useId();
  const settings = useSoftwareSettings(scopeKey);
  const [recherche, setRecherche] = useState("");
  const [selection, setSelection] = useState(
    filtre === "alerte" || filtre === "revente" || filtre === "dlc" ? filtre : "tous",
  );
  const [site, setSite] = useState("");
  const [limit, setLimit] = useState(LIMIT);
  const [drafts, setDrafts] = useState<Record<string, { seuil: string; alerteJours: string }>>({});
  const [alertFeedback, setAlertFeedback] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const alertDaysSnapshot = useSyncExternalStore(
    (cb) => {
      window.addEventListener("storage", cb);
      window.addEventListener("patisgest-alert-days-updated", cb);
      return () => {
        window.removeEventListener("storage", cb);
        window.removeEventListener("patisgest-alert-days-updated", cb);
      };
    },
    () => {
      try {
        return window.localStorage.getItem(`${ALERT_DAYS_STORAGE_KEY_PREFIX}${scopeKey}`) ?? "{}";
      } catch {
        return "{}";
      }
    },
    () => "{}",
  );
  const storedAlertDays = useMemo(() => sanitizeAlertDaysMap(alertDaysSnapshot), [alertDaysSnapshot]);

  const boutiqueSiteIds = useMemo(
    () => new Set((sites ?? []).filter((s) => s.type === "boutique").map((s) => s.id)),
    [sites],
  );
  const effectiveSites = useMemo(
    () => (sellerMode ? (sites ?? []).filter((s) => s.type === "boutique") : sites),
    [sellerMode, sites],
  );
  const effectiveArticles = useMemo(() => {
    if (!articles) return null;
    // Les gâteaux finis ne sont pas stockés dans l'inventaire des matières premières :
    // ils sont gérés dans Production du jour et Caisse rapide.
    const base = sellerMode
      ? articles.filter((a) => a.niveau === "produit")
      : articles.filter((a) => isManagedInStockInventory(a, new Set(articles.filter(a => a.origine === "recette").map(a => a.id)), false));
    return base.map((a) => ({
      ...a,
      alerteJours: a.alerteJours ?? storedAlertDays[a.id] ?? settings.dlcAlertDays,
    }));
  }, [articles, sellerMode, storedAlertDays, settings.dlcAlertDays]);
  const effectiveLots = useMemo(() => {
    if (!lots) return null;
    if (!sellerMode || boutiqueSiteIds.size === 0) return lots;
    return lots.filter((l) => boutiqueSiteIds.has(l.siteId));
  }, [lots, sellerMode, boutiqueSiteIds]);

  const indexed = useMemo(() => indexLots(effectiveLots ?? [], site), [effectiveLots, site]);
  const rows = useMemo(() => (effectiveArticles ?? []).map(article => {
    const items = indexed.get(article.id) ?? [];
    return { article, items, stock: effectiveLots ? stockArticle(article, items, today) : null };
  }), [effectiveArticles, indexed, effectiveLots, today]);
  const summary = effectiveArticles && effectiveLots ? stockOverview(rows.map(({ stock }) => ({ signals: stock?.signals ?? [] }))) : null;
  const alertes = summary?.alertes ?? null;
  const nomsSites = new Map(sites?.map(s => [s.id, s.label]));
  const filters = sellerMode ? sellerFilters : allFilters;
  const dlcLimit = plusJours(today, settings.dlcAlertDays);
  const kpis = {
    references: effectiveArticles?.length ?? 0,
    alertes: summary?.alertes ?? 0,
    ruptures: rows.filter(({ stock }) => (stock?.quantity ?? 0) <= 0).length,
    dlcProches: rows.filter(({ stock }) => Boolean(stock?.nextDlc) && stock!.nextDlc! <= dlcLimit).length,
  };
  const visible = rows.filter(({ article, items, stock }) => (selection === "tous" || selection === article.niveau || (selection === "revente" && isResaleArticle(article, new Set())) || (selection === "alerte" && (stock?.signals.length ?? 0) > 0) || (selection === "dlc" && Boolean(stock?.nextDlc) && stock!.nextDlc! <= dlcLimit)) &&
    correspond(`${article.nom} ${article.code} ${items.map((l) => l.numero).join(" ")}`, recherche))
    .sort((a, b) => selection === "alerte" ? stockAlertRank(a.stock?.signals ?? []) - stockAlertRank(b.stock?.signals ?? []) : 0);

  function getDraft(article: StockArticle) {
    return drafts[article.id] ?? {
      seuil: String(article.seuil),
      alerteJours: String(article.alerteJours ?? 7),
    };
  }

  function saveAlert(article: StockArticle) {
    const d = getDraft(article);
    let normalized;
    try {
      normalized = normalizeAlertSettings(Number(d.seuil), Number(d.alerteJours));
    } catch (err) {
      setAlertFeedback({ kind: "error", text: err instanceof Error ? err.message : "Valeurs invalides." });
      return;
    }
    if (mode === "demo") {
      onDemoUpdateAlert?.(article.id, normalized.seuil, normalized.alerteJours);
      saveAlertDaysLocal(scopeKey, article.id, normalized.alerteJours);
      setAlertFeedback({
        kind: "success",
        text: `Alerte enregistrée pour ${article.nom} : minimum ${quantite(normalized.seuil, article.unite)}, DLC J-${normalized.alerteJours}.`,
      });
      return;
    }
    setSavingId(article.id);
    startTransition(async () => {
      const fd = new FormData();
      fd.set("articleId", article.id);
      fd.set("seuil", String(normalized.seuil));
      fd.set("alerteJours", String(normalized.alerteJours));
      const res = await updateArticleAlertAction({}, fd);
      setSavingId(null);
      if (res.erreur) {
        setAlertFeedback({ kind: "error", text: res.erreur });
      } else {
        saveAlertDaysLocal(scopeKey, article.id, normalized.alerteJours);
        setDrafts((prev) => {
          const next = { ...prev };
          delete next[article.id];
          return next;
        });
        setAlertFeedback({
          kind: "success",
          text: `Alerte enregistrée pour ${article.nom} : minimum ${quantite(normalized.seuil, article.unite)}, DLC J-${normalized.alerteJours}.`,
        });
      }
    });
  }

  return <section className="pg-stock pg-card pg-card-pad" aria-labelledby={id} data-tour="stock-list">
    <div className="pg-card-head"><div><h2 id={id}>{sellerMode ? "Produits disponibles en boutique" : "Ce qui reste"}</h2><p>{sellerMode ? "Quantités prêtes à vendre à la caisse (lecture seule)." : "Touchez une ligne pour voir les lots et régler le seuil d’alerte (minimum et délai DLC)."}</p></div>
      {!sellerMode && !!effectiveSites?.length && <label className="pg-field pg-site-filter">Site
        <select className="pg-input" value={site} onChange={(event) => { setSite(event.target.value); setLimit(LIMIT); }}>
          <option value="">Tous les sites</option>{effectiveSites.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}
        </select></label>}
    </div>
    {alertFeedback && <Notice kind={alertFeedback.kind}>{alertFeedback.text}</Notice>}
    {effectiveArticles !== null && effectiveLots !== null && (
      <div className="pg-kpis" aria-label="Indicateurs de stock" data-testid="stock-kpis">
        <div className="pg-kpi">
          <span className="pg-kpi-label">Références suivies</span>
          <strong className="pg-kpi-value">{kpis.references}</strong>
          <span className="pg-kpi-sub">sur ce périmètre</span>
        </div>
        <div className="pg-kpi">
          <span className="pg-kpi-label">À racheter</span>
          <strong className="pg-kpi-value">{kpis.alertes}</strong>
          <span className="pg-kpi-sub">seuil, rupture ou DLC</span>
        </div>
        <div className="pg-kpi">
          <span className="pg-kpi-label">Ruptures</span>
          <strong className="pg-kpi-value">{kpis.ruptures}</strong>
          <span className="pg-kpi-sub">quantité disponible nulle</span>
        </div>
        <div className="pg-kpi">
          <span className="pg-kpi-label">DLC ≤ {settings.dlcAlertDays} j</span>
          <strong className="pg-kpi-value">{kpis.dlcProches}</strong>
          <span className="pg-kpi-sub">à écouler en priorité</span>
        </div>
      </div>
    )}
    {effectiveArticles === null ? <Notice kind="error">Impossible de charger les articles. Rechargez la page.</Notice> : <>
      {effectiveLots === null && <Notice kind="warning">Les quantités et les lots sont temporairement indisponibles.</Notice>}
      {sites === null && <Notice kind="warning">Les noms des sites ne sont pas disponibles.</Notice>}
      {summary && effectiveArticles.length > 0 && <div className="pg-stock-overview">
        <span className="pg-stock-overview-icon"><Icon name={summary.alertes ? "alert" : "check"} size={20}/></span>
        <div><strong>{summary.alertes ? `${summary.alertes} article${summary.alertes > 1 ? "s" : ""} ${sellerMode ? "en stock bas" : "à racheter"}` : "Tout est en stock"}</strong>
          <p>{summary.alertes ? [summary.quantites ? `${summary.quantites} quantité${summary.quantites > 1 ? "s" : ""} trop basse${summary.quantites > 1 ? "s" : ""}` : "", summary.dates ? `${summary.dates} date${summary.dates > 1 ? "s" : ""} à regarder` : "", summary.bloques ? `${summary.bloques} lot bloqué` : ""].filter(Boolean).join(" · ") : "Rien à signaler pour le site sélectionné."}</p></div>
        {summary.alertes > 0 && selection !== "alerte" && <button type="button" className="pg-button pg-button-secondary" onClick={() => { setSelection("alerte"); setRecherche(""); setLimit(LIMIT); }}>{sellerMode ? "Voir les alertes" : "Voir quoi racheter"} <Icon name="arrow" size={16}/></button>}
      </div>}
      <div className="pg-stock-toolbar">
        <div className="pg-filter-row" role="group" aria-label="Filtrer les articles">{filters.map(f =>
          <button type="button" key={f.id} className="pg-filter" aria-pressed={selection === f.id} disabled={f.id === "alerte" && effectiveLots === null}
            onClick={() => { setSelection(f.id); setLimit(LIMIT); }}>{f.label}{f.id === "alerte" && alertes !== null && <span className="pg-filter-count">{alertes}</span>}{f.id === "dlc" && <span className="pg-filter-count">{kpis.dlcProches}</span>}</button>)}</div>
        <div className="pg-search"><Icon name="search" size={17}/><input type="search" value={recherche} aria-label="Rechercher un article ou un lot" placeholder="Nom ou lot…"
          className="pg-input" onChange={event => { setRecherche(event.target.value); setLimit(LIMIT); }}/></div>
      </div>
      <p className="pg-list-count" role="status">{visible.length} {visible.length === 1 ? "article" : "articles"}{visible.length > limit && ` · ${limit} affichés`}</p>
      {visible.length === 0 ? <EmptyState title={effectiveArticles.length ? "Rien sous ce nom" : "Rien en stock pour l’instant"} text={effectiveArticles.length ? "Essayez un autre nom, ou « Tout »." : sellerMode ? "Aucun produit fini n’a encore été mis en boutique." : "Touchez « Nouvel article » en haut pour commencer."}/> :
        <ul className="pg-stock-list">{visible.slice(0, limit).map(({ article: a, items, stock }) => {
          const draft = getDraft(a);
          const isBusy = pending && savingId === a.id;
          return <li key={a.id}>
          <details className="pg-stock-item"><summary>
            <span className="pg-emblem" data-type={a.niveau}><Icon name={a.niveau === "produit" ? "cake" : "grain"} size={20}/></span>
            <span className="pg-stock-name">
              {a.nom}
              {!sellerMode && <small className="block text-xs font-normal pg-muted">Min : {a.seuil > 0 ? quantite(a.seuil, a.unite) : "aucun"} · DLC J-{a.alerteJours ?? 7}</small>}
            </span>
            <span className="pg-stock-qty"><strong>{stock ? quantite(stock.quantity, a.unite) : "—"}</strong><small>{stock ? "en stock" : "indisponible"}</small></span>
            <span className="pg-stock-signal">{stock?.signals.slice(0, 2).map(s => <span key={s.label} className="pg-badge" data-tone={s.tone}>{s.label}</span>)}</span>
            <Icon name="down" size={17}/>
          </summary>
          <div className="pg-stock-details">
            <dl className="pg-stock-meta">
              <div><dt>Type</dt><dd>{a.origine === "revente" ? "Achat-revente" : nomType(a.niveau)}</dd></div>
              <div><dt>Code</dt><dd>{a.code}</dd></div>
              <div><dt>Alerter sous</dt><dd>{a.seuil > 0 ? quantite(a.seuil, a.unite) : "Désactivé"}</dd></div>
              <div><dt>Alerte DLC</dt><dd>{(a.alerteJours ?? 7) > 0 ? `${a.alerteJours ?? 7} jours avant` : "Désactivée"}</dd></div>
            </dl>
            {canEditAlerts && !sellerMode && (
              <div className="mt-3 rounded-xl border p-3" style={{ background: "var(--pg-subtle)" }}>
                <p className="text-xs font-bold uppercase tracking-wide pg-muted mb-2">Régler l’alerte de cet article</p>
                <div className="flex flex-wrap items-end gap-3">
                  <label className="pg-field">
                    Seuil minimum ({a.unite})
                    <input
                      type="number"
                      min={0}
                      step="any"
                      className="pg-input w-28"
                      value={draft.seuil}
                      onChange={(e) => setDrafts((prev) => ({ ...prev, [a.id]: { ...draft, seuil: e.target.value } }))}
                    />
                  </label>
                  <label className="pg-field">
                    Alerter avant DLC (jours)
                    <input
                      type="number"
                      min={0}
                      max={365}
                      step={1}
                      className="pg-input w-28"
                      value={draft.alerteJours}
                      onChange={(e) => setDrafts((prev) => ({ ...prev, [a.id]: { ...draft, alerteJours: e.target.value } }))}
                    />
                  </label>
                  <button
                    type="button"
                    className="pg-button"
                    disabled={isBusy}
                    onClick={() => saveAlert(a)}
                  >
                    {isBusy ? "Enregistrement…" : "Enregistrer l’alerte"}
                  </button>
                </div>
              </div>
            )}
            {effectiveLots === null ? <p className="pg-muted">Les lots ne sont pas disponibles.</p> : items.length === 0 ? <p className="pg-muted">Aucun lot en stock pour ce filtre.</p> : <>
              <h3>Les lots</h3>
              <ul className="pg-lot-list">{items.slice().sort(ordreLots).map(lot => <li key={lot.id}>
                <span><b>{lot.numero}</b><small>{nomsSites.get(lot.siteId) ?? "Site non renseigné"}{lot.congele ? " · Congelé" : ""}</small></span>
                <b>{quantite(lot.qte, a.unite)}</b><span>{lot.dlc ? `DLC ${dateLisible(lot.dlc)}` : "Sans DLC"}</span>
                {lot.bloque && <span className="pg-badge" data-tone="danger">Bloqué</span>}
              </li>)}</ul>
            </>}
          </div></details>
        </li>;})}</ul>}
      {visible.length > limit && <button type="button" className="pg-button pg-button-secondary mt-3" onClick={() => setLimit(limit + LIMIT)}>Afficher plus d’articles</button>}
      {!sellerMode && <div className="pg-stock-foot"><Link href="/tracabilite" className="pg-text-link">Voir l’historique des lots <Icon name="arrow" size={16}/></Link></div>}
    </>}
  </section>;
}