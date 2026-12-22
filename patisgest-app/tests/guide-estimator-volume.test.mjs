import test from "node:test";
import assert from "node:assert/strict";
import {
  ALGERIAN_CAKE_TARIFFS_DZ,
  compareRoundVsSquare,
  computeEstimation,
  convertEstimatorUnit,
  defaultComplexityPctForShape,
  ESTIMATOR_PRESETS,
  estimatePortionsFromMold,
  ingredientLineCostDa,
  moldMeasure,
  moldScaleFactor,
} from "../src/lib/portion-estimator.ts";

test("Estimateur géométrique : volume moule rond, carré (+27,3 %), rectangle, cœur, pièce montée et unités", () => {
  const round20 = moldMeasure({ shape: "rond", diameterCm: 20, heightCm: 10 });
  const square20 = moldMeasure({ shape: "carre", sideCm: 20, heightCm: 10 });
  assert.ok(Math.abs(round20 - Math.PI * 100 * 10) < 0.01);
  assert.equal(square20, 4000);
  const ratio = square20 / round20;
  assert.ok(ratio > 1.27 && ratio < 1.28);

  assert.equal(moldMeasure({ shape: "rectangle", lengthCm: 30, widthCm: 20, heightCm: 5 }), 3000);
  assert.equal(moldMeasure({ shape: "coeur", sizeCm: 20, heightCm: 10 }), 3520);

  const wedding = moldMeasure({
    shape: "piece_montee",
    tiers: [
      { diameterCm: 24, heightCm: 10 },
      { diameterCm: 16, heightCm: 10 },
    ],
  });
  assert.ok(wedding > round20);

  assert.equal(estimatePortionsFromMold({ shape: "unites", count: 24 }), 24);
  const p20 = estimatePortionsFromMold({ shape: "rond", diameterCm: 20, heightCm: 10 });
  const p26 = estimatePortionsFromMold({ shape: "rond", diameterCm: 26, heightCm: 10 });
  assert.ok(p26 > p20, "un moule Ø26 doit donner plus de parts qu'un Ø20");
});

test("Estimateur : conversions d'unités, complexité de forme et mise à l'échelle", () => {
  assert.equal(convertEstimatorUnit(500, "g", "kg"), 0.5);
  assert.equal(convertEstimatorUnit(1.5, "kg", "g"), 1500);
  assert.equal(convertEstimatorUnit(250, "ml", "L"), 0.25);
  assert.equal(convertEstimatorUnit(2, "L", "ml"), 2000);

  assert.equal(defaultComplexityPctForShape("rond"), 0);
  assert.equal(defaultComplexityPctForShape("carre"), 15);
  assert.equal(defaultComplexityPctForShape("piece_montee"), 25);

  const scale = moldScaleFactor(
    { shape: "rond", diameterCm: 20, heightCm: 10 },
    { shape: "carre", sideCm: 20, heightCm: 10 },
  );
  assert.ok(scale > 1.27 && scale < 1.28);

  const line = ingredientLineCostDa(
    { id: "c1", name: "Chocolat", qty: 500, unit: "g", pricePerBasisDa: 2400, basisQty: 1, basisUnit: "kg" },
    2,
  );
  assert.equal(line.scaledQty, 1000);
  assert.equal(line.costDa, 2400);
});

test("Estimateur coût DA : calcul complet, arrondi 50 DA, prix personnalisé et comparaison rond vs carré", () => {
  const baseMold = { shape: "rond", diameterCm: 18, heightCm: 8 };
  const ingredients = [
    { id: "c1", name: "Chocolat", qty: 0.5, unit: "kg", pricePerBasisDa: 2400, basisQty: 1, basisUnit: "kg" },
    { id: "c2", name: "Crème", qty: 1, unit: "L", pricePerBasisDa: 950, basisQty: 1, basisUnit: "L" },
  ];
  const costs = { hourlyCostDa: 500, laborMinutes: 60, fixedCostsDa: 500, coefficient: 2.5, lossPct: 5 };
  const res = computeEstimation({
    baseMold,
    targetMold: baseMold,
    basePortions: 12,
    ingredients,
    costs,
    customSellingPriceDa: 5000,
  });

  assert.equal(res.scale, 1);
  assert.equal(res.estimatedPortions, 12);
  assert.ok(res.materialsDa > 0);
  assert.ok(res.totalCostDa > res.materialsDa);
  assert.equal(res.suggestions.length, 3);
  for (const s of res.suggestions) {
    assert.equal(s.totalPriceDa % 50, 0, "les suggestions boutique DZ s'arrondissent aux 50 DA supérieurs");
    assert.ok(s.netMarginDa > 0);
  }
  assert.equal(res.customPriceAnalysis?.sellingPriceDa, 5000);
  assert.ok((res.customPriceAnalysis?.netMarginDa ?? 0) > 0);

  const cmp = compareRoundVsSquare({
    dimensionCm: 20,
    heightCm: 10,
    baseMold,
    basePortions: 12,
    ingredients,
    costs,
  });
  assert.ok(cmp.volumeDiffPct > 25, "le moule carré doit afficher ~+27 % de volume vs rond");
  assert.ok(cmp.priceDiffDa > 0, "le moule carré doit coûter plus cher que le rond");
});

test("Estimateur DA : les préréglages algériens et la grille marché DZ sont cohérents", () => {
  assert.equal(ESTIMATOR_PRESETS.length >= 3, true);
  assert.ok(ALGERIAN_CAKE_TARIFFS_DZ.length >= 6);
  for (const preset of ESTIMATOR_PRESETS) {
    const res = computeEstimation({
      baseMold: { shape: "rond", diameterCm: 20, heightCm: 6 },
      targetMold: { shape: "rond", diameterCm: 20, heightCm: 6 },
      basePortions: 10,
      ingredients: [
        { id: "i1", name: preset.titre, qty: 1, unit: "kg", pricePerBasisDa: 1000, basisQty: 1, basisUnit: "kg" },
      ],
      costs: { hourlyCostDa: 500, laborMinutes: 60, fixedCostsDa: 200, coefficient: 2.5 },
    });
    assert.ok(res.totalCostDa > 0, `préréglage ${preset.id} doit avoir un coût positif`);
    assert.ok(res.suggestions[1].totalPriceDa > res.totalCostDa, `préréglage ${preset.id} doit dégager une marge positive`);
  }
});
