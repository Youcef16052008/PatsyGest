/**
 * Guide de reproduction PâtisGest — Étape 10 : vérification des 6 suites d'amélioration.
 * Couvre : CRUD universel du store (Étape 2), disponibilité & fournées du stock Labo
 * (Étape 5), comparateur rond/carré + tarifs DZ (Étape 6), fêtes algériennes (Étape 7),
 * Alarmes four Web Audio (Étape 9) et parseur texte naturel des livraisons (Étape 3).
 *
 * Exécution :
 *   npx tsx --test src/lib/__tests__/upgrades.test.ts
 *   node --experimental-strip-types --import ../../tests/mocks/register-hooks.mjs --test src/lib/__tests__/upgrades.test.ts
 */
import test from "node:test";
import assert from "node:assert/strict";
import {
  seed,
  upgradeState,
  updateArticle,
  deleteArticle,
  updateLot,
  deleteLot,
  addSupplier,
  updateSupplier,
  deleteSupplier,
  deletePurchase,
  deleteProduction,
  updateCake,
  deleteCake,
  updatePlanningTask,
  updateTemperature,
  deleteTemperature,
  updateCleaning,
  deleteCleaning,
  deleteIncident,
  addAvoir,
  updateAvoir,
  deleteAvoir,
  addExpenseBill,
  updateExpenseBill,
  deleteExpenseBill,
  getAvailableStock,
  checkRecipeStockAvailability,
  produceFromFreeRecipe,
  recordDailyProduction,
  type State,
} from "../patisgest-store.ts";
import {
  compareRoundVsSquare,
  defaultComplexityPctForShape,
  ALGERIAN_CAKE_TARIFFS_DZ,
  ESTIMATOR_PRESETS,
} from "../portion-estimator.ts";
import { FETE_SPECIALTIES, FETE_OCCASIONS, computeFeteFinancials, formatMarketListText, type FeteStockSnapshot } from "../fetes-dz.ts";
import { OVEN_ALARM_PROFILES } from "../oven-alarms.ts";
import { parseNaturalDeliveryText } from "../document-photo-normalizer.ts";
import type { CatalogMatchOption } from "../invoice-photo-parser.ts";

function freshState(): State {
  return structuredClone(seed);
}

/* ── Étape 2 : CRUD universel ─────────────────────────────────────────────── */

test("É2 CRUD articles & lots : ajout, modification, suppression", () => {
  let s = freshState();
  s = updateArticle(s, "farine", { nom: "Farine T45 bio", seuil: 12 });
  const renamed = s.articles.find((a) => a.id === "farine");
  assert.equal(renamed?.nom, "Farine T45 bio");
  assert.equal(renamed?.seuil, 12);
  assert.throws(() => updateArticle(s, "inconnu", { nom: "X" }));
  assert.throws(() => updateArticle(s, "farine", { code: "MAT-002" }));

  const beforeLots = s.lots.filter((l) => l.articleId === "farine").length;
  assert.ok(beforeLots >= 1);
  s = updateLot(s, "l1", { qte: 30, dlc: "2027-03-01" });
  assert.equal(s.lots.find((l) => l.id === "l1")?.qte, 30);
  s = deleteLot(s, "l2");
  assert.ok(!s.lots.some((l) => l.id === "l2"));
  assert.throws(() => deleteLot(s, "l2"));

  const empty: State = { ...s, articles: [], lots: [], sales: [] };
  assert.throws(() => deleteArticle(empty, "rien"));
});

test("É2 CRUD fournisseurs : cascade vers les bons de commande", () => {
  let s = freshState();
  s = addSupplier(s, "Sonelgaz");
  assert.ok(s.suppliers.includes("Sonelgaz"));
  assert.throws(() => addSupplier(s, "Sonelgaz"));
  s = updateSupplier(s, "Sonelgaz", "Sonelgaz — Agence Oran");
  assert.ok(s.suppliers.includes("Sonelgaz — Agence Oran"));

  s = { ...s, purchases: [{ id: "bc1", numero: "BC-1", fournisseur: "Sonelgaz — Agence Oran", articleId: "farine", qty: 10, received: 0, pu: 90, date: "2026-11-01", status: "commande" }] };
  s = deleteSupplier(s, "Sonelgaz — Agence Oran");
  assert.ok(!s.suppliers.includes("Sonelgaz — Agence Oran"));
  assert.ok(!s.purchases.some((o) => o.fournisseur === "Sonelgaz — Agence Oran"));
});

test("É2 CRUD commandes, gâteaux, planning & HACCP", () => {
  let s = freshState();
  s = { ...s, purchases: [{ id: "bc1", numero: "BC-1", fournisseur: "Moulins d’Oran", articleId: "farine", qty: 10, received: 0, pu: 90, date: "2026-11-01", status: "commande" } as State["purchases"][number]] };
  s = deletePurchase(s, "bc1");
  assert.equal(s.purchases.length, 0);

  s = {
    ...s,
    cakes: [{ id: "c1", numero: "GC-1", client: "Karim", telephone: "0550000000", eventDate: "2026-12-20", portions: 30, priceCents: 1200000, options: [], notes: "", status: "devis" as const, payments: [], tasks: [], history: [] }],
  };
  s = updateCake(s, "c1", { portions: 40, client: "Karim B." });
  assert.equal(s.cakes[0].portions, 40);
  assert.equal(s.cakes[0].client, "Karim B.");
  s = deleteCake(s, "c1");
  assert.equal(s.cakes.length, 0);

  s = { ...s, planningTasks: [{ id: "t1", date: "2026-11-10", name: "Pétrin", orderId: "", duration: 60, responsible: "Labo", done: false }] };
  s = updatePlanningTask(s, "t1", { duration: 90 });
  assert.equal(s.planningTasks[0].duration, 90);

  s = { ...s, temperatures: [{ id: "temp1", date: "2026-11-10", equipment: "Chambre froide", max: 4, temperature: 3.2, agent: "A" }] };
  s = updateTemperature(s, "temp1", { temperature: 3.5 });
  assert.equal(s.temperatures[0].temperature, 3.5);
  s = deleteTemperature(s, "temp1");
  assert.equal(s.temperatures.length, 0);

  s = { ...s, cleanings: [{ id: "cl1", date: "2026-11-10", zone: "Planche", done: true, agent: "B" }] };
  s = updateCleaning(s, "cl1", { done: false });
  assert.equal(s.cleanings[0].done, false);
  s = deleteCleaning(s, "cl1");
  assert.equal(s.cleanings.length, 0);

  s = {
    ...s,
    incidents: [{ id: "i1", date: "2026-11-10", type: "Hygiène", description: "x", lotId: "", lotNumero: "", action: "", status: "ouverte" as const, history: [] }],
  };
  s = deleteIncident(s, "i1");
  assert.equal(s.incidents.length, 0);

  s = {
    ...s,
    productions: [{ id: "of1", numero: "OF-1", date: "2026-11-10", planned: 20, completed: 0, status: "planifie" as const, snapshot: { productId: "eclair", name: "Éclair", version: 1, baseYield: 20, ingredients: [], overhead: 0 }, consumption: [], shortages: [], producedLotIds: [] }],
  };
  s = deleteProduction(s, "of1");
  assert.equal(s.productions.length, 0);
});

test("É2 avoirs & factures de charges : aller-retour complet + upgradeState", () => {
  let s = freshState();
  // Vente d'origine pour l'avoir.
  s = {
    ...s,
    sales: [{ id: "sale1", numero: "TK-1", site: "Boutique", articleId: "eclair", qty: 10, totalHT: 2101, totalTTC: 2500, missing: 0, lots: [], date: "2026-11-10" }],
  };
  s = addAvoir(s, { saleId: "sale1", articleId: "eclair", qty: 2, motif: "Goût non conforme", action: "remise_stock", recordedBy: "Vendeur" });
  assert.equal(s.avoirs?.length, 1);
  assert.equal(s.avoirs?.[0].montantDa, 500);
  const lotRetour = s.lots.find((l) => l.articleId === "eclair" && l.numero.startsWith("AV-"));
  assert.ok(lotRetour);
  assert.equal(lotRetour?.qte, 2);

  s = updateAvoir(s, s.avoirs![0].id, { montantDa: 480 });
  assert.equal(s.avoirs?.[0].montantDa, 480);
  s = deleteAvoir(s, s.avoirs![0].id);
  assert.equal(s.avoirs?.length, 0);

  s = addExpenseBill(s, { category: "electricite", provider: "Sonelgaz", label: "Facture novembre", amountDa: 24800, period: "2026-11-01", source: "photo" });
  assert.equal(s.expenses?.length, 1);
  assert.equal(s.expenses?.[0].amountDa, 24800);
  s = updateExpenseBill(s, s.expenses![0].id, { amountDa: 25000 });
  assert.equal(s.expenses?.[0].amountDa, 25000);
  s = deleteExpenseBill(s, s.expenses![0].id);
  assert.equal(s.expenses?.length, 0);

  // Ancien état JSON sans avoirs/expenses : upgradeState complète sans perte.
  const legacy = JSON.parse(JSON.stringify(freshState())) as Record<string, unknown>;
  delete legacy["avoirs"];
  delete legacy["expenses"];
  const upgraded = upgradeState(legacy as unknown as State);
  assert.deepEqual(upgraded.avoirs, []);
  assert.deepEqual(upgraded.expenses, []);
});

/* ── Étape 5 : recettes synchronisées avec le stock réel ──────────────────── */

test("É5 checkRecipeStockAvailability & produceFromFreeRecipe déduisent le stock Labo", () => {
  const s = freshState();
  // Farine Labo : 25 kg (FAR-01) + 15 kg (FAR-02) = 40 kg disponibles.
  const available = getAvailableStock(s, "farine");
  assert.equal(available, 40);

  const ingredients = [{ articleId: "farine", qty: 2, unite: "kg" }];
  const availability = checkRecipeStockAvailability(s, ingredients, 1);
  assert.equal(availability.canProduce, true);
  assert.ok(availability.maxBatches >= 1);

  const result = produceFromFreeRecipe(s, { nom: "Pâte à choux test", ingredients, linkedArticleId: "eclair" }, 1, { asOf: "2026-11-15" });
  assert.equal(result.shortages.length, 0);
  const after = getAvailableStock(result.state, "farine");
  assert.equal(Math.round((available - after) * 100) / 100, 2);

  // Rupture : 50 kg demandés, 40 disponibles → shortage explicite.
  const shortage = checkRecipeStockAvailability(s, [{ articleId: "farine", qty: 50, unite: "kg" }], 1);
  assert.equal(shortage.canProduce, false);
  assert.equal(shortage.shortages[0].articleId, "farine");
});

test("É5 recordDailyProduction déduit les ingrédients de la recette liée du stock Labo", () => {
  const s = freshState();
  const eclairBefore = getAvailableStock(s, "farine", "2026-11-15");
  const next = recordDailyProduction(s, { articleId: "eclair", qty: 10, date: "2026-11-15", recordedBy: "Labo" });
  const eclairAfter = getAvailableStock(next, "farine", "2026-11-15");
  assert.ok(eclairAfter < eclairBefore, "la farine Labo doit baisser après une fournée d'éclairs");
  // Le seed contient déjà un lot Éclair en Boutique (20 pcs) : on cible le lot de production.
  const lotProduit = next.lots.find((l) => l.articleId === "eclair" && l.site === "Boutique" && l.numero.startsWith("PROD-"));
  assert.ok(lotProduit);
  assert.equal(lotProduit?.qte, 10);
});

/* ── Étape 6 : taille du moule — comparateur & tarifs DZ ─────────────────── */

test("É6 comparateur rond vs carré : volume, coût et prix conseillés", () => {
  const comparison = compareRoundVsSquare({ dimensionCm: 20, hauteurCm: 8, portions: 12 });
  assert.ok(comparison.volumeDiffPct > 26 && comparison.volumeDiffPct < 29, `volumeDiffPct hors plage : ${comparison.volumeDiffPct}`);
  assert.ok(comparison.square.totalCostDa > comparison.round.totalCostDa);
  assert.ok(comparison.priceDiffDa > 0);
  assert.equal(defaultComplexityPctForShape("rond"), 0);
  assert.equal(defaultComplexityPctForShape("carré"), 15);
  assert.equal(defaultComplexityPctForShape("pièce_montée"), 25);
  assert.ok(ALGERIAN_CAKE_TARIFFS_DZ.length >= 6);
  assert.ok(ESTIMATOR_PRESETS.length >= 5);
});

/* ── Étape 7 : fêtes & Ramadan ───────────────────────────────────────────── */

test("É7 12 spécialités algériennes + simulateur financier + liste de marché", () => {
  assert.ok(FETE_SPECIALTIES.length >= 12);
  assert.ok(FETE_OCCASIONS.length >= 5);

  const snapshot: FeteStockSnapshot = {
    "Farine pâtissière": { enStock: 10, unite: "kg" },
    "Amandes mondées": { enStock: 1, unite: "kg" },
  };
  const plan = [
    { specialiteId: FETE_SPECIALTIES[0].id, quantite: 2 },
    { specialiteId: FETE_SPECIALTIES[1].id, quantite: 3 },
  ];
  const result = computeFeteFinancials(plan, snapshot);
  const farine = result.ingredients.find((i) => i.nom === "Farine pâtissière");
  const amandes = result.ingredients.find((i) => i.nom === "Amandes mondées");
  assert.equal(farine?.aAcheter, 0);
  assert.equal(amandes?.enStock, 1);
  assert.equal(amandes?.aAcheter, 2);

  const text = formatMarketListText(result);
  assert.ok(text.includes("Baklawa Amandes"));
  assert.ok(text.includes("Bénéfice net estimé"));
});

/* ── Étape 9 : alarmes four ──────────────────────────────────────────────── */

test("É9 12 profils d'alarmes four : 6 fortes audibles, 6 douces", () => {
  assert.equal(OVEN_ALARM_PROFILES.length, 12);
  const fortes = OVEN_ALARM_PROFILES.filter((p) => p.intensite === "forte");
  const calmes = OVEN_ALARM_PROFILES.filter((p) => p.intensite === "calme");
  assert.equal(fortes.length, 6);
  assert.equal(calmes.length, 6);
  for (const profile of fortes) {
    assert.ok(profile.baseVolume >= 0.85, `${profile.id} : volume de base trop faible`);
    assert.ok(profile.steps.length >= 2, `${profile.id} : au moins 2 étapes`);
    assert.ok(
      profile.steps.some((s) => (s.freq ?? 0) >= 1800 || (s.harmonicFreq ?? 0) >= 2400),
      `${profile.id} : aucune composante >= 1800 Hz`,
    );
  }
});

/* ── Étape 3 : parseur de livraison en langage naturel ───────────────────── */

test("É3 parseNaturalDeliveryText détecte quantités, unités et articles absents", () => {
  const catalog: CatalogMatchOption[] = [
    { id: "art-farine", nom: "Farine pâtissière", unite: "kg" },
    { id: "art-beurre", nom: "Beurre", unite: "kg" },
  ];
  const items = parseNaturalDeliveryText(
    "20kg de farine, 50kg de miel, 30 kg de beurre, 100L de creme liquide",
    catalog,
  );
  assert.equal(items.length, 4);
  assert.equal(items[0].quantity, 20);
  assert.equal(items[0].unit, "kg");
  assert.equal(items[0].matchedArticleId, "art-farine");
  assert.equal(items[0].shouldCreateArticle, false);
  assert.equal(items[1].quantity, 50);
  assert.equal(items[1].unit, "kg");
  assert.equal(items[1].shouldCreateArticle, true);
  assert.equal(items[2].quantity, 30);
  assert.equal(items[2].matchedArticleId, "art-beurre");
  assert.equal(items[3].quantity, 100);
  assert.equal(items[3].unit, "L");
  assert.equal(items[3].shouldCreateArticle, true);
});