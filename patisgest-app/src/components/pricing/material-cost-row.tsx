"use client";

export function MaterialCostRow({
  nom,
  category,
  priceDa,
  unit,
  onUpdatePrice,
}: {
  nom: string;
  category: string;
  priceDa: number;
  unit: string;
  onUpdatePrice?: (nextPrice: number) => void;
}) {
  return (
    <tr className="border-b border-slate-100 dark:border-slate-800 text-sm">
      <td className="py-2 px-3 font-medium text-slate-800 dark:text-slate-200">{nom}</td>
      <td className="py-2 px-3 text-xs text-slate-500">{category}</td>
      <td className="py-2 px-3 text-right">
        {onUpdatePrice ? (
          <input
            type="number"
            value={priceDa}
            onChange={(e) => onUpdatePrice(Number(e.target.value) || 0)}
            className="w-24 text-right px-2 py-1 text-xs border border-slate-200 rounded"
          />
        ) : (
          <span className="font-semibold tabular-nums">{priceDa.toLocaleString("fr-FR")} DA</span>
        )}
      </td>
      <td className="py-2 px-3 text-xs text-slate-400">/{unit}</td>
    </tr>
  );
}
