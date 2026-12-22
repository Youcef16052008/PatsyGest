import test from "node:test";
import assert from "node:assert/strict";
import {
  isStaffRole,
  validateCreateStaffInput,
  validatePassword,
  validateStaffSiteSelection,
  type SiteMinimal,
} from "./equipe-comptes-validation.ts";

const SITES: SiteMinimal[] = [
  { id: "11111111-1111-4111-8111-000000000001", nom: "Boutique Centre-Ville", type: "boutique" },
  { id: "11111111-1111-4111-8111-000000000002", nom: "Boutique Canastel", type: "boutique" },
  { id: "11111111-1111-4111-8111-000000000003", nom: "Laboratoire Central", type: "laboratoire" },
];

test("validatePassword enforces 8 to 128 characters and rejects blank passwords", () => {
  assert.equal(validatePassword("short").ok, false);
  assert.equal(validatePassword("        ").ok, false);
  assert.equal(validatePassword("a".repeat(129)).ok, false);
  const ok = validatePassword("Patisserie2026!");
  assert.equal(ok.ok, true);
});

test("isStaffRole accepts only labo and vendeur and rejects proprietaire", () => {
  assert.equal(isStaffRole("labo"), true);
  assert.equal(isStaffRole("vendeur"), true);
  assert.equal(isStaffRole("proprietaire"), false);
  assert.equal(isStaffRole("admin"), false);
});

test("validateStaffSiteSelection prevents assigning laboratory sites to vendeur accounts", () => {
  const labOnly = validateStaffSiteSelection("vendeur", [SITES[2].id], SITES, true);
  assert.equal(labOnly.ok, false);

  const validVendeur = validateStaffSiteSelection("vendeur", [SITES[0].id, SITES[1].id], SITES, true);
  assert.equal(validVendeur.ok, true);
  if (validVendeur.ok) assert.equal(validVendeur.data.length, 2);

  const validLabo = validateStaffSiteSelection("labo", [SITES[2].id, SITES[0].id], SITES, true);
  assert.equal(validLabo.ok, true);
});

test("validateCreateStaffInput normalizes email, validates password + sites, and rejects cross-tenant site IDs", () => {
  const badSite = validateCreateStaffInput(
    {
      nom: "Karim Labo",
      email: "KARIM.LABO@patisserie.dz",
      motdepasse: "Patisserie2026!",
      role: "labo",
      telephone: "0550 11 22 33",
      siteIds: ["99999999-9999-4999-8999-999999999999"],
    },
    SITES,
    { requireUuidSites: true },
  );
  assert.equal(badSite.ok, false);

  const ok = validateCreateStaffInput(
    {
      nom: "  Karim Labo  ",
      email: "  KARIM.LABO@patisserie.dz ",
      motdepasse: "Patisserie2026!",
      role: "labo",
      telephone: "0550 11 22 33",
      siteIds: [SITES[2].id],
    },
    SITES,
    { requireUuidSites: true },
  );
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.data.email, "karim.labo@patisserie.dz");
    assert.equal(ok.data.nom, "Karim Labo");
    assert.deepEqual(ok.data.siteIds, [SITES[2].id]);
  }
});
