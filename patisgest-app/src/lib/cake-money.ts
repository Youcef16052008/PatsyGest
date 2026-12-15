/** Montants de dossier : paiements en TTC (incluant frais de livraison), acompte minimum fixé sur le HT/TTC. */
export function cakeConnectedTotals(
  prixHt: number,
  tvaPct: number,
  paid: number,
  fraisLivraisonDa = 0,
) {
  const delivery = Number.isFinite(Number(fraisLivraisonDa))
    ? Math.max(0, Number(fraisLivraisonDa))
    : 0;
  const brut = prixHt * (1 + tvaPct / 100) + delivery;
  const ttc = Math.round((brut + Number.EPSILON * Math.max(1, Math.abs(brut))) * 100) / 100;
  return { ttc, balance: Math.max(0, Math.round((ttc - paid + Number.EPSILON) * 100) / 100) };
}
