import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { classifyReadIntent, normalizeText } from "./nlu-deterministic.ts";

describe("assistant deterministic read-only foundation", () => {
  it("normalise ligatures, accents, diacritiques et chiffres arabes", () => {
    assert.equal(normalizeText("Œufs Éclair ١٥٠٠ دج"), "oeufs eclair 1500 دج");
    assert.equal(normalizeText("إِكْلِيرْ زُبْدَةٌ"), "اكلير زبده");
  });
  it("reconnaît les demandes de lecture explicites", () => {
    assert.equal(classifyReadIntent("Liste de courses grossiste"), "commande_fournisseur");
    assert.equal(classifyReadIntent("Qui nous doit de l'argent ?"), "credits_impayes");
    assert.equal(classifyReadIntent("مراقبة فوارق الصندوق"), "controle_ecarts");
  });
  it("refuse les actions et ne devine pas une intention ambiguë", () => {
    assert.equal(classifyReadIntent("Supprimer tous les stocks"), "action_interdite");
    assert.equal(classifyReadIntent("ventes et alertes"), "inconnu");
    assert.equal(classifyReadIntent("Demain 20 éclairs"), "inconnu");
  });
});

describe("conversions and money", () => {
  it("convertit les colisages courants et les unités métriques", async () => {
    const { convertQuantity } = await import("./nlu-deterministic.ts");
    assert.equal(convertQuantity(2, "sac", "Farine pâtissière", "kg")?.quantity, 50);
    assert.equal(convertQuantity(3, "plateau", "Œufs frais", "pcs")?.quantity, 90);
    assert.equal(convertQuantity(500, "g", "Beurre", "kg")?.quantity, 0.5);
    assert.equal(convertQuantity(250, "ml", "Lait", "L")?.quantity, 0.25);
    assert.equal(convertQuantity(1, "carton", "Article inconnu", "kg"), null);
    assert.equal(convertQuantity(1, "sac", "Farine", "L"), null);
  });
  it("extrait les montants sans perdre les décimales ou les chiffres arabes", async () => {
    const { extractAmountDa } = await import("./nlu-deterministic.ts");
    assert.equal(extractAmountDa("١٥٠٠ دج"), 1500);
    assert.equal(extractAmountDa("2 200,50 DA"), 2200.5);
    assert.equal(extractAmountDa("20 croissants"), null);
  });
});
