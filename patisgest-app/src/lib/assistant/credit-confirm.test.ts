import { test } from "node:test";
import { strict as assert } from "node:assert";
import { parsePendingCredit } from "./credit-confirm.ts";

const valid = { creditId: "44444444-4444-4444-8444-444444444444", idempotencyKey: "55555555-5555-4555-8555-555555555555", customer: "Karim", amountDa: 2000, balanceDa: 3000, state: "submitted" };
test("un règlement en attente ne peut être restauré que si toutes les données sont valides", () => {
  assert.deepEqual(parsePendingCredit(JSON.stringify(valid)), valid);
  for (const patch of [{ idempotencyKey: "bad" }, { amountDa: -1 }, { amountDa: 2000.001 }, { balanceDa: 1000 }, { state: "draft" }, { customer: "x".repeat(141) }]) assert.equal(parsePendingCredit(JSON.stringify({ ...valid, ...patch })), null);
  assert.equal(parsePendingCredit("{"), null);
});
