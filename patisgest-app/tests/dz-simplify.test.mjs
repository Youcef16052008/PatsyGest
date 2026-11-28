import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ALGERIAN_BILLS_DA,
  classifyPastryCategory,
  computeCashChange,
  computeUnitPriceFromTotal,
  generateQuickLotNumber,
  generateSimpleArticleCode,
} from '../src/lib/dz-simplify.ts';

test('ALGERIAN_BILLS_DA expose les coupures algériennes courantes', () => {
  assert.deepEqual([...ALGERIAN_BILLS_DA], [200, 500, 1000, 2000]);
});

test('computeCashChange calcule le rendu, le compte juste et le manque', () => {
  assert.deepEqual(computeCashChange(1250, 2000), {
    status: 'change',
    diffDa: 750,
    changeDa: 750,
    missingDa: 0,
  });
  assert.deepEqual(computeCashChange(1000, 1000), {
    status: 'exact',
    diffDa: 0,
    changeDa: 0,
    missingDa: 0,
  });
  assert.deepEqual(computeCashChange(1500, 1000), {
    status: 'short',
    diffDa: -500,
    changeDa: 0,
    missingDa: 500,
  });
  assert.equal(computeCashChange(0, 500).status, 'invalid');
});

test('classifyPastryCategory classe FR et AR (dont Tartelette citron, Baklawa, Croissant, Café)', () => {
  assert.equal(classifyPastryCategory('Tartelette citron'), 'gateaux');
  assert.equal(classifyPastryCategory('Mille-feuille'), 'gateaux');
  assert.equal(classifyPastryCategory('تارت الليمون'), 'gateaux');
  assert.equal(classifyPastryCategory('Baklawa amandes'), 'traditionnel');
  assert.equal(classifyPastryCategory('Makrout el louz'), 'traditionnel');
  assert.equal(classifyPastryCategory('بقلاوة'), 'traditionnel');
  assert.equal(classifyPastryCategory('Croissant beurre'), 'viennoiserie');
  assert.equal(classifyPastryCategory('كرواسون'), 'viennoiserie');
  assert.equal(classifyPastryCategory('Café crème'), 'boissons');
  assert.equal(classifyPastryCategory('قهوة'), 'boissons');
  assert.equal(classifyPastryCategory('Boîte cadeau'), 'autres');
});

test('generateSimpleArticleCode génère un code court et unique', () => {
  const c1 = generateSimpleArticleCode('Tartelette citron');
  assert.equal(c1, 'TACI-01');
  const c2 = generateSimpleArticleCode('Tartelette citron', ['TACI-01', 'TACI-02']);
  assert.equal(c2, 'TACI-03');
});

test('generateQuickLotNumber suit le format ACH-AAAAMMJJ-XX', () => {
  const lot = generateQuickLotNumber(new Date('2026-11-28T10:00:00Z'));
  assert.match(lot, /^ACH-20261128-\d{2}$/);
});

test('computeUnitPriceFromTotal convertit un total DA en prix unitaire', () => {
  assert.equal(computeUnitPriceFromTotal(4500, 25), 180);
  assert.equal(computeUnitPriceFromTotal(1000, 3), 333.33);
  assert.equal(computeUnitPriceFromTotal(1000, 0), 0);
});
