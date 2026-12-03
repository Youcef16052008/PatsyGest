"use client";

import { useActionState, useId } from "react";
import {
  returnToOwnerAccount,
  type RetourProprietaireState,
} from "@/lib/actions-auth";

/**
 * Retour au compte Propriétaire avec ré-authentification (S01-F001).
 *
 * Le bouton ne fait plus qu'appeler une action serveur : il demande le mot de
 * passe du propriétaire, que `returnToOwnerAccount` revérifie auprès de
 * Supabase avant de retirer le cookie d'emprunt.
 *
 * En mode démonstration locale (`isDemo`), aucune base n'est interrogée : le
 * champ mot de passe est masqué et le retour se fait en un clic.
 */
export default function RetourProprietaireForm({
  nomProprietaire,
  isDemo = false,
}: {
  nomProprietaire: string;
  isDemo?: boolean;
}) {
  const [state, action, pending] = useActionState(
    returnToOwnerAccount,
    {} as RetourProprietaireState,
  );
  const id = useId();

  return (
    <form action={action} className="flex flex-wrap items-center gap-2">
      {!isDemo && (
        <>
          <label htmlFor={`${id}-mdp`} className="sr-only">
            Mot de passe du compte Propriétaire
          </label>
          <input
            id={`${id}-mdp`}
            name="motdepasse"
            type="password"
            required
            autoComplete="current-password"
            placeholder={`Mot de passe de ${nomProprietaire}`}
            className="pg-input w-56 py-1 text-xs"
          />
        </>
      )}
      <button type="submit" disabled={pending} className="pg-button px-3 py-1.5 text-xs">
        {pending ? "Vérification…" : "Revenir au compte Propriétaire"}
      </button>
      {state.erreur ? (
        <p role="alert" className="w-full text-xs font-semibold" style={{ color: "var(--pg-danger-ink, #b3261e)" }}>
          {state.erreur}
        </p>
      ) : null}
    </form>
  );
}