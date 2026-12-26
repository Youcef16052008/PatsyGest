import { test } from 'node:test';
import assert from 'node:assert/strict';
import { construireSyntheseG50Centimes } from '../src/lib/export-comptable.ts';

const v = (numero, totalHT, totalTTC, tva, extra = {}) => ({
  id: numero, numero, date: '2026-12-01', site: 'Boutique', totalHT, totalTTC, tva, ...extra,
});
const a = (numero, totalHT, totalTTC, tva) => ({ id: numero, numero, date: '2026-12-02', site: 'Boutique', totalHT, totalTTC, tva });

test('G50 préparatoire : agrège par taux en centimes entiers et passe les avoirs en négatif', () => {
  const report = construireSyntheseG50Centimes({
    ventes: [v('V9', 1000.01, 1090.01, 9), v('V19', 1000, 1190, 19), v('V0', 500, 500, 0)],
    avoirs: [a('A9', 100, 109, 9)],
  });
  assert.equal(report.complete, true);
  assert.deepEqual(report.lignes, [
    { tauxTvaPct: 0, baseHtCentimes: 50000, tvaCentimes: 0, ttcCentimes: 50000, pieces: 1 },
    { tauxTvaPct: 9, baseHtCentimes: 90001, tvaCentimes: 8100, ttcCentimes: 98101, pieces: 2 },
    { tauxTvaPct: 19, baseHtCentimes: 100000, tvaCentimes: 19000, ttcCentimes: 119000, pieces: 1 },
  ]);
  // Ventilation TVA par taux en DA (G50) : 9 % net = 90 - 9 (avoir) = 81 DA ;
  // 19 % = 190 DA ; 0 % = 0 DA. Dérivée des centimes via money-dz.
  assert.equal(report.tva_9_da, 81);
  assert.equal(report.tva_19_da, 190);
  assert.equal(report.tva_0_da, 0);
});

test('G50 préparatoire : ventile les taux mixtes par ligne plutôt que par taux effectif du ticket', () => {
  const report = construireSyntheseG50Centimes({
    ventes: [v('VM', 200, 228, 14, { lignes: [
      { tva: 9, ht: 100, ttc: 109 },
      { tva: 19, ht: 100, ttc: 119 },
    ] })],
    avoirs: [],
  });
  assert.equal(report.complete, true);
  assert.deepEqual(report.lignes.map((x) => [x.tauxTvaPct, x.baseHtCentimes, x.tvaCentimes]), [[9, 10000, 900], [19, 10000, 1900]]);
});

test('G50 préparatoire : refuse un taux non prévu ou une ventilation incomplète', () => {
  const unsupported = construireSyntheseG50Centimes({ ventes: [v('V20', 100, 120, 20)], avoirs: [] });
  assert.equal(unsupported.complete, false);
  assert.deepEqual(unsupported.piecesNonVentilees, ['V20']);
  const incomplete = construireSyntheseG50Centimes({
    ventes: [v('VM', 200, 228, 14, { lignes: [{ tva: 9, ht: 100, ttc: 109 }, { tva: 19, ht: 100 }] })],
    avoirs: [],
  });
  assert.equal(incomplete.complete, false);
  assert.ok(incomplete.piecesNonVentilees.includes('VM'));
});
