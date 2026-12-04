import { logIgnoredError } from "./lib/safe-error.ts";
import { createServerClient, type CookieMethodsServer } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { previewBloquee, routePubliquePreview } from "./lib/preview-guard";
import { attendreRafraichissement, EN_TETE_SESSION_PERIMEE } from "./lib/proxy-session";
import { DOMAINE_SERVICE_PAR_DEFAUT, deciderRoutage } from "@/lib/domaines";
import { construireCsp, creerNonce, cspActive } from "@/lib/csp";

/**
 * Rafraîchit la session Supabase à chaque requête (cookies à jour).
 * En mode hors-ligne / pare-feu (ex: environnement isolé), ne bloque jamais la requête
 * conformément au principe architectural « Hors-ligne par conception / Alerte, jamais blocage ».
 */
export async function proxy(request: NextRequest) {
  // S17-F003 : un nonce par réponse, reporté sur les scripts d'amorçage par
  // Next (il lit l'en-tête `Content-Security-Policy` de la requête). Les
  // en-têtes sont recalculés à chaque réponse, APRÈS les éventuelles écritures
  // de cookies de session, sinon la rotation partirait sur un `cookie` périmé.
  const nonce = creerNonce();
  const csp = cspActive(process.env.NODE_ENV) ? construireCsp(nonce) : null;
  const entetesRequete = () => {
    const entetes = new Headers(request.headers);
    if (csp) {
      entetes.set("x-nonce", nonce);
      entetes.set("content-security-policy", csp);
    }
    return entetes;
  };
  const suite = () => {
    const reponse = NextResponse.next({ request: { headers: entetesRequete() } });
    if (csp) reponse.headers.set("content-security-policy", csp);
    return reponse;
  };

  // Les variables Vercel Preview pointent actuellement sur la base pilote.
  // Bloquer même les POST/actions serveur ; ne pas dépendre du seul cookie.
  if (previewBloquee(process.env.VERCEL_ENV, process.env.PATISGEST_PREVIEW_BLOCKED)) {
    if (routePubliquePreview(request.nextUrl.pathname, request.method)) return suite();
    return new NextResponse("Aperçu temporairement indisponible : la base de test n'est pas isolée. Utilisez la production ou le calculateur public.", {
      status: 503,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
        ...(csp ? { "content-security-policy": csp } : {}),
      },
    });
  }
  // --- 1. Routage par hôte : `slug.patisgest.dz` → vitrine publique.
  // Décision pure, aucun appel réseau : elle doit rester instantanée même
  // si Supabase est injoignable (mode hors-ligne de la caisse).
  const routage = deciderRoutage(
    request.headers.get("host"),
    request.nextUrl.pathname,
    request.nextUrl.search,
    process.env.PATISGEST_DOMAINE ?? DOMAINE_SERVICE_PAR_DEFAUT,
  );
  if (routage.type === "reecrire") {
    // Réécriture sur la MÊME origine : l'URL du visiteur reste
    // `elyasmine.patisgest.dz`, seul le chemin interne change.
    const cible = request.nextUrl.clone();
    cible.pathname = routage.chemin;
    cible.search = routage.recherche;
    const reecriture = NextResponse.rewrite(cible, { request: { headers: entetesRequete() } });
    if (csp) reecriture.headers.set("content-security-policy", csp);
    return reecriture;
  }

  let supabaseResponse = suite();

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!url || !anonKey) {
    return supabaseResponse;
  }

  // Si une session pilote locale est active, inutile d'attendre un appel réseau bloqué
  if (process.env.NODE_ENV !== "production" && process.env.PATISGEST_DEMO_MODE === "true" && request.cookies.get("patisgest_pilot_session")?.value) {
    return supabaseResponse;
  }

  try {
    const supabase = createServerClient(url, anonKey, {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll: (async (
          cookiesToSet: Parameters<
            NonNullable<CookieMethodsServer["setAll"]>
          >[0]
        ) => {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value)
          );
          supabaseResponse = suite();
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          );
        }) as NonNullable<CookieMethodsServer["setAll"]>,
      },
    });

    // Attente bornée : c'est PENDANT `getUser()` que `setAll` écrit les
    // nouveaux cookies. Abandonner trop tôt perdait la rotation de session en
    // silence (mesuré : la réponse partait avec 0 cookie écrit). Voir
    // `lib/proxy-session.ts` — au-delà du budget, la réponse est marquée au
    // lieu d'être silencieusement périmée.
    const rafraichissement = await attendreRafraichissement(() => supabase.auth.getUser());
    if (rafraichissement.perime) {
      // `supabaseResponse` peut avoir été réaffecté par `setAll` entre-temps :
      // on marque la réponse courante, jamais une référence périmée.
      supabaseResponse.headers.set(EN_TETE_SESSION_PERIMEE, "1");
    }
  } catch (ignoredErr) {
    // Mode hors-ligne / sandbox : la session locale prend le relais
    logIgnoredError("proxy", ignoredErr);
  }

  return supabaseResponse;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
