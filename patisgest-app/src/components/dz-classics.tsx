"use client";
import { useState } from "react";
import {
  ALGERIAN_CLASSICS_15,
  computeClassicShock,
  DZ_PACKAGING_PRESETS,
} from "@/lib/dz-terrain-engine";
import { dinars } from "@/lib/workspace-data";
export default function DzClassics({ rate }: { rate: number }) {
  const [prices, setPrices] = useState<Record<string, number>>({}),
    [packaging, setPackaging] = useState<Record<string, number>>({});
  return (
    <details className="pg-card">
      <summary>15 classiques algériens — tester mes prix</summary>
      <p>
        Exemples indicatifs, à adapter à vos achats. Charges actuelles : {rate}{" "}
        %. Coûts matière hors TVA ; ne constituent pas un tarif officiel.
      </p>
      <div className="grid gap-4 md:grid-cols-3">
        {ALGERIAN_CLASSICS_15.map((item) => {
          const c = computeClassicShock(
            item,
            rate,
            prices[item.id],
            packaging[item.id],
          );
          return (
            <article className="pg-card" key={item.id}>
              <strong>{item.name}</strong>
              <p>Matière indicative : {dinars(item.typicalRawCostDa)}</p>
              <label>
                Prix de vente (DA / {item.unit})
                <input
                  className="pg-input"
                  type="number"
                  min="0"
                  max="50000000"
                  value={prices[item.id] ?? item.typicalSellingPriceDa}
                  onChange={(e) =>
                    setPrices({ ...prices, [item.id]: Number(e.target.value) })
                  }
                />
              </label>
              <label>
                Emballage
                <select
                  className="pg-input"
                  value={packaging[item.id] ?? c.packagingDa}
                  onChange={(e) =>
                    setPackaging({
                      ...packaging,
                      [item.id]: Number(e.target.value),
                    })
                  }
                >
                  {DZ_PACKAGING_PRESETS.map((p) => (
                    <option key={p.id} value={p.costDa}>
                      {p.label} · {p.costDa} DA
                    </option>
                  ))}
                </select>
              </label>
              <p>
                Coût complet : {dinars(c.fullCostDa)} · Marge :{" "}
                {dinars(c.netMarginDa)} ({c.netMarginPct} %)
              </p>
              <strong>
                {c.status === "perte"
                  ? "Perte"
                  : c.status === "serre"
                    ? "Marge serrée"
                    : "Marge saine"}
              </strong>
              <p>
                Objectif 25 % :{" "}
                {c.recommendedPriceDa === null
                  ? "Impossible avec ces charges"
                  : dinars(c.recommendedPriceDa)}
              </p>
            </article>
          );
        })}
      </div>
    </details>
  );
}
