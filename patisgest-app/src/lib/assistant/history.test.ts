import { test } from "node:test";
import { strict as assert } from "node:assert";
import { assistantWhatsappDetails, MAX_HISTORY, parseHistory, safeAssistantWhatsappHref } from "./history.ts";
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

test("référence Cloud : validation scopée des confirmations, pas d’historique exécutable", async () => {
  const { parseCloudPending } = await import("./history.ts");
  const preview = { kind: "production_plan", idempotencyKey: "55555555-5555-4555-8555-555555555555", title: "Planifier", summary: "Aperçu", date: "2026-12-14", recipeVersionId: "33333333-3333-4333-8333-333333333333", qty: 20, warnings: [], shortages: [], details: [] };
  assert.deepEqual(parseCloudPending(JSON.stringify(preview)), preview);
  for (const changed of [{ date: "2026-02-30" }, { kind: "interdit" }, { recipeVersionId: "invalid" }, { qty: 10001 }, { warnings: null }]) assert.equal(parseCloudPending(JSON.stringify({ ...preview, ...changed })), null);
  assert.equal(parseCloudPending("{"), null);
  assert.equal(parseCloudPending(" ".repeat(15001)), null);
});


test("historique : liens WhatsApp et libellés contrôlés", () => {
  const href = "https://wa.me/213555000000?text=bonjour";
  const message = { id: "a", role: "assistant", text: "Règlement enregistré", href, hrefLabel: "Envoyer reçu WhatsApp" };
  assert.deepEqual(parseHistory(JSON.stringify([message])), [message]);
  assert.equal(safeAssistantWhatsappHref("https://api.whatsapp.com/send?phone=213555000000"), "https://api.whatsapp.com/send?phone=213555000000");
  assert.equal(safeAssistantWhatsappHref("https://wa.me.evil.test/213555000000"), undefined);
  assert.equal(safeAssistantWhatsappHref("https://user@wa.me/213555000000"), undefined);
  assert.equal(parseHistory(JSON.stringify([{ ...message, href: "https://evil.test", hrefLabel: "clic" }]))[0].hrefLabel, undefined);
  assert.equal(parseHistory(JSON.stringify([{ ...message, hrefLabel: "x".repeat(81) }]))[0].hrefLabel, undefined);
});


test("réponses riches : lien WhatsApp et libellé du lien ou de la ligne", () => {
  const href = "https://wa.me/213555000000?text=bonjour";
  assert.deepEqual(assistantWhatsappDetails({ links: [{ kind: "nav", href: "/caisse", label: "Caisse" }, { kind: "whatsapp", href, label: "Ouvrir WhatsApp" }], rows: [{ title: "x", whatsappHref: href, whatsappLabel: "Autre" }] }), { href, hrefLabel: "Ouvrir WhatsApp" });
  assert.deepEqual(assistantWhatsappDetails({ links: [], rows: [{ title: "x", whatsappHref: href, whatsappLabel: "Envoyer reçu WhatsApp" }] }), { href, hrefLabel: "Envoyer reçu WhatsApp" });
  assert.equal(assistantWhatsappDetails({ links: [{ kind: "nav", href, label: "Pas un lien WhatsApp" }], rows: [] }), null);
  assert.deepEqual(assistantWhatsappDetails({ links: [{ kind: "whatsapp", href, label: "x".repeat(81) }], rows: [] }), { href });
});
