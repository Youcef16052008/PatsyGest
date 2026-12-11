"use client";

import { useState } from "react";
import { formatDa, type PriceHikeItem, type PricingMaterialItem } from "./pricing-helpers";
import { MaterialCostRow } from "./material-cost-row";

type Props = {
  mode: "supabase" | "demo";
  materials: PricingMaterialItem[];
  priceHikes: PriceHikeItem[];
  ingredientImpactSlot?: React.ReactNode;
  onDemoUpdateMaterialPrice?: (articleId: string, pu: number) => void;
};

export function PricingMatieresTab({
  mode,
  materials,
  priceHikes,
  ingredientImpactSlot,
  onDemoUpdateMaterialPrice,
}: Props) {
  const [materialQuery, setMaterialQuery] = useState("");

  const filteredMaterials = (() => {
    const q = materialQuery.trim().toLowerCase();
    if (!q) return materials;
    return materials.filter(
      (m) => m.nom.toLowerCase().includes(q) || m.code.toLowerCase().includes(q),
    );
  })();

  return (
    <div className="space-y-5">
      {priceHikes.length > 0 && (
        <section className="rounded-xl border border-amber-300/60 bg-amber-50/70 p-4 dark:border-amber-800/50 dark:bg-amber-950/20">
          <h3 className="text-sm font-semibold text-amber-900 dark:text-amber-200">
            Alertes hausse matières (+10 % ou plus)
          </h3>
          <p className="mt-0.5 text-xs text-amber-800/80 dark:text-amber-300/80">
            Ces matières premières ont augmenté récemment : vérifiez vos prix de vente dans l’onglet
            « Tarifs &amp; Calcul Prix ».
          </p>
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {priceHikes.map((h) => (
              <div
                key={h.articleId}
                className="rounded-lg border border-amber-300/50 bg-[var(--pg-bg-card)] px-3 py-2 text-xs"
              >
                <p className="font-semibold text-[var(--pg-text)]">{h.articleNom}</p>
                <p className="mt-0.5 tabular-nums text-[var(--pg-text-muted)]">
                  {formatDa(h.oldPu)} →{" "}
                  <strong className="text-[var(--pg-text)]">{formatDa(h.newPu)}</strong>/{h.unite}
                  <span className="font-semibold text-rose-700 dark:text-rose-300">
                    {" "}
                    · +{Math.round(h.pct)}%
                  </span>
                </p>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="space-y-3 rounded-xl border border-[var(--pg-border)] bg-[var(--pg-bg-card)] p-4 sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="text-base font-semibold text-[var(--pg-text)]">
              Prix d’achat des matières premières ({materials.length})
            </h3>
            <p className="text-xs text-[var(--pg-text-muted)]">
              Saisissez ou ajustez ici le prix d’achat unitaire de chaque ingrédient (farine, beurre,
              chocolat, amandes…). Stocks et Achats restent sans prix pour l’équipe.
            </p>
          </div>
          <input
            type="search"
            value={materialQuery}
            onChange={(e) => setMaterialQuery(e.target.value)}
            placeholder="Rechercher une matière..."
            className="min-h-[42px] w-full rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg-soft)] px-3 text-sm text-[var(--pg-text)] sm:w-64 focus:border-[var(--pg-accent)] focus:outline-none"
          />
        </div>

        {filteredMaterials.length === 0 ? (
          <div className="rounded-lg border border-dashed border-[var(--pg-border)] p-6 text-center text-sm text-[var(--pg-text-muted)]">
            Aucune matière première trouvée.
          </div>
        ) : (
          <div className="space-y-2.5">
            {filteredMaterials.map((mat) => (
              <MaterialCostRow
                key={mat.id}
                mode={mode}
                material={mat}
                onDemoSave={onDemoUpdateMaterialPrice}
              />
            ))}
          </div>
        )}
      </section>

      {ingredientImpactSlot && (
        <section className="rounded-xl border border-[var(--pg-border)] bg-[var(--pg-bg-card)] p-4 sm:p-5">
          <div className="mb-3">
            <h3 className="text-base font-semibold text-[var(--pg-text)]">
              Impact d’une hausse matière sur toutes vos recettes
            </h3>
            <p className="text-xs text-[var(--pg-text-muted)]">
              Simulez une hausse de prix fournisseur (ex. beurre ou chocolat) avant de réviser vos
              tarifs comptoir.
            </p>
          </div>
          {ingredientImpactSlot}
        </section>
      )}
    </div>
  );
}
