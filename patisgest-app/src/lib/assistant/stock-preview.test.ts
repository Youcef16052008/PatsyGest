import { test } from "node:test";
import { strict as assert } from "node:assert";
import { prepareStockPreview } from "./stock-preview.ts";

const key = "55555555-5555-4555-8555-555555555555";
const articles = [{ id: "33333333-3333-4333-8333-333333333333", name: "Farine pâtissière", unit: "kg" }];
const sites = [{ id: "22222222-2222-4222-8222-222222222222", name: "Labo" }];
test("réception : montant, quantité et destination doivent être explicites et non ambigus", () => {
  const preview = prepareStockPreview("Ajouter 2 sacs de farine à 2200 DA", articles, sites, key);
  assert.equal(preview?.quantity, 50);
  assert.equal(preview?.unitPriceDa, 88);
  assert.match(preview?.assumption ?? "", /25/);
  for (const text of ["Ajouter farine", "Ajouter 2 sacs de farine", "Ajouter 2 sacs de farine 2200 DA", "Ajouter 2 sacs de farine à 2200 DA et 30 DA", "Ajouter 2 sacs farine à 2200,01 DA", "Ajouter - 2 sacs farine à 2200 DA", "Ajouter 2 sacs farine à 2200 DA au total", "Ne pas ajouter 2 sacs de farine à 2200 DA"]) assert.equal(prepareStockPreview(text, articles, sites, key), null, text);
  assert.equal(prepareStockPreview("Ajouter 2 sacs de farine à 2200 DA", articles, [...sites, { ...sites[0], id: "22222222-2222-4222-8222-222222222223" }], key), null);
  assert.equal(prepareStockPreview("Ajouter 0,1234 g de farine à 1 DA", articles, sites, key), null);
  assert.equal(prepareStockPreview("Ajouter 2 sacs de farine à 2200 DA", [...articles, { ...articles[0], id: "33333333-3333-4333-8333-333333333334" }], sites, key), null);
});

test("réception en arabe : prix et unité explicites, mêmes garde-fous", () => {
  const preview = prepareStockPreview("استلام ٢ كيس فرينة بسعر ٢٢٠٠ دج", articles, sites, key);
  assert.equal(preview?.quantity, 50);
  assert.equal(preview?.unitPriceDa, 88);
  assert.equal(prepareStockPreview("استلام ٢ كيس فرينة ٢٢٠٠ دج", articles, sites, key), null);
  assert.equal(prepareStockPreview("استلام ٢ كيس فرينة بسعر ٢٢٠٠ دج المجموع", articles, sites, key), null);
  assert.equal(prepareStockPreview("لا تستلم ٢ كيس فرينة بسعر ٢٢٠٠ دج", articles, sites, key), null);
});
