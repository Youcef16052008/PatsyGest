import { test } from "node:test";
import { strict as assert } from "node:assert";
import { prepareCreditPreview } from "./credit-preview.ts";

const key = "55555555-5555-4555-8555-555555555555";
const customers = [{ id: "44444444-4444-4444-8444-444444444444", name: "Karim", balanceDa: 3000 }];
test("aperçu crédit : montant unique, client unique, clé et solde vérifiés", () => {
  const preview = prepareCreditPreview("Karim a payé 2 000 DA", customers, key);
  assert.equal(preview?.amountDa, 2000);
  assert.equal(preview?.balanceDa, 3000);
  assert.equal(prepareCreditPreview("Karim a payé 4000 DA", customers, key), null);
  assert.equal(prepareCreditPreview("Karim a payé - 2000 DA", customers, key), null);
  assert.equal(prepareCreditPreview("Karim a payé 2000 DA et 500 DA", customers, key), null);
  assert.equal(prepareCreditPreview("Karim a payé 2000 DA", [...customers, { ...customers[0], id: "44444444-4444-4444-8444-444444444445" }], key), null);
  assert.equal(prepareCreditPreview("Karim a payé 2000 DA", customers, "invalid"), null);
  assert.equal(prepareCreditPreview("ne pas encaisser Karim 2000 DA", customers, key), null);
  assert.equal(prepareCreditPreview("Karim a payé ٢٠٠٠ دج", customers, key)?.amountDa, 2000);
});
