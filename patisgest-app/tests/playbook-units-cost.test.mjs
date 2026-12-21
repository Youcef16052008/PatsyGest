import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeUnit, convertQuantity, convertQuantityAndUnitPrice, convertColisageToStockUnit } from '../src/lib/units-dz.ts';
import { computeCanonicalUnitCostMap, computeEffectiveOverheadPctFromDb, computeRecursiveRecipeCost } from '../src/lib/recipe-cost-engine.ts';

describe('Famille 1 (M4) — Noyau unique d’unités & colisages (units-dz.ts)', () => {
  test('normalizeUnit couvre masse, volume et pièce avec alias stricts', () => {
    assert.equal(normalizeUnit('mg'), 'mg');
    assert.equal(normalizeUnit('gr'), 'g');
    assert.equal(normalizeUnit('kilos'), 'kg');
    assert.equal(normalizeUnit('cl'), 'cl');
    assert.equal(normalizeUnit('ml'), 'ml');
    assert.equal(normalizeUnit('litre'), 'L');
    assert.equal(normalizeUnit('u'), 'pcs');
    assert.equal(normalizeUnit('pce'), 'pcs');
    assert.equal(normalizeUnit('pièces'), 'pcs');
    assert.equal(normalizeUnit('bidule'), null);
  });

  test('convertQuantityAndUnitPrice conserve l’invariant économique et les micro-dosages', () => {
    const clMl = convertQuantityAndUnitPrice(50, 300, 'cl', 'ml');
    assert.equal(clMl.valid, true);
    assert.equal(clMl.qty, 500);
    assert.equal(clMl.unitPriceDa, 30);
    assert.equal(clMl.invariantOk, true);
    assert.ok(Math.abs(clMl.qty * clMl.unitPriceDa - 50 * 300) <= 0.01);

    const gKg = convertQuantityAndUnitPrice(500, 1.2, 'g', 'kg');
    assert.equal(gKg.valid, true);
    assert.equal(gKg.qty, 0.5);
    assert.equal(gKg.unitPriceDa, 1200);
    assert.equal(gKg.invariantOk, true);

    const mlL = convertQuantityAndUnitPrice(250, 0.8, 'ml', 'L');
    assert.equal(mlL.valid, true);
    assert.equal(mlL.qty, 0.25);
    assert.equal(mlL.unitPriceDa, 800);
    assert.equal(mlL.invariantOk, true);

    // Micro-dosage safran : 0,04 g -> 0,00004 kg (jamais écrasé à 0 ni 0,04)
    const safran = convertQuantityAndUnitPrice(0.04, 12000, 'g', 'kg');
    assert.equal(safran.valid, true);
    assert.equal(safran.qty, 0.00004);
    assert.equal(safran.unitPriceDa, 12000000);
    assert.equal(safran.invariantOk, true);
  });

  test('rejette explicitement les dimensions incompatibles (kg <-> L, g <-> u) en FR/AR/EN', () => {
    const fr = convertQuantityAndUnitPrice(2, 100, 'kg', 'L', 'fr');
    assert.equal(fr.valid, false);
    assert.equal(fr.incompatible, true);
    assert.match(fr.error ?? '', /incompatibles/i);

    const ar = convertQuantityAndUnitPrice(10, 50, 'g', 'u', 'ar');
    assert.equal(ar.valid, false);
    assert.equal(ar.incompatible, true);
    assert.match(ar.error ?? '', /غير متوافقة/);

    const en = convertQuantityAndUnitPrice(5, 20, 'L', 'pcs', 'en');
    assert.equal(en.valid, false);
    assert.equal(en.incompatible, true);
    assert.match(en.error ?? '', /Incompatible/i);

    assert.equal(convertQuantity(1, 'kg', 'L'), null);
    assert.equal(convertQuantity(1, 'g', 'u'), null);
  });

  test('convertColisageToStockUnit convertit sacs/plateaux avec exactitude', () => {
    const sac = convertColisageToStockUnit({
      packCount: 4,
      qtyPerPack: 50,
      packUnit: 'kg',
      pricePerPackDa: 2250,
      targetStockUnit: 'kg',
    });
    assert.equal(sac.valid, true);
    assert.equal(sac.totalQty, 200);
    assert.equal(sac.unitPriceDa, 45);
    assert.equal(sac.totalDa, 9000);
    assert.equal(sac.invariantOk, true);

    const sacEnGrammes = convertColisageToStockUnit({
      packCount: 2,
      qtyPerPack: 25,
      packUnit: 'kg',
      pricePerPackDa: 2500,
      targetStockUnit: 'g',
    });
    assert.equal(sacEnGrammes.valid, true);
    assert.equal(sacEnGrammes.totalQty, 50000);
    assert.equal(sacEnGrammes.unitPriceDa, 0.1);
    assert.equal(sacEnGrammes.invariantOk, true);
  });
});

describe('Familles 2 & 3 (M5/M6) — CUMP canonique, sous-recettes récursives & frais généraux DB', () => {
  test('computeCanonicalUnitCostMap exclut bloqués/périmés/PU=0 et ne lit jamais pv_ht', () => {
    const map = computeCanonicalUnitCostMap({
      asOf: '2026-12-19',
      lots: [
        { article_id: 'A1', qte_rest: 10, pu: 100, bloque: false, dlc: '2027-01-01' },
        { article_id: 'A1', qte_rest: 10, pu: 140, bloque: false, dlc: null },
        { article_id: 'A1', qte_rest: 50, pu: 999, bloque: true, dlc: '2027-01-01' }, // bloqué -> exclu
        { article_id: 'A1', qte_rest: 50, pu: 888, bloque: false, dlc: '2026-12-01' }, // périmé -> exclu
        { article_id: 'A1', qte_rest: 50, pu: 0, bloque: false, dlc: '2027-01-01' }, // PU 0 -> exclu
        { article_id: 'A2', qte_rest: 0, pu: 0, bloque: false, dlc: null },
      ],
      fallbackPuByArticle: new Map([['A2', 320]]),
    });
    assert.equal(map.get('A1')?.unitCostDa, 120); // (10*100 + 10*140) / 20
    assert.equal(map.get('A1')?.source, 'cump_lots');
    assert.equal(map.get('A2')?.unitCostDa, 320);
    assert.equal(map.get('A2')?.source, 'dernier_pu_connu');
    assert.equal(map.get('A3'), undefined);
  });

  test('computeRecursiveRecipeCost inclut sous-recette (MO + énergie), perte cuisson RC-02 et anti-cycle', () => {
    const recipes = new Map([
      [
        'SUB_CREME',
        {
          id: 'SUB_CREME',
          name: 'Crème pâtissière',
          rendementBrut: 1,
          rendementUnite: 'kg',
          cuissonPertePct: 0,
          moMin: 30, // 0.5 h × 400 DA/h × 1.25 = 250 DA
          energieDa: 50,
          lines: [{ articleId: 'LAIT', qty: 1000, unit: 'ml' }], // 1 L × 100 DA = 100 DA
        },
      ],
      [
        'FIN_MILLE',
        {
          id: 'FIN_MILLE',
          name: 'Mille-feuille',
          rendementBrut: 25,
          rendementUnite: 'pcs',
          cuissonPertePct: 20, // rendement net = 20 pcs
          moMin: 60, // 1 h × 400 × 1.25 = 500 DA
          energieDa: 100,
          emballageDa: 200,
          lines: [
            { subRecipeId: 'SUB_CREME', qty: 500, unit: 'g' }, // 0.5 × (100+250+50) = 200 DA
            { articleId: 'FARINE', qty: 2, unit: 'kg' }, // 2 × 100 = 200 DA
          ],
        },
      ],
      [
        'CYC_A',
        {
          id: 'CYC_A',
          name: 'Cycle A',
          rendementBrut: 1,
          rendementUnite: 'kg',
          lines: [{ subRecipeId: 'CYC_B', qty: 1, unit: 'kg' }],
        },
      ],
      [
        'CYC_B',
        {
          id: 'CYC_B',
          name: 'Cycle B',
          rendementBrut: 1,
          rendementUnite: 'kg',
          lines: [{ subRecipeId: 'CYC_A', qty: 1, unit: 'kg' }],
        },
      ],
    ]);

    const res = computeRecursiveRecipeCost('FIN_MILLE', recipes, {
      articleUnitsById: new Map([
        ['LAIT', 'L'],
        ['FARINE', 'kg'],
      ]),
      unitCostsByArticle: new Map([
        ['LAIT', { unitCostDa: 100, source: 'cump_lots', lotCount: 1, stockTotal: 10 }],
        ['FARINE', { unitCostDa: 100, source: 'cump_lots', lotCount: 1, stockTotal: 50 }],
      ]),
      hourlyRateDa: 400,
      chargesPct: 25,
      effectiveOverheadPct: 10, // +10 % sur (200 + 200 + 500 + 100 + 200 = 1200) -> +120
    });

    assert.equal(res.hasCycle, false);
    assert.equal(res.costsComplete, true);
    assert.equal(res.rendementNet, 20);
    assert.equal(res.sousRecettesDa, 200);
    assert.equal(res.matiereDa, 200);
    assert.equal(res.moDa, 500);
    assert.equal(res.energieDa, 100);
    assert.equal(res.emballageDa, 200);
    assert.equal(res.overheadShareDa, 120);
    assert.equal(res.coutTotalDa, 1320);
    assert.equal(res.coutParUniteDa, 66); // 1320 / 20 = 66 DA/pc

    const cycle = computeRecursiveRecipeCost('CYC_A', recipes, {
      articleUnitsById: new Map(),
      unitCostsByArticle: new Map(),
    });
    assert.equal(cycle.hasCycle, true);
    assert.equal(cycle.costsComplete, false);
  });

  test('computeEffectiveOverheadPctFromDb calcule le ratio réel charges_factures / CA 30 j', () => {
    const dbRatio = computeEffectiveOverheadPctFromDb({
      chargeBills30dDa: 45_000,
      monthlyRevenueDa: 300_000,
      sigOverheadPct: 22,
    });
    assert.equal(dbRatio.source, 'charges_factures');
    assert.equal(dbRatio.effectiveOverheadPct, 15);

    const fallbackSig = computeEffectiveOverheadPctFromDb({
      chargeBills30dDa: 0,
      monthlyRevenueDa: 0,
      sigOverheadPct: 18.5,
    });
    assert.equal(fallbackSig.source, 'sig_config');
    assert.equal(fallbackSig.effectiveOverheadPct, 18.5);
  });

});
