"use server";

import { createHmac } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { demoEnabled, getRealSessionContext, getSessionContext, PILOT_ACCOUNTS, PILOT_COOKIE_NAME } from "./auth";
import { OWNER_SWITCH_COOKIE, signOwnerSwitchToken } from "./owner-switch";
import { comptePilotePropre } from "./pilot-account";
import { equipeExperimentaleActive } from "./equipe-experimental";
import { createClient } from "./supabase/server";

export interface LoginState { erreur: string }

export async function login(_prev: LoginState, formData: FormData): Promise<LoginState> {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const password = String(formData.get("motdepasse") ?? "");
  if (!email || !password) return { erreur: "E-mail et mot de passe obligatoires." };
  try {
    const supabase = await createClient();
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) return { erreur: "Connexion impossible : vérifiez vos identifiants ou la disponibilité de Supabase." };
    const store = await cookies();
    store.delete(PILOT_COOKIE_NAME);
    store.delete(OWNER_SWITCH_COOKIE);
  } catch {
    return { erreur: "Supabase est inaccessible depuis ce serveur. Utilisez la démo locale si elle est activée." };
  }
  if (equipeExperimentaleActive() && !(await getSessionContext())) redirect("/rejoindre");
  redirect("/tableau-de-bord");
}

/** Ouvre uniquement une démo locale, jamais une session Supabase. */
export async function quickDemoLogin(formData: FormData): Promise<void> {
  if (!demoEnabled()) redirect("/connexion");
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  if (!comptePilotePropre(PILOT_ACCOUNTS, email)) redirect("/connexion");
  const payload = Buffer.from(JSON.stringify({ email, expires: Date.now() + 8 * 3600_000 })).toString("base64url");
  const signature = createHmac("sha256", process.env.PATISGEST_DEMO_SECRET!).update(payload).digest("hex");
  const store = await cookies();
  store.delete(OWNER_SWITCH_COOKIE);
  store.set(PILOT_COOKIE_NAME, `${payload}.${signature}`, { httpOnly: true, sameSite: "lax", path: "/", maxAge: 8 * 3600, secure: process.env.NODE_ENV === "production" });
  redirect("/tableau-de-bord");
}

/**
 * Permet au propriétaire connecté d'utiliser directement un compte Labo ou Vendeur
 * de sa propre boutique sans mot de passe secondaire, avec retour en un clic.
 */
export async function switchOwnerToAccount(formData: FormData): Promise<void> {
  const realOwner = await getRealSessionContext();
  if (!realOwner || realOwner.role !== "proprietaire") {
    redirect("/tableau-de-bord");
  }

  const targetRoleRaw = String(formData.get("targetRole") ?? "").trim();
  const targetUserIdRaw = String(formData.get("targetUtilisateurId") ?? "").trim();
  const targetEmailRaw = String(formData.get("targetEmail") ?? "").trim().toLowerCase();

  let resolved: {
    role: "labo" | "vendeur";
    email: string;
    nom: string;
    utilisateurId: string;
  } | null = null;

  if (realOwner.mode === "pilote-local") {
    const byEmail = targetEmailRaw ? comptePilotePropre(PILOT_ACCOUNTS, targetEmailRaw) : null;
    if (byEmail && byEmail.clientId === realOwner.clientId && (byEmail.role === "labo" || byEmail.role === "vendeur")) {
      resolved = {
        role: byEmail.role,
        email: byEmail.email,
        nom: byEmail.nom,
        utilisateurId: byEmail.utilisateurId,
      };
    } else if (targetRoleRaw === "labo" || targetRoleRaw === "vendeur") {
      const match = Object.values(PILOT_ACCOUNTS).find(
        (acc) => acc.clientId === realOwner.clientId && acc.role === targetRoleRaw,
      );
      if (match) {
        resolved = {
          role: targetRoleRaw,
          email: match.email,
          nom: match.nom,
          utilisateurId: match.utilisateurId,
        };
      }
    }
  } else {
    // Mode Supabase : vérifie que le compte cible appartient bien au même client_id.
    if (targetUserIdRaw) {
      try {
        const supabase = await createClient();
        const { data } = await supabase
          .from("utilisateurs")
          .select("id, nom, email, role")
          .eq("client_id", realOwner.clientId)
          .eq("id", targetUserIdRaw)
          .maybeSingle();
        if (data && (data.role === "labo" || data.role === "vendeur")) {
          resolved = {
            role: data.role,
            email: String(data.email ?? realOwner.email),
            nom: String(data.nom ?? (data.role === "labo" ? "Laboratoire" : "Vendeur")),
            utilisateurId: String(data.id),
          };
        }
      } catch {
        /* fallback ci-dessous si vue role demandée */
      }
    }
    if (!resolved && (targetRoleRaw === "labo" || targetRoleRaw === "vendeur")) {
      resolved = {
        role: targetRoleRaw,
        email: realOwner.email,
        nom: targetRoleRaw === "labo" ? `Laboratoire (${realOwner.clientNom})` : `Vendeur (${realOwner.clientNom})`,
        utilisateurId: realOwner.utilisateurId,
      };
    }
  }

  if (!resolved) redirect("/parametres");

  const token = signOwnerSwitchToken({
    ownerAuthUserId: realOwner.authUserId,
    clientId: realOwner.clientId,
    targetRole: resolved.role,
    targetEmail: resolved.email,
    targetNom: resolved.nom,
    targetUtilisateurId: resolved.utilisateurId,
    expires: Date.now() + 8 * 3600_000,
  });
  (await cookies()).set(OWNER_SWITCH_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 8 * 3600,
    secure: process.env.NODE_ENV === "production",
  });
  redirect(resolved.role === "vendeur" ? "/caisse" : "/production");
}

/** Revient immédiatement sur le compte Propriétaire. */
export async function returnToOwnerAccount(): Promise<void> {
  const realOwner = await getRealSessionContext();
  (await cookies()).delete(OWNER_SWITCH_COOKIE);
  redirect(realOwner?.role === "proprietaire" ? "/parametres" : "/tableau-de-bord");
}

export async function logout(): Promise<void> {
  const store = await cookies();
  const wasDemo = !!store.get(PILOT_COOKIE_NAME);
  store.delete(PILOT_COOKIE_NAME);
  store.delete(OWNER_SWITCH_COOKIE);
  if (!wasDemo) {
    try { const supabase = await createClient(); await supabase.auth.signOut(); } catch { /* network unavailable */ }
  }
  // Clear any pre-existing Supabase browser cookies even when leaving the local demo.
  for (const cookie of store.getAll()) {
    if (/^sb-.*-auth-token(?:\.\d+)?$/.test(cookie.name)) store.delete(cookie.name);
  }
  redirect("/connexion");
}
