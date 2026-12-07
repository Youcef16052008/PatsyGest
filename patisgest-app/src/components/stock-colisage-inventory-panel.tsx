"use client";

import { useMemo, useState } from "react";
import {
  BULK_COLISAGE_PRESETS,
  computeInventoryReconciliation,
  convertBulkColisage,
  type InventoryAuditLine,
} from "@/lib/four-trades-engine";
import { dinars } from "@/lib/workspace-data";
import { useLocale } from "./locale-provider";
import { Icon } from "./workspace-icons";

export type ColisageArticleOption = {
  id: string;
  nom: string;
  unite: string;
  /** Quantité théorique connue (stock connecté) — pré-remplit l'inventaire. */
  theoriq?: number;
  /** Coût unitaire DA connu (propriétaire uniquement). */
  coutUnitaireDa?: number;
};

export type ColisageReceiveResult = { ok: boolean; message: string };

/**
 * Réception en vrac (sacs 50/25 kg, cartons, bidons, plateaux d'œufs) +
 * inventaire physique avec écrêtage shrinkage chiffré en DA et rapport A4.
 * `onReceive` branche la réception réelle (demo store ou RPC Supabase) ;
 * tant qu'aucun résultat n'est confirmé, rien n'est prétendu enregistré.
 */
export default function StockColisageInventoryPanel({
  articles,
  canViewMoney = false,
  onReceive,
  today,
}: {
  articles: ColisageArticleOption[];
  canViewMoney?: boolean;
  onReceive?: (input: {
    articleId: string;
    numero: string;
    site: string;
    qte: number;
    pu: number;
    dlc?: string;
  }) => Promise<ColisageReceiveResult> | ColisageReceiveResult;
  today?: string;
}) {
  const { locale } = useLocale();
  const [mode, setMode] = useState<"colisage" | "inventaire">("colisage");

  // ---- Réception vrac ----
  const [articleId, setArticleId] = useState("");
  const [presetId, setPresetId] = useState("sac_50");
  const [packCount, setPackCount] = useState("1");
  const [packPrice, setPackPrice] = useState("");
  const [lotNumero, setLotNumero] = useState("");
  const [dlc, setDlc] = useState("");
  const [colisageFeedback, setColisageFeedback] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [colisageBusy, setColisageBusy] = useState(false);

  const preset = BULK_COLISAGE_PRESETS.find((p) => p.id === presetId) ?? BULK_COLISAGE_PRESETS[0];
  const count = Number(packCount);
  const price = packPrice.trim() ? Number(packPrice) : 0;
  const preview = useMemo(
    () =>
      convertBulkColisage(
        Number.isFinite(count) ? count : 0,
        preset.factor,
        Number.isFinite(price) ? price : 0,
      ),
    [count, preset.factor, price],
  );
  const article = articles.find((a) => a.id === articleId) ?? null;

  async function submitColisage() {
    setColisageFeedback(null);
    if (!article) {
      setColisageFeedback({ kind: "err", text: "Choisissez la matière première réceptionnée." });
      return;
    }
    if (!Number.isFinite(count) || count <= 0) {
      setColisageFeedback({ kind: "err", text: "Nombre de colisages invalide." });
      return;
    }
    if (article.unite.trim().toLowerCase() !== preset.baseUnit.toLowerCase()) {
      setColisageFeedback({ kind: "err", text: `Unité incompatible : ce colisage exige un article stocké en ${preset.baseUnit}.` });
      return;
    }
    const qte = preview.totalBaseQty;
    const pu = preview.unitCostDa;
    const numero =
      lotNumero.trim() ||
      `VRAC-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${articleId.slice(0, 4).toUpperCase()}`;
    if (!onReceive) {
      setColisageFeedback({ kind: "err", text: "Réception indisponible sur cet écran." });
      return;
    }
    setColisageBusy(true);
    try {
      const res = await onReceive({
        articleId: article.id,
        numero,
        site: "Labo",
        qte,
        pu,
        dlc: dlc || undefined,
      });
      setColisageFeedback(
        res.ok
          ? {
              kind: "ok",
              text: `Lot ${numero} réceptionné : ${qte} ${article.unite} (${count} × ${preset.labelFr}).`,
            }
          : { kind: "err", text: res.message },
      );
      if (res.ok) {
        setLotNumero("");
        setPackCount("1");
        setPackPrice("");
        setDlc("");
      }
    } finally {
      setColisageBusy(false);
    }
  }

  // ---- Inventaire physique ----
  const [countedDraft, setCountedDraft] = useState<Record<string, string>>({});
  const [countedBase, setCountedBase] = useState<Record<string, number>>({});
  const [unitCostDraft, setUnitCostDraft] = useState<Record<string, string>>({});
  const [inventoryFeedback, setInventoryFeedback] = useState<string | null>(null);

  // Valeurs effectives : saisie locale d'abord, sinon données connectées (théorique + coût).
  const effectiveBase = useMemo(() => {
    const map: Record<string, number> = { ...countedBase };
    for (const a of articles) {
      if (map[a.id] === undefined && a.theoriq !== undefined && a.theoriq > 0) map[a.id] = a.theoriq;
    }
    return map;
  }, [articles, countedBase]);
  const effectiveDraft = useMemo(() => {
    const map: Record<string, string> = { ...countedDraft };
    for (const a of articles) {
      if (map[a.id] === undefined && a.theoriq !== undefined && a.theoriq > 0) map[a.id] = String(a.theoriq);
    }
    return map;
  }, [articles, countedDraft]);
  const effectiveCosts = useMemo(() => {
    const map: Record<string, string> = { ...unitCostDraft };
    for (const a of articles) {
      if (
        canViewMoney &&
        map[a.id] === undefined &&
        a.coutUnitaireDa !== undefined &&
        a.coutUnitaireDa > 0
      ) {
        map[a.id] = String(a.coutUnitaireDa);
      }
    }
    return map;
  }, [articles, canViewMoney, unitCostDraft]);

  const auditLines: InventoryAuditLine[] = useMemo(() => {
    const lines: InventoryAuditLine[] = [];
    for (const a of articles) {
      const base = effectiveBase[a.id];
      if (base === undefined) continue;
      const counted = Number(effectiveDraft[a.id]);
      if (!Number.isFinite(counted) || counted < 0) continue;
      lines.push({
        articleId: a.id,
        nom: a.nom,
        unite: a.unite,
        theoreticalQty: base,
        countedQty: Math.round(counted * 1000) / 1000,
        unitCostDa: 0,
      });
    }
    return lines;
  }, [articles, effectiveBase, effectiveDraft]);

  const auditWithCosts: InventoryAuditLine[] = useMemo(
    () =>
      auditLines.map((l) => ({
        ...l,
        unitCostDa: canViewMoney ? Math.max(0, Number(effectiveCosts[l.articleId] ?? 0) || 0) : 0,
      })),
    [auditLines, canViewMoney, effectiveCosts],
  );
  const reconciliation = useMemo(() => computeInventoryReconciliation(auditWithCosts), [auditWithCosts]);

  function captureTheoretical(articleId: string, value: string) {
    const n = Number(value);
    if (Number.isFinite(n) && n >= 0) setCountedBase((prev) => ({ ...prev, [articleId]: n }));
    else
      setCountedBase((prev) => {
        const copy = { ...prev };
        delete copy[articleId];
        return copy;
      });
  }

  const discrepancies = reconciliation.lines.filter((l) => Math.abs(l.varianceQty) > 0.0001);

  return (
    <section
      className="pg-card pg-card-pad pg-stack"
      aria-label="Colisage vrac & inventaire physique"
      data-testid="stock-colisage-inventory-panel"
    >
      <div className="pg-card-head">
        <div>
          <p className="pg-kicker">ZÉRO PERTES · COLISAGE &amp; ÉCARTS</p>
          <h2>
            {locale === "ar"
              ? "استقبال بالأكياس والكراتين + جرد فيزيائي مع فروق الشحنة"
              : locale === "en"
                ? "Bulk receiving (sacks / cartons / trays) + physical inventory with shrinkage"
                : "Réception en vrac (sacs, cartons, bidons) & inventaire physique avec écrêtage"}
          </h2>
        </div>
        <div
          className="flex items-center gap-1 rounded-xl border border-[var(--pg-line)] bg-[var(--pg-subtle)] p-1"
          role="tablist"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === "colisage"}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer ${mode === "colisage" ? "bg-[var(--pg-accent)] text-white" : "text-[var(--pg-muted)]"}`}
            onClick={() => setMode("colisage")}
          >
            Réception vrac
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "inventaire"}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer ${mode === "inventaire" ? "bg-[var(--pg-accent)] text-white" : "text-[var(--pg-muted)]"}`}
            onClick={() => setMode("inventaire")}
          >
            Inventaire physique
          </button>
        </div>
      </div>

      {mode === "colisage" ? (
        <div className="grid gap-3 lg:grid-cols-[1fr_1fr_auto]" data-testid="colisage-form">
          <div className="space-y-2">
            <label className="pg-field text-xs">
              Matière première
              <select
                className="pg-input py-1.5 text-xs"
                value={articleId}
                onChange={(e) => setArticleId(e.target.value)}
              >
                <option value="">Choisir…</option>
                {articles.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.nom} · {a.unite}
                  </option>
                ))}
              </select>
            </label>
            <label className="pg-field text-xs">
              Colisage
              <select
                className="pg-input py-1.5 text-xs"
                value={presetId}
                onChange={(e) => setPresetId(e.target.value)}
              >
                {BULK_COLISAGE_PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {locale === "ar" ? p.labelAr : locale === "en" ? p.labelEn : p.labelFr}
                  </option>
                ))}
              </select>
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="pg-field text-xs">
                Nombre de colisages
                <input
                  type="number"
                  min={0}
                  step={1}
                  className="pg-input py-1.5 text-xs tabular-nums"
                  value={packCount}
                  onChange={(e) => setPackCount(e.target.value)}
                />
              </label>
              <label className="pg-field text-xs">
                {canViewMoney ? "Prix du colisage (DA)" : "Prix (masqué)"}
                <input
                  type="number"
                  min={0}
                  step="any"
                  className="pg-input py-1.5 text-xs tabular-nums"
                  disabled={!canViewMoney}
                  value={canViewMoney ? packPrice : ""}
                  onChange={(e) => setPackPrice(e.target.value)}
                />
              </label>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label className="pg-field text-xs">
                N° lot (auto si vide)
                <input
                  className="pg-input py-1.5 text-xs"
                  placeholder="VRAC-…"
                  value={lotNumero}
                  onChange={(e) => setLotNumero(e.target.value)}
                />
              </label>
              <label className="pg-field text-xs">
                DLC (facultative)
                <input
                  type="date"
                  className="pg-input py-1.5 text-xs"
                  value={dlc}
                  onChange={(e) => setDlc(e.target.value)}
                />
              </label>
            </div>
          </div>

          <div
            className="rounded-xl border p-3 text-xs space-y-1"
            style={{ background: "var(--pg-subtle)" }}
            aria-label="Aperçu de la conversion"
          >
            <p className="font-bold">Aperçu de la réception</p>
            <p>
              {count || 0} × {preset.labelFr} ={" "}
              <strong className="tabular-nums">
                {preview.totalBaseQty} {preset.baseUnit}
              </strong>
              {article ? ` (${article.unite})` : ""}
            </p>
            {canViewMoney && price > 0 && (
              <p>
                Coût unitaire calculé :{" "}
                <strong className="tabular-nums">{dinars(preview.unitCostDa, false)}</strong> / {preset.baseUnit}
              </p>
            )}
            <p className="pg-muted">
              Le stock est crédité en unités de base (kg, L, pièces) — la fiche matière reste exacte.
            </p>
          </div>

          <div className="flex flex-col justify-end">
            <button
              type="button"
              className="pg-button"
              disabled={colisageBusy}
              onClick={submitColisage}
              data-testid="colisage-submit"
            >
              {colisageBusy ? "…" : "Réceptionner le vrac"}
            </button>
            {colisageFeedback && (
              <p role="status" className="pg-notice mt-2 text-xs">
                {colisageFeedback.text}
              </p>
            )}
          </div>
        </div>
      ) : (
        <div className="pg-stack" data-testid="inventory-count">
          <p className="text-xs pg-muted">
            {locale === "ar"
              ? "أدخل الكمية الفعلية المرئية؛ يحسب البرنامج الفروق ويقترح تقرير A4."
              : locale === "en"
                ? "Enter what you physically count; the app computes variances and an A4 shrinkage report."
                : "Saisissez le comptage réel ; l'écart théorique/réel est chiffré et prêt pour le rapport A4."}
          </p>
          <div className="overflow-x-auto">
            <table className="w-full text-xs" aria-label="Comptage physique">
              <thead>
                <tr className="border-b text-left pg-muted">
                  <th className="py-1.5">Matière</th>
                  <th className="text-right">Théorique</th>
                  <th className="text-right">Compté</th>
                  {canViewMoney && <th className="text-right">Coût unit. (DA)</th>}
                  <th className="text-right">Écart</th>
                </tr>
              </thead>
              <tbody>
                {articles.slice(0, 24).map((a) => {
                  const line = reconciliation.lines.find((l) => l.articleId === a.id);
                  return (
                    <tr key={a.id} className="border-b">
                      <td className="py-1.5 font-semibold">{a.nom}</td>
                      <td className="text-right">
                        <input
                          type="number"
                          min={0}
                          step="any"
                          className="pg-input ml-auto w-24 py-1 text-right text-xs tabular-nums"
                          placeholder="—"
                          aria-label={`Quantité théorique ${a.nom}`}
                          value={effectiveBase[a.id] !== undefined ? String(effectiveBase[a.id]) : ""}
                          onChange={(e) => captureTheoretical(a.id, e.target.value)}
                        />
                      </td>
                      <td className="text-right">
                        <input
                          type="number"
                          min={0}
                          step="any"
                          className="pg-input ml-auto w-24 py-1 text-right text-xs tabular-nums"
                          placeholder="—"
                          aria-label={`Quantité comptée ${a.nom}`}
                          value={effectiveDraft[a.id] ?? ""}
                          onChange={(e) => setCountedDraft((prev) => ({ ...prev, [a.id]: e.target.value }))}
                        />
                      </td>
                      {canViewMoney && (
                        <td className="text-right">
                          <input
                            type="number"
                            min={0}
                            step="any"
                            className="pg-input ml-auto w-24 py-1 text-right text-xs tabular-nums"
                            placeholder="—"
                            aria-label={`Coût unitaire ${a.nom}`}
                            value={effectiveCosts[a.id] ?? ""}
                            onChange={(e) => setUnitCostDraft((prev) => ({ ...prev, [a.id]: e.target.value }))}
                          />
                        </td>
                      )}
                      <td
                        className={`text-right font-semibold tabular-nums ${
                          line && line.varianceQty < 0
                            ? "text-red-700"
                            : line && line.varianceQty > 0
                              ? "text-amber-700"
                              : ""
                        }`}
                      >
                        {line
                          ? `${line.varianceQty > 0 ? "+" : ""}${line.varianceQty} ${a.unite}`
                          : "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {discrepancies.length > 0 && (
            <div
              className="rounded-xl border p-3 text-xs space-y-1"
              style={{ background: "var(--pg-subtle)" }}
              data-testid="inventory-summary"
            >
              <p className="font-bold">
                {discrepancies.length} écart{discrepancies.length > 1 ? "s" : ""} détecté
                {discrepancies.length > 1 ? "s" : ""} :{" "}
                {discrepancies
                  .map((l) => `${l.nom} (${l.varianceQty > 0 ? "+" : ""}${l.varianceQty} ${l.unite})`)
                  .join(" · ")}
              </p>
              {canViewMoney && (
                <p>
                  Écrêtage (manques) :{" "}
                  <strong className="tabular-nums text-red-700">
                    {dinars(reconciliation.totalShrinkageDa, false)}
                  </strong>{" "}
                  · Surplus :{" "}
                  <strong className="tabular-nums">{dinars(reconciliation.totalSurplusDa, false)}</strong> ·
                  Net : <strong className="tabular-nums">{dinars(reconciliation.netVarianceDa, false)}</strong>
                </p>
              )}
              <div className="pg-a4-sheet mt-2">
                <h3 className="text-sm font-extrabold">
                  PâtisGest · Procès-verbal d&apos;inventaire — {today ?? new Date().toISOString().slice(0, 10)}
                </h3>
                <table className="mt-2 text-xs">
                  <thead>
                    <tr className="border-b text-left">
                      <th className="py-1">Matière</th>
                      <th className="text-right">Théorique</th>
                      <th className="text-right">Compté</th>
                      <th className="text-right">Écart</th>
                      {canViewMoney && <th className="text-right">Valeur écart</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {discrepancies.map((l) => (
                      <tr key={l.articleId} className="border-b">
                        <td className="py-1">{l.nom}</td>
                        <td className="text-right tabular-nums">
                          {l.theoreticalQty} {l.unite}
                        </td>
                        <td className="text-right tabular-nums">
                          {l.countedQty} {l.unite}
                        </td>
                        <td className="text-right font-semibold tabular-nums">
                          {l.varianceQty > 0 ? "+" : ""}
                          {l.varianceQty} {l.unite}
                        </td>
                        {canViewMoney && <td className="text-right tabular-nums">{dinars(l.varianceDa, false)}</td>}
                      </tr>
                    ))}
                  </tbody>
                </table>
                {canViewMoney && (
                  <p className="mt-2 font-semibold">
                    Manques : {dinars(reconciliation.totalShrinkageDa, false)} · Surplus :{" "}
                    {dinars(reconciliation.totalSurplusDa, false)} · Net : {dinars(reconciliation.netVarianceDa, false)}
                  </p>
                )}
                <p className="mt-2 text-[11px]">Signatures : responsable labo _________ · propriétaire _________</p>
              </div>
              <button type="button" className="pg-button no-print mt-2 text-xs" onClick={() => window.print()}>
                <Icon name="print" size={14} /> Imprimer le PV A4
              </button>
            </div>
          )}
          {inventoryFeedback && (
            <p role="status" className="pg-notice text-xs">
              {inventoryFeedback}
            </p>
          )}
        </div>
      )}
    </section>
  );
}