"use client";

import { useMemo, useState } from "react";
import {
  computeMixedBoxSummary,
  POS_PACKAGING_OPTIONS,
  type MixedBoxComponent,
} from "@/lib/four-trades-engine";
import { dinars, type CatalogProduct } from "@/lib/workspace-data";
import { useLocale } from "./locale-provider";
import { SecondaryLabel } from "./shop-profile-provider";
import { Icon } from "./workspace-icons";

export default function PosMixedBoxModal({
  articles,
  scopeKey = "demo",
  onApply,
  onClose,
}: {
  articles: CatalogProduct[];
  scopeKey?: string;
  onApply: (payload: {
    deductions: { articleId: string; qty: number }[];
    packagingId: string;
    packagingDa: number;
    fixedBoxPriceDa?: number | null;
    componentsTotalDa: number;
    summaryLabel: string;
  }) => void;
  onClose: () => void;
}) {
  const { locale } = useLocale();
  const [targetGrams, setTargetGrams] = useState<500 | 1000>(1000);
  const [packagingId, setPackagingId] = useState<string>("boite_1kg");
  const [fixedPrice, setFixedPrice] = useState<string>("");
  const [gramsByArt, setGramsByArt] = useState<Record<string, number>>({});

  const eligible = useMemo(() => {
    const priced = articles.filter((a) => a.prixHT != null && a.prixHT > 0);
    const weighted = priced.filter((a) => {
      const u = a.unit?.toLowerCase();
      return u === "kg" || u === "g";
    });
    const weightedIds = new Set(weighted.map((a) => a.id));
    const others = priced.filter((a) => !weightedIds.has(a.id));
    return [...weighted, ...others].slice(0, 12);
  }, [articles]);

  const components: MixedBoxComponent[] = useMemo(() => {
    const list: MixedBoxComponent[] = [];
    for (const a of eligible) {
      const g = gramsByArt[a.id] ?? 0;
      if (g <= 0) continue;
      const unitTTC = Math.round((a.prixHT ?? 0) * (1 + (a.tva ?? 0) / 100) * 100) / 100;
      list.push({
        articleId: a.id,
        label: a.label,
        unit: a.unit || "kg",
        unitPriceDa: unitTTC,
        grams: g,
      });
    }
    return list;
  }, [eligible, gramsByArt]);

  const fixedNum = fixedPrice.trim() ? Number(fixedPrice) : null;
  const summary = useMemo(
    () => computeMixedBoxSummary(components, packagingId, fixedNum),
    [components, packagingId, fixedNum],
  );

  function addGrams(articleId: string, delta: number) {
    setGramsByArt((prev) => {
      const next = Math.max(0, (prev[articleId] ?? 0) + delta);
      return { ...prev, [articleId]: next };
    });
  }

  function handleConfirm() {
    if (summary.deductions.length === 0) return;
    const pkg = POS_PACKAGING_OPTIONS.find((p) => p.id === packagingId) ?? POS_PACKAGING_OPTIONS[0];
    const detail = components.map((c) => `${c.grams}g ${c.label}`).join(" + ");
    onApply({
      deductions: summary.deductions,
      packagingId: pkg.id,
      packagingDa: summary.packagingDa,
      fixedBoxPriceDa: fixedNum,
      componentsTotalDa: summary.componentsTotalDa,
      summaryLabel: `Boîte panachée ${summary.totalGrams} g (${detail})`,
    });
  }

  return (
    <div
      className="rounded-xl border border-[var(--pg-accent)] bg-[var(--pg-surface)] p-4 space-y-3"
      role="region"
      aria-label="Composeur de boîte panachée"
      data-testid="pos-mixed-box-builder"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <strong className="text-sm block">
            {locale === "ar"
              ? "تكوين علبة مشكّلة (500 غ / 1 كغ)"
              : locale === "en"
                ? "Assorted Mixed Box Builder (500g / 1 kg)"
                : "Boîte panachée (500 g / 1 kg) — déduction réelle du stock"}
          </strong>
          <span className="text-xs text-[var(--pg-muted)]">
            {locale === "ar"
              ? "اختر وزن كل نوع ليُخصم بدقة من المخزون مع حساب وزن العلبة."
              : locale === "en"
                ? "Pick exact grams per pastry so real ingredient stock stays accurate."
                : "Composez l’assortiment en grammes : chaque variété est déduite exactement du stock."}
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="pg-icon-button"
          aria-label="Fermer boîte panachée"
        >
          <Icon name="close" size={16} />
        </button>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <div className="flex items-center gap-1 rounded-lg border border-[var(--pg-line)] bg-[var(--pg-subtle)] p-1">
          {([500, 1000] as const).map((w) => (
            <button
              key={w}
              type="button"
              onClick={() => {
                setTargetGrams(w);
                setPackagingId(w === 500 ? "boite_500g" : "boite_1kg");
              }}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                targetGrams === w
                  ? "bg-[var(--pg-accent)] text-white"
                  : "text-[var(--pg-muted)] hover:text-[var(--pg-ink)]"
              }`}
            >
              {w === 1000 ? "Objectif 1 kg" : "Objectif 500 g"}
            </button>
          ))}
        </div>

        <label className="pg-field text-xs flex-1 min-w-[180px]">
          Boîte &amp; tare
          <select
            className="pg-input py-1.5 text-xs"
            value={packagingId}
            onChange={(e) => setPackagingId(e.target.value)}
          >
            {POS_PACKAGING_OPTIONS.map((p) => (
              <option key={p.id} value={p.id}>
                {locale === "ar" ? p.labelAr : locale === "en" ? p.labelEn : p.labelFr}
              </option>
            ))}
          </select>
        </label>

        <label className="pg-field text-xs w-40">
          Prix fixe (opt. DA)
          <input
            type="number"
            min={0}
            step={50}
            className="pg-input py-1.5 text-xs tabular-nums"
            placeholder="Auto"
            value={fixedPrice}
            onChange={(e) => setFixedPrice(e.target.value)}
          />
        </label>
      </div>

      {eligible.length === 0 ? (
        <p className="text-xs text-[var(--pg-muted)]">
          Aucun produit tarifé disponible pour composer une boîte.
        </p>
      ) : (
        <div className="grid gap-2 sm:grid-cols-2">
          {eligible.slice(0, 10).map((a) => {
            const g = gramsByArt[a.id] ?? 0;
            return (
              <div
                key={a.id}
                className="flex items-center justify-between gap-2 rounded-lg border border-[var(--pg-line)] bg-[var(--pg-subtle)] px-2.5 py-2"
              >
                <div className="min-w-0 flex-1">
                  <strong className="block truncate text-xs">{a.label}</strong>
                  <SecondaryLabel name={a.label} scopeKey={scopeKey} />
                  <span className="text-[11px] font-semibold tabular-nums text-[var(--pg-accent)]">
                    {g > 0 ? `${g} g` : "0 g"}
                  </span>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {[100, 250, 300].map((step) => (
                    <button
                      key={step}
                      type="button"
                      onClick={() => addGrams(a.id, step)}
                      className="rounded border border-[var(--pg-line)] bg-[var(--pg-surface)] px-2 py-1 text-[11px] font-semibold tabular-nums cursor-pointer hover:border-[var(--pg-accent)]"
                    >
                      +{step}g
                    </button>
                  ))}
                  {g > 0 && (
                    <button
                      type="button"
                      onClick={() => setGramsByArt((p) => ({ ...p, [a.id]: 0 }))}
                      className="rounded border border-[var(--pg-line)] px-1.5 py-1 text-[11px] text-red-700 cursor-pointer"
                      aria-label={`Réinitialiser ${a.label}`}
                    >
                      ×
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--pg-line)] pt-3">
        <div className="text-xs tabular-nums space-y-0.5">
          <div>
            Poids net : <strong>{summary.totalGrams} g</strong> / {targetGrams} g
            {summary.tareGrams > 0 && (
              <span className="text-[var(--pg-muted)]">
                {" "}· Brut balance (avec tare {summary.tareGrams} g) : <strong>{summary.grossWeightWithTareGrams} g</strong>
              </span>
            )}
          </div>
          <div className="text-[var(--pg-muted)]">
            Pâtisseries : {dinars(summary.componentsTotalDa, false)}
            {summary.packagingDa > 0 ? ` + Boîte ${dinars(summary.packagingDa, false)}` : ""} ·{" "}
            <strong className="text-[var(--pg-ink)]">Total : {dinars(summary.finalBoxPriceDa, false)}</strong>
          </div>
        </div>
        <button
          type="button"
          disabled={summary.deductions.length === 0}
          onClick={handleConfirm}
          data-testid="pos-mixed-box-confirm"
          className="pg-button text-xs whitespace-nowrap"
        >
          Ajouter au ticket ({summary.totalGrams} g)
        </button>
      </div>
    </div>
  );
}