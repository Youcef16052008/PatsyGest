"use client";

import { useActionState, useState } from "react";
import { updateRawMaterialPurchasePriceAction, type PricingUpdateState } from "@/lib/actions-couts";
import type { PricingMaterialItem } from "./pricing-helpers";

export function MaterialCostRow({
  mode,
  material,
  onDemoSave,
}: {
  mode: "supabase" | "demo";
  material: PricingMaterialItem;
  onDemoSave?: (articleId: string, pu: number) => void;
}) {
  const [draftPu, setDraftPu] = useState<string>(String(material.unitCostDa || 0));
  const [demoNotice, setDemoNotice] = useState<string>("");
  const [state, formAction, pending] = useActionState<PricingUpdateState, FormData>(
    updateRawMaterialPurchasePriceAction,
    {},
  );

  const numericPu = Math.max(0, Number(draftPu) || 0);
  const isDirty = Math.abs(numericPu - (material.unitCostDa || 0)) >= 0.01;
  const deltaPct =
    material.previousCostDa && material.previousCostDa > 0
      ? Math.round(((material.unitCostDa - material.previousCostDa) / material.previousCostDa) * 100)
      : null;

  const handleDemoSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!onDemoSave) return;
    onDemoSave(material.id, numericPu);
    setDemoNotice("Coût matière mis à jour");
  };

  const inner = (
    <>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold text-[var(--pg-text)]">{material.nom}</p>
        <p className="text-xs text-[var(--pg-text-muted)]">
          {material.code} · {material.niveau === "sous_recette" ? "Sous-recette" : "Matière première"} ·
          Stock : <span className="tabular-nums">{material.stockQty} {material.unite}</span>
          {deltaPct !== null && Math.abs(deltaPct) >= 5 && (
            <span
              className={
                deltaPct > 0
                  ? " font-semibold text-rose-700 dark:text-rose-300"
                  : " font-semibold text-emerald-700 dark:text-emerald-300"
              }
            >
              {" "}
              · {deltaPct > 0 ? `+${deltaPct}%` : `${deltaPct}%`} vs précédent
            </span>
          )}
        </p>
        {state.erreur && (
          <p className="mt-1 text-[11px] font-medium text-rose-700 dark:text-rose-300">{state.erreur}</p>
        )}
        {state.succes && (
          <p className="mt-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
            {state.succes}
          </p>
        )}
        {demoNotice && (
          <p className="mt-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
            {demoNotice}
          </p>
        )}
      </div>
      <div className="flex items-center gap-2 sm:shrink-0">
        <input type="hidden" name="articleId" value={material.id} />
        <div className="relative w-36">
          <input
            name="pu"
            type="number"
            min="0"
            step="0.5"
            aria-label={`Prix d’achat ${material.nom}`}
            value={draftPu}
            onChange={(e) => {
              setDraftPu(e.target.value);
              setDemoNotice("");
            }}
            className="min-h-[44px] w-full rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg-card)] pl-3 pr-14 text-right text-sm font-semibold tabular-nums text-[var(--pg-text)] focus:border-[var(--pg-accent)] focus:outline-none"
          />
          <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px] text-[var(--pg-text-muted)]">
            DA/{material.unite}
          </span>
        </div>
        <button
          type="submit"
          disabled={pending || (!isDirty && mode === "supabase" && !state.erreur)}
          className={`min-h-[44px] rounded-lg px-3.5 text-xs font-semibold transition-colors ${
            isDirty
              ? "bg-[var(--pg-accent)] text-white hover:opacity-95"
              : "border border-[var(--pg-border)] bg-[var(--pg-bg-soft)] text-[var(--pg-text-muted)]"
          } disabled:opacity-60`}
        >
          {pending ? "..." : "Mettre à jour"}
        </button>
      </div>
    </>
  );

  if (mode === "supabase") {
    return (
      <form
        action={formAction}
        className="flex flex-col gap-3 rounded-xl border border-[var(--pg-border)] bg-[var(--pg-bg-card)] p-3.5 sm:flex-row sm:items-center"
      >
        {inner}
      </form>
    );
  }

  return (
    <form
      onSubmit={handleDemoSubmit}
      className="flex flex-col gap-3 rounded-xl border border-[var(--pg-border)] bg-[var(--pg-bg-card)] p-3.5 sm:flex-row sm:items-center"
    >
      {inner}
    </form>
  );
}
