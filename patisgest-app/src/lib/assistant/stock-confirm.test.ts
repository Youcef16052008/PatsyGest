import { test } from "node:test";
import { strict as assert } from "node:assert";
import { parsePendingStock } from "./stock-confirm.ts";

const valid = { state: "submitted", idempotencyKey: "55555555-5555-4555-8555-555555555555", articleId: "33333333-3333-4333-8333-333333333333", articleName: "Farine", siteId: "22222222-2222-4222-8222-222222222222", siteName: "Labo", quantity: 50, unit: "kg", unitPriceDa: 88, inputPriceDa: 2200, inputUnit: "sac", assumption: "2 sacs × 25 kg" };
test("réception en attente : vérifie la clé et la précision avant restauration", () => {
  assert.deepEqual(parsePendingStock(JSON.stringify(valid)), valid);
  for (const patch of [{ idempotencyKey: "bad" }, { quantity: 0 }, { quantity: 0.00001 }, { unitPriceDa: 1.001 }, { inputPriceDa: -1 }, { state: "draft" }, { siteName: "" }]) assert.equal(parsePendingStock(JSON.stringify({ ...valid, ...patch })), null);
  assert.equal(parsePendingStock("{"), null);
});
