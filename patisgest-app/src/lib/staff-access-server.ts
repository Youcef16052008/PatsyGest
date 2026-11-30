import "server-only";

import type { VerdictAccesEquipe } from "./staff-access";
import { createClient } from "./supabase/server";

export type { RaisonAccesEquipe, VerdictAccesEquipe } from "./staff-access";

/**
 * Verdict d'accès de l'équipe, calculé PAR LE SERVEUR (S02-F001).
 *
 * Avant : `actif`, `premiere_connexion_approuvee` et les horaires vivaient dans
 * `localStorage`, sous la clé `patisgest_staff_access_v1:<client>`. Le garde
 * était un composant client qui, sans entrée correspondant à l'e-mail,
 * affichait simplement les enfants : vider la clé rendait l'accès à un compte
 * suspendu.
 *
 * Désormais la décision vient de `patisgest_verifier_acces_equipe()` (migration
 * 59). Le layout ne rend JAMAIS les enfants d'un accès refusé.
 *
 * Sur erreur technique, on refuse : une garde qui disparaît quand la base
 * répond mal est exactement le défaut d'origine. L'utilisateur voit un écran
 * de reprise, pas le tableau de bord.
 *
 * `non_configure` (aucune ligne pour ce compte) reste autorisé : la fonction
 * Équipe & horaires est optionnelle et ne doit pas fermer l'application aux
 * comptes déjà créés.
 */
const INDISPONIBLE: VerdictAccesEquipe = {
  autorise: false,
  raison: "indisponible",
  message:
    "Vérification d’accès impossible pour le moment. Réessayez dans un instant ; si le problème persiste, contactez le propriétaire.",
};

function normaliser(donnees: unknown): VerdictAccesEquipe | null {
  if (!donnees || typeof donnees !== "object") return null;
  const ligne = donnees as Record<string, unknown>;
  if (typeof ligne.autorise !== "boolean") return null;
  return {
    autorise: ligne.autorise,
    raison: (String(ligne.raison ?? "ok") || "ok") as VerdictAccesEquipe["raison"],
    message: typeof ligne.message === "string" ? ligne.message : "",
  };
}

export async function verifierAccesEquipe(params: {
  role: string;
  demo: boolean;
}): Promise<VerdictAccesEquipe> {
  // La démonstration locale n'a ni Supabase ni comptes réels.
  if (params.demo || params.role === "proprietaire") {
    return { autorise: true, raison: "patron", message: "" };
  }
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("patisgest_verifier_acces_equipe");
    if (error) return INDISPONIBLE;
    return normaliser(data) ?? INDISPONIBLE;
  } catch {
    return INDISPONIBLE;
  }
}
