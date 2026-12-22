import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildCockpitSummary, type CockpitSnapshot } from "./engine.ts";

describe("cockpit de lecture", () => {
  const snapshot: CockpitSnapshot = {
    today: "2026-05-10", sites: [],
    articles: [{ id: "flour", nom: "Farine", code: "F", niveau: "matiere", unite: "kg", seuil: 10 }, { id: "cake", nom: "Éclair", code: "E", niveau: "produit", unite: "pcs", seuil: 0 }],
    lots: [{ id: "l1", articleId: "flour", siteId: "labo", numero: "1", qte: 5, dlc: "2026-05-11", bloque: false, congele: false, recu: "2026-05-01" }],
    sales: [{ siteId: "a", date: "2026-05-10", totalTTC: 200, lignes: [] }, { siteId: "a", date: "2026-05-03", totalTTC: 400, lignes: [{ articleId: "cake", qty: 8 }] }],
    closings: [
      { id: "a", siteId: "a", date: "2026-05-09", revision: 1, lignes: [], caisseBilan: { fondInitial: 1000, sortiesEspeces: 0, especesComptees: 1000 } },
      { id: "b", siteId: "b", date: "2026-05-09", revision: 1, lignes: [], caisseBilan: { fondInitial: 1000, sortiesEspeces: 0, especesComptees: 550 } },
    ], credits: [],
  };
  it("additionne les écarts de toutes les boutiques de la dernière clôture", () => {
    const result = buildCockpitSummary(snapshot);
    assert.equal(result.cashVarianceDa, -450);
    assert.equal(result.todayRevenueDa, 200);
    assert.equal(result.suggestedProduction[0].quantity, 8);
    assert.ok(result.alerts.some(a => a.text.includes("Date limite")));
  });
  it("prépare les brouillons WhatsApp sans envoi et filtre les gâteaux de la période", () => {
    const result = buildCockpitSummary({ ...snapshot, shopName: "Boutique", cakes: [
      { id: "c1", numero: "C1", client: "Samira", telephone: "0550123456", date: "2026-05-11", parts: 20, balanceDa: 1000, status: "confirme" },
      { id: "c2", numero: "C2", client: "Autre", telephone: "", date: "2026-05-15", parts: 20, balanceDa: 0, status: "confirme" },
    ] });
    assert.equal(result.cakes.length, 1);
    assert.ok(result.cakes[0].whatsappHref?.startsWith("https://wa.me/213550123456?"));
    assert.ok(result.supplierWhatsappHref?.startsWith("https://wa.me/?"));
    assert.match(result.supplierItems[0].label, /sac/);
  });
  it("n'utilise pas un lot bloqué ou périmé comme stock disponible", () => {
    const result = buildCockpitSummary({ ...snapshot, lots: snapshot.lots.map(l => ({ ...l, dlc: "2026-05-01" })) });
    assert.ok(result.alerts.some(a => a.articleId === "flour" && a.text === "Rupture"));
  });
});


it("relance riche en démo : le nom ciblé, l’ambiguïté et le montant unique ne choisissent pas un autre client", async () => {
  const { runDemoClientReminder } = await import("./demo-adapter.ts");
  const { starterDemoCredits } = await import("../credits.ts");
  const credits = starterDemoCredits("2026-05-10");
  const result = runDemoClientReminder("Relancer Meriem", credits, "2026-05-10", "Boutique");
  assert.equal(result.rows[0].title, credits[1].nomDebiteur);
  assert.ok(result.links[0].href.startsWith("https://wa.me/213661889910?"));
  assert.equal(result.links[0].label, "Ouvrir WhatsApp");
  assert.match(new URL(result.links[0].href).searchParams.get("text") ?? "", /Meriem/);
  const named = runDemoClientReminder("Relancer Karim", credits, "2026-05-10", "Boutique");
  assert.equal(named.rows[0].title, credits[0].nomDebiteur);
  const byAmount = runDemoClientReminder("Relance le client qui doit 3200 DA", credits, "2026-05-10", "Boutique");
  assert.equal(byAmount.rows[0].title, credits[1].nomDebiteur);
  const unknown = runDemoClientReminder("Relancer Inconnu", credits, "2026-05-10", "Boutique");
  assert.match(unknown.summary, /nom unique/); assert.equal(unknown.rows.length, 0); assert.equal(unknown.links.some(l => l.kind === "whatsapp"), false);
  const duplicate = runDemoClientReminder("Relancer Karim", [{ ...credits[0], id: "autre", nomDebiteur: "Karim 2" }, credits[0]], "2026-05-10", "Boutique");
  assert.equal(duplicate.links.some(l => l.kind === "whatsapp"), false);
  const equal = runDemoClientReminder("Relance le client qui doit 3200 DA", [credits[1], { ...credits[1], id: "autre", nomDebiteur: "Autre" }], "2026-05-10", "Boutique");
  assert.equal(equal.links.some(l => l.kind === "whatsapp"), false);
});
