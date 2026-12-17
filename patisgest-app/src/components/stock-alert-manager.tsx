"use client";

import { logIgnoredError } from "../lib/safe-error.ts";
import { useMemo, useState, useSyncExternalStore, useTransition } from "react";
import { updateArticleAlertAction } from "@/lib/actions-stock";
import {
  ALERT_DAYS_STORAGE_KEY_PREFIX,
  normalizeAlertSettings,
  sanitizeAlertDaysMap,
} from "@/lib/daily-production";
import {
  indexLots,
  quantite,
  stockArticle,
  type StockArticle,
  type StockLot,
} from "@/lib/workspace-data";
import { Notice } from "./workspace-ui";
import { Icon } from "./workspace-icons";

type FilterKind = "tous" | "alerte" | "matiere" | "produit";

function readAlertDaysMap(scopeKey: string): Record<string, number> {
  try {
    return sanitizeAlertDaysMap(
      window.localStorage.getItem(`${ALERT_DAYS_STORAGE_KEY_PREFIX}${scopeKey}`),
    );
  } catch {
    return {};
  }
}

function writeAlertDays(scopeKey: string, articleId: string, jours: number) {
  try {
    const current = readAlertDaysMap(scopeKey);
    current[articleId] = jours;
    window.localStorage.setItem(
      `${ALERT_DAYS_STORAGE_KEY_PREFIX}${scopeKey}`,
      JSON.stringify(current),
    );
    window.dispatchEvent(new Event("patisgest-alert-days-updated"));
  } catch (ignoredErr) {
    /* ignore storage errors */
    logIgnoredError("stock-alert-manager", ignoredErr);
  }
}

/**
 * Permet au Propriétaire et au Laboratoire de régler directement :
 *  - le seuil minimum (« alerter sous combien ? »)
 *  - le délai d’alerte avant péremption DLC (« alerter combien de jours avant ? »)
 * Utilisé dans Achats (et complémentaire à l’édition inline dans Stocks).
 */
export default function StockAlertManager({
  articles,
  lots,
  today,
  mode,
  scopeKey = "demo",
  onDemoUpdateAlert,
}: {
  articles: StockArticle[];
  lots: StockLot[];
  today: string;
  mode: "demo" | "supabase";
  scopeKey?: string;
  onDemoUpdateAlert?: (articleId: string, seuil: number, alerteJours: number) => void;
}) {
  const [filter, setFilter] = useState<FilterKind>("tous");
  const [search, setSearch] = useState("");
  const [drafts, setDrafts] = useState<Record<string, { seuil: string; alerteJours: string }>>({});
  const [feedback, setFeedback] = useState<{ kind: "success" | "error"; text: string } | null>(null);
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
  const storedAlertDays = useMemo(
    () => sanitizeAlertDaysMap(alertDaysSnapshot),
    [alertDaysSnapshot],
  );

  const byArticle = useMemo(() => indexLots(lots), [lots]);

  const rows = useMemo(() => {
    return articles
      .map((a) => {
        const effectiveAlertDays =
          a.alerteJours ?? storedAlertDays[a.id] ?? 7;
        const articleWithDays: StockArticle = { ...a, alerteJours: effectiveAlertDays };
        const st = stockArticle(articleWithDays, byArticle.get(a.id) ?? [], today);
        const deficit = a.seuil > 0 ? Math.max(0, Math.round((a.seuil - st.quantity) * 100) / 100) : 0;
        return { article: articleWithDays, stock: st, deficit };
      })
      .sort((x, y) => {
        const ax = x.stock.signals.length > 0 ? 0 : 1;
        const ay = y.stock.signals.length > 0 ? 0 : 1;
        if (ax !== ay) return ax - ay;
        return x.article.nom.localeCompare(y.article.nom, "fr");
      });
  }, [articles, byArticle, storedAlertDays, today]);

  const alertCount = rows.filter((r) => r.stock.signals.length > 0).length;

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter(({ article, stock }) => {
      if (filter === "alerte" && stock.signals.length === 0) return false;
      if (filter === "matiere" && article.niveau !== "matiere") return false;
      if (filter === "produit" && article.niveau !== "produit") return false;
      if (q && !`${article.nom} ${article.code}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [rows, filter, search]);

  function getDraft(article: StockArticle) {
    return (
      drafts[article.id] ?? {
        seuil: String(article.seuil),
        alerteJours: String(article.alerteJours ?? 7),
      }
    );
  }

  function updateDraft(article: StockArticle, patch: Partial<{ seuil: string; alerteJours: string }>) {
    const current = getDraft(article);
    setDrafts((prev) => ({ ...prev, [article.id]: { ...current, ...patch } }));
  }

  function saveRow(article: StockArticle) {
    const d = getDraft(article);
    let normalized;
    try {
      normalized = normalizeAlertSettings(Number(d.seuil), Number(d.alerteJours));
    } catch (err) {
      setFeedback({
        kind: "error",
        text: err instanceof Error ? err.message : "Valeurs d’alerte invalides.",
      });
      return;
    }

    if (mode === "demo") {
      onDemoUpdateAlert?.(article.id, normalized.seuil, normalized.alerteJours);
      writeAlertDays(scopeKey, article.id, normalized.alerteJours);
      setFeedback({
        kind: "success",
        text: `Alerte mise à jour pour ${article.nom} : minimum ${quantite(normalized.seuil, article.unite)}, DLC J-${normalized.alerteJours}.`,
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
        setFeedback({ kind: "error", text: res.erreur });
      } else {
        writeAlertDays(scopeKey, article.id, normalized.alerteJours);
        setDrafts((prev) => {
          const next = { ...prev };
          delete next[article.id];
          return next;
        });
        setFeedback({
          kind: "success",
          text: `Alerte enregistrée pour ${article.nom} : minimum ${quantite(normalized.seuil, article.unite)}, DLC J-${normalized.alerteJours}.`,
        });
      }
    });
  }

  return (
    <section className="pg-card pg-card-pad pg-stack" aria-label="Seuils d’alerte stock et achats">
      <div className="pg-card-head">
        <div>
          <h2>Seuils d’alerte &amp; minimums</h2>
          <p>
            Choisissez pour chaque produit ou ingrédient le <b>minimum en stock</b> et <b>quand alerter avant la DLC</b>.
          </p>
        </div>
        <span className="pg-badge" data-tone={alertCount > 0 ? "warning" : "success"}>
          {alertCount > 0 ? `${alertCount} alerte${alertCount > 1 ? "s" : ""}` : "Seuils OK"}
        </span>
      </div>

      <div className="pg-stock-toolbar">
        <div className="pg-filter-row" role="group" aria-label="Filtrer les seuils">
          {(
            [
              ["tous", "Tout"],
              ["alerte", "En alerte"],
              ["matiere", "Ingrédients"],
              ["produit", "Gâteaux"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              className="pg-filter"
              aria-pressed={filter === id}
              onClick={() => setFilter(id)}
            >
              {label}
              {id === "alerte" && <span className="pg-filter-count">{alertCount}</span>}
            </button>
          ))}
        </div>
        <div className="pg-search">
          <Icon name="search" size={16} />
          <input
            type="search"
            className="pg-input"
            placeholder="Chercher un article…"
            aria-label="Chercher un article à régler"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </div>

      {feedback && <Notice kind={feedback.kind}>{feedback.text}</Notice>}

      {visible.length === 0 ? (
        <p className="pg-muted text-sm">Aucun article ne correspond à ce filtre.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-start text-sm">
            <thead>
              <tr className="border-b text-xs text-slate-600">
                <th className="py-2 pe-3">Article</th>
                <th className="py-2 pe-3">Stock actuel</th>
                <th className="py-2 pe-3">Seuil minimum</th>
                <th className="py-2 pe-3">Alerte avant date limite (jours)</th>
                <th className="py-2 text-end">Action</th>
              </tr>
            </thead>
            <tbody>
              {visible.map(({ article, stock, deficit }) => {
                const draft = getDraft(article);
                const isBusy = pending && savingId === article.id;
                return (
                  <tr key={article.id} className="border-b last:border-b-0">
                    <td className="py-2.5 pe-3">
                      <div className="font-semibold">{article.nom}</div>
                      <div className="text-xs pg-muted">
                        {article.code} · {article.niveau === "produit" ? "Gâteau / produit" : "Ingrédient"}
                      </div>
                    </td>
                    <td className="py-2.5 pe-3 whitespace-nowrap">
                      <div className="font-semibold">{quantite(stock.quantity, article.unite)}</div>
                      {stock.signals.length > 0 ? (
                        <div className="mt-0.5 flex flex-wrap gap-1">
                          {stock.signals.slice(0, 2).map((s) => (
                            <span key={s.label} className="pg-badge" data-tone={s.tone}>
                              {s.label}
                            </span>
                          ))}
                          {deficit > 0 && (
                            <span className="text-xs font-medium text-amber-800">
                              Manque {quantite(deficit, article.unite)}
                            </span>
                          )}
                        </div>
                      ) : (
                        <span className="text-xs text-emerald-700">Stock suffisant</span>
                      )}
                    </td>
                    <td className="py-2.5 pe-3">
                      <div className="flex items-center gap-1.5">
                        <input
                          type="number"
                          min={0}
                          step="any"
                          aria-label={`Seuil minimum pour ${article.nom}`}
                          className="pg-input w-24"
                          value={draft.seuil}
                          onChange={(e) => updateDraft(article, { seuil: e.target.value })}
                        />
                        <span className="text-xs pg-muted">{article.unite}</span>
                      </div>
                    </td>
                    <td className="py-2.5 pe-3">
                      <div className="flex items-center gap-1.5">
                        <input
                          type="number"
                          min={0}
                          max={365}
                          step={1}
                          aria-label={`Alerte DLC en jours pour ${article.nom}`}
                          className="pg-input w-20"
                          value={draft.alerteJours}
                          onChange={(e) => updateDraft(article, { alerteJours: e.target.value })}
                        />
                        <span className="text-xs pg-muted">j avant</span>
                      </div>
                    </td>
                    <td className="py-2.5 text-end whitespace-nowrap">
                      <button
                        type="button"
                        className="pg-button pg-button-secondary"
                        disabled={isBusy}
                        onClick={() => saveRow(article)}
                      >
                        {isBusy ? "…" : "Enregistrer"}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}