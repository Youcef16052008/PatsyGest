import "server-only";

import type { StaffAccount, VerdictAccesEquipe } from "./staff-access";
import { createClient } from "./supabase/server";

export type { RaisonAccesEquipe, VerdictAccesEquipe } from "./staff-access";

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

type RawAccesRow = {
  id?: string;
  nom?: string;
  email?: string;
  role?: string;
  site_id?: string | null;
  boutique_nom?: string;
  actif?: boolean;
  premiere_connexion_approuvee?: boolean;
  horaire_actif?: boolean;
  horaire_debut?: string;
  horaire_fin?: string;
  acces_temporaire_jusqu?: string | null;
  cree_le?: string;
};

function mapperCompteAcces(row: RawAccesRow): StaffAccount | null {
  const email = typeof row.email === "string" ? row.email.trim().toLowerCase() : "";
  if (!email) return null;
  return {
    id: typeof row.id === "string" && row.id ? row.id : email,
    nom: typeof row.nom === "string" && row.nom.trim() ? row.nom : email.split("@")[0] ?? email,
    email,
    role: row.role === "labo" ? "labo" : "vendeur",
    boutiqueId: typeof row.site_id === "string" && row.site_id ? row.site_id : "boutique-1",
    boutiqueNom: typeof row.boutique_nom === "string" && row.boutique_nom ? row.boutique_nom : "Boutique principale",
    schedule: {
      enabled: Boolean(row.horaire_actif),
      startTime: typeof row.horaire_debut === "string" && row.horaire_debut ? row.horaire_debut : "08:00",
      endTime: typeof row.horaire_fin === "string" && row.horaire_fin ? row.horaire_fin : "19:00",
    },
    firstLoginApproved: Boolean(row.premiere_connexion_approuvee),
    active: Boolean(row.actif),
    createdAt: typeof row.cree_le === "string" && row.cree_le ? row.cree_le : new Date().toISOString(),
    tempAccessUntil: typeof row.acces_temporaire_jusqu === "string" ? row.acces_temporaire_jusqu : null,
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

/**
 * Lit l'état « Équipe & horaires » depuis Supabase pour synchroniser tous les
 * appareils du propriétaire (repli propre sur la table `acces_equipe` si la
 * migration 63 n'est pas encore appliquée).
 */
export async function lireAccesEquipeServeur(clientId: string): Promise<{
  ownerPhone: string;
  accounts: StaffAccount[];
} | null> {
  try {
    const supabase = await createClient();
    const rpc = await supabase.rpc("patisgest_lister_acces_equipe");
    if (!rpc.error && rpc.data && typeof rpc.data === "object") {
      const payload = rpc.data as { owner_phone?: unknown; accounts?: unknown };
      const rawList = Array.isArray(payload.accounts) ? (payload.accounts as RawAccesRow[]) : [];
      return {
        ownerPhone: typeof payload.owner_phone === "string" ? payload.owner_phone : "",
        accounts: rawList.map(mapperCompteAcces).filter((a): a is StaffAccount => a !== null),
      };
    }
    const { data, error } = await supabase
      .from("acces_equipe")
      .select(
        "id, nom, email, role, site_id, boutique_nom, actif, premiere_connexion_approuvee, horaire_actif, horaire_debut, horaire_fin, acces_temporaire_jusqu, cree_le",
      )
      .eq("client_id", clientId)
      .order("cree_le", { ascending: true })
      .limit(200);
    if (error) return null;
    const rawList = (data ?? []) as RawAccesRow[];
    return {
      ownerPhone: "",
      accounts: rawList.map(mapperCompteAcces).filter((a): a is StaffAccount => a !== null),
    };
  } catch {
    return null;
  }
}

/**
 * Récupère uniquement le téléphone de contact du propriétaire pour afficher les
 * boutons WhatsApp / SMS sur l'écran de blocage d'un employé (sur son téléphone).
 */
export async function lireTelephoneContactEquipeServeur(params: {
  demo: boolean;
}): Promise<string> {
  if (params.demo) return "";
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("patisgest_contact_acces_equipe");
    if (!error && data && typeof data === "object") {
      const tel = (data as { owner_phone?: unknown }).owner_phone;
      if (typeof tel === "string" && tel.trim()) return tel.trim();
    }
    return "";
  } catch {
    return "";
  }
}