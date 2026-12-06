import { test } from "node:test";
import { strict as assert } from "node:assert";
import { MAX_HISTORY, parseHistory } from "./history.ts";
import { uniqueCatalogMatch } from "./catalog-match.ts";

test("l'historique est borné et refuse les données et liens invalides", () => {
  assert.deepEqual(parseHistory("{"), []);
  const messages = Array.from({ length: 35 }, (_, i) => ({ id: String(i), role: "assistant", text: "ok", href: i === 34 ? "https://evil.example/" : "https://wa.me/123?text=bonjour" }));
  const result = parseHistory(JSON.stringify(messages));
  assert.equal(result.length, MAX_HISTORY);
  assert.equal(result[0].id, "5");
  assert.equal(result.at(-1)?.href, undefined);
  assert.equal(result[0].href, "https://wa.me/123?text=bonjour");
  assert.deepEqual(parseHistory(JSON.stringify([{ id: "a", role: "system", text: "x" }])), []);
});

test("les alias sont symétriques mais ne résolvent jamais une ambiguïté", () => {
  const beurre = { name: "زبدة" };
  assert.equal(uniqueCatalogMatch("stock beurre", [beurre]), beurre);
  assert.equal(uniqueCatalogMatch("stock zebda", [{ name: "Beurre doux" }, { name: "Beurre salé" }]), null);
});
