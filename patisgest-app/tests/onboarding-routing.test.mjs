import test from "node:test";
import assert from "node:assert/strict";
import {
  mapProviderErrorToAuthCode,
  resolveAppRouteGuard,
  resolveAuthCallbackDestination,
  resolveBienvenueRouteGuard,
  sanitizeNextRedirect,
} from "../src/lib/onboarding-routing.ts";

const ORIGIN = "https://patisgest.example";

test("OAuth next : seuls les chemins internes sont conservés", () => {
  assert.equal(sanitizeNextRedirect(ORIGIN, "/stocks?famille=PM#bas", "/tableau-de-bord"), "/stocks?famille=PM#bas");
  for (const hostile of [
    "https://evil.example/phish",
    "//evil.example/phish",
    "///evil.example/phish",
    "/\\evil.example/phish",
    "\\evil.example/phish",
    "javascript:alert(1)",
    "/stocks\nLocation: https://evil.example",
    "",
    null,
  ]) {
    assert.equal(sanitizeNextRedirect(ORIGIN, hostile), "/tableau-de-bord", String(hostile));
  }
  assert.equal(sanitizeNextRedirect("ftp://patisgest.example", "/stocks"), "/tableau-de-bord");
});

test("Destination OAuth : nouveau propriétaire, boutique incomplète et next sûr", () => {
  assert.equal(resolveAuthCallbackDestination({ authenticated: true, role: null, hasClient: false }), "/bienvenue");
  assert.equal(
    resolveAuthCallbackDestination({ authenticated: true, role: "proprietaire", hasClient: true }),
    "/bienvenue",
    "Un statut absent ne doit jamais être traité comme une configuration terminée",
  );
  assert.equal(
    resolveAuthCallbackDestination({
      authenticated: true,
      role: "proprietaire",
      hasClient: true,
      onboardingCompleted: false,
      nextPath: "/stocks",
    }),
    "/bienvenue",
  );
  assert.equal(
    resolveAuthCallbackDestination({
      authenticated: true,
      role: "proprietaire",
      hasClient: true,
      onboardingCompleted: true,
      nextPath: "/stocks?famille=PM",
    }),
    "/stocks?famille=PM",
  );
  assert.equal(
    resolveAuthCallbackDestination({
      authenticated: true,
      role: "proprietaire",
      hasClient: true,
      onboardingCompleted: true,
      nextPath: "/bienvenue",
    }),
    "/tableau-de-bord",
  );
});

test("Zéro régression : vendeur et labo n’entrent jamais dans /bienvenue", () => {
  for (const [role, home] of [["vendeur", "/caisse"], ["labo", "/production"]]) {
    assert.equal(
      resolveAuthCallbackDestination({ authenticated: true, role, hasClient: true, onboardingCompleted: false }),
      home,
    );
    assert.equal(
      resolveBienvenueRouteGuard({ authenticated: true, role, hasClient: true, onboardingCompleted: false }),
      home,
    );
    assert.equal(
      resolveAppRouteGuard({ role, mode: "supabase", hasClient: false, onboardingCompleted: false }),
      null,
    );
  }
});

test("Gardes : propriétaire configuré, nouveau compte et panne de profil", () => {
  assert.equal(
    resolveAppRouteGuard({
      role: "proprietaire",
      mode: "supabase",
      hasClient: true,
      onboardingCompleted: false,
    }),
    "/bienvenue",
  );
  assert.equal(
    resolveAppRouteGuard({
      role: "proprietaire",
      mode: "supabase",
      hasClient: true,
      onboardingCompleted: true,
    }),
    null,
  );
  assert.equal(
    resolveBienvenueRouteGuard({
      authenticated: true,
      role: "proprietaire",
      hasClient: true,
      onboardingCompleted: true,
    }),
    "/tableau-de-bord",
  );
  assert.equal(
    resolveBienvenueRouteGuard({ authenticated: true, role: null, hasClient: false }),
    null,
  );
  assert.equal(
    resolveAuthCallbackDestination({ authenticated: true, lookupFailed: true }),
    "/connexion?auth_error=oauth_failed",
  );
  assert.equal(
    resolveBienvenueRouteGuard({ authenticated: true, lookupFailed: true }),
    "/connexion?auth_error=oauth_failed",
  );
  assert.equal(
    resolveAppRouteGuard({
      role: "proprietaire",
      mode: "supabase",
      hasClient: false,
      onboardingCompleted: false,
      lookupFailed: true,
    }),
    "/connexion?auth_error=oauth_failed",
  );
});

test("Erreurs provider : annulation, e-mail absent et lien expiré sont distingués", () => {
  assert.equal(mapProviderErrorToAuthCode("access_denied"), "oauth_cancelled");
  assert.equal(mapProviderErrorToAuthCode("server_error", "Email not provided"), "oauth_email_missing");
  assert.equal(mapProviderErrorToAuthCode("server_error", "link expired"), "oauth_session_missing");
  assert.equal(mapProviderErrorToAuthCode("server_error", "unexpected"), "oauth_failed");
});
