import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PACK_ORDER, resolvePacksSelection, buildMasterCatalogueImportPayload, lookupMaterialCatalogueMeta } from '../src/lib/catalogue-maitre-dz.ts';

const catalogue = JSON.parse(await readFile(new URL('../src/data/catalogue-maitre-dz-2026.json', import.meta.url), 'utf8'));

test('Catalogue DZ source is structurally complete and ingredient references resolve', () => {
  assert.deepEqual(catalogue.counts, { materials: 93, baseRecipes: 20, products: 110, total: 223 });
  const all = [...catalogue.materials, ...catalogue.baseRecipes, ...catalogue.products];
  const codes = all.map((item) => item.code.toUpperCase());
  assert.equal(new Set(codes).size, codes.length);
  const known = new Set(codes);
  for (const recipe of [...catalogue.baseRecipes, ...catalogue.products]) {
    for (const ing of recipe.ingredients) assert.ok(known.has(ing.code.toUpperCase()), `Référence manquante ${recipe.code} -> ${ing.code}`);
  }
  assert.equal(catalogue.materials.filter((m) => m.volatility === 'FORTE').length, 16);
  assert.equal(catalogue.materials.filter((m) => m.volatility === 'MODEREE').length, 27);
  assert.deepEqual(catalogue.materials.filter((m) => m.isRegulated).map((m) => m.code).sort(), ['FAR-01','HUI-01','LAI-01','SEM-01','SEM-02','SUC-01'].sort());
});

test('Packs are resolved as unique, dependency-first sets with expected counts', () => {
  const expectations = [[['PM'],101],[['PM','PT'],128],[['V'],78],[['B'],57],[['C'],96],[['PM','PT','V'],163],[PACK_ORDER,222]];
  for (const [packs, count] of expectations) assert.equal(resolvePacksSelection(packs).stats.totalUniqueCount, count);
  const resolved = resolvePacksSelection(PACK_ORDER);
  assert.equal(new Set(resolved.materials.map((x) => x.code)).size, resolved.materials.length);
  assert.ok(resolved.baseRecipes.length < 20, 'les bases non référencées ne sont pas importées');
  assert.equal(lookupMaterialCatalogueMeta({ code: ' suc-01 ' }).code, 'SUC-01');
  assert.equal(resolvePacksSelection(['PM'], ['patisserie_individuelle']).products.some((p) => p.family === 'gateaux_entiers'), false);
});

test('Payload respects locale and produces HT price for the real tax regime', () => {
  const { payload } = buildMasterCatalogueImportPayload(['PM'], undefined, { locale: 'en', tvaRegime: 'reel_dz' });
  assert.equal(payload.products[0].nom, catalogue.products.find((p) => p.code === payload.products[0].code).en);
  const product = catalogue.products.find((p) => p.code === payload.products[0].code);
  assert.ok(Math.abs(payload.products[0].pvHt * (1 + payload.products[0].tva / 100) - product.salePriceDa) <= 0.02);
});
