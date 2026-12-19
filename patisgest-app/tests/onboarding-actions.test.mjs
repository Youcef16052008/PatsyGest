import { test, mock } from "node:test";
import assert from "node:assert/strict";

const USER = "10000000-0000-4000-8000-000000000078";
const CLIENT = "20000000-0000-4000-8000-000000000078";
const state = { auth: null, calls: [], handler: null, adminCalls: [], adminHandler: null, raisonSession: "aucune-session" };

mock.module(new URL("../src/lib/auth.ts", import.meta.url).href, {
  namedExports: {
    getAuthenticatedOnboardingState: async () => state.auth,
    getSessionContext: async () => null,
    getSessionContextDetaille: async () => ({ ctx: null, raison: state.raisonSession }),
  },
});

mock.module(new URL("../src/lib/supabase/server.ts", import.meta.url).href, {
  namedExports: {
    createClient: async () => ({
      rpc: async (name, args) => {
        state.calls.push({ name, args });
        return state.handler(name, args);
      },
    }),
  },
});

mock.module(new URL("../src/lib/supabase/admin.ts", import.meta.url).href, {
  namedExports: {
    createAdminClient: () => ({
      rpc: async (name, args) => {
        state.adminCalls.push({ name, args });
        return state.adminHandler(name, args);
      },
    }),
  },
});

const { finaliserOnboardingCompletAction } = await import("../src/lib/actions-onboarding.ts");

function newOwnerAuth() {
  return {
    authenticated: true,
    authUserId: USER,
    email: "owner@example.test",
    fullName: "Aïcha",
    phone: "0550 12 34 56",
    role: null,
    clientId: null,
    clientNom: null,
    hasClient: false,
    onboardingCompleted: false,
    lookupFailed: false,
    mode: "supabase",
  };
}

function validInput(locale = "fr") {
  return {
    nomBoutique: "Pâtisserie El Yasmine",
    wilaya: "31",
    telephone: "0550 12 34 56",
    adresse: "Rue Emir Abdelkader",
    regimeFiscal: "IFU",
    structureMode: "mono",
    metiers: ["PT"],
    excludedFamilies: [],
    stockDepart: true,
    pinPatron: "1234",
    instagramHandle: "@el.yasmine",
    facebookPage: "El Yasmine",
    nomProprietaire: "Aïcha",
    locale,
  };
}

async function run(
  input,
  auth = newOwnerAuth(),
  handler = () => ({ data: {}, error: null }),
  raisonSession = "aucune-session",
) {
  state.auth = auth;
  state.calls = [];
  state.handler = handler;
  state.adminCalls = [];
  state.adminHandler = () => ({ data: { ok: true, changed: true }, error: null });
  state.raisonSession = raisonSession;
  const result = await finaliserOnboardingCompletAction(input);
  return { result, calls: state.calls, adminCalls: state.adminCalls };
}

test("Action onboarding : vendeur/labo et panne de profil sont refusés avant toute écriture", async () => {
  for (const role of ["vendeur", "labo"]) {
    const { result, calls } = await run(validInput("ar"), { ...newOwnerAuth(), role, hasClient: true, clientId: CLIENT });
    assert.equal(result.erreur, "إعداد المحل مخصص لصاحب المحل فقط.");
    assert.equal(calls.length, 0);
  }
  const failed = await run(validInput("ar"), { ...newOwnerAuth(), lookupFailed: true });
  assert.equal(failed.result.erreur, "تعذّر التحقق من حسابك حالياً. أعد المحاولة بعد قليل.");
  assert.equal(failed.calls.length, 0);

  const anonymous = await run(validInput("en"), { ...newOwnerAuth(), authenticated: false, authUserId: null });
  assert.equal(anonymous.result.erreur, "Your session has expired. Sign in again to continue.");
  assert.equal(anonymous.calls.length, 0);

  const locked = await run(validInput("en"), newOwnerAuth(), undefined, "essai-verrouille");
  assert.equal(locked.result.erreur, "Your trial has ended. Please contact support to continue.");
  assert.equal(locked.calls.length, 0);
});

test("Action onboarding : validation localisée et propriétaire déjà configuré sans RPC", async () => {
  const invalid = await run({ ...validInput("en"), pinPatron: "12ab" });
  assert.equal(invalid.result.erreur, "The owner PIN must be 4 to 8 digits.");
  assert.equal(invalid.calls.length, 0);

  const completed = await run(validInput("ar"), {
    ...newOwnerAuth(),
    role: "proprietaire",
    hasClient: true,
    clientId: CLIENT,
    onboardingCompleted: true,
  });
  assert.equal(completed.result.alreadyCompleted, true);
  assert.equal(completed.result.redirectTo, "/tableau-de-bord");
  assert.equal(completed.result.succes, "محلك مهيأ مسبقاً.");
  assert.equal(completed.calls.length, 0);
});

test("Action onboarding : provisionnement, catalogue arabe, PIN puis clôture dans l'ordre", async () => {
  const { result, calls } = await run(validInput("ar"), newOwnerAuth(), async (name) => {
    if (name === "provisionner_compte_onboarding_dz") {
      return { data: { ok: true, created: true, already_completed: false, client_id: CLIENT }, error: null };
    }
    if (name === "importer_catalogue_maitre_dz") {
      return {
        data: {
          insertedMaterials: 77,
          insertedBases: 11,
          insertedProducts: 40,
          insertedRecipes: 51,
          skippedExisting: 0,
          lotsCreated: 128,
        },
        error: null,
      };
    }
    return { data: { ok: true }, error: null };
  });

  assert.equal(result.ok, true);
  assert.equal(result.redirectTo, "/tableau-de-bord");
  assert.equal(result.succes, "تم فتح محلك!");
  assert.equal(result.imported, 128);
  assert.deepEqual(calls.map((call) => call.name), [
    "provisionner_compte_onboarding_dz",
    "importer_catalogue_maitre_dz",
    "configurer_securite_caisse",
    "terminer_onboarding_dz",
  ]);
  const provisioning = calls[0].args;
  assert.deepEqual(provisioning.p_metiers, ["PM", "PT"]);
  assert.equal(provisioning.p_wilaya, "31 — Oran");
  assert.equal(provisioning.p_instagram_handle, "el.yasmine");
  assert.equal(provisioning.p_structure_mode, "mono");
  assert.equal("p_mode_gratuit" in provisioning, false, "Le navigateur ne choisit jamais le statut de licence");
  const catalogue = calls[1].args;
  assert.equal(catalogue.p_init_stock, true);
  assert.equal(catalogue.p_payload.tva, "ifu_0");
  assert.equal(catalogue.p_payload.materials.length, 77);
  assert.equal(catalogue.p_payload.baseRecipes.length, 11);
  assert.equal(catalogue.p_payload.products.length, 40);
  assert.match(catalogue.p_payload.products[0].nom, /[\u0600-\u06ff]/u);
  assert.equal(calls[2].args.p_pin_patron, "1234");
});

test("Action onboarding : schéma transitoire et erreur catalogue arrêtent la chaîne proprement", async () => {
  const schema = await run(validInput("en"), newOwnerAuth(), async () => ({
    data: null,
    error: { code: "PGRST202", message: "function missing" },
  }));
  assert.equal(schema.result.erreur, "Your workspace needs an update before continuing. Please contact support.");
  assert.equal(schema.calls.length, 1);

  const catalogue = await run(validInput("ar"), newOwnerAuth(), async (name) => {
    if (name === "provisionner_compte_onboarding_dz") {
      return { data: { created: true, already_completed: false, client_id: CLIENT }, error: null };
    }
    return { data: null, error: { code: "P0001", message: "detail technique" } };
  });
  assert.equal(catalogue.result.erreur, "تعذّر تجهيز القائمة. أعد المحاولة بعد قليل.");
  assert.deepEqual(catalogue.calls.map((call) => call.name), [
    "provisionner_compte_onboarding_dz",
    "importer_catalogue_maitre_dz",
  ]);
});

test("Action onboarding : le mode gratuit passe uniquement par le client de service", async () => {
  const previous = process.env.NEXT_PUBLIC_PATISGEST_MODE_GRATUIT;
  process.env.NEXT_PUBLIC_PATISGEST_MODE_GRATUIT = "1";
  try {
    const { result, calls, adminCalls } = await run(validInput("fr"), newOwnerAuth(), async (name) => {
      if (name === "provisionner_compte_onboarding_dz") {
        return { data: { created: true, already_completed: false, client_id: CLIENT }, error: null };
      }
      return { data: { ok: true }, error: null };
    });
    assert.equal(result.ok, true);
    assert.equal("p_mode_gratuit" in calls[0].args, false);
    assert.deepEqual(adminCalls, [{
      name: "appliquer_mode_gratuit_onboarding_admin",
      args: { p_client_id: CLIENT },
    }]);
    assert.deepEqual(calls.map((call) => call.name), [
      "provisionner_compte_onboarding_dz",
      "importer_catalogue_maitre_dz",
      "configurer_securite_caisse",
      "terminer_onboarding_dz",
    ]);
  } finally {
    if (previous === undefined) delete process.env.NEXT_PUBLIC_PATISGEST_MODE_GRATUIT;
    else process.env.NEXT_PUBLIC_PATISGEST_MODE_GRATUIT = previous;
  }
});
