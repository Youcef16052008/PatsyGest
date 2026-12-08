"use server";

import { logIgnoredError } from "./safe-error";
import { revalidatePath } from "next/cache";
import { getSessionContext } from "./auth";
import { createAdminClient } from "./supabase/admin";
import { createClient } from "./supabase/server";
import { estProprietaireSeul } from "./permissions";
import { messageUtilisateur } from "./erreurs-db";
import {
  isStaffRole,
  UUID_RE,
  validateCreateStaffInput,
  validatePassword,
  validateStaffSiteSelection,
  type SiteMinimal,
  type StaffRole,
} from "./equipe-comptes-validation";
import {
  createDemoStaffAccount,
  deleteDemoStaffAccount,
  listDemoSites,
  updateDemoStaffPassword,
  updateDemoStaffSites,
} from "./demo-staff-store";

export interface StaffAccountSummary {
  id: string;
  nom: string;
  email: string;
  role: StaffRole;
  telephone: string | null;
  siteIds: string[];
  createdAt: string;
}

/**
 * `equipe_sites` provient du brouillon `supabase/brouillons/104-equipe-fondations.sql`
 * et n'est pas encore appliquée à toutes les bases. Sans elle, un employé peut
 * bien être créé mais ses boutiques ne peuvent pas être enregistrées : on
 * préfère échouer tôt avec un message de prérequis explicite.
 */
const RELATION_ABSENTE = new Set(["42P01", "PGRST205"]);
function estRelationAbsente(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code;
  return typeof code === "string" && RELATION_ABSENTE.has(code);
}
const PREREQUIS_EQUIPE_SITES =
  "La table equipe_sites n’est pas encore installée sur cette base (brouillon supabase/brouillons/104-equipe-fondations.sql). Appliquez cette migration avant de créer des comptes employés.";

export interface StaffActionState {
  erreur?: string;
  succes?: string;
  created?: {
    nom: string;
    email: string;
    motdepasse: string;
    role: StaffRole;
  };
}

export async function creerCompteEquipe(
  _prev: StaffActionState,
  formData: FormData,
): Promise<StaffActionState> {
  const ctx = await getSessionContext();
  if (!ctx || !estProprietaireSeul(ctx.role)) {
    return { erreur: "Action réservée au propriétaire connecté." };
  }

  const nom = String(formData.get("nom") ?? "");
  const email = String(formData.get("email") ?? "");
  const motdepasse = String(formData.get("motdepasse") ?? "");
  const role = String(formData.get("role") ?? "");
  const telephone = String(formData.get("telephone") ?? "");
  const siteIds = formData.getAll("sites").map((v) => String(v));

  if (ctx.mode === "pilote-local") {
    const sites = listDemoSites();
    const check = validateCreateStaffInput(
      { nom, email, motdepasse, role, telephone, siteIds },
      sites,
      { requireUuidSites: false },
    );
    if (!check.ok) return { erreur: check.erreur };

    const res = createDemoStaffAccount(check.data);
    if (!res.ok) return { erreur: res.erreur };
    revalidatePath("/parametres");
    return {
      succes: `Compte ${check.data.role === "labo" ? "Laboratoire" : "Vendeur"} créé et actif immédiatement.`,
      created: {
        nom: check.data.nom,
        email: check.data.email,
        motdepasse: check.data.motdepasse,
        role: check.data.role,
      },
    };
  }

  // Mode Supabase : création directe Auth (email confirmé + mot de passe) + utilisateurs + equipe_sites
  const admin = createAdminClient();
  if (!admin) {
    return {
      erreur:
        "Configuration serveur incomplète : la variable SUPABASE_SERVICE_ROLE_KEY est requise pour créer les comptes employés dans Supabase Auth.",
    };
  }

  try {
    const db = await createClient();
    const { data: siteRows, error: sitesErr } = await db
      .from("sites")
      .select("id, nom, type")
      .eq("client_id", ctx.clientId);
    if (sitesErr || !Array.isArray(siteRows)) {
      return { erreur: "Impossible de charger vos sites. Rechargez la page et réessayez." };
    }

    const availableSites: SiteMinimal[] = siteRows.map((s) => ({
      id: String(s.id),
      nom: String(s.nom),
      type: String(s.type),
    }));

    const check = validateCreateStaffInput(
      { nom, email, motdepasse, role, telephone, siteIds },
      availableSites,
      { requireUuidSites: true },
    );
    if (!check.ok) return { erreur: check.erreur };

    const { data: existingUtil } = await admin
      .from("utilisateurs")
      .select("id")
      .ilike("email", check.data.email)
      .limit(1);
    if (Array.isArray(existingUtil) && existingUtil.length > 0) {
      return { erreur: "Cette adresse e-mail est déjà associée à un compte PâtisGest." };
    }

    const authCreated = await admin.auth.admin.createUser({
      email: check.data.email,
      password: check.data.motdepasse,
      email_confirm: true,
      user_metadata: {
        nom: check.data.nom,
        role: check.data.role,
        client_id: ctx.clientId,
      },
    });

    if (authCreated.error || !authCreated.data.user) {
      return {
        erreur: messageUtilisateur(
          authCreated.error,
          "Impossible de créer le compte dans Supabase Auth (adresse déjà utilisée ?)",
        ),
      };
    }

    const authUserId = authCreated.data.user.id;
    let createdUtilId: string | null = null;

    const rollback = async () => {
      if (createdUtilId) {
        try {
          await admin.from("equipe_sites").delete().eq("utilisateur_id", createdUtilId);
          await admin.from("utilisateurs").delete().eq("id", createdUtilId);
        } catch (ignoredErr) {
          /* best-effort cleanup */
          logIgnoredError("actions-equipe-comptes", ignoredErr);
        }
      }
      try {
        await admin.auth.admin.deleteUser(authUserId);
      } catch (ignoredErr) {
        /* best-effort cleanup */
        logIgnoredError("actions-equipe-comptes", ignoredErr);
      }
    };

    /* RPC 69 (service_role) : `utilisateurs` + `equipe_sites` en UNE transaction.
       Les deux insertions séparées exigeaient un `rollback()` applicatif qui
       pouvait lui-même échouer, laissant un profil sans aucune affectation —
       donc un compte capable de se connecter mais sans accès à rien. La RPC
       filtre aussi les sites par TYPE attendu du rôle (boutique pour un
       vendeur, laboratoire pour un labo). */
    const provision = await admin.rpc("equipe_provisionner_membre_admin", {
      p_client_id: ctx.clientId,
      p_auth_user_id: authUserId,
      p_email: check.data.email,
      p_nom: check.data.nom,
      p_role: check.data.role,
      p_telephone: check.data.telephone ?? null,
      p_site_ids: check.data.siteIds,
    });

    if (provision.error || !provision.data) {
      await rollback();
      if (estRelationAbsente(provision.error)) return { erreur: PREREQUIS_EQUIPE_SITES };
      // Un site d'un type incompatible est VALIDE pour le tenant mais refusé
      // pour ce rôle : la base le filtre silencieusement, donc on le dit ici
      // plutôt que d'annoncer une création réussie avec zéro affectation.
      if (provision.error?.code === "23514" || /role_utilisateur|invalide/i.test(provision.error?.message ?? "")) {
        return { erreur: "Rôle ou site incompatible : un vendeur est affecté à une boutique, un laboratoire à un laboratoire." };
      }
      return {
        erreur: messageUtilisateur(provision.error, "Création du profil employé refusée"),
      };
    }

    const prov = provision.data as { utilisateur_id?: unknown; site_ids?: unknown };
    if (typeof prov.utilisateur_id !== "string" || !prov.utilisateur_id) {
      await rollback();
      return { erreur: "Résultat non confirmé : vérifiez la liste des membres avant de réessayer." };
    }
    createdUtilId = prov.utilisateur_id;

    const sitesAffectes = Array.isArray(prov.site_ids) ? (prov.site_ids as unknown[]) : [];
    if (sitesAffectes.length !== check.data.siteIds.length) {
      // Le compte est créé et affecté, mais pas à TOUT ce qui a été demandé :
      // l'annoncer tel quel évite de laisser croire à une affectation complète.
      revalidatePath("/parametres");
      revalidatePath("/", "layout");
      return {
        erreur:
          `${check.data.siteIds.length - sitesAffectes.length} site(s) ignoré(s) car d'un type incompatible avec le rôle ` +
          `${check.data.role === "labo" ? "Laboratoire" : "Vendeur"}. Le compte existe : corrigez les affectations.`,
      };
    }

    revalidatePath("/parametres");
    revalidatePath("/", "layout");
    return {
      succes: `Compte ${check.data.role === "labo" ? "Laboratoire" : "Vendeur"} créé dans Supabase Auth et activé immédiatement.`,
      created: {
        nom: check.data.nom,
        email: check.data.email,
        motdepasse: check.data.motdepasse,
        role: check.data.role,
      },
    };
  } catch {
    return { erreur: "Erreur serveur lors de la création du compte employé." };
  }
}

export async function reinitialiserMotDePasseEquipe(
  _prev: StaffActionState,
  formData: FormData,
): Promise<StaffActionState> {
  const ctx = await getSessionContext();
  if (!ctx || !estProprietaireSeul(ctx.role)) {
    return { erreur: "Action réservée au propriétaire connecté." };
  }

  const id = String(formData.get("id") ?? "").trim();
  const motdepasse = String(formData.get("motdepasse") ?? "");
  const passCheck = validatePassword(motdepasse);
  if (!passCheck.ok) return { erreur: passCheck.erreur };

  if (ctx.mode === "pilote-local") {
    if (!id) return { erreur: "Compte invalide." };
    const updated = updateDemoStaffPassword(id, passCheck.data);
    if (!updated) return { erreur: "Compte employé introuvable." };
    revalidatePath("/parametres");
    return { succes: "Nouveau mot de passe enregistré. L’employé peut se connecter dès maintenant." };
  }

  if (!UUID_RE.test(id)) return { erreur: "Identifiant employé invalide." };
  const admin = createAdminClient();
  if (!admin) {
    return { erreur: "SUPABASE_SERVICE_ROLE_KEY manquant côté serveur." };
  }

  try {
    const { data: target, error: findErr } = await admin
      .from("utilisateurs")
      .select("id, auth_user_id, role, client_id")
      .eq("id", id)
      .eq("client_id", ctx.clientId)
      .maybeSingle();

    if (findErr || !target || !isStaffRole(String(target.role))) {
      return { erreur: "Compte employé introuvable dans votre établissement." };
    }

    const upd = await admin.auth.admin.updateUserById(String(target.auth_user_id), {
      password: passCheck.data,
      email_confirm: true,
    });
    if (upd.error) {
      return { erreur: messageUtilisateur(upd.error, "Mise à jour du mot de passe refusée") };
    }

    revalidatePath("/parametres");
    return { succes: "Mot de passe mis à jour et compte confirmé dans Supabase Auth." };
  } catch {
    return { erreur: "Impossible de mettre à jour le mot de passe." };
  }
}

export async function modifierSitesCompteEquipe(
  _prev: StaffActionState,
  formData: FormData,
): Promise<StaffActionState> {
  const ctx = await getSessionContext();
  if (!ctx || !estProprietaireSeul(ctx.role)) {
    return { erreur: "Action réservée au propriétaire connecté." };
  }

  const id = String(formData.get("id") ?? "").trim();
  const roleRaw = String(formData.get("role") ?? "");
  const siteIds = formData.getAll("sites").map((v) => String(v));
  if (!isStaffRole(roleRaw)) return { erreur: "Rôle invalide." };

  if (ctx.mode === "pilote-local") {
    const check = validateStaffSiteSelection(roleRaw, siteIds, listDemoSites(), false);
    if (!check.ok) return { erreur: check.erreur };
    const updated = updateDemoStaffSites(id, check.data);
    if (!updated) return { erreur: "Compte employé introuvable." };
    revalidatePath("/parametres");
    return { succes: "Sites attribués mis à jour." };
  }

  if (!UUID_RE.test(id)) return { erreur: "Identifiant employé invalide." };
  const admin = createAdminClient();
  if (!admin) return { erreur: "SUPABASE_SERVICE_ROLE_KEY manquant côté serveur." };

  try {
    const [{ data: target }, { data: siteRows }] = await Promise.all([
      admin
        .from("utilisateurs")
        .select("id, role, client_id")
        .eq("id", id)
        .eq("client_id", ctx.clientId)
        .maybeSingle(),
      admin.from("sites").select("id, nom, type").eq("client_id", ctx.clientId),
    ]);

    if (!target || !isStaffRole(String(target.role))) {
      return { erreur: "Compte employé introuvable dans votre établissement." };
    }

    const availableSites: SiteMinimal[] = (siteRows ?? []).map((s) => ({
      id: String(s.id),
      nom: String(s.nom),
      type: String(s.type),
    }));
    const check = validateStaffSiteSelection(
      target.role as StaffRole,
      siteIds,
      availableSites,
      true,
    );
    if (!check.ok) return { erreur: check.erreur };

    const rpcRes = await admin.rpc("equipe_definir_sites_admin", {
      p_client_id: ctx.clientId,
      p_utilisateur_id: id,
      p_site_ids: check.data,
    });
    if (rpcRes.error) {
      if (rpcRes.error.code === "42883" || rpcRes.error.code === "PGRST202") {
        // Repli transitoire pré-migration 67
        const { error: delErr } = await admin.from("equipe_sites").delete().eq("utilisateur_id", id);
        if (delErr) {
          if (estRelationAbsente(delErr)) return { erreur: PREREQUIS_EQUIPE_SITES };
          return { erreur: "Mise à jour des sites refusée." };
        }

        const { error: insErr } = await admin
          .from("equipe_sites")
          .insert(check.data.map((site_id) => ({ utilisateur_id: id, site_id })));
        if (insErr) {
          if (estRelationAbsente(insErr)) return { erreur: PREREQUIS_EQUIPE_SITES };
          return { erreur: "Enregistrement des sites refusé." };
        }
      } else {
        return { erreur: messageUtilisateur(rpcRes.error, "Mise à jour des sites refusée") };
      }
    }

    revalidatePath("/parametres");
    revalidatePath("/", "layout");
    return { succes: "Sites attribués enregistrés." };
  } catch {
    return { erreur: "Erreur serveur lors de la mise à jour des sites." };
  }
}

export async function revoquerCompteEquipe(
  _prev: StaffActionState,
  formData: FormData,
): Promise<StaffActionState> {
  const ctx = await getSessionContext();
  if (!ctx || !estProprietaireSeul(ctx.role)) {
    return { erreur: "Action réservée au propriétaire connecté." };
  }

  const id = String(formData.get("id") ?? "").trim();
  if (formData.get("confirmer") !== "oui") {
    return { erreur: "Cochez la confirmation avant de supprimer l’accès." };
  }

  if (ctx.mode === "pilote-local") {
    const deleted = deleteDemoStaffAccount(id);
    if (!deleted) return { erreur: "Compte employé introuvable." };
    revalidatePath("/parametres");
    return { succes: "Accès employé supprimé." };
  }

  if (!UUID_RE.test(id)) return { erreur: "Identifiant employé invalide." };
  const admin = createAdminClient();
  if (!admin) return { erreur: "SUPABASE_SERVICE_ROLE_KEY manquant côté serveur." };

  try {
    const { data: target } = await admin
      .from("utilisateurs")
      .select("id, auth_user_id, role, client_id")
      .eq("id", id)
      .eq("client_id", ctx.clientId)
      .maybeSingle();

    if (!target || !isStaffRole(String(target.role))) {
      return { erreur: "Compte employé introuvable." };
    }

    // 1. Révoquer d'abord l'identité Supabase Auth pour couper toute session active
    //    et ne pas laisser de compte Auth orphelin si la suppression échoue.
    const authUserId = String(target.auth_user_id ?? "").trim();
    if (authUserId) {
      const authDel = await admin.auth.admin.deleteUser(authUserId);
      if (authDel.error) {
        const errObj = authDel.error as { status?: number; code?: string };
        const notFound = errObj.status === 404 || errObj.code === "user_not_found";
        if (!notFound) {
          return {
            erreur: messageUtilisateur(
              authDel.error,
              "Révocation Auth impossible : réessayez pour garantir la coupure d’accès.",
            ),
          };
        }
      }
    }

    // 2. Supprimer les affectations et le profil DB.
    // Tolérant : sur une base sans `equipe_sites`, la révocation doit aboutir quand même.
    const { error: eqDelErr } = await admin.from("equipe_sites").delete().eq("utilisateur_id", id);
    if (eqDelErr && !estRelationAbsente(eqDelErr)) {
      logIgnoredError("actions-equipe-comptes:equipe_sites-delete", eqDelErr);
    }
    const { error: delErr } = await admin
      .from("utilisateurs")
      .delete()
      .eq("id", id)
      .eq("client_id", ctx.clientId);
    if (delErr) return { erreur: "Suppression du profil refusée." };

    revalidatePath("/parametres");
    revalidatePath("/", "layout");
    return { succes: "Compte employé supprimé : l’accès est immédiatement révoqué." };
  } catch {
    return { erreur: "Erreur lors de la révocation du compte." };
  }
}
