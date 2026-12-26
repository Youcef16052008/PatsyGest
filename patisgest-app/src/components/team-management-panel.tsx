/**
 * Panneau unifié de gestion d'équipe — regroupe l'espace membres
 * (`EquipeSettings`) et la gestion des comptes/boutiques
 * (`EquipeComptesPanel`) en un seul composant, installé dans /parametres.
 *
 * Ne fait que composition : la logique reste dans les composants spécialisés.
 */

import EquipeSettings, { type EquipeDonnees } from "./equipe-settings";
import EquipeComptesPanel from "./equipe-comptes-panel";
import type { SiteCompte } from "./sites-settings";
import type { StaffAccountSummary } from "@/lib/actions-equipe-comptes";

export type TeamManagementPanelProps = {
  equipe: EquipeDonnees;
  equipeError: boolean;
  equipeExperimentale: boolean;
  sites: SiteCompte[];
  staffAccounts: StaffAccountSummary[];
  serviceRoleConfigured: boolean;
  /** true lorsque le mode est connecté (Supabase) — active EquipeSettings. */
  modeConnecte: boolean;
  /** mode passé à EquipeComptesPanel : "demo" ou "supabase". */
  modeCompte: "demo" | "supabase";
};

export default function TeamManagementPanel({
  equipe,
  equipeError,
  equipeExperimentale,
  sites,
  staffAccounts,
  serviceRoleConfigured,
  modeConnecte,
  modeCompte,
}: TeamManagementPanelProps) {
  return (
    <>
      {modeConnecte && equipeExperimentale && (
        <EquipeSettings data={equipe} sites={sites} error={equipeError} />
      )}
      <EquipeComptesPanel
        accounts={staffAccounts}
        sites={sites}
        mode={modeCompte}
        serviceRoleConfigured={serviceRoleConfigured}
      />
    </>
  );
}
