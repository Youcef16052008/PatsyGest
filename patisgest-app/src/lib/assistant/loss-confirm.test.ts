import { test } from "node:test";
import { strict as assert } from "node:assert";
import { parsePendingLoss } from "./loss-confirm.ts";
const record = { state: "submitted", idempotencyKey: "55555555-5555-4555-8555-555555555555", lotId: "44444444-4444-4444-8444-444444444444", lotNumber: "LOT-1", siteName: "Boutique", articleName: "Éclair", unit: "pcs", reason: "Invendus", quantity: 3, available: 5 };
test("perte en attente : restauration stricte et refus des saisies modifiées", () => {
 assert.deepEqual(parsePendingLoss(JSON.stringify(record)), record);
 for (const patch of [{ quantity: 0.00001 }, { quantity: 6 }, { lotId: "bad" }, { reason: "" }, { state: "preview" }, { idempotencyKey: "bad" }]) assert.equal(parsePendingLoss(JSON.stringify({ ...record, ...patch })), null);
 assert.equal(parsePendingLoss("{"), null);
});
