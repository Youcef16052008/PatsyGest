import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { PILOT_COOKIE_NAME } from "@/lib/auth";
import { OWNER_SWITCH_COOKIE } from "@/lib/owner-switch";
import { logIgnoredError } from "@/lib/safe-error";
import {
  mapProviderErrorToAuthCode,
  resolveAuthCallbackDestination,
  sanitizeNextRedirect,
} from "@/lib/onboarding-routing";
import type { Role } from "@/lib/permissions";

export const dynamic = "force-dynamic";

function resolveSafeOrigin(request: Request): string {
  const requestUrl = new URL(request.url);
  const configured = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (configured) {
    try {
      const url = new URL(configured);
      if (url.protocol === "https:" || url.protocol === "http:") return url.origin;
      logIgnoredError("auth-callback-origin", new Error("Protocole de site non autorisé"));
    } catch (ignoredErr) {
      logIgnoredError("auth-callback-origin", ignoredErr);
    }
  }

  // Next Dev écoute sur 0.0.0.0 : son URL interne n'est pas utilisable dans le
  // navigateur. Dans ce seul cas, reprendre l'origine publique du proxy/hôte.
  // Une URL de requête déjà valide ne cède jamais la place à un Host hostile.
  if (["0.0.0.0", "::", "[::]"].includes(requestUrl.hostname)) {
    const host = (
      request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? ""
    )
      .split(",")[0]
      .trim();
    const protocol = (
      request.headers.get("x-forwarded-proto") ?? requestUrl.protocol.replace(/:$/, "")
    )
      .split(",")[0]
      .trim()
      .toLowerCase();
    if (host && (protocol === "https" || protocol === "http")) {
      try {
        const candidate = new URL(`${protocol}://${host}`);
        if (
          (candidate.protocol === "https:" || candidate.protocol === "http:") &&
          candidate.host === host &&
          !candidate.username &&
          !candidate.password &&
          candidate.pathname === "/"
        ) {
          return candidate.origin;
        }
      } catch (ignoredErr) {
        logIgnoredError("auth-callback-forwarded-origin", ignoredErr);
      }
    }
  }
  return requestUrl.origin;
}

function redirectWithSessionCleanup(destination: string, safeOrigin: string): NextResponse {
  const response = NextResponse.redirect(new URL(destination, safeOrigin));
  // Une connexion réelle ne doit jamais hériter d'une session démo ou d'un
  // ancien basculement propriétaire sur ce poste.
  response.cookies.delete(PILOT_COOKIE_NAME);
  response.cookies.delete(OWNER_SWITCH_COOKIE);
  return response;
}

export async function GET(request: Request) {
  const requestUrl = new URL(request.url);
  const safeOrigin = resolveSafeOrigin(request);
  const errorParam = requestUrl.searchParams.get("error");
  const errorDescription = requestUrl.searchParams.get("error_description");
  const code = requestUrl.searchParams.get("code");
  const safeNext = sanitizeNextRedirect(
    safeOrigin,
    requestUrl.searchParams.get("next"),
    "/tableau-de-bord",
  );

  if (errorParam || !code) {
    const authError = mapProviderErrorToAuthCode(errorParam, errorDescription);
    return redirectWithSessionCleanup(
      `/connexion?auth_error=${encodeURIComponent(authError)}`,
      safeOrigin,
    );
  }

  try {
    const supabase = await createClient();
    const { data: exchangeData, error: exchangeError } =
      await supabase.auth.exchangeCodeForSession(code);

    if (exchangeError || !exchangeData.user) {
      const authError = mapProviderErrorToAuthCode(exchangeError?.message, null);
      return redirectWithSessionCleanup(
        `/connexion?auth_error=${encodeURIComponent(authError)}`,
        safeOrigin,
      );
    }

    const user = exchangeData.user;
    if (!user.email) {
      return redirectWithSessionCleanup(
        "/connexion?auth_error=oauth_email_missing",
        safeOrigin,
      );
    }

    let role: Role | null = null;
    let hasClient = false;
    let onboardingCompleted = false;

    let userLookup = await supabase
      .from("utilisateurs")
      .select("role, client_id, clients ( id, onboarding_completed )")
      .eq("auth_user_id", user.id)
      .maybeSingle();

    let columnMissing = false;
    if (
      userLookup.error &&
      (userLookup.error.code === "42703" || userLookup.error.code === "PGRST204")
    ) {
      columnMissing = true;
      const fallback = await supabase
        .from("utilisateurs")
        .select("role, client_id, clients ( id )")
        .eq("auth_user_id", user.id)
        .maybeSingle();
      userLookup = fallback as typeof userLookup;
    }

    // En cas de panne de lecture, ne pas/deviner que le compte est nouveau :
    // on échec fermé plutôt que de risquer une mauvaise destination.
    if (userLookup.error) {
      logIgnoredError("auth-callback-profile", userLookup.error);
      return redirectWithSessionCleanup(
        "/connexion?auth_error=oauth_failed",
        safeOrigin,
      );
    }

    if (userLookup.data) {
      const row = userLookup.data as {
        role?: Role | null;
        client_id?: string | null;
        clients?: unknown;
      };
      role = row.role ?? null;
      hasClient = Boolean(row.client_id);
      const clientRecord = Array.isArray(row.clients) ? row.clients[0] : row.clients;
      if (
        clientRecord &&
        typeof clientRecord === "object" &&
        "onboarding_completed" in clientRecord &&
        typeof (clientRecord as { onboarding_completed?: unknown }).onboarding_completed === "boolean"
      ) {
        onboardingCompleted = Boolean(
          (clientRecord as { onboarding_completed?: boolean }).onboarding_completed,
        );
      } else {
        // Avant la migration 78, un client existant est considéré configuré.
        onboardingCompleted = columnMissing ? hasClient : false;
      }
    }

    const destination = resolveAuthCallbackDestination({
      authenticated: true,
      role,
      hasClient,
      onboardingCompleted,
      nextPath: safeNext,
    });
    return redirectWithSessionCleanup(destination, safeOrigin);
  } catch (ignoredErr) {
    logIgnoredError("auth-callback", ignoredErr);
    return redirectWithSessionCleanup(
      "/connexion?auth_error=oauth_failed",
      safeOrigin,
    );
  }
}
