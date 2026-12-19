import { test, mock } from "node:test";
import assert from "node:assert/strict";

const USER = "10000000-0000-4000-8000-000000000078";
const CLIENT = "20000000-0000-4000-8000-000000000078";
const state = {
  profile: null,
  profileError: null,
  user: { id: USER, email: "owner@example.test" },
  exchangeError: null,
  lookups: 0,
  selections: [],
  exchanges: [],
};

mock.module(new URL("../src/lib/supabase/server.ts", import.meta.url).href, {
  namedExports: {
    createClient: async () => ({
      auth: {
        exchangeCodeForSession: async (code) => {
          state.exchanges.push(code);
          return state.exchangeError
            ? { data: { user: null }, error: state.exchangeError }
            : { data: { user: state.user }, error: null };
        },
      },
      from: (table) => {
        assert.equal(table, "utilisateurs");
        return {
          select(columns) {
            state.selections.push(columns);
            return this;
          },
          eq() {
            return this;
          },
          async maybeSingle() {
            state.lookups += 1;
            const error = state.lookups === 1 ? state.profileError : null;
            return { data: error ? null : state.profile, error };
          },
        };
      },
    }),
  },
});

mock.module(new URL("../src/lib/auth.ts", import.meta.url).href, {
  namedExports: { PILOT_COOKIE_NAME: "patisgest_pilot_session" },
});

const { GET } = await import("../src/app/auth/callback/route.ts");
const previousSiteUrl = process.env.NEXT_PUBLIC_SITE_URL;
process.env.NEXT_PUBLIC_SITE_URL = "https://patisgest.example";
test.after(() => {
  if (previousSiteUrl === undefined) delete process.env.NEXT_PUBLIC_SITE_URL;
  else process.env.NEXT_PUBLIC_SITE_URL = previousSiteUrl;
});

function ownerProfile(completed = true) {
  return {
    role: "proprietaire",
    client_id: CLIENT,
    clients: { id: CLIENT, onboarding_completed: completed },
  };
}

async function callback(query, options = {}) {
  state.profile = options.profile ?? null;
  state.profileError = options.profileError ?? null;
  state.user = options.user === undefined ? { id: USER, email: "owner@example.test" } : options.user;
  state.exchangeError = options.exchangeError ?? null;
  state.lookups = 0;
  state.selections = [];
  state.exchanges = [];
  return GET(new Request(`https://internal.invalid/auth/callback${query}`));
}

function assertSessionCleanup(response) {
  const cookies = response.headers.getSetCookie().join("\n");
  assert.match(cookies, /patisgest_pilot_session=;/u);
  assert.match(cookies, /patisgest_owner_act_as=;/u);
  assert.equal((cookies.match(/Max-Age=0/g) ?? []).length, 2);
}

test("Callback : nouveau compte social vers /bienvenue et purge des deux cookies", async () => {
  const response = await callback(`?code=social-ok&next=${encodeURIComponent("https://evil.example")}`);
  assert.equal(response.status, 307);
  assert.equal(response.headers.get("location"), "https://patisgest.example/bienvenue");
  assert.deepEqual(state.exchanges, ["social-ok"]);
  assertSessionCleanup(response);
});

test("Callback : propriétaire configuré conserve uniquement un next interne", async () => {
  const response = await callback(`?code=ok&next=${encodeURIComponent("/stocks?famille=PM#bas")}`, {
    profile: ownerProfile(true),
  });
  assert.equal(response.headers.get("location"), "https://patisgest.example/stocks?famille=PM#bas");
  assertSessionCleanup(response);

  for (const hostile of ["https://evil.example", "//evil.example", "/\\evil.example", "javascript:alert(1)"]) {
    const rejected = await callback(`?code=ok&next=${encodeURIComponent(hostile)}`, {
      profile: ownerProfile(true),
    });
    assert.equal(rejected.headers.get("location"), "https://patisgest.example/tableau-de-bord", hostile);
    assertSessionCleanup(rejected);
  }
});

test("Callback : boutique incomplète et employés ne sont jamais mal routés", async () => {
  const incomplete = await callback("?code=ok&next=%2Fstocks", { profile: ownerProfile(false) });
  assert.equal(incomplete.headers.get("location"), "https://patisgest.example/bienvenue");

  for (const [role, expected] of [["vendeur", "/caisse"], ["labo", "/production"]]) {
    const response = await callback("?code=ok&next=%2Fbienvenue", {
      profile: { role, client_id: CLIENT, clients: { id: CLIENT, onboarding_completed: false } },
    });
    assert.equal(response.headers.get("location"), `https://patisgest.example${expected}`);
    assertSessionCleanup(response);
  }
});

test("Callback : 42703/PGRST204 utilisent le repli sans colonne, autre panne échoue fermé", async () => {
  for (const code of ["42703", "PGRST204"]) {
    const response = await callback("?code=ok&next=%2Fstocks", {
      profile: { role: "proprietaire", client_id: CLIENT, clients: { id: CLIENT } },
      profileError: { code, message: "colonne transitoirement absente" },
    });
    assert.equal(response.headers.get("location"), "https://patisgest.example/stocks");
    assert.equal(state.selections.length, 2);
    assert.match(state.selections[0], /onboarding_completed/u);
    assert.doesNotMatch(state.selections[1], /onboarding_completed/u);
  }

  const failed = await callback("?code=ok", {
    profile: ownerProfile(true),
    profileError: { code: "PGRST500", message: "panne base" },
  });
  assert.equal(failed.headers.get("location"), "https://patisgest.example/connexion?auth_error=oauth_failed");
  assertSessionCleanup(failed);
});

test("Callback : origine 0.0.0.0 réparée par le proxy sans laisser un Host hostile changer une URL valide", async () => {
  delete process.env.NEXT_PUBLIC_SITE_URL;
  try {
    const local = await GET(new Request("http://0.0.0.0:3000/auth/callback?error=access_denied", {
      headers: { host: "127.0.0.1:3000", "x-forwarded-proto": "http" },
    }));
    assert.equal(local.headers.get("location"), "http://127.0.0.1:3000/connexion?auth_error=oauth_cancelled");
    assertSessionCleanup(local);

    const validRequestUrl = await GET(new Request("https://app.example/auth/callback?error=access_denied", {
      headers: { host: "evil.example", "x-forwarded-host": "evil.example", "x-forwarded-proto": "https" },
    }));
    assert.equal(validRequestUrl.headers.get("location"), "https://app.example/connexion?auth_error=oauth_cancelled");

    const invalidForwardedHost = await GET(new Request("http://0.0.0.0:3000/auth/callback?error=access_denied", {
      headers: { host: "good.example", "x-forwarded-host": "evil.example/phish", "x-forwarded-proto": "https" },
    }));
    assert.equal(invalidForwardedHost.headers.get("location"), "http://0.0.0.0:3000/connexion?auth_error=oauth_cancelled");
  } finally {
    process.env.NEXT_PUBLIC_SITE_URL = "https://patisgest.example";
  }
});

test("Callback : annulation, échange refusé et e-mail absent ont des erreurs sûres", async () => {
  const cancelled = await callback("?error=access_denied&error_description=Cancelled");
  assert.equal(cancelled.headers.get("location"), "https://patisgest.example/connexion?auth_error=oauth_cancelled");
  assert.deepEqual(state.exchanges, []);
  assertSessionCleanup(cancelled);

  const exchangeFailed = await callback("?code=bad", { exchangeError: { message: "invalid code" } });
  assert.equal(exchangeFailed.headers.get("location"), "https://patisgest.example/connexion?auth_error=oauth_failed");
  assertSessionCleanup(exchangeFailed);

  const noEmail = await callback("?code=ok", { user: { id: USER, email: "" } });
  assert.equal(noEmail.headers.get("location"), "https://patisgest.example/connexion?auth_error=oauth_email_missing");
  assertSessionCleanup(noEmail);
});
