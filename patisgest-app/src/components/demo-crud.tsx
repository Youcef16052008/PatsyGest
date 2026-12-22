"use client";

/**
 * Guide Étape 6 — CRUD universel (démo locale).
 *
 * Primitives partagées par les écrans de démonstration :
 * - `EditPanel` : panneau « Modifier » replié (details/summary) avec bouton
 *   Supprimer intégré ;
 * - `DeleteButton` : suppression avec confirmation native.
 *
 * Ces composants n'écrivent jamais dans Supabase : ils reçoivent un callback
 * `save(nextState)` fourni par l'écran hôte (store `patisgest-store`).
 */
import { useState, type FormEvent, type ReactNode } from "react";
import { Icon } from "./workspace-icons";

export function EditPanel({
  title,
  summary,
  children,
  onDelete,
  deleteLabel = "Supprimer",
}: {
  title: ReactNode;
  summary?: ReactNode;
  children: (close: () => void) => ReactNode;
  onDelete?: () => void;
  deleteLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  return (
    <details className="pg-edit-panel" open={open} onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
      <summary>
        <Icon name="settings" size={14} /> {title}
        {summary ? <small>{summary}</small> : null}
      </summary>
      <div className="pg-edit-panel-body">
        {children(() => setOpen(false))}
        {onDelete ? (
          confirming ? (
            <div className="pg-edit-confirm" role="alert">
              <span>Confirmer la suppression ?</span>
              <button type="button" className="pg-button pg-button-danger" onClick={() => { setConfirming(false); onDelete(); }}>
                Oui, supprimer
              </button>
              <button type="button" className="pg-button pg-button-secondary" onClick={() => setConfirming(false)}>
                Annuler
              </button>
            </div>
          ) : (
            <button type="button" className="pg-button pg-button-danger pg-edit-delete" onClick={() => setConfirming(true)}>
              <Icon name="close" size={14} /> {deleteLabel}
            </button>
          )
        ) : null}
      </div>
    </details>
  );
}

export function DeleteButton({ onConfirm, label = "Supprimer" }: { onConfirm: () => void; label?: string }) {
  const [confirming, setConfirming] = useState(false);
  if (!confirming) {
    return (
      <button type="button" className="pg-button pg-button-danger pg-edit-delete" onClick={() => setConfirming(true)}>
        <Icon name="close" size={14} /> {label}
      </button>
    );
  }
  return (
    <span className="pg-edit-confirm" role="alert">
      <span>Confirmer ?</span>
      <button type="button" className="pg-button pg-button-danger" onClick={onConfirm}>Oui</button>
      <button type="button" className="pg-button pg-button-secondary" onClick={() => setConfirming(false)}>Annuler</button>
    </span>
  );
}

/** Soumission de formulaire standardisée : `run` reçoit les champs bruts. */
export function useCrudForm(run: (fields: FormData, reset: () => void) => void) {
  return (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const fields = new FormData(form);
    run(fields, () => form.reset());
  };
}