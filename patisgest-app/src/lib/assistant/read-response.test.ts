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
    assert.match(answerReadQuestion("ba3na lyom", summary), /1[\s\u00a0\u202f]?200/);
  });
  it("demande une précision plutôt que d’inventer une période", () => {
    for (const input of ["bilan", "ventes cette semaine", "ventes hier et aujourd'hui", "ventes le 10 mai"]) assert.match(answerReadQuestion(input, summary), /Précisez/);
  });
  it("refuse les requêtes interdites ou les données absentes", () => {
    assert.match(answerReadQuestion("supprimer les ventes", summary), /non autorisée/);
    assert.match(answerReadQuestion("ventes hier", null), /indisponibles/);
  });
});
