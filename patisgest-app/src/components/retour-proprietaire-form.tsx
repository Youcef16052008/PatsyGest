"use client";

import ClientLogout from "./client-logout";

/** Un retour au propriétaire exige toujours une nouvelle authentification. */
export default function RetourProprietaireForm({ nomProprietaire }: { nomProprietaire: string; isDemo?: boolean }) {
  return <ClientLogout ariaLabel={`Déconnecter puis se reconnecter au compte de ${nomProprietaire}`} className="pg-button px-3 py-1.5 text-xs">Revenir au compte Propriétaire</ClientLogout>;
}
