"use server";

import { logIgnoredError } from "./safe-error";
import { createHmac } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { demoEnabled, getAuthenticatedOnboardingState, getRealSessionContext, getSessionContext, getSessionContextDetaille, PILOT_ACCOUNTS, PILOT_COOKIE_NAME } from "./auth";
import { resolveAuthCallbackDestination } from "./onboarding-routing";
import { comptePilotePropre } from "./pilot-account";
import { equipeExperimentaleActive } from "./equipe-experimental";
import { createAdminClient } from "./supabase/admin";
import { createClient } from "./supabase/server";
import { modeGratuit } from "./licence-mode";
import { TRIAL_DURATION_DEFAULT_DAYS } from "./trial-crypto";
import { authenticateDemoStaff } from "./demo-staff-store";
import { createRateLimiter } from "./rate-limit";
import {
  consumePersistentRateLimit,
  getRequestClientIp,
  resetPersistentRateLimit,
} from "./rate-limit-server";

export interface LoginState { erreur: string }

const loginLimiter = createRateLimiter({ maxAttempts: 10, windowMs: 15 * 60_000 });

/** Pose le cookie de session démo signé (comptes pilote ET comptes employés créés). */
async function setSignedPilotCookie(email: string): Promise<void> {
  const payload = Buffer.from(JSON.stringify({ email, expires: Date.now() + 8 * 3600_000 })).toString("base64url");
  const secretDemo = process.env.PATISGEST_DEMO_SECRET ?? "";
  if (secretDemo.length < 32) {
    throw new Error("PATISGEST_DEMO_SECRET absente ou trop faible : 32 caractères minimum requis (scripts/generate-secrets.mjs).");
  }
  const signature = createHmac("sha256", secretDemo).update(payload).digest("hex");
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
  // S01-F012 : plafond GLOBAL par e-mail (indépendant de l'IP). La rotation
  // d'adresses IP ne contourne plus le plafonnement d'un compte ciblé.
  const emailDecision = await consumePersistentRateLimit(`login-email:${email.slice(0, 80)}`, 30, 15 * 60, loginLimiter);
  if (!emailDecision.allowed) {
    const minutes = Math.max(1, Math.ceil(emailDecision.retryAfterMs / 60_000));
    return { erreur: `Trop de tentatives de connexion. Réessayez dans ${minutes} min.` };
  }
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
    const { data: signInData, error } = await supabase.auth.signInWithPassword({ email, password });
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

      // Provisionnement automatique après confirmation d'e-mail (PATISGEST_REQUIRE_EMAIL_CONFIRM=1)
      const signedUser = signInData?.user;
      const meta = (signedUser?.user_metadata ?? {}) as Record<string, unknown>;
      const signupDisabled = process.env.PATISGEST_SIGNUP_DISABLED === "1";
      const pendingEtab = typeof meta.pending_nom_etab === "string" ? meta.pending_nom_etab.trim() : "";
      if (!signupDisabled && signedUser?.id && pendingEtab.length >= 2) {
        try {
          const { data: existingUtil } = await supabase
            .from("utilisateurs")
            .select("id")
            .eq("auth_user_id", signedUser.id)
            .maybeSingle();
          if (!existingUtil) {
            const nomProp =
              typeof meta.nom === "string" && meta.nom.trim().length >= 2
                ? meta.nom.trim()
                : (signedUser.email ?? email).split("@")[0];
            const pendingTel =
              typeof meta.pending_telephone === "string" && meta.pending_telephone.trim()
                ? meta.pending_telephone.trim().slice(0, 40)
                : null;
            const admin = createAdminClient();
            if (admin) {
              // Migration 58 : p_mode_gratuit n'est exécutable qu'avec service_role.
              const prov = await admin.rpc("provisionner_espace_patisserie_admin", {
                p_auth_user_id: signedUser.id,
                p_nom_etab: pendingEtab.slice(0, 100),
                p_nom_prop: nomProp.slice(0, 100),
                p_email: (signedUser.email ?? email).toLowerCase(),
                p_telephone: pendingTel,
                p_duree_essai: TRIAL_DURATION_DEFAULT_DAYS,
                p_mode_gratuit: modeGratuit(),
              });
              if (prov.error) logIgnoredError("actions-auth:auto-provision-admin", prov.error);
            } else {
              // Repli migration 51 sans paramètre de mode : le compte reste en essai.
              const prov = await supabase.rpc("creer_espace_patisserie", {
                p_nom_etablissement: pendingEtab.slice(0, 100),
                p_nom_proprietaire: nomProp.slice(0, 100),
                p_telephone: pendingTel,
                p_duree_essai: TRIAL_DURATION_DEFAULT_DAYS,
              });
              if (prov.error) logIgnoredError("actions-auth:auto-provision-rpc", prov.error);
            }
          }
        } catch (provErr) {
          logIgnoredError("actions-auth:auto-provision", provErr);
        }
      }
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
        "Impossible de joindre votre espace pour le moment. Réessayez dans un instant. Utilisez la démo locale si elle est activée.";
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
  const { raison: raisonSession } = await getSessionContextDetaille();
  if (raisonSession === "essai-verrouille") redirect("/tableau-de-bord");
  const onboarding = await getAuthenticatedOnboardingState();
  if (onboarding.authenticated) {
    redirect(
      resolveAuthCallbackDestination({
        authenticated: true,
        role: onboarding.role,
        hasClient: onboarding.hasClient,
        onboardingCompleted: onboarding.onboardingCompleted,
        lookupFailed: onboarding.lookupFailed,
      }),
    );
  }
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
  store.set(PILOT_COOKIE_NAME, `${payload}.${signature}`, { httpOnly: true, sameSite: "lax", path: "/", maxAge: 8 * 3600, secure: process.env.NODE_ENV === "production" });
  redirect("/tableau-de-bord");
}

/**
 * RT-05 : Bascule sécurisée vers un compte employé.
 * Ne pose JAMAIS de cookie d'emprunt laissant le JWT propriétaire actif dans le navigateur :
 *  - en mode Supabase : déconnecte réellement la session propriétaire (`signOut` + purge des
 *    cookies Auth) puis redirige vers `/connexion?email=...&switch=1` pour que l'employé se
 *    connecte sur son propre compte Auth ;
 *  - en mode démo locale (`pilote-local`) : bascule directement le cookie démo signé vers le
 *    compte pilote cible.
 */
export async function switchOwnerToAccount(formData: FormData): Promise<void> {
  const realOwner = await getRealSessionContext();
  if (!realOwner || realOwner.role !== "proprietaire") {
    redirect("/tableau-de-bord");
  }

  const targetRoleRaw = String(formData.get("targetRole") ?? "").trim();
  const targetUserIdRaw = String(formData.get("targetUtilisateurId") ?? "").trim();
  const targetEmailRaw = String(formData.get("targetEmail") ?? "").trim().toLowerCase();

  let targetEmail = "";
  let targetRole: "labo" | "vendeur" | null = null;

  if (realOwner.mode === "pilote-local") {
    const byEmail = targetEmailRaw ? comptePilotePropre(PILOT_ACCOUNTS, targetEmailRaw) : null;
    if (byEmail && byEmail.clientId === realOwner.clientId && (byEmail.role === "labo" || byEmail.role === "vendeur")) {
      targetEmail = byEmail.email;
      targetRole = byEmail.role;
    } else if (targetRoleRaw === "labo" || targetRoleRaw === "vendeur") {
      const match = Object.values(PILOT_ACCOUNTS).find(
        (acc) => acc.clientId === realOwner.clientId && acc.role === targetRoleRaw,
      );
      if (match) {
        targetEmail = match.email;
        targetRole = targetRoleRaw;
      }
    }
    if (!targetEmail || !targetRole) redirect("/parametres");
    const store = await cookies();
      await setSignedPilotCookie(targetEmail);
    redirect(targetRole === "vendeur" ? "/caisse" : "/production");
  }

  // Mode Supabase : vérifie que le compte cible appartient au même client_id
  if (targetUserIdRaw) {
    try {
      const supabase = await createClient();
      const { data } = await supabase
        .from("utilisateurs")
        .select("id, email, role")
        .eq("client_id", realOwner.clientId)
        .eq("id", targetUserIdRaw)
        .maybeSingle();
      if (data && (data.role === "labo" || data.role === "vendeur") && data.email) {
        targetEmail = String(data.email).trim().toLowerCase();
        targetRole = data.role;
      }
    } catch (ignoredErr) {
      logIgnoredError("actions-auth:switch-lookup", ignoredErr);
    }
  } else if (targetEmailRaw && (targetRoleRaw === "labo" || targetRoleRaw === "vendeur")) {
    targetEmail = targetEmailRaw;
    targetRole = targetRoleRaw;
  }

  // Déconnexion complète du JWT propriétaire (aucun jeton patron ne reste dans le navigateur).
  const store = await cookies();
  store.delete(PILOT_COOKIE_NAME);
  for (const cookie of store.getAll()) { if (/^patisgest_owner_/.test(cookie.name)) store.delete(cookie.name); }
  try {
    const supabase = await createClient();
    await supabase.auth.signOut();
  } catch (ignoredErr) {
    logIgnoredError("actions-auth:switch-signout", ignoredErr);
  }
  for (const cookie of store.getAll()) {
    if (/^sb-.*-auth-token(?:\.\d+)?$/.test(cookie.name) || /^patisgest_owner_/.test(cookie.name)) store.delete(cookie.name);
  }

  const query = targetEmail
    ? `?email=${encodeURIComponent(targetEmail)}&switch=1`
    : "?switch=1";
  redirect(`/connexion${query}`);
}

export async function logout(): Promise<void> {
  const store = await cookies();
  const wasDemo = !!store.get(PILOT_COOKIE_NAME);
  store.delete(PILOT_COOKIE_NAME);
  if (!wasDemo) {
    try { const supabase = await createClient(); await supabase.auth.signOut(); } catch (ignoredErr) { /* network unavailable */ logIgnoredError("actions-auth", ignoredErr); }
  }
  // Clear any pre-existing Supabase browser cookies even when leaving the local demo.
  for (const cookie of store.getAll()) {
    if (/^sb-.*-auth-token(?:\.\d+)?$/.test(cookie.name) || /^patisgest_owner_/.test(cookie.name)) store.delete(cookie.name);
  }
  redirect("/connexion");
}
