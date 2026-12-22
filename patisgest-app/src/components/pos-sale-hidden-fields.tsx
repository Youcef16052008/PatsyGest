"use client";

/** Données métier du formulaire, hors des champs visibles au comptoir. */
export default function PosSaleHiddenFields({ siteId, serializedLines, modePaiement, articleId, discountDa, packagingDa, packagingLabel, splitPaymentJson }: {
  siteId: string;
  serializedLines: string;
  modePaiement: string;
  articleId: string;
  discountDa: number;
  packagingDa: number;
  packagingLabel: string;
  splitPaymentJson: string;
}) {
  return <>
    <input type="hidden" name="siteId" value={siteId} />
    <input type="hidden" name="lignesJson" value={serializedLines} />
    <input type="hidden" name="modePaiement" value={modePaiement} />
    <input type="hidden" name="remiseAntiGaspiDa" value={discountDa} />
    <input type="hidden" name="emballageDa" value={packagingDa} />
    <input type="hidden" name="emballageLibelle" value={packagingLabel} />
    <input type="hidden" name="paiementsDetailJson" value={splitPaymentJson} />
    <input type="hidden" name="articleId" value={articleId} />
  </>;
}
