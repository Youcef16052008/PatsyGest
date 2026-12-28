"use client";

import { useState, type ReactNode } from "react";
import { computePricingHubSummary } from "@/lib/pricing-hub-engine";
import { ALGERIAN_CLASSICS_15, DZ_PACKAGING_PRESETS, computeClassicShock } from "@/lib/dz-terrain-engine";
import PortionEstimator from "../portion-estimator";
import { ProductPricingRow } from "./product-pricing-row";
import { formatDa, type PricingProductItem } from "./pricing-helpers";

type Props = {
  mode: "supabase" | "demo";
  products: PricingProductItem[];
  summary: ReturnType<typeof computePricingHubSummary>;
  fefoCostSheetSlot?: ReactNode;
  onDemoUpdateSellingPrice?: (articleId: string, prixTtc: number, tva: number) => void;
};

export function PricingTarifsTab({
  mode,
  products,
  summary,
  fefoCostSheetSlot,
  onDemoUpdateSellingPrice,
}: Props) {
  const [productQuery, setProductQuery] = useState("");
  const [packagingPresetId, setPackagingPresetId] = useState<string>("none");
  const [showClassicsShock, setShowClassicsShock] = useState(true);
  const [classicPriceOverrides, setClassicPriceOverrides] = useState<Record<string, number>>({});
  const [showPortionEstimator, setShowPortionEstimator] = useState(false);
  const [showFefoTools, setShowFefoTools] = useState(false);

  const activePackaging =
    DZ_PACKAGING_PRESETS.find((p) => p.id === packagingPresetId) ?? DZ_PACKAGING_PRESETS[0];

  const filteredProducts = (() => {
    const q = productQuery.trim().toLowerCase();
    if (!q) return products;
    return products.filter(
      (p) => p.nom.toLowerCase().includes(q) || p.code.toLowerCase().includes(q),
    );
  })();

  return (
    <div className="space-y-5">
      <section className="space-y-3 rounded-xl border border-[var(--pg-border)] bg-[var(--pg-bg-card)] p-4 sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="text-base font-semibold text-[var(--pg-text)]">
              Fixation des prix de vente comptoir ({products.length} produit{products.length > 1 ? "s" : ""})
            </h3>
            <p className="text-xs text-[var(--pg-text-muted)]">
              Chaque prix inclut votre taux réel de charges + salaires ({summary.overheadRatePct}%). Un clic sur « Appliquer en Caisse » met à jour le tarif immédiatement.
            </p>
          </div>
          <input
            type="search"
            value={productQuery}
            onChange={(e) => setProductQuery(e.target.value)}
            placeholder="Rechercher un gâteau ou produit..."
            className="min-h-[42px] w-full rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg-soft)] px-3 text-sm text-[var(--pg-text)] sm:w-64 focus:border-[var(--pg-accent)] focus:outline-none"
          />
        </div>

        {/* Sélecteur boîte / emballage DZ inclus dans le coût complet */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg-soft)] px-3.5 py-2.5 text-xs">
          <div>
            <strong className="text-[var(--pg-text)]">Emballage / Boîte inclus dans le calcul :</strong>{" "}
            <span className="text-[var(--pg-text-muted)]">
              {activePackaging.label} ({activePackaging.costDa > 0 ? `+${activePackaging.costDa} DA` : "0 DA"})
            </span>
          </div>
          <select
            aria-label="Choisir une boîte ou emballage DZ"
            value={packagingPresetId}
            onChange={(e) => setPackagingPresetId(e.target.value)}
            className="min-h-[36px] rounded-md border border-[var(--pg-border)] bg-[var(--pg-bg-card)] px-2.5 text-xs font-medium text-[var(--pg-text)]"
          >
            {DZ_PACKAGING_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label} (+{p.costDa} DA)
              </option>
            ))}
          </select>
        </div>

        {filteredProducts.length === 0 ? (
          <div className="rounded-lg border border-dashed border-[var(--pg-border)] p-6 text-center text-sm text-[var(--pg-text-muted)]">
            Aucun produit fini trouvé. Créez d’abord vos produits dans Stocks ou Mes recettes, ou utilisez les 15 classiques algériens ci-dessous.
          </div>
        ) : (
          <div className="space-y-3">
            {filteredProducts.map((product) => (
              <ProductPricingRow
                key={product.id}
                mode={mode}
                product={product}
                overheadPct={summary.overheadRatePct}
                packagingExtraDa={activePackaging.costDa}
                onDemoSave={onDemoUpdateSellingPrice}
              />
            ))}
          </div>
        )}
      </section>

      {/* Déclic Rentabilité : 15 Classiques Algériens pré-calibrés */}
      <section className="rounded-xl border border-[var(--pg-border)] bg-[var(--pg-bg-card)] p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-[var(--pg-text)]">
              Déclic rentabilité · 15 classiques algériens (avec vos charges réelles {summary.overheadRatePct} %)
            </h3>
            <p className="text-xs text-[var(--pg-text-muted)]">
              Testez immédiatement si votre éclair, baklawa, kalb el louz, makrout ou layer cake gagne vraiment de l’argent une fois Sonelgaz, loyer, boîte et équipe comptés.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowClassicsShock((v) => !v)}
            className="min-h-[38px] rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg-soft)] px-3 text-xs font-semibold text-[var(--pg-text)]"
          >
            {showClassicsShock ? "Masquer les 15 classiques" : "Afficher les 15 classiques DZ"}
          </button>
        </div>

        {showClassicsShock && (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-start text-xs sm:text-sm">
              <thead>
                <tr className="border-b border-[var(--pg-border)] text-[11px] text-[var(--pg-text-muted)]">
                  <th className="py-2 pe-2">Classique DZ</th>
                  <th className="py-2 px-2 text-end">Matières + Boîte</th>
                  <th className="py-2 px-2 text-end">Coût complet réel</th>
                  <th className="py-2 px-2 text-end">Votre prix (DA)</th>
                  <th className="py-2 px-2 text-end">Marge nette</th>
                  <th className="py-2 ps-2 text-end">Prix conseillé</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--pg-border)] tabular-nums">
                {ALGERIAN_CLASSICS_15.map((classic) => {
                  const customPrice = classicPriceOverrides[classic.id];
                  const res = computeClassicShock(classic, summary.overheadRatePct, customPrice);
                  const tone =
                    res.status === "perte"
                      ? "text-rose-700 dark:text-rose-300"
                      : res.status === "serre"
                        ? "text-amber-700 dark:text-amber-300"
                        : "text-emerald-700 dark:text-emerald-300";
                  return (
                    <tr key={classic.id}>
                      <td className="py-2 pe-2">
                        <span className="font-semibold text-[var(--pg-text)] block">{classic.name}</span>
                        <span className="text-[11px] text-[var(--pg-text-muted)]">{classic.note}</span>
                      </td>
                      <td className="py-2 px-2 text-end text-[var(--pg-text-muted)]">
                        {formatDa(classic.typicalRawCostDa + res.packagingDa)}
                      </td>
                      <td className="py-2 px-2 text-end font-semibold text-[var(--pg-text)]">
                        {formatDa(res.fullCostDa)}
                      </td>
                      <td className="py-2 px-2 text-end">
                        <input
                          type="number"
                          min={0}
                          step={10}
                          aria-label={`Prix de vente ${classic.name}`}
                          value={customPrice ?? classic.typicalSellingPriceDa}
                          onChange={(e) =>
                            setClassicPriceOverrides((prev) => ({
                              ...prev,
                              [classic.id]: Math.max(0, Number(e.target.value) || 0),
                            }))
                          }
                          className="w-24 rounded-md border border-[var(--pg-border)] bg-[var(--pg-bg-soft)] px-2 py-1 text-end text-xs font-semibold tabular-nums text-[var(--pg-text)]"
                        />
                      </td>
                      <td className={`py-2 px-2 text-end font-semibold ${tone}`}>
                        {res.netMarginDa >= 0 ? "+" : ""}
                        {formatDa(res.netMarginDa)} ({res.netMarginPct}%)
                      </td>
                      <td className="py-2 ps-2 text-end font-bold text-[var(--pg-text)]">
                        {formatDa(res.recommendedPriceDa)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Calculateur parts, moules & gâteaux sur-mesure (déplacé depuis Mes recettes) */}
      <section className="rounded-xl border border-[var(--pg-border)] bg-[var(--pg-bg-card)] p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-[var(--pg-text)]">
              Calculateur de moules, parts &amp; coût complet (gâteaux sur-mesure)
            </h3>
            <p className="text-xs text-[var(--pg-text-muted)]">
              Calculez le coût exact au moule (rond, carré, cœur, pièce montée) et les paliers de vente en DA.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowPortionEstimator((v) => !v)}
            className="min-h-[40px] rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg-soft)] px-3.5 text-xs font-semibold text-[var(--pg-text)] hover:border-[var(--pg-accent)]"
          >
            {showPortionEstimator ? "Masquer le calculateur" : "Ouvrir le calculateur de moules"}
          </button>
        </div>
        {showPortionEstimator && (
          <div className="mt-4 border-t border-[var(--pg-border)] pt-4">
            <PortionEstimator
              sessionMode={mode}
              canReadCosts={true}
            />
          </div>
        )}
      </section>

      {/* Fiche de coût FEFO & Simulateur avancé (Supabase ou Démo) */}
      {fefoCostSheetSlot && (
        <section className="rounded-xl border border-[var(--pg-border)] bg-[var(--pg-bg-card)] p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold text-[var(--pg-text)]">
                Fiche de coût par lots &amp; simulateur de marge détaillé
              </h3>
              <p className="text-xs text-[var(--pg-text-muted)]">
                Valorisation par lots réels (premier à expirer en premier), pertes de cuisson et simulation de prix HT/TTC.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowFefoTools((v) => !v)}
              className="min-h-[40px] rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg-soft)] px-3.5 text-xs font-semibold text-[var(--pg-text)] hover:border-[var(--pg-accent)]"
            >
              {showFefoTools ? "Masquer la fiche des lots" : "Ouvrir la fiche des lots"}
            </button>
          </div>
          {showFefoTools && (
            <div className="mt-4 space-y-5 border-t border-[var(--pg-border)] pt-4">
              {fefoCostSheetSlot}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
