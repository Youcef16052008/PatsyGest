"use client";

/**
 * Panneau de paiement « espèces reçues / rendu monnaie » + « paiement mixte (split) »,
 * extrait du compositeur de vente (NF-07 : la saisie reste ≤ 10 champs visibles par écran,
 * tout l'état de règlement vit ici — le compositeur ne voit plus qu'un panneau unique).
 * Zéro dépendance lourde ; rendu conditionnel identique à l'ancien intégral.
 */
import { summarizeSplitPayment } from "@/lib/pos-cart";
import { validateSplitPayment, type SplitPaymentEntry } from "@/lib/four-trades-engine";
import { dinars } from "@/lib/workspace-data";
import { Icon } from "./workspace-icons";

export type PosCashSplitPanelProps = {
  isCredit: boolean;
  isSplitMode: boolean;
  modePaiement: string;
  cashTendered: string;
  setCashTendered: (value: string) => void;
  cashBills: number[];
  change: number | null;
  netTotalTTC: number | null;
  totalWithTimbreDa?: number | null;
  splitCashDa: string;
  setSplitCashDa: (value: string) => void;
  splitMobileDa: string;
  setSplitMobileDa: (value: string) => void;
  splitEntries: SplitPaymentEntry[];
  splitValidation: ReturnType<typeof validateSplitPayment>;
};

export function PosCashSplitPanel(props: PosCashSplitPanelProps) {
  const {
    isCredit,
    isSplitMode,
    modePaiement,
    cashTendered,
    setCashTendered,
    cashBills,
    change,
    netTotalTTC,
    totalWithTimbreDa,
    splitCashDa,
    setSplitCashDa,
    splitMobileDa,
    setSplitMobileDa,
    splitEntries,
    splitValidation,
  } = props;

  return (
    <>
      {!isCredit && modePaiement === "especes" && (
        <div className="rounded-xl border p-3 space-y-2">
          <label className="pg-field">
            Espèces reçues (aide au rendu)
            <input
              className="pg-input"
              type="number"
              step=".01"
              min={0}
              value={cashTendered}
              onChange={(e) => setCashTendered(e.target.value)}
              placeholder="Optionnel"
            />
          </label>
          <div className="flex flex-wrap gap-2">
            {[200, ...cashBills.filter((b) => b !== 200)].map((note) => (
              <button
                type="button"
                key={note}
                className="pg-button pg-button-secondary min-h-12"
                onClick={() => setCashTendered(String((Number(cashTendered) || 0) + note))}
              >
                +{note} DA
              </button>
            ))}
            <button
              type="button"
              className="pg-text-link text-xs"
              onClick={() => setCashTendered(String(totalWithTimbreDa ?? netTotalTTC ?? 0))}
            >
              Appoint
            </button>
          </div>
          {change !== null && (
            <p role="status" className="text-lg font-bold">
              {change < 0 ? `Manque ${dinars(-change)}` : `À rendre : ${dinars(change)}`}
            </p>
          )}
        </div>
      )}
      {isSplitMode && !isCredit && (
        <div className="rounded-xl border p-3 space-y-2" data-testid="pos-split-payment-panel">
          <p className="text-xs font-bold">
            Paiement mixte (plusieurs règlements) — espèces + mobile / chèque.
          </p>
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="pg-field text-xs">
              Partie espèces (DA)
              <input
                className="pg-input tabular-nums"
                type="number"
                step=".01"
                min={0}
                max={Math.max(0, netTotalTTC ?? 0)}
                value={splitCashDa}
                onChange={(e) => setSplitCashDa(e.target.value)}
              />
            </label>
            <label className="pg-field text-xs">
              Partie mobile / chèque (DA)
              <input
                className="pg-input tabular-nums"
                type="number"
                step=".01"
                min={0}
                max={Math.max(0, netTotalTTC ?? 0)}
                value={splitMobileDa}
                onChange={(e) => setSplitMobileDa(e.target.value)}
              />
            </label>
          </div>
          {splitValidation.valid ? (
            <p role="status" className="pg-notice">
              Ventilation enregistrée : {summarizeSplitPayment(splitEntries)}. Ticket journalisé sous
              « Espèces » (rapprochement tiroir).
            </p>
          ) : (
            <p className="pg-quantity-warning" role="alert">
              <Icon name="alert" size={16} />{" "}
              {splitValidation.remainingDa > 0
                ? `Reste ${dinars(splitValidation.remainingDa, false)} à répartir.`
                : `Dépassement de ${dinars(-splitValidation.remainingDa, false)}.`}{" "}
              La somme des parties doit couvrir exactement le total TTC hors timbre.
            </p>
          )}
        </div>
      )}
    </>
  );
}