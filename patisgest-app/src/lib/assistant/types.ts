/** Intentions du hand-off ; une intention reconnue n'autorise pas une écriture. */
export type AssistantIntent =
  | "brief_matin" | "bilan_periode" | "etat_stock" | "alertes_urgentes"
  | "credits_impayes" | "commandes_gateaux" | "rentabilite_marges"
  | "commande_fournisseur" | "controle_ecarts" | "impact_prix"
  | "action_relance_client" | "action_production_plan" | "action_production_faite"
  | "action_entree_stock" | "action_declarer_pertes" | "action_encaisser_credit"
  | "action_interdite" | "inconnu";

export interface ParsedIntent { intent: AssistantIntent; confidence: number }
