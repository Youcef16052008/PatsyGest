import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createDemoWorkspace } from "../demo-workspace.ts";
import { prepareDemoAction } from "./demo-actions.ts";

describe("aperçus démo en lecture seule", () => {
  it("prépare un aperçu sans toucher au stock et refuse les demandes ambiguës", () => {
    const state = createDemoWorkspace();
    const proposal = prepareDemoAction("Demain 20 éclairs", state, "2026-05-10");
    assert.equal(proposal?.kind, "production_plan");
    assert.equal(proposal?.qty, 20);
    assert.equal(proposal?.date, "2026-05-11");
    assert.equal(prepareDemoAction("Supprimer tous les stocks", state, "2026-05-10"), null);
    assert.equal(prepareDemoAction("Demain - 20 éclairs", state, "2026-05-10"), null);
    assert.equal(prepareDemoAction("Ajouter 2,5 sacs farine à 2200 DA", state, "2026-05-10"), null);
  });
  it("convertit les sacs et exige un prix explicite", () => {
    const state = createDemoWorkspace();
    const proposal = prepareDemoAction("Ajouter 2 sacs de farine à 2200 DA", state, "2026-05-10");
    assert.equal(proposal?.qty, 50);
    assert.equal(proposal?.unitPriceDa, 88);
    assert.equal(prepareDemoAction("Ajouter 2 sacs de farine", state, "2026-05-10"), null);
    const sites = state.sites ?? [];
    const laboratory = sites.find(site => site.type === "laboratoire");
    assert.ok(laboratory);
    assert.equal(prepareDemoAction("Ajouter 2 sacs de farine à 2200 DA", { ...state, sites: [...sites, { ...laboratory, id: "second-labo" }] }, "2026-05-10"), null);
  });
});

it("démo réception : colisage explicite, conversion métrique et bornes", () => {
  const state = createDemoWorkspace();
  assert.equal(prepareDemoAction("Ajouter 2 sacs 25 kg farine à 4400 DA", state, "2026-05-10")?.unitPriceDa, 88);
  const butter = prepareDemoAction("Ajouter 500 g beurre à 1200 DA", state, "2026-05-10");
  assert.equal(butter?.qty, 0.5); assert.equal(butter?.unitPriceDa, 2400);
  assert.equal(prepareDemoAction("Ajouter 10001 kg farine à 2 DA", state, "2026-05-10"), null);
  assert.equal(prepareDemoAction("Ajouter 2 kg farine à 500001 DA", state, "2026-05-10"), null);
});
