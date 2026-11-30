"use server";

import "server-only";

import { getSessionContextDetaille } from "@/lib/auth";
import { detailTechnique, messageUtilisateur } from "@/lib/erreurs-db";
import { createClient } from "@/lib/supabase/server";

export type CompteAccesEntrant = {
  email: string;
  nom?: string;
  role: "labo" | "vendeur";
  site_id?: string | null;
  boutique_nom?: string;
  actif?: boolean;
  premiere_connexion_approuvee?: boolean;
  horaire_actif?: boolean;
  horaire_debut?: string;
  horaire_fin?: string;
  acces_temporaire_jusqu?: string | null;
};

export type ResultatEnregistrementAcces = { ok: boolean; erreur?: string; enregistres?: number };

/**
 * Persiste l'état « Équipe & horaires » côté base (S02-F001).
 *
 * Le localStorage reste un cache d'affichage pour l'écran du propriétaire,
 * mais il n'est plus ce qui décide si un vendeur peut entrer : c'est
 * `patisgest_verifier_acces_equipe()` qui tranche, à chaque requête.
 *
 * La RPC revérifie elle-même le rôle ; la garde ici évite seulement un aller
 * réseau inutile et un message d'erreur technique.
 */
export async function enregistrerAccesEquipe(
  comptes: CompteAccesEntrant[],
): Promise<ResultatEnregistrementAcces> {
  const { ctx } = await getSessionContextDetaille({ allowLocked: true });
  if (!ctx || ctx.actingAsOwner) {
    return { ok: false, erreur: "Réservé au compte Propriétaire." };
  }
  if (ctx.role !== "proprietaire") {
    return { ok: false, erreur: "Réservé au compte Propriétaire." };
  }
  if (!Array.isArray(comptes)) {
    return { ok: false, erreur: "Liste de comptes invalide." };
  }

  try {
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("patisgest_enregistrer_acces_equipe", {
      p_comptes: comptes,
    });
    if (error) {
      console.error("[acces-equipe] échec", detailTechnique(error));
      return { ok: false, erreur: messageUtilisateur(error, "Enregistrement de l’équipe") };
    }
    const enregistres = Number((data as { enregistres?: number } | null)?.enregistres ?? 0);
    return { ok: true, enregistres };
  } catch (erreur) {
    console.error("[acces-equipe] exception", erreur);
    return { ok: false, erreur: "Enregistrement impossible : base injoignable." };
  }
}
