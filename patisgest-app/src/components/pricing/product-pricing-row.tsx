"use client";

import { useMemo, useActionState, useState } from "react";
import { updateArticleSellingPriceAction, type PricingUpdateState } from "@/lib/actions-couts";
import { computeProductFullPricing } from "@/lib/pricing-hub-engine";
import { dinars } from "@/lib/workspace-data";
import { formatDa, round2, type PricingProductItem } from "./pricing-helpers";

export function ProductPricingRow({
  mode,
  product,
  overheadPct,
  packagingExtraDa = 0,
  onDemoSave,
}: {
  mode: "supabase" | "demo";
  product: PricingProductItem;
  overheadPct: number;
  packagingExtraDa?: number;
  onDemoSave?: (articleId: string, prixTtc: number, tva: number) => void;
}) {
  const initialTtc = Math.round(product.pvHt * (1 + product.tva / 100));
  const [draftTtc, setDraftTtc] = useState<string>(String(initialTtc));
  const [draftTva, setDraftTva] = useState<number>(product.tva);
  const [demoNotice, setDemoNotice] = useState<string>("");
  const [state, formAction, pending] = useActionState<PricingUpdateState, FormData>(
    updateArticleSellingPriceAction,
    {},
  );

  const numericTtc = Math.max(0, Number(draftTtc) || 0);
  const effectivePvHt = round2(numericTtc / (1 + draftTva / 100));
  const effectiveDirectCostDa = product.directCostDa > 0 ? product.directCostDa + packagingExtraDa : 0;

  const calc = useMemo(
    () =>
      computeProductFullPricing({
        directCostDa: effectiveDirectCostDa,
        overheadRatePct: overheadPct,
        currentSellingPriceDa: numericTtc,
      }),
    [effectiveDirectCostDa, overheadPct, numericTtc],
  );

  const isDirty = Math.abs(numericTtc - initialTtc) >= 1 || Math.abs(draftTva - product.tva) >= 0.01;

  const health: "healthy" | "tight" | "loss" | "incomplete" =
    product.directCostDa <= 0 || numericTtc <= 0
      ? "incomplete"
      : calc.netMarginDa < 0
        ? "loss"
        : (calc.netMarginPct ?? 0) < 25
          ? "tight"
          : "healthy";

  const statusTone =
    health === "healthy"
      ? "text-emerald-700 dark:text-emerald-300"
      : health === "tight"
        ? "text-amber-700 dark:text-amber-300"
        : health === "loss"
          ? "text-rose-700 dark:text-rose-300"
          : "text-[var(--pg-text-muted)]";

  const statusLabel =
    health === "healthy"
      ? "Rentable"
      : health === "tight"
        ? "Marge serrée"
        : health === "loss"
          ? "Vente à perte"
          : "Coût à compléter";

  const applyTier = (priceDa: number) => {
    setDraftTtc(String(Math.round(priceDa)));
    setDemoNotice("");
  };

  const handleDemoSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!onDemoSave) return;
    onDemoSave(product.id, numericTtc, draftTva);
    setDemoNotice(`Appliqué en Caisse (${Math.round(numericTtc)} DA)`);
  };

  const innerContent = (
    <>
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-[var(--pg-text)]">
              {product.nom}
            </p>
            <p className="text-xs text-[var(--pg-text-muted)]">
              {product.code} · /{product.unite}
              {product.costSource ? ` · ${product.costSource}` : ""}
            </p>
          </div>
          <span className={`text-xs font-semibold ${statusTone}`}>
            {statusLabel}
            {calc.netMarginPct !== null && product.directCostDa > 0 ? ` · ${calc.netMarginPct}%` : ""}
          </span>
        </div>

        <div className="grid grid-cols-3 gap-2 rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg-soft)] px-3 py-2 text-xs">
          <div>
            <span className="block text-[11px] text-[var(--pg-text-muted)]">Matières / direct</span>
            <span className="font-semibold tabular-nums text-[var(--pg-text)]">
              {product.directCostDa > 0 ? formatDa(product.directCostDa) : "—"}
            </span>
          </div>
          <div>
            <span className="block text-[11px] text-[var(--pg-text-muted)]">
              Part charges ({overheadPct}%)
            </span>
            <span className="font-semibold tabular-nums text-[var(--pg-text)]">
              {product.directCostDa > 0 ? formatDa(calc.overheadShareDa) : "—"}
            </span>
          </div>
          <div>
            <span className="block text-[11px] text-[var(--pg-text-muted)]">Coût complet</span>
            <span className="font-semibold tabular-nums text-[var(--pg-text)]">
              {calc.fullCostPerPortionDa > 0 ? formatDa(calc.fullCostPerPortionDa) : "—"}
            </span>
          </div>
        </div>

        {calc.fullCostPerPortionDa > 0 && calc.tiers.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            <span className="text-[11px] text-[var(--pg-text-muted)]">Paliers DZ :</span>
            {calc.tiers.map((tier, idx) => (
              <button
                key={tier.id}
                type="button"
                onClick={() => applyTier(tier.priceDa)}
                className={
                  idx === 1
                    ? "rounded-md border border-[var(--pg-accent)]/40 bg-[var(--pg-accent-soft)] px-2 py-1 text-[11px] font-semibold tabular-nums text-[var(--pg-accent)] hover:border-[var(--pg-accent)]"
                    : "rounded-md border border-[var(--pg-border)] bg-[var(--pg-bg-card)] px-2 py-1 text-[11px] font-medium tabular-nums text-[var(--pg-text)] hover:border-[var(--pg-accent)]"
                }
              >
                {tier.label} {formatDa(tier.priceDa)}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="flex flex-col gap-2 sm:w-64 sm:shrink-0 sm:border-l sm:border-[var(--pg-border)] sm:pl-4">
        <input type="hidden" name="articleId" value={product.id} />
        <div className="grid grid-cols-[1fr_84px] gap-2">
          <label className="block">
            <span className="mb-1 block text-[11px] font-medium text-[var(--pg-text-muted)]">
              Prix Caisse (DA TTC)
            </span>
            <input
              name="prixTtc"
              type="number"
              min="0"
              step="1"
              value={draftTtc}
              onChange={(e) => {
                setDraftTtc(e.target.value);
                setDemoNotice("");
              }}
              className="min-h-[44px] w-full rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg-card)] px-3 text-right text-sm font-semibold tabular-nums text-[var(--pg-text)] focus:border-[var(--pg-accent)] focus:outline-none"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-[11px] font-medium text-[var(--pg-text-muted)]">
              TVA %
            </span>
            <select
              name="tva"
              value={draftTva}
              onChange={(e) => {
                setDraftTva(Number(e.target.value));
                setDemoNotice("");
              }}
              className="min-h-[44px] w-full rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg-card)] px-2 text-sm tabular-nums text-[var(--pg-text)] focus:border-[var(--pg-accent)] focus:outline-none"
            >
              <option value={0}>0 %</option>
              <option value={9}>9 %</option>
              <option value={19}>19 %</option>
            </select>
          </label>
        </div>

        <div className="flex items-center justify-between text-[11px] text-[var(--pg-text-muted)]">
          <span className="tabular-nums">HT : {dinars(effectivePvHt)}</span>
          {product.directCostDa > 0 && numericTtc > 0 && (
            <span className={`font-semibold tabular-nums ${statusTone}`}>
              Marge : {calc.netMarginDa >= 0 ? "+" : ""}
              {formatDa(calc.netMarginDa)}
            </span>
          )}
        </div>

        <button
          type="submit"
          disabled={pending || (!isDirty && mode === "supabase" && !state.erreur)}
          className={`min-h-[40px] w-full rounded-lg px-3 text-xs font-semibold transition-colors ${
            isDirty
              ? "bg-[var(--pg-accent)] text-white hover:opacity-95"
              : "border border-[var(--pg-border)] bg-[var(--pg-bg-soft)] text-[var(--pg-text-muted)]"
          } disabled:opacity-60`}
        >
          {pending ? "Enregistrement..." : isDirty ? "Appliquer en Caisse" : "Synchronisé Caisse"}
        </button>

        {state.erreur && (
          <p className="text-[11px] font-medium text-rose-700 dark:text-rose-300">{state.erreur}</p>
        )}
        {state.succes && (
          <p className="text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
            {state.succes}
          </p>
        )}
        {demoNotice && (
          <p className="text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
            {demoNotice}
          </p>
        )}
      </div>
    </>
  );

  if (mode === "supabase") {
    return (
      <form
        action={formAction}
        className="flex flex-col gap-3 rounded-xl border border-[var(--pg-border)] bg-[var(--pg-bg-card)] p-4 sm:flex-row sm:items-start"
      >
        {innerContent}
      </form>
    );
  }

  return (
    <form
      onSubmit={handleDemoSubmit}
      className="flex flex-col gap-3 rounded-xl border border-[var(--pg-border)] bg-[var(--pg-bg-card)] p-4 sm:flex-row sm:items-start"
    >
      {innerContent}
    </form>
  );
}

