import test from "node:test";
import assert from "node:assert/strict";
import { readLocale, translateUI, UI_DICT, NAV_LABELS_EN } from "../src/lib/i18n.ts";
import {
  ROLE_QUICK_STEPS,
  computeDemoOnboardingCounts,
  countSentences,
  getTourStepsForRoute,
} from "../src/lib/guided-tour.ts";
import { progressionOnboarding } from "../src/lib/onboarding.ts";

test("readLocale supports fr, ar, en and falls back to fr", () => {
  assert.equal(readLocale("fr"), "fr");
  assert.equal(readLocale("ar"), "ar");
  assert.equal(readLocale("en"), "en");
  assert.equal(readLocale(undefined), "fr");
  assert.equal(readLocale("es"), "fr");
  assert.equal(UI_DICT.en.dir, "ltr");
  assert.equal(UI_DICT.ar.dir, "rtl");
  assert.equal(NAV_LABELS_EN["/parametres"], "Settings");
});

test("clean Arabic overrides and dynamic rules translate without Argos faults or L' corruption", () => {
  assert.equal(translateUI("Paramètres", "ar"), "الإعدادات");
  assert.equal(translateUI("Langue de l’interface", "ar"), "لغة الواجهة");
  assert.equal(translateUI("Fournisseur", "ar"), "المورد");
  assert.equal(translateUI("Maison Amande · Propriétaire", "ar"), "Maison Amande · المالك");
  assert.equal(
    translateUI("CONTRÔLE PROPRIÉTAIRE · Maison Amande", "ar"),
    "تحكم المالك · Maison Amande",
  );
  assert.equal(
    translateUI("Alertes coupure Internet (> 1 heure) · Propriétaire", "ar"),
    "تنبيهات انقطاع الإنترنت (> ساعة) · المالك",
  );
  assert.equal(
    translateUI("Alertes coupure Internet (> 1 heure) · Laboratoire", "ar"),
    "تنبيهات انقطاع الإنترنت (> ساعة) · المخبر",
  );
  assert.equal(
    translateUI("Alertes coupure Internet (> 1 heure) · Vendeur", "ar"),
    "تنبيهات انقطاع الإنترنت (> ساعة) · البائع",
  );
  // Straight apostrophe normalized & never corrupted to "ل'essentiel"
  const essentiel = translateUI("L'essentiel pour aujourd'hui et demain.", "ar");
  assert.equal(essentiel, "الأساسيات لليوم والغد.");
  assert.ok(!essentiel.includes("ل'"));
});

test("English localization translates static labels and dynamic role headings", () => {
  assert.equal(translateUI("Paramètres", "en"), "Settings");
  assert.equal(translateUI("Langue de l’interface", "en"), "Interface language");
  assert.equal(translateUI("Maison Amande · Propriétaire", "en"), "Maison Amande · Owner");
  assert.equal(
    translateUI("CONTRÔLE PROPRIÉTAIRE · Maison Amande", "en"),
    "OWNER CONTROL · Maison Amande",
  );
  assert.equal(
    translateUI("Alertes coupure Internet (> 1 heure) · Propriétaire", "en"),
    "Internet outage alerts (> 1 hour) · Owner",
  );
  assert.equal(
    translateUI("Alertes coupure Internet (> 1 heure) · Laboratoire", "en"),
    "Internet outage alerts (> 1 hour) · Bakery Lab",
  );
  assert.equal(
    translateUI("Alertes coupure Internet (> 1 heure) · Vendeur", "en"),
    "Internet outage alerts (> 1 hour) · Cashier",
  );
});

test("every guided tour step description and role quick-step subtitle is strictly under 2 sentences in FR, AR, and EN", () => {
  const routes = ["/tableau-de-bord", "/stocks", "/caisse", "/parametres"];
  const roles = ["proprietaire", "labo", "vendeur"];

  for (const route of routes) {
    for (const role of roles) {
      const steps = getTourStepsForRoute(route, role);
      assert.ok(steps.length > 0, `expected tour steps for ${route} (${role})`);
      for (const step of steps) {
        for (const lang of ["fr", "ar", "en"]) {
          const text = step.description[lang];
          const sentences = countSentences(text);
          assert.ok(
            sentences >= 1 && sentences < 2,
            `Tour step ${step.id} (${lang}) has ${sentences} sentences: "${text}"`,
          );
        }
      }
    }
  }

  for (const role of ["labo", "vendeur"]) {
    for (const step of ROLE_QUICK_STEPS[role]) {
      for (const lang of ["fr", "ar", "en"]) {
        const text = step.subtitle[lang];
        const sentences = countSentences(text);
        assert.ok(
          sentences >= 1 && sentences < 2,
          `Role step ${step.id} (${lang}) has ${sentences} sentences: "${text}"`,
        );
      }
    }
  }
});

test("computeDemoOnboardingCounts progresses cleanly from 0/6 to 6/6", () => {
  const empty = progressionOnboarding(computeDemoOnboardingCounts([]));
  assert.equal(empty.faites, 0);
  assert.equal(empty.total, 6);
  assert.equal(empty.prochaine?.cle, "matieres");

  const one = progressionOnboarding(computeDemoOnboardingCounts(["matieres"]));
  assert.equal(one.faites, 1);
  assert.equal(one.prochaine?.cle, "produits");

  const all = progressionOnboarding(
    computeDemoOnboardingCounts([
      "matieres",
      "produits",
      "fournisseurs",
      "recettes",
      "premier-of",
      "premiere-vente",
    ]),
  );
  assert.equal(all.faites, 6);
  assert.equal(all.prochaine, null);
});
