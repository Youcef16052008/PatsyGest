"use client";

/**
 * Confirmation en application — remplace `window.confirm` (Étape 3 du guide
 * Zéro Papier DZ).
 *
 * Pourquoi : sur une tablette de comptoir en PWA/kiosque, dans une iframe ou
 * un aperçu embarqué, `window.confirm` est soit bloqué (le bouton ne fait
 * plus rien), soit affiché hors du cadre visible. Résultat : la suppression
 * d'une sortie de tiroir ou l'annulation d'une commande devient imprévisible.
 *
 * Ce composant rend le même contrat (`onConfirm` / `onCancel`) en HTML :
 *  - `role="dialog"`, `aria-modal`, focus posé sur le bouton d'annulation
 *    (action destructive par défaut non focalisée) ;
 *  - fermeture par `Échap` et clic sur le fond, jamais par un `Tab` piégé
 *    sans issue ;
 *  - fermeture bloquée pendant `pending` : on ne double-clique pas une
 *    suppression ;
 *  - libellés fournis par l'appelant (traduits), pas de texte en dur.
 */

import { useEffect, useRef, type ReactNode } from "react";

export type ConfirmDialogProps = {
  open: boolean;
  titre: string;
  message: ReactNode;
  /** Libellé du bouton de confirmation (action destructive assumée). */
  libelleConfirmer?: string;
  libelleAnnuler?: string;
  /** Style rouge pour une suppression, neutre sinon. */
  destructif?: boolean;
  /** Désactive les deux boutons (action en cours). */
  pending?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
};

export default function ConfirmDialog({
  open,
  titre,
  message,
  libelleConfirmer = "Confirmer",
  libelleAnnuler = "Annuler",
  destructif = false,
  pending = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const annulerRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!open) return;
    annulerRef.current?.focus();
    const surTouche = (evt: KeyboardEvent) => {
      if (evt.key === "Escape" && !pending) {
        evt.preventDefault();
        onCancel();
      }
    };
    document.addEventListener("keydown", surTouche);
    return () => document.removeEventListener("keydown", surTouche);
  }, [open, pending, onCancel]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[90] flex items-end justify-center bg-black/40 p-4 sm:items-center"
      onClick={(evt) => {
        if (evt.target === evt.currentTarget && !pending) onCancel();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={titre}
        aria-describedby="confirm-dialog-message"
        className="w-full max-w-md rounded-2xl border border-black/10 bg-white p-5 shadow-xl dark:border-white/15 dark:bg-zinc-900"
      >
        <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-50">{titre}</h2>
        <div id="confirm-dialog-message" className="mt-2 text-sm text-zinc-600 dark:text-zinc-300">
          {message}
        </div>
        <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button
            ref={annulerRef}
            type="button"
            onClick={onCancel}
            disabled={pending}
            className="rounded-xl border border-zinc-300 px-4 py-2 text-sm font-medium text-zinc-700 disabled:opacity-50 dark:border-zinc-600 dark:text-zinc-200"
          >
            {libelleAnnuler}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={pending}
            className={`rounded-xl px-4 py-2 text-sm font-semibold text-white disabled:opacity-50 ${
              destructif ? "bg-red-600 hover:bg-red-700" : "bg-emerald-700 hover:bg-emerald-800"
            }`}
          >
            {pending ? "…" : libelleConfirmer}
          </button>
        </div>
      </div>
    </div>
  );
}
