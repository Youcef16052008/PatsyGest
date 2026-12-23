/**
 * Gestion autonome des boîtes mixtes dans le panier caisse (ML-11).
 *
 * Chaque boîte ajoutée au panier reste une entité autonome :
 * - conserve ses articles composants (pour le déstockage et le ticket),
 * - conserve son emballage cumulatif (plusieurs boîtes = somme des emballages),
 * - conserve sa majoration forfaitaire lorsque `fixedBoxPriceDa > componentsTotalDa`,
 * - conserve sa remise forfaitaire lorsque `fixedBoxPriceDa < componentsTotalDa`.
 */

export interface MixedBoxComponentLine {
  productId: string;
  productName: string;
  quantity: number;
  unitPriceDa: number;
}

export interface MixedBoxCartEntry {
  id: string;
  boxLabel: string;
  boxPriceDa: number;
  packagingDa: number;
  componentsTotalDa: number;
  /** Majoration forfaitaire (>= 0) si prix boîte > somme composants. */
  markupDa: number;
  /** Remise forfaitaire (>= 0) si prix boîte < somme composants. */
  discountDa: number;
  components: MixedBoxComponentLine[];
}

export interface MixedBoxesSummary {
  totalBoxPricesDa: number;
  totalComponentsDa: number;
  /** Emballage cumulatif de toutes les boîtes (hors majoration). */
  totalPackagingOnlyDa: number;
  /** Majorations forfaitaires cumulatives (`fixedBoxPriceDa > componentsTotalDa`). */
  totalMarkupDa: number;
  /** Supplément net facturé au ticket (`emballage + majorations`) pour conserver le TTC exact. */
  effectivePackagingSupplementDa: number;
  /** Remises forfaitaires cumulatives (`fixedBoxPriceDa < componentsTotalDa`). */
  totalDiscountDa: number;
  /** Libellé combiné envoyé au RPC / ticket. */
  combinedPackagingLabel: string;
  /** Total facturé de l'ensemble des boîtes (boxPriceDa + packagingDa). */
  grandTotalBoxesDa: number;
}

function round2(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

export function createMixedBoxEntry(params: {
  id: string;
  boxLabel: string;
  fixedBoxPriceDa: number;
  packagingDa: number;
  components: MixedBoxComponentLine[];
}): MixedBoxCartEntry {
  const componentsTotalDa = round2(
    params.components.reduce((acc, c) => acc + c.unitPriceDa * c.quantity, 0)
  );
  const fixedPrice = round2(Math.max(0, Number(params.fixedBoxPriceDa) || 0));
  const packagingDa = round2(Math.max(0, Number(params.packagingDa) || 0));
  const boxPriceDa = fixedPrice > 0 ? fixedPrice : componentsTotalDa;
  const diff = round2(boxPriceDa - componentsTotalDa);
  return {
    id: params.id,
    boxLabel: params.boxLabel.trim() || "Boîte mixte",
    boxPriceDa,
    packagingDa,
    componentsTotalDa,
    markupDa: diff > 0 ? diff : 0,
    discountDa: diff < 0 ? round2(Math.abs(diff)) : 0,
    components: params.components.map((c) => ({ ...c })),
  };
}

export function computeMixedBoxesSummary(entries: MixedBoxCartEntry[]): MixedBoxesSummary {
  let totalBoxPricesDa = 0;
  let totalComponentsDa = 0;
  let totalPackagingOnlyDa = 0;
  let totalMarkupDa = 0;
  let totalDiscountDa = 0;
  const labels: string[] = [];

  for (const e of entries) {
    totalBoxPricesDa = round2(totalBoxPricesDa + e.boxPriceDa);
    totalComponentsDa = round2(totalComponentsDa + e.componentsTotalDa);
    totalPackagingOnlyDa = round2(totalPackagingOnlyDa + e.packagingDa);
    totalMarkupDa = round2(totalMarkupDa + e.markupDa);
    totalDiscountDa = round2(totalDiscountDa + e.discountDa);
    if (e.packagingDa > 0 || e.markupDa > 0) {
      labels.push(e.boxLabel);
    }
  }

  const effectivePackagingSupplementDa = round2(totalPackagingOnlyDa + totalMarkupDa);
  const grandTotalBoxesDa = round2(totalBoxPricesDa + totalPackagingOnlyDa);
  const combinedPackagingLabel =
    labels.length === 0
      ? ""
      : labels.length === 1
        ? labels[0]
        : `${labels.length} boîtes (${labels.slice(0, 2).join(" + ")}${labels.length > 2 ? "…" : ""})`;

  return {
    totalBoxPricesDa,
    totalComponentsDa,
    totalPackagingOnlyDa,
    totalMarkupDa,
    effectivePackagingSupplementDa,
    totalDiscountDa,
    combinedPackagingLabel,
    grandTotalBoxesDa,
  };
}

/**
 * Calcule le total TTC final d'un panier combinant lignes libres, boîtes mixtes autonomes,
 * emballage manuel additionnel et remise panier éventuelle.
 */
export function computeCartNetWithMixedBoxes(params: {
  regularItemsTotalDa: number;
  mixedBoxes: MixedBoxCartEntry[];
  manualPackagingDa: number;
  manualDiscountDa: number;
}): {
  subtotalLinesDa: number;
  totalPackagingAndMarkupDa: number;
  totalDiscountDa: number;
  netTotalTtcDa: number;
} {
  const summary = computeMixedBoxesSummary(params.mixedBoxes);
  const subtotalLinesDa = round2(
    Math.max(0, params.regularItemsTotalDa) + summary.totalComponentsDa
  );
  const totalPackagingAndMarkupDa = round2(
    Math.max(0, params.manualPackagingDa) + summary.effectivePackagingSupplementDa
  );
  const totalDiscountDa = round2(
    Math.max(0, params.manualDiscountDa) + summary.totalDiscountDa
  );
  const grossDa = round2(subtotalLinesDa + totalPackagingAndMarkupDa);
  const clampedDiscountDa = round2(Math.min(totalDiscountDa, grossDa));
  const netTotalTtcDa = round2(Math.max(0, grossDa - clampedDiscountDa));

  return {
    subtotalLinesDa,
    totalPackagingAndMarkupDa,
    totalDiscountDa: clampedDiscountDa,
    netTotalTtcDa,
  };
}
