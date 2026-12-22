"use client";

/**
 * Saisie courte en application — remplace `window.prompt` (même raison que
 * `ConfirmDialog` remplace `window.confirm`) : sur une tablette de comptoir en
 * PWA/kiosque, dans une iframe ou un aperçu embarqué, `window.prompt` est
 * bloqué — le bouton ne répond plus, ou la boîte s'ouvre hors du cadre.
 *
 * Contrat volontairement minimal : un libellé, un champ, deux boutons. Les
 * appelants qui ont besoin de plusieurs champs (création d'une spécialité
 * fêtes, par exemple) composent plusieurs `PromptDialog` successifs ou
 * construisent un vrai formulaire — jamais une chaîne de `prompt`.
 */
import { useEffect, useRef, useState } from "react";

export type PromptDialogProps = {
  open: boolean;
  titre: string;
  message?: string;
  label: string;
  /** Valeur initiale du champ. */
  initial?: string;
  type?: "text" | "number";
  placeholder?: string;
  /** Contrainte HTML `min` pour `type="number"`. */
  min?: number;
  max?: number;
  step?: number;
  maxLength?: number;
  /** Validation fournie par l'appelant ; renvoie un message d'erreur ou null. */
  valider?: (valeur: string) => string | null;
  libelleConfirmer?: string;
  onConfirm: (valeur: string) => void;
  onCancel: () => void;
};

export default function PromptDialog({ open, ...props }: PromptDialogProps) {
  // Monté uniquement quand il est ouvert : la saisie repart de `initial` à
  // chaque ouverture, sans effet de synchronisation (donc sans render en
  // cascade au moment où le dialogue s'ouvre).
  if (!open) return null;
  return <PromptDialogOuvert {...props} />;
}

function PromptDialogOuvert({
  titre,
  message,
  label,
  initial = "",
  type = "text",
  placeholder,
  min,
  max,
  step,
  maxLength,
  libelleConfirmer = "Valider",
  valider,
  onConfirm,
  onCancel,
}: Omit<PromptDialogProps, "open">) {
  const champRef = useRef<HTMLInputElement | null>(null);
  const [valeur, setValeur] = useState(initial);
  const [erreur, setErreur] = useState<string | null>(null);

  useEffect(() => {
    champRef.current?.focus();
    champRef.current?.select();
  }, []);

  useEffect(() => {
    const surTouche = (evt: KeyboardEvent) => {
      if (evt.key === "Escape") {
        evt.preventDefault();
        onCancel();
      }
    };
    document.addEventListener("keydown", surTouche);
    return () => document.removeEventListener("keydown", surTouche);
  }, [onCancel]);

  function soumettre(e: React.FormEvent) {
    e.preventDefault();
    const brut = valeur.trim();
    const refus = valider ? valider(brut) : brut.length === 0 ? "Saisissez une valeur." : null;
    if (refus) {
      setErreur(refus);
      return;
    }
    onConfirm(brut);
  }

  return (
    <div
      className="fixed inset-0 z-[90] flex items-end justify-center bg-black/40 p-4 sm:items-center"
      onClick={(evt) => {
        if (evt.target === evt.currentTarget) onCancel();
      }}
    >
      <form
        role="dialog"
        aria-modal="true"
        aria-label={titre}
        onSubmit={soumettre}
        className="w-full max-w-md rounded-2xl border border-black/10 bg-white p-5 shadow-xl dark:border-white/15 dark:bg-zinc-900"
      >
        <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-50">{titre}</h2>
        {message ? <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-300">{message}</p> : null}
        <label className="mt-3 block text-sm font-medium text-zinc-700 dark:text-zinc-200">
          {label}
          <input
            ref={champRef}
            className="mt-1 w-full rounded-xl border border-zinc-300 px-3 py-2 text-base dark:border-zinc-600 dark:bg-zinc-800"
            type={type}
            value={valeur}
            placeholder={placeholder}
            min={min}
            max={max}
            step={step}
            maxLength={maxLength}
            onChange={(e) => {
              setValeur(e.target.value);
              if (erreur) setErreur(null);
            }}
          />
        </label>
        {erreur ? (
          <p role="alert" className="mt-2 text-sm font-medium text-red-700 dark:text-red-400">
            {erreur}
          </p>
        ) : null}
        <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-xl border border-zinc-300 px-4 py-2 text-sm font-medium text-zinc-700 dark:border-zinc-600 dark:text-zinc-200"
          >
            Annuler
          </button>
          <button
            type="submit"
            className="rounded-xl bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800"
          >
            {libelleConfirmer}
          </button>
        </div>
      </form>
    </div>
  );
}
