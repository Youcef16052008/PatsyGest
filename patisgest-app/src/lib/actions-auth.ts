"use server";

import { logIgnoredError } from "./safe-error";
import { createHmac } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { demoEnabled, getRealSessionContext, getSessionContext, PILOT_ACCOUNTS, PILOT_COOKIE_NAME } from "./auth";
import { OWNER_SWITCH_COOKIE, signOwnerSwitchToken } from "./owner-switch";
import { comptePilotePropre } from "./pilot-account";
import { equipeExperimentaleActive } from "./equipe-experimental";
import { createClient } from "./supabase/server";
import { authenticateDemoStaff } from "./demo-staff-store";
import { createRateLimiter } from "./rate-limit";
import {
  consumePersistentRateLimit,
  getRequestClientIp,
  resetPersistentRateLimit,
} from "./rate-limit-server";

export interface LoginState { erreur: string }

const loginLimiter = createRateLimiter({ maxAttempts: 10, windowMs: 15 * 60_000 });
const ownerReturnLimiter = createRateLimiter({ maxAttempts: 5, windowMs: 15 * 60_000 });

/** Pose le cookie de session démo signé (comptes pilote ET comptes employés créés). */
async function setSignedPilotCookie(email: string): Promise<void> {
  const payload = Buffer.from(JSON.stringify({ email, expires: Date.now() + 8 * 3600_000 })).toString("base64url");
  const signature = createHmac("sha256", process.env.PATISGEST_DEMO_SECRET!).update(payload).digest("hex");
  (await cookies()).set(PILOT_COOKIE_NAME, `${payload}.${signature}`, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 8 * 3600,
    secure: process.env.NODE_ENV === "production",
  });
}

export async function login(_prev: LoginState, formData: FormData): Promise<LoginState> {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const password = String(formData.get("motdepasse") ?? "");
  if (!email || !password) return { erreur: "E-mail et mot de passe obligatoires." };

  const ip = await getRequestClientIp();
  const loginBucket = `login:${ip}:${email.slice(0, 80)}`;
  const rateDecision = await consumePersistentRateLimit(loginBucket, 10, 15 * 60, loginLimiter);
  if (!rateDecision.allowed) {
    const minutes = Math.max(1, Math.ceil(rateDecision.retryAfterMs / 60_000));
    return {
      erreur: `Trop de tentatives de connexion. Réessayez dans ${minutes} min.`,
    };
  }

  const supabaseConfigured = Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim(),
  );

  /**
   * Démo locale sans Supabase : seuls les comptes employés créés depuis
   * /parametres peuvent se connecter ici. Le `redirect` est placé HORS du
   * try/catch — Next.js lève NEXT_REDIRECT, qui serait avalé par un catch.
   */
  if (demoEnabled() && !supabaseConfigured) {
    const staff = authenticateDemoStaff(email, password);
    if (staff) {
      await setSignedPilotCookie(staff.email);
      redirect("/tableau-de-bord");
    }
    return {
      erreur:
        "Identifiants incorrects. Vérifiez l’e-mail et le mot de passe créés dans Paramètres > Équipe, ou utilisez les boutons de démo ci-dessous.",
    };
  }

  let demoStaffAuthenticated = false;
  let loginError: string | null = null;

  try {
    const supabase = await createClient();
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) {
      if (demoEnabled()) {
        const staff = authenticateDemoStaff(email, password);
        if (staff) {
          await setSignedPilotCookie(staff.email);
          demoStaffAuthenticated = true;
        }
      }
      if (!demoStaffAuthenticated) {
        loginError = "Connexion impossible : vérifiez votre e-mail et votre mot de passe.";
      }
    } else {
      await resetPersistentRateLimit(loginBucket, loginLimiter);
      const store = await cookies();
      store.delete(PILOT_COOKIE_NAME);
      store.delete(OWNER_SWITCH_COOKIE);
    }
  } catch {
    if (demoEnabled()) {
      const staff = authenticateDemoStaff(email, password);
      if (staff) {
        await setSignedPilotCookie(staff.email);
        demoStaffAuthenticated = true;
      }
    }
    if (!demoStaffAuthenticated) {
      loginError =
        "Supabase est inaccessible depuis ce serveur. Utilisez la démo locale si elle est activée.";
    }
  }

  // `redirect` hors du try/catch : NEXT_REDIRECT ne doit jamais être capturé.
  if (demoStaffAuthenticated) {
    redirect("/tableau-de-bord");
  }
  if (loginError) {
    return { erreur: loginError };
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
      } catch (ignoredErr) {
        /* fallback ci-dessous si vue role demandée */
        logIgnoredError("actions-auth", ignoredErr);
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

  let token: string;
  try {
    token = signOwnerSwitchToken({
      ownerAuthUserId: realOwner.authUserId,
      clientId: realOwner.clientId,
      targetRole: resolved.role,
      targetEmail: resolved.email,
      targetNom: resolved.nom,
      targetUtilisateurId: resolved.utilisateurId,
      expires: Date.now() + 8 * 3600_000,
    });
  } catch (err) {
    logIgnoredError("actions-auth:owner-switch-secret", err);
    redirect("/parametres");
  }
  (await cookies()).set(OWNER_SWITCH_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 8 * 3600,
    secure: process.env.NODE_ENV === "production",
  });
  redirect(resolved.role === "vendeur" ? "/caisse" : "/production");
}

export interface RetourProprietaireState { erreur: string }

/**
 * Revient sur le compte Propriétaire — APRÈS ré-authentification.
 *
 * S01-F001 : l'action supprimait le cookie d'emprunt et redirigeait, sans
 * redemander quoi que ce soit. Un vendeur à qui le propriétaire avait prêté
 * son compte quelques minutes (pour une clôture, par exemple) pouvait donc
 * « revenir au compte Propriétaire » depuis la tablette de la boutique et
 * garder un accès illimité aux coûts, aux marges et aux paramètres.
 *
 * Le mot de passe du propriétaire est revérifié contre Supabase : la même
 * preuve que la connexion initiale.
 */
export async function returnToOwnerAccount(
  _prev: RetourProprietaireState,
  formData: FormData,
): Promise<RetourProprietaireState> {
  const realOwner = await getRealSessionContext();
  const password = String(formData.get("motdepasse") ?? "");

  if (!realOwner) {
    // Session de démonstration : aucune frontière de sécurité réelle (le
    // cookie de démo n'ouvre que des données locales). On garde le confort.
    if (demoEnabled()) {
      (await cookies()).delete(OWNER_SWITCH_COOKIE);
      redirect("/tableau-de-bord");
    }
    return { erreur: "Session propriétaire introuvable : reconnectez-vous." };
  }
  if (realOwner.role !== "proprietaire") {
    return { erreur: "Seul le compte Propriétaire peut revenir à lui-même." };
  }
  if (realOwner.mode === "pilote-local" && demoEnabled()) {
    // En mode démonstration locale, aucune base Supabase n'est interrogée :
    // le retour au compte propriétaire démo retire simplement le cookie d'emprunt.
    (await cookies()).delete(OWNER_SWITCH_COOKIE);
    redirect("/parametres");
  }
  if (!password) {
    return { erreur: "Saisissez le mot de passe du compte Propriétaire." };
  }

  const ip = await getRequestClientIp();
  const returnBucket = `owner-return:${realOwner.authUserId}:${ip}`;
  const rateDecision = await consumePersistentRateLimit(
    returnBucket,
    5,
    15 * 60,
    ownerReturnLimiter,
  );
  if (!rateDecision.allowed) {
    const minutes = Math.max(1, Math.ceil(rateDecision.retryAfterMs / 60_000));
    return {
      erreur: `Trop de tentatives de retour Propriétaire. Réessayez dans ${minutes} min.`,
    };
  }

  try {
    const supabase = await createClient();
    const { error } = await supabase.auth.signInWithPassword({
      email: realOwner.email,
      password,
    });
    if (error) {
      return { erreur: "Mot de passe incorrect : retour au compte Propriétaire refusé." };
    }
  } catch {
    return { erreur: "Vérification impossible (base injoignable). Réessayez dans un instant." };
  }

  await resetPersistentRateLimit(returnBucket, ownerReturnLimiter);
  (await cookies()).delete(OWNER_SWITCH_COOKIE);
  redirect("/parametres");
}

export async function logout(): Promise<void> {
  const store = await cookies();
  const wasDemo = !!store.get(PILOT_COOKIE_NAME);
  store.delete(PILOT_COOKIE_NAME);
  store.delete(OWNER_SWITCH_COOKIE);
  if (!wasDemo) {
    try { const supabase = await createClient(); await supabase.auth.signOut(); } catch (ignoredErr) { /* network unavailable */ logIgnoredError("actions-auth", ignoredErr); }
  }
  // Clear any pre-existing Supabase browser cookies even when leaving the local demo.
  for (const cookie of store.getAll()) {
    if (/^sb-.*-auth-token(?:\.\d+)?$/.test(cookie.name)) store.delete(cookie.name);
  }
  redirect("/connexion");
}
