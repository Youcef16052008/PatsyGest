import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createDemoWorkspace, DEMO_STORAGE_KEY } from "../demo-workspace.ts";
import { jourLocal } from "../workspace-data.ts";
import { confirmDemoAction, prepareDemoAction } from "./demo-actions.ts";

describe("aperçus et confirmations démo", () => {
  it("planifie sans toucher au stock et refuse les demandes ambiguës", () => {
    const state = createDemoWorkspace();
    const proposal = prepareDemoAction("Demain 20 éclairs", state, "2026-05-10");
    assert.equal(proposal?.kind, "production_plan");
    assert.equal(proposal?.qty, 20);
    assert.equal(proposal?.date, "2026-05-11");
    assert.equal(prepareDemoAction("Supprimer tous les stocks", state, "2026-05-10"), null);
    assert.equal(prepareDemoAction("Ajouter 2,5 sacs farine à 2200 DA", state, "2026-05-10"), null);
  });
  it("convertit les sacs et exige un prix explicite", () => {
    const state = createDemoWorkspace();
    const proposal = prepareDemoAction("Ajouter 2 sacs de farine à 2200 DA", state, "2026-05-10");
    assert.equal(proposal?.qty, 50);
    assert.equal(proposal?.unitPriceDa, 88);
    assert.equal(prepareDemoAction("Ajouter 2 sacs de farine", state, "2026-05-10"), null);
  });
  it("sauvegarde la réception une seule fois même après rejeu", async () => {
    let state = createDemoWorkspace();
    let serialized = JSON.stringify(state);
    const oldNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    const oldStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    Object.defineProperty(globalThis, "navigator", { configurable: true, value: { locks: { request: async (_: string, cb: () => Promise<string>) => cb() } } });
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: (key: string) => key === DEMO_STORAGE_KEY ? serialized : null } });
    try {
      const preview = prepareDemoAction("Ajouter 2 sacs de farine à 2200 DA", state, jourLocal());
      assert.ok(preview);
      const save = (next: typeof state) => { state = next; serialized = JSON.stringify(next); return true; };
      const before = state.lots.length;
      await confirmDemoAction(preview, save);
      assert.equal(state.lots.length, before + 1);
      assert.match(await confirmDemoAction(preview, save), /déjà/);
      assert.equal(state.lots.length, before + 1);
    } finally {
      if (oldNavigator) Object.defineProperty(globalThis, "navigator", oldNavigator); else Reflect.deleteProperty(globalThis, "navigator");
      if (oldStorage) Object.defineProperty(globalThis, "localStorage", oldStorage); else Reflect.deleteProperty(globalThis, "localStorage");
    }
  });
});
