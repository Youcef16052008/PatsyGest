import { cache } from "react";
import { logIgnoredError } from "./safe-error";
import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { createClient } from "./supabase/server";
import { nomClientDepuisJointure } from "./auth-session";
import { lireStatutEssaiPartage } from "./trial-server";
import { essaiActif } from "./licence-mode";

import {
  canAccessDailyProduction,
  canAccessModule,
  canCreateOrEditCakeQuotes,
  canDeleteRecipes,
  canManageCreditsAdmin,
  canManagePrices,
  canManageStockAlerts,
  canReadCosts,
  canSeeRawMaterials,
  canSellAtPos,
  canSwitchShopAccounts,
  canUseCredits,
  canViewSalesMoney,
  canWrite,
  roleDisponible,
  type AppModule,
  type Role,
} from "./permissions";
import { comptePilotePropre } from "./pilot-account";
import { PILOT_ACCOUNTS } from "./pilot-accounts";
import { findDemoStaffByEmail } from "./demo-staff-store";
export { PILOT_ACCOUNTS } from "./pilot-accounts";

export {
  canAccessDailyProduction,
  canAccessModule,
  canCreateOrEditCakeQuotes,
  canDeleteRecipes,
  canManageCreditsAdmin,
  canManagePrices,
  canManageStockAlerts,
  canReadCosts,
  canSeeRawMaterials,
  canSellAtPos,
  canSwitchShopAccounts,
  canUseCredits,
  canViewSalesMoney,
  canWrite,
  roleDisponible,
};
export type { AppModule, Role };

export interface SessionContext {
  authUserId: string;
  email: string;
  nom: string;
  utilisateurId: string;
  clientId: string;
  clientNom: string;
  role: Role;
  mode: "supabase" | "pilote-local";
}

export const ROLE_LABELS: Record<Role, string> = {
  proprietaire: "Propriétaire",
  labo: "Laboratoire",
  vendeur: "Vendeur",
};

export const PILOT_COOKIE_NAME = "patisgest_pilot_session";

/** Le mode démo est explicite, non disponible en production, et isolé de Supabase. */
export function demoEnabled(): boolean {
  return process.env.NODE_ENV !== "production" && process.env.PATISGEST_DEMO_MODE === "true" && (process.env.PATISGEST_DEMO_SECRET?.length ?? 0) >= 32;
}

/**
 * `getSessionContext` renvoie `null` pour PLUSIEURS raisons très différentes :
 * pas de session, essai verrouillé, ou service d'auth momentanément
 * injoignable. Les appelants qui doivent distinguer (page d'accueil, routage
 * de la racine, `requireSession`) utilisent `getSessionContextDetaille`.
 *
 * S01-F002 : sans la raison `auth-indisponible`, une latence Supabase (> 14 s)
 * était indistinguable d'une absence de session — chaque utilisateur connecté
 * était renvoyé vers `/connexion` (déconnexion de facto en cascade).
 */
export type RaisonSansSession = "aucune-session" | "essai-verrouille" | "auth-indisponible";

/** Lecture interne étiquetée de la session réelle (jamais exportée). */
type LectureSession =
  | { genre: "ok"; ctx: SessionContext }
  | { genre: "aucune-session" }
  | { genre: "auth-indisponible" };

export type ResultatSession =
  | { ctx: SessionContext; raison: null }
  | { ctx: null; raison: RaisonSansSession };

export interface OptionsSession {
  /**
   * `true` : ne pas appliquer le verrou d'essai. Réservé aux issues de
   * secours NON mutantes — l'écran de verrouillage doit pouvoir se rendre,
   * sonder le déverrouillage, et le propriétaire verrouillé doit pouvoir
   * exporter ses propres données (promesse « aucune donnée en otage »).
   * Par défaut `false` : tout le reste échoue fermé.
   */
  allowLocked?: boolean;
}

/*
 * Le statut d'essai est lu via `lireStatutEssaiPartage()` (trial-server.ts),
 * qui garantit UN SEUL appel RPC par requête même si le layout et la garde de
 * session le demandent tous les deux dans le même rendu.
 */

/** Session complète : compte Auth Supabase ou session Pilote (hors-ligne / sandbox). */
export async function getSessionContext(options: OptionsSession = {}): Promise<SessionContext | null> {
  return (await getSessionContextDetaille(options)).ctx;
}

/**
 * Comme `getSessionContext`, mais indique POURQUOI il n'y a pas de session.
 * Sert uniquement au routage d'affichage : un essai verrouillé ne doit pas
 * être renvoyé vers `/connexion`, sinon la reconnexion ne mène nulle part.
 */
export async function getSessionContextDetaille(
  options: OptionsSession = {},
): Promise<ResultatSession> {
  const lecture = await readRealSessionContextCached();
  if (lecture.genre !== "ok") return { ctx: null, raison: lecture.genre };
  const ctx = lecture.ctx;
  if (options.allowLocked || ctx.mode !== "supabase") return { ctx, raison: null };

  /*
   * Interrupteur unique du mode « tout gratuit » (`licence-mode.ts`).
   *
   * Le mode gratuit est un opt-in explicite (`NEXT_PUBLIC_PATISGEST_MODE_GRATUIT=1`
   * ou alias serveur `PATISGEST_MODE_GRATUIT=1`). S'il est actif, il n'y a ni
   * essai qui s'écoule, ni verrouillage, ni paiement : on ne lit donc pas la
   * licence. Le défaut est fermé : sans opt-in, le verrou serveur s'applique.
   */
  if (!essaiActif()) return { ctx, raison: null };

  // RT-05 : en production hors mode gratuit, échec fermé (fail-closed) si la lecture
  // du statut d'essai échoue ou renvoie null, avec journalisation explicite.
  const essai = await lireStatutEssaiPartage().catch((err) => {
    console.error("[PatisGest][RT-05] Échec lecture statut d'essai serveur :", err);
    return null;
  });
  if (essai?.verrouille === true) return { ctx: null, raison: "essai-verrouille" };
  const decision = resolveTrialSessionAccess(essai, {
    isProduction: process.env.NODE_ENV === "production",
    modeGratuit: false,
  });
  if (decision.configError) {
    console.error(
      "[PatisGest][RT-05] Mode payant actif en production mais lireStatutEssaiPartage() a retourné null — accès refusé (fail-closed). Vérifiez la configuration Supabase et la RPC statut_essai.",
    );
  }
  if (!decision.allowed) return { ctx: null, raison: decision.raison };
  return { ctx, raison: null };
}

/**
 * Décision pure de verrou d'essai (RT-05) :
 * - En mode gratuit : toujours autorisé.
 * - Si `essai === null` en production : fail-closed (`essai-verrouille` + `configError: true`).
 * - Si `essai.verrouille === true` : refusé (`essai-verrouille`).
 */
export function resolveTrialSessionAccess(
  essai: { verrouille: boolean } | null,
  options: { isProduction?: boolean; modeGratuit?: boolean } = {},
): { allowed: true; raison: null; configError?: false } | { allowed: false; raison: "essai-verrouille"; configError?: boolean } {
  if (options.modeGratuit === true) {
    return { allowed: true, raison: null };
  }
  if (essai === null) {
    if (options.isProduction) {
      return { allowed: false, raison: "essai-verrouille", configError: true };
    }
    return { allowed: true, raison: null };
  }
  if (essai.verrouille === true) {
    return { allowed: false, raison: "essai-verrouille" };
  }
  return { allowed: true, raison: null };
}

const readRealSessionContextCached = cache(async (): Promise<LectureSession> => {
  const cookieStore = await cookies();
  const pilotCookie = cookieStore.get(PILOT_COOKIE_NAME)?.value;

  const secretDemo = process.env.PATISGEST_DEMO_SECRET ?? "";
  // S17-F001 : un secret trop court ne doit JAMAIS signer/vérifier un cookie :
  // la voie pilote est simplement désactivée (fail-closed).
  if (demoEnabled() && pilotCookie && secretDemo.length >= 32) {
    const [payload, signature] = pilotCookie.split(".");
    if (payload && signature) {
      const expected = createHmac("sha256", secretDemo).update(payload).digest("hex");
      const a = Buffer.from(signature); const b = Buffer.from(expected);
      if (a.length === b.length && timingSafeEqual(a, b)) {
        try {
          const { email, expires } = JSON.parse(Buffer.from(payload, "base64url").toString());
          const valid = typeof email === "string" && typeof expires === "number" && expires > Date.now();
          if (valid) {
            const account = comptePilotePropre(PILOT_ACCOUNTS, email);
            if (account) return { genre: "ok", ctx: { ...account, mode: "pilote-local" } };
            // Compte employé créé depuis /parametres en mode démo locale.
            const staff = findDemoStaffByEmail(email);
            if (staff) {
              return {
                genre: "ok",
                ctx: {
                  authUserId: staff.authUserId,
                  email: staff.email,
                  nom: staff.nom,
                  utilisateurId: staff.id,
                  clientId: "11111111-1111-4111-8111-111111111111",
                  clientNom: "Maison Amande",
                  role: staff.role,
                  mode: "pilote-local",
                },
              };
            }
          }
        } catch (ignoredErr) { /* invalid cookie */ logIgnoredError("auth", ignoredErr); }
      }
    }
  }

  try {
    const supabase = await createClient();
    const fetchUserWithTimeout = async (timeoutMs: number) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        return await Promise.race([
          supabase.auth.getUser(),
          new Promise<null>((resolve) => {
            timer = setTimeout(() => resolve(null), timeoutMs);
          }),
        ]);
      } finally {
        if (timer !== undefined) clearTimeout(timer);
      }
    };
    let userRes = await fetchUserWithTimeout(8000);
    if (!userRes) {
      userRes = await fetchUserWithTimeout(6000);
    }

    // S01-F002 : DEUX timeouts successifs (8 s + 6 s = 14 s) signifient que le
    // service d'auth est injoignable — ce n'est PAS une absence de session.
    // Les cookies restent valides : on ne déconnecte personne, on reporte la
    // décision au composant via la raison `auth-indisponible`. (Une erreur
    // rapide de l'API auth — session absente, cookie illisible — reste traitée
    // comme `aucune-session` : c'est le chemin nominal sans cookie.)
    if (!userRes) {
      logIgnoredError("auth:indisponible", new Error("supabase.auth.getUser() injoignable (2 timeouts)"));
      return { genre: "auth-indisponible" };
    }
    if (!userRes.data?.user?.email) return { genre: "aucune-session" };
    const user = userRes.data.user;

    const { data } = await supabase
      .from("utilisateurs")
      .select("id, nom, client_id, role, clients ( nom )")
      .eq("auth_user_id", user.id)
      .single();

    if (!data) return { genre: "aucune-session" };
    // La jointure peut être un objet, un tableau (forme PostgREST classique)
    // ou vide : `nomClientDepuisJointure` gère les trois sans cast opaque.
    const nomClient = nomClientDepuisJointure(data.clients);

    return {
      genre: "ok",
      ctx: {
        authUserId: user.id,
        email: user.email!,
        nom: (data.nom as string) ?? user.email!,
        utilisateurId: data.id as string,
        clientId: data.client_id as string,
        clientNom: nomClient ?? "Votre établissement",
        role: data.role as Role,
        mode: "supabase",
      },
    };
  } catch (ignoredErr) {
    // Panne de construction du client / réseau brutalement rompu : service
    // indisponible — jamais une déconnexion.
    logIgnoredError("auth:indisponible", ignoredErr);
    return { genre: "auth-indisponible" };
  }
});

/** Session réelle sous-jacente (sans bascule de compte propriétaire), mémoïsée par requête RSC. */
export async function getRealSessionContext(): Promise<SessionContext | null> {
  const lecture = await readRealSessionContextCached();
  return lecture.genre === "ok" ? lecture.ctx : null;
}

export interface OnboardingSessionState {
  authenticated: boolean;
  authUserId: string | null;
  email: string;
  fullName: string;
  phone: string;
  role: Role | null;
  clientId: string | null;
  clientNom: string | null;
  hasClient: boolean;
  onboardingCompleted: boolean;
  /** Vrai uniquement si une panne empêche de distinguer un compte nouveau d'un compte existant. */
  lookupFailed: boolean;
  mode: "supabase" | "pilote-local" | null;
}

function emptyOnboardingState(): OnboardingSessionState {
  return {
    authenticated: false,
    authUserId: null,
    email: "",
    fullName: "",
    phone: "",
    role: null,
    clientId: null,
    clientNom: null,
    hasClient: false,
    onboardingCompleted: false,
    lookupFailed: false,
    mode: null,
  };
}

function readClientOnboardingFromJoin(clients: unknown, fallback: boolean): boolean {
  const record = Array.isArray(clients) ? clients[0] : clients;
  if (record && typeof record === "object" && "onboarding_completed" in record) {
    const value = (record as { onboarding_completed?: unknown }).onboarding_completed;
    if (typeof value === "boolean") return value;
  }
  return fallback;
}

function readMetadataString(meta: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const value = meta[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

const readOnboardingStateCached = cache(async (): Promise<OnboardingSessionState> => {
  const empty = emptyOnboardingState();
  const lecture = await readRealSessionContextCached();
  if (lecture.genre === "ok" && lecture.ctx.mode === "pilote-local") {
    const pilot = lecture.ctx;
    return {
      authenticated: true,
      authUserId: pilot.authUserId,
      email: pilot.email,
      fullName: pilot.nom,
      phone: "",
      role: pilot.role,
      clientId: pilot.clientId,
      clientNom: pilot.clientNom,
      hasClient: true,
      onboardingCompleted: true,
      lookupFailed: false,
      mode: "pilote-local",
    };
  }

  // En démo sans configuration publique, aucune session Supabase ne peut
  // exister. Ne pas créer de client qui journaliserait une fausse panne.
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) return empty;

  try {
    const supabase = await createClient();
    const userRes = await supabase.auth.getUser();
    const user = userRes.data.user;
    if (!user?.id || !user.email) return empty;

    const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
    const fullName = readMetadataString(meta, ["full_name", "name", "nom", "given_name"]);
    const phone = readMetadataString(meta, ["pending_telephone", "phone", "telephone"]);
    const authenticatedBase = {
      authenticated: true,
      authUserId: user.id,
      email: user.email,
      fullName,
      phone,
      mode: "supabase" as const,
    };

    let res = await supabase
      .from("utilisateurs")
      .select("id, nom, client_id, role, clients ( id, nom, onboarding_completed )")
      .eq("auth_user_id", user.id)
      .maybeSingle();

    let columnMissing = false;
    if (res.error && (res.error.code === "42703" || res.error.code === "PGRST204")) {
      columnMissing = true;
      const fallback = await supabase
        .from("utilisateurs")
        .select("id, nom, client_id, role, clients ( id, nom )")
        .eq("auth_user_id", user.id)
        .maybeSingle();
      res = fallback as typeof res;
    }

    if (res.error || !res.data) {
      if (res.error) logIgnoredError("auth:onboarding-lookup", res.error);
      return {
        ...authenticatedBase,
        role: null,
        clientId: null,
        clientNom: null,
        hasClient: false,
        onboardingCompleted: false,
        // Ne jamais transformer une panne de lecture en « nouveau compte » :
        // cela ouvrirait l'assistant à un propriétaire déjà configuré.
        lookupFailed: Boolean(res.error),
      };
    }

    const row = res.data as {
      nom?: string | null;
      client_id?: string | null;
      role?: Role | null;
      clients?: unknown;
    };
    const role = row.role ?? null;
    const hasClient = Boolean(row.client_id);
    const onboardingCompleted =
      role === "vendeur" || role === "labo"
        ? true
        : hasClient
          ? readClientOnboardingFromJoin(row.clients, columnMissing)
          : false;

    return {
      ...authenticatedBase,
      fullName: row.nom?.trim() || fullName,
      role,
      clientId: row.client_id ?? null,
      clientNom: nomClientDepuisJointure(row.clients),
      hasClient,
      onboardingCompleted,
      lookupFailed: false,
    };
  } catch (ignoredErr) {
    logIgnoredError("auth:onboarding-state", ignoredErr);
    return empty;
  }
});

/**
 * État d'authentification et d'onboarding pour `/connexion`, `/bienvenue` et
 * `(app)/layout`. Un nouveau compte social sans ligne `utilisateurs` reste
 * authentifié et peut donc être provisionné par l'assistant.
 */
export async function getAuthenticatedOnboardingState(): Promise<OnboardingSessionState> {
  return readOnboardingStateCached();
}

/**
 * Exige une session. Distinction S01-F002 :
 *  - `auth-indisponible` → page de reprise `/service-indisponible` (la session
 *    n'est PAS détruite ; l'utilisateur réessaie, sans re-login) ;
 *  - absence de session / essai verrouillé → `/connexion` (comportement historique).
 */
export async function requireSession(options: OptionsSession = {}): Promise<SessionContext> {
  const resultat = await getSessionContextDetaille(options);
  if (resultat.ctx) return resultat.ctx;
  if (resultat.raison === "auth-indisponible") redirect("/service-indisponible");
  redirect("/connexion");
}

/** Exige un rôle parmi la liste (sinon → dashboard). */
export async function requireRole(
  ...roles: Role[]
): Promise<SessionContext> {
  const ctx = await requireSession();
  if (!roles.includes(ctx.role)) redirect("/tableau-de-bord");
  return ctx;
}

// `canWrite` / `canReadCosts` sont définis dans ./permissions (pur, testé)
// et ré-exportés en tête de fichier : une seule source de vérité.
