import test from "node:test";
import assert from "node:assert/strict";
import {
  computeCatalogPreview,
  resolveOnboardingModulesPolicy,
  toggleFamilyExclusion,
  toggleWizardMetier,
  validateOnboardingInput,
  WIZARD_COPY,
} from "../src/lib/onboarding-wizard-logic.ts";
import { findWilayaDz, formatWilayaLabel, WILAYAS_DZ } from "../src/lib/wilayas-dz.ts";

const validInput = () => ({
  nomBoutique: "Pâtisserie El Yasmine",
  wilaya: "31",
  telephone: "0550 12 34 56",
  adresse: "Rue Emir Abdelkader",
  regimeFiscal: "IFU",
  structureMode: "mono",
  metiers: ["PM"],
  excludedFamilies: [],
  stockDepart: true,
  pinPatron: "",
  instagramHandle: "@el.yasmine",
  facebookPage: "",
  nomProprietaire: "Aïcha",
  locale: "fr",
});

test("Les 58 wilayas sont uniques, complètes et traduisibles", () => {
  assert.equal(WILAYAS_DZ.length, 58);
  assert.equal(new Set(WILAYAS_DZ.map((wilaya) => wilaya.code)).size, 58);
  assert.deepEqual(WILAYAS_DZ.map((wilaya) => wilaya.code), Array.from({ length: 58 }, (_, index) => String(index + 1).padStart(2, "0")));
  assert.equal(findWilayaDz("Oran")?.code, "31");
  assert.equal(findWilayaDz("وهران")?.code, "31");
  assert.equal(findWilayaDz("31 — Oran")?.code, "31");
  assert.equal(findWilayaDz("99"), null);
  assert.equal(formatWilayaLabel(findWilayaDz("31"), "ar"), "31 — وهران");
});

test("PT implique PM et une sélection vide ne peut pas être validée", () => {
  assert.deepEqual(toggleWizardMetier(["PM"], "PT"), ["PM", "PT"]);
  assert.deepEqual(toggleWizardMetier(["V"], "PT"), ["PM", "PT", "V"]);
  assert.deepEqual(toggleWizardMetier(["PM", "PT"], "PM"), ["PM", "PT"]);
  assert.deepEqual(toggleWizardMetier(["PM", "PT", "V"], "V"), ["PM", "PT"]);

  const direct = validateOnboardingInput({ ...validInput(), metiers: ["PT"] });
  assert.equal(direct.ok, true);
  assert.deepEqual(direct.data.metiers, ["PM", "PT"]);
  const empty = validateOnboardingInput({ ...validInput(), metiers: [] });
  assert.equal(empty.ok, false);
  assert.equal(empty.step, 2);
});

test("Validation serveur : wilaya, téléphone, PIN et nettoyages", () => {
  const valid = validateOnboardingInput(validInput());
  assert.equal(valid.ok, true);
  assert.equal(valid.data.wilayaCode, "31");
  assert.equal(valid.data.wilaya, "31 — Oran");
  assert.equal(valid.data.instagramHandle, "el.yasmine");
  assert.equal(valid.data.pinPatron, null);

  assert.equal(validateOnboardingInput({ ...validInput(), wilaya: "99" }).step, 1);
  assert.equal(validateOnboardingInput({ ...validInput(), telephone: "123" }).step, 1);
  assert.equal(validateOnboardingInput({ ...validInput(), pinPatron: "12ab" }).step, 4);
  assert.equal(validateOnboardingInput({ ...validInput(), pinPatron: "1234" }).ok, true);
  const arabicError = validateOnboardingInput({ ...validInput(), nomBoutique: "x" }, "ar");
  assert.equal(arabicError.ok, false);
  assert.match(arabicError.error, /[\u0600-\u06ff]/u);
});

test("Aperçu catalogue : valeurs mesurées sur le JSON et filtrage sans sélection vide", () => {
  const pm = computeCatalogPreview(["PM"]);
  assert.deepEqual(
    [pm.materialsCount, pm.baseRecipesCount, pm.productsCount, pm.recipesTotalCount, pm.totalUniqueCount],
    [66, 10, 25, 35, 101],
  );
  const pmv = computeCatalogPreview(["PM", "V"]);
  assert.deepEqual(
    [pmv.materialsCount, pmv.baseRecipesCount, pmv.productsCount, pmv.recipesTotalCount],
    [81, 13, 45, 58],
  );
  assert.deepEqual(pmv.availableFamilies.map((family) => family.id), [
    "patisserie_individuelle",
    "patisserie_au_kg",
    "gateaux_entiers",
    "viennoiserie_sucree",
    "sales_comptoir",
  ]);
  const all = computeCatalogPreview(["PM", "PT", "V", "B", "C"]);
  assert.deepEqual(
    [all.materialsCount, all.baseRecipesCount, all.productsCount, all.recipesTotalCount, all.totalUniqueCount],
    [93, 19, 110, 129, 222],
  );

  let excluded = [];
  excluded = toggleFamilyExclusion(["PM"], excluded, "patisserie_individuelle");
  const filtered = computeCatalogPreview(["PM"], excluded);
  assert.ok(filtered.recipesTotalCount < pm.recipesTotalCount);
  assert.equal(filtered.activeFamilyIds.includes("patisserie_individuelle"), false);
  excluded = toggleFamilyExclusion(["PM"], excluded, "patisserie_au_kg");
  excluded = toggleFamilyExclusion(["PM"], excluded, "gateaux_entiers");
  assert.deepEqual(computeCatalogPreview(["PM"], excluded).activeFamilyIds, ["gateaux_entiers"]);
});

test("Politique mono/multi : les transferts sont opt-out et réactivés en multi", () => {
  assert.deepEqual(resolveOnboardingModulesPolicy("mono"), { disabledModules: ["transferts"], enabledModules: [] });
  assert.deepEqual(resolveOnboardingModulesPolicy("multi"), { disabledModules: [], enabledModules: ["transferts"] });
});

function copyStrings(value) {
  if (typeof value === "string") return [value];
  if (typeof value === "function") return copyStrings(value(...Array.from({ length: value.length }, () => 2)));
  if (value && typeof value === "object") return Object.values(value).flatMap(copyStrings);
  return [];
}

test("Copies FR/AR/EN : arabe réel, devises DZ et aucun jargon technique interdit", () => {
  const fr = copyStrings(WIZARD_COPY.fr).join(" ");
  const ar = copyStrings(WIZARD_COPY.ar).join(" ");
  const en = copyStrings(WIZARD_COPY.en).join(" ");
  assert.match(ar, /[\u0600-\u06ff]/u);
  assert.match(fr, /\bDA\b/u);
  assert.match(en, /\bDA\b/u);
  assert.match(ar, /دج/u);
  assert.match(WIZARD_COPY.ar.step4.submitCta, /افتتاح/u);
  assert.match(WIZARD_COPY.en.step4.submitCta, /Open my shop/u);
  const forbidden = /\b(?:RPC|SQL|Supabase|OAuth|PostgREST|JWT|JSON|API|UUID|webhook)\b/iu;
  for (const text of [fr, ar, en]) assert.doesNotMatch(text, forbidden);
});
