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

export type ResultatEnregistrementAcces = {
  ok: boolean;
  erreur?: string;
  avertissement?: string;
  enregistres?: number;
};

/**
 * Persiste l'état « Équipe & horaires » (et optionnellement le téléphone de
 * contact du propriétaire) côté base (S02-F001 + migration 63).
 */
export async function enregistrerAccesEquipe(
  comptes: CompteAccesEntrant[],
  ownerPhone?: string,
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
    let enregistres = 0;
    if (comptes.length > 0 || ownerPhone === undefined) {
      const { data, error } = await supabase.rpc("patisgest_enregistrer_acces_equipe", {
        p_comptes: comptes,
      });
      if (error) {
        console.error("[acces-equipe] échec", detailTechnique(error));
        return { ok: false, erreur: messageUtilisateur(error, "Enregistrement de l’équipe") };
      }
      enregistres = Number((data as { enregistres?: number } | null)?.enregistres ?? 0);
    }

    let avertissement: string | undefined;
    if (typeof ownerPhone === "string") {
      const tel = ownerPhone.trim();
      const { error: phoneErr } = await supabase.rpc("patisgest_definir_telephone_equipe", {
        p_telephone: tel,
      });
      if (phoneErr) {
        if (phoneErr.code === "42883" || phoneErr.code === "PGRST202") {
          avertissement = "Migration 63 non encore appliquée : le numéro reste enregistré localement sur cet appareil.";
        } else {
          console.error("[acces-equipe] téléphone échec", detailTechnique(phoneErr));
          return { ok: false, erreur: messageUtilisateur(phoneErr, "Enregistrement du téléphone") };
        }
      }
    }

    return { ok: true, enregistres, avertissement };
  } catch (erreur) {
    console.error("[acces-equipe] exception", erreur);
    return { ok: false, erreur: "Enregistrement impossible : base injoignable." };
  }
}