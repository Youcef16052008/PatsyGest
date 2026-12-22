import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildCockpitSummary, type CockpitSnapshot } from "./engine.ts";
import { answerReadQuestion } from "./read-response.ts";

describe("réponses partagées", () => {
  const snapshot: CockpitSnapshot = { today: "2026-05-10", sites: [], articles: [], lots: [], closings: [], credits: [], sales: [
    { siteId: "a", date: "2026-05-10", totalTTC: 1200, lignes: [] },
    { siteId: "a", date: "2026-05-09", totalTTC: 725, lignes: [] },
  ] };
  const summary = buildCockpitSummary(snapshot);
  it("répond sur la période explicite sans confondre jour et veille", () => {
    assert.match(answerReadQuestion("ventes aujourd'hui", summary), /1[\s\u00a0\u202f]?200/);
    assert.match(answerReadQuestion("ventes hier", summary), /725/);
    assert.match(answerReadQuestion("مبيعات البارح", summary), /725/);
    assert.match(answerReadQuestion("مبيعات البارح", summary, "ar"), /مبيعات البارح.*725/);
    assert.match(answerReadQuestion("مبيعات هذا الأسبوع", summary, "ar"), /حدد/);
    assert.match(answerReadQuestion("ventes les 7 derniers jours", summary), /1[\s\u00a0\u202f]?925/);
    assert.match(answerReadQuestion("ventes les 30 derniers jours", summary), /1[\s\u00a0\u202f]?925/);
    assert.match(answerReadQuestion("ba3na lyom", summary), /1[\s\u00a0\u202f]?200/);
  });
  it("demande une précision plutôt que d’inventer une période", () => {
    for (const input of ["bilan", "ventes hier et aujourd'hui", "ventes le 10 mai", "ventes cette semaine", "ventes ce mois", "ventes les 7 derniers jours et le 10 mai"]) assert.match(answerReadQuestion(input, summary), /Précisez/);
  });
  it("lit le stock réel, écarte les lots inéligibles et refuse une correspondance ambiguë", () => {
    const withStock = buildCockpitSummary({ ...snapshot, articles: [
      { id: "b", nom: "Beurre doux", code: "B", niveau: "matiere", unite: "kg", seuil: 1 },
    ], lots: [
      { id: "1", articleId: "b", siteId: "labo", numero: "1", qte: 3, dlc: null, bloque: false, congele: false, recu: "2026-05-01" },
      { id: "2", articleId: "b", siteId: "labo", numero: "2", qte: 7, dlc: null, bloque: true, congele: false, recu: "2026-05-01" },
    ] });
    assert.match(answerReadQuestion("il reste du beurre", withStock), /3 kg/);
    assert.match(answerReadQuestion("il reste du zebda", { ...withStock, stock: [...withStock.stock, { ...withStock.stock[0], id: "c", name: "Beurre salé" }] }), /unique/);
  });
  it("refuse les requêtes interdites ou les données absentes", () => {
    assert.match(answerReadQuestion("supprimer les ventes", summary), /non autorisée/);
    assert.match(answerReadQuestion("ventes hier", null), /indisponibles/);
  });
  it("répond en anglais simple quand l’écran est en anglais, sans fuite de français", () => {
    const t = (q: string) => answerReadQuestion(q, summary, "en");
    assert.match(t("what did I sell today"), /Today’s sales/);
    assert.match(t("what did I sell today"), /1[\s\u00a0\u202f]?200/);
    assert.match(t("what did I sell yesterday"), /Yesterday’s sales/);
    assert.match(t("sales for the last 7 days"), /last 7 days/);
    assert.match(t("who owes me money"), /Money owed by customers/);
    assert.match(t("delete all sales"), /Not allowed from here/);
    for (const reponse of [t("what did I sell today"), t("who owes me money"), t("delete all sales")]) {
      assert.doesNotMatch(reponse, /Ventes|Argent chez|non autorisée|indisponibles/);
    }
    assert.match(answerReadQuestion("what did I sell today", null, "en"), /aren’t loaded/);
    assert.match(answerReadQuestion("say something odd entirely", summary, "en"), /didn’t get that/);
  });
});
