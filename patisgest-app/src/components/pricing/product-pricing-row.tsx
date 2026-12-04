"use client";

export type ProductPricingItem = {
  nom: string;
  rawCostDa: number;
  laborCostDa: number;
  overheadCostDa: number;
  totalCostDa: number;
  currentPriceDa: number;
  currentMarginRate: number;
  recommendedPriceFloorDa: number;
};

export function ProductPricingRow({
  calc,
  isCustom = false,
}: {
  calc: ProductPricingItem;
  isCustom?: boolean;
}) {
  const isLoss = calc.currentMarginRate < 0.2;
  const isHealthy = calc.currentMarginRate >= 0.45;

  return (
    <tr className="border-b border-slate-100 dark:border-slate-800 text-sm hover:bg-slate-50/50 dark:hover:bg-slate-900/30">
      <td className="py-2.5 px-3 font-semibold text-slate-900 dark:text-slate-100">
        {calc.nom}
        {isCustom && (
          <span className="ml-1.5 text-[10px] text-violet-600 bg-violet-50 px-1.5 py-0.5 rounded">
            Atelier
          </span>
        )}
      </td>
      <td className="py-2.5 px-3 text-right tabular-nums text-slate-600 dark:text-slate-300">
        {Math.round(calc.rawCostDa).toLocaleString("fr-FR")} DA
      </td>
      <td className="py-2.5 px-3 text-right tabular-nums text-slate-600 dark:text-slate-300">
        {Math.round(calc.laborCostDa).toLocaleString("fr-FR")} DA
      </td>
      <td className="py-2.5 px-3 text-right tabular-nums text-slate-600 dark:text-slate-300">
        {Math.round(calc.overheadCostDa).toLocaleString("fr-FR")} DA
      </td>
      <td className="py-2.5 px-3 text-right tabular-nums font-bold text-slate-900 dark:text-slate-100 bg-slate-50/60 dark:bg-slate-900/40">
        {Math.round(calc.totalCostDa).toLocaleString("fr-FR")} DA
      </td>
      <td className="py-2.5 px-3 text-right tabular-nums font-semibold text-violet-700 dark:text-violet-400">
        {Math.round(calc.currentPriceDa).toLocaleString("fr-FR")} DA
      </td>
      <td
        className={`py-2.5 px-3 text-right tabular-nums font-bold ${
          isLoss ? "text-rose-600" : isHealthy ? "text-emerald-600" : "text-amber-600"
        }`}
      >
        {Math.round(calc.currentMarginRate * 100)} %
      </td>
      <td className="py-2.5 px-3 text-right tabular-nums text-slate-500">
        {Math.round(calc.recommendedPriceFloorDa).toLocaleString("fr-FR")} DA
      </td>
    </tr>
  );
}
