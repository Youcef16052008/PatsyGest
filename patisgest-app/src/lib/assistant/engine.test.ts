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
    assert.ok(result.alerts.some(a => a.text.includes("DLC")));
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
