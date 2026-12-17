import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { answerMarginAnalysis, answerPriceImpact, type CostAnalysisData } from "./analysis.ts";

const fixture: CostAnalysisData = {
  today: "2026-05-10", hourlyRate: 0, chargesPct: 0, conversions: [],
  articles: [{ id: "b", nom: "Beurre doux", code: "B", unite: "kg", niveau: "matiere" }, { id: "p", nom: "Éclair", code: "P", unite: "pcs", niveau: "produit" }],
  lots: [{ articleId: "b", lot: { id: "l", qte_rest: 20, pu: 100, dlc: "2026-05-12", date_reception: "2026-05-01", bloque: false, congele: false } }],
  versions: [{ id: "v", familleId: "f", familleCode: "P", familleNom: "Éclair", produitId: "p", produitNom: "Éclair", pvHt: 20, version: 1, active: true, rendementQte: 10, rendementUnite: "pcs", cuissonPct: 0, moMin: 0, tauxHoraire: 0, chargesPct: 0, emballage: 0, energie: 0, fraisGeneraux: 0, ingredients: [{ articleId: "b", q: 1, u: "kg", parage: 0 }] }],
};
describe("analyses de coûts déterministes", () => {
  it("calcule la marge HT seulement si le coût FEFO est complet", () => {
    assert.match(answerMarginAnalysis(fixture), /10 DA par pièce/);
    assert.match(answerMarginAnalysis({ ...fixture, lots: [] }), /Aucun gain calculable/);
  });
  it("simule la hausse sans écrire ni inventer un ancien prix", () => {
    assert.match(answerPriceImpact("Si le beurre passe à 200 DA", fixture), /\+10 DA/);
    assert.match(answerPriceImpact("Si le beurre passe à 200 DA", { ...fixture, lots: [] }), /indisponible/);
    assert.match(answerPriceImpact("Si le beurre passe à 200 DA", { ...fixture, lots: fixture.lots.map(x => ({ ...x, lot: { ...x.lot, dlc: "2026-05-01", congele: true } })) }), /indisponible/);
  });
  it("refuse le choix d'une matière ambiguë", () => {
    assert.match(answerPriceImpact("Si le beurre passe à 200 DA", { ...fixture, articles: [...fixture.articles, { ...fixture.articles[0], id: "c", nom: "Beurre salé" }] }), /unique/);
  });
  it("parle anglais quand l’écran est en anglais", () => {
    assert.match(answerMarginAnalysis(fixture, "en"), /Margin per piece/);
    assert.match(answerMarginAnalysis({ ...fixture, lots: [] }, "en"), /No margin can be computed/);
    assert.match(answerPriceImpact("Si le beurre passe à 200 DA", fixture, "en"), /cost would move by/);
    assert.match(answerPriceImpact("Si le beurre passe à 200 DA", { ...fixture, lots: [] }, "en"), /unavailable/);
    assert.doesNotMatch(answerMarginAnalysis(fixture, "en"), /Gain par pièce|par pièce/);
  });
});
