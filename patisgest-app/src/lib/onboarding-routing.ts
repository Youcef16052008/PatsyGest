import type { Role } from "./permissions";

export type AuthErrorCode =
  | "oauth_cancelled"
  | "oauth_failed"
  | "oauth_email_missing"
  | "oauth_session_missing";

export const OAUTH_ERROR_MESSAGES: Record<
  AuthErrorCode,
  { fr: string; ar: string; en: string }
> = {
  oauth_cancelled: {
    fr: "Connexion annulée. Vous pouvez réessayer ou utiliser votre adresse e-mail.",
    ar: "تم إلغاء تسجيل الدخول. يمكنك المحاولة مرة أخرى أو استخدام بريدك الإلكتروني.",
    en: "Sign-in was cancelled. You can try again or use your email address.",
  },
  oauth_failed: {
    fr: "Impossible de finaliser la connexion pour le moment. Réessayez ou utilisez votre e-mail.",
    ar: "تعذّر إتمام تسجيل الدخول حالياً. أعد المحاولة أو استخدم بريدك الإلكتروني.",
    en: "Unable to complete sign-in right now. Please try again or use your email.",
  },
  oauth_email_missing: {
    fr: "Votre compte ne partage pas d’adresse e-mail. Utilisez Google ou le formulaire par e-mail.",
    ar: "حسابك لا يشارك البريد الإلكتروني. استخدم Google أو التسجيل بالبريد الإلكتروني.",
    en: "Your account did not share an email address. Please use Google or sign in with email.",
  },
  oauth_session_missing: {
    fr: "Le lien de connexion a expiré. Recommencez l’opération en un clic.",
    ar: "انتهت صلاحية رابط الدخول. أعد المحاولة بنقرة واحدة.",
    en: "The sign-in link has expired. Please try again.",
  },
};

export function isAuthErrorCode(value: unknown): value is AuthErrorCode {
  return (
    value === "oauth_cancelled" ||
    value === "oauth_failed" ||
    value === "oauth_email_missing" ||
    value === "oauth_session_missing"
  );
}

export function mapProviderErrorToAuthCode(
  errorParam: string | null | undefined,
  errorDescription?: string | null | undefined,
): AuthErrorCode {
  const raw = `${errorParam ?? ""} ${errorDescription ?? ""}`.toLowerCase();
  if (raw.includes("access_denied") || raw.includes("cancel") || raw.includes("denied")) {
    return "oauth_cancelled";
  }
  if (raw.includes("email")) return "oauth_email_missing";
  if (raw.includes("expired") || raw.includes("expir")) return "oauth_session_missing";
  return "oauth_failed";
}

const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F]/;

/** Chemin relatif sûr, sans origine, antislash ni caractère de contrôle. */
function isSafeInternalPath(value: string): boolean {
  return (
    value.startsWith("/") &&
    !value.startsWith("//") &&
    !value.startsWith("/\\") &&
    !value.includes("\\") &&
    !CONTROL_CHARS_RE.test(value)
  );
}

/**
 * Valide strictement `next` sur la même origine pour éliminer tout Open Redirect.
 * Rejette notamment `//evil.com`, les URL absolues, `\evil` et les caractères
 * de contrôle. Seuls le chemin, la query string et le fragment sont conservés.
 */
export function sanitizeNextRedirect(
  allowedOrigin: string,
  rawNext: string | null | undefined,
  fallback = "/tableau-de-bord",
): string {
  if (typeof rawNext !== "string") return fallback;
  const trimmed = rawNext.trim();
  if (!isSafeInternalPath(trimmed)) return fallback;

  try {
    const base = new URL(allowedOrigin);
    if (base.protocol !== "https:" && base.protocol !== "http:") return fallback;
    const parsed = new URL(trimmed, base);
    if (parsed.origin !== base.origin) return fallback;
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return fallback;
    const pathAndQuery = `${parsed.pathname}${parsed.search}${parsed.hash}`;
    return isSafeInternalPath(pathAndQuery) ? pathAndQuery : fallback;
  } catch {
    return fallback;
  }
}

export function resolveRoleHomePath(role: Role): string {
  if (role === "vendeur") return "/caisse";
  if (role === "labo") return "/production";
  return "/tableau-de-bord";
}

/** Destination pure après retour d’une connexion sociale ou d’un login e-mail. */
export function resolveAuthCallbackDestination(input: {
  authenticated: boolean;
  role?: Role | null;
  hasClient?: boolean;
  onboardingCompleted?: boolean;
  lookupFailed?: boolean;
  nextPath?: string | null;
}): string {
  if (!input.authenticated || input.lookupFailed) return "/connexion?auth_error=oauth_failed";
  if (input.role === "vendeur" || input.role === "labo") {
    return resolveRoleHomePath(input.role);
  }

  if (!input.hasClient || !input.onboardingCompleted) return "/bienvenue";

  const candidate = input.nextPath?.trim() ?? "";
  if (
    isSafeInternalPath(candidate) &&
    candidate !== "/" &&
    !candidate.startsWith("/bienvenue") &&
    !candidate.startsWith("/connexion") &&
    !candidate.startsWith("/auth/")
  ) {
    return candidate;
  }
  return "/tableau-de-bord";
}

/** Garde-fou des routes `(app)/*` : jamais d’onboarding pour un employé. */
export function resolveAppRouteGuard(input: {
  role: Role;
  mode: "supabase" | "pilote-local";
  hasClient: boolean;
  onboardingCompleted: boolean;
  lookupFailed?: boolean;
}): string | null {
  if (input.mode !== "supabase") return null;
  if (input.role === "vendeur" || input.role === "labo") return null;
  if (input.lookupFailed) return "/connexion?auth_error=oauth_failed";
  if (!input.hasClient || !input.onboardingCompleted) return "/bienvenue";
  return null;
}

/** Garde-fou de `/bienvenue`, y compris pour le nouvel utilisateur social sans profil. */
export function resolveBienvenueRouteGuard(input: {
  authenticated: boolean;
  demoMode?: boolean;
  demoQuery?: boolean;
  role?: Role | null;
  hasClient?: boolean;
  onboardingCompleted?: boolean;
  lookupFailed?: boolean;
}): string | null {
  if (input.demoMode && input.demoQuery) return null;
  if (!input.authenticated) return "/connexion";
  if (input.lookupFailed) return "/connexion?auth_error=oauth_failed";
  if (input.role === "vendeur" || input.role === "labo") {
    return resolveRoleHomePath(input.role);
  }
  if (input.role === "proprietaire" && input.hasClient && input.onboardingCompleted) {
    return "/tableau-de-bord";
  }
  return null;
}
