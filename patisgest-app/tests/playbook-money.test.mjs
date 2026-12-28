import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  daToCents,
  centsToDa,
  roundHalfUp,
  allocateProportionallyCents,
  calculateStampDutyCents,
  calculateCartFinancials,
  validateSplitPaymentsWithStamp,
  STAMP_MIN_CENTS,
  STAMP_CAP_LF2027_CENTS,
} from '../src/lib/money-dz.ts';

describe('M1 — Noyau monétaire exact (money-dz.ts)', () => {
  test('daToCents / centsToDa / roundHalfUp gèrent half-up et les valeurs invalides', () => {
    assert.equal(daToCents(0), 0);
    assert.equal(daToCents(NaN), 0);
    assert.equal(daToCents(Infinity), 0);
    assert.equal(daToCents(-Infinity), 0);
    assert.equal(daToCents(19.99), 1999);
    assert.equal(daToCents(1.005), 101);
    assert.equal(daToCents(-1.005), -101);
    assert.equal(centsToDa(1999), 19.99);
    assert.equal(centsToDa(0), 0);
    assert.equal(roundHalfUp(1.005), 1.01);
    assert.equal(roundHalfUp(2.345), 2.35);
    assert.equal(roundHalfUp(2.344), 2.34);
  });

  test('allocateProportionallyCents garantit exactement Σ === totalCents (plus fort reste)', () => {
    const cases = [
      { total: 100, weights: [1, 1, 1] },
      { total: 1000, weights: [3, 7, 11] },
      { total: 1500, weights: [19, 9, 0] },
      { total: 12345, weights: [0.33, 0.33, 0.34] },
      { total: -500, weights: [1, 2, 3] },
      { total: 777, weights: [100, 100, 100, 100, 100, 100, 100] },
    ];
    for (const c of cases) {
      const parts = allocateProportionallyCents(c.total, c.weights);
      assert.equal(parts.length, c.weights.length);
      assert.equal(parts.reduce((a, b) => a + b, 0), c.total);
    }
    assert.deepEqual(allocateProportionallyCents(500, [0, 0, 0]), [0, 0, 0]);
    assert.deepEqual(allocateProportionallyCents(500, []), []);
  });

  test('calculateStampDutyCents respecte tous les paliers Algérie LF 2025-2027', () => {
    assert.equal(calculateStampDutyCents(0), 0);
    assert.equal(calculateStampDutyCents(29_999), 0); // < 300 DA
    assert.equal(calculateStampDutyCents(30_000), STAMP_MIN_CENTS); // 300 DA -> min 5 DA
    assert.equal(calculateStampDutyCents(50_000), 500); // 500 DA -> 1 % = 5 DA
    assert.equal(calculateStampDutyCents(50_100), 600); // 501 DA -> ceil(5.01) = 6 DA
    assert.equal(calculateStampDutyCents(3_000_000), 30_000); // 30 000 DA -> 1 % = 300 DA
    assert.equal(calculateStampDutyCents(3_000_100), 45_100); // 30 001 DA -> ceil(450.015) = 451 DA
    assert.equal(calculateStampDutyCents(10_000_000), 150_000); // 100 000 DA -> 1.5 % = 1 500 DA
    assert.equal(calculateStampDutyCents(10_000_100), 200_100); // 100 001 DA -> ceil(2000.02) = 2 001 DA
    assert.equal(calculateStampDutyCents(60_000_000), STAMP_CAP_LF2027_CENTS); // 600 000 DA -> plafonné 10 000 DA
  });

  test('calculateCartFinancials respecte HT + TVA === TTC et timbre sur fraction espèces', () => {
    const res = calculateCartFinancials({
      lines: [
        { qte: 3, prixHT: 100, tvaPct: 19 },
        { qte: 2, prixHT: 250, tvaPct: 9 },
        { qte: 1, prixHT: 500, tvaPct: 0 },
      ],
      mixedBoxes: [{ fixedBoxPriceDa: 1200, packagingDa: 50, componentsTotalDa: 1000 }],
      manualPackagingDa: 20,
      manualDiscountDa: 150,
      splitPayments: [
        { mode: 'especes', amountDa: 1000 },
        { mode: 'carte', amountDa: 542 },
      ],
      includeStampDuty: true,
    });

    const sumHt = res.buckets.reduce((s, b) => s + b.htCents, 0);
    const sumTva = res.buckets.reduce((s, b) => s + b.tvaCents, 0);
    const sumNet = res.buckets.reduce((s, b) => s + b.netTtcCents, 0);

    assert.equal(res.mixedBoxMarkupCents, 20_000);
    assert.equal(res.packagingTotalCents, 27_000);
    assert.equal(sumHt, res.netHtCents);
    assert.equal(sumTva, res.netTvaCents);
    assert.equal(sumNet, res.netTtcCents);
    assert.equal(res.netHtCents + res.netTvaCents, res.netTtcCents);
    assert.equal(res.cashFractionCents, 100_000); // 1 000 DA espèces uniquement
    assert.equal(res.timbreCents, 1_000); // 1 % sur 1 000 DA = 10 DA
    assert.equal(res.totalPayableWithTimbreCents, res.netTtcCents + res.timbreCents);
  });

  test('validateSplitPaymentsWithStamp élimine le décalage 1 % sur paiements mixtes', () => {
    const shortfall = validateSplitPaymentsWithStamp({
      netTtcCents: 200_000, // 2 000 DA
      splitPayments: [
        { mode: 'especes', amountDa: 1010 }, // 1 010 DA espèces -> ceil(10.10) = 11 DA timbre
        { mode: 'carte', amountDa: 1000 },
      ],
      includeStampDuty: true,
    });
    assert.equal(shortfall.ok, false);
    assert.equal(shortfall.timbreCents, 1_100);
    assert.equal(shortfall.deltaCents, -100);

    const exact = validateSplitPaymentsWithStamp({
      netTtcCents: 200_000,
      splitPayments: [
        { mode: 'especes', amountDa: 1000 },
        { mode: 'carte', amountDa: 1010 },
      ],
      includeStampDuty: true,
    });
    assert.equal(exact.ok, true);
    assert.equal(exact.timbreCents, 1_000);
    assert.equal(exact.expectedPayableCents, 201_000);

    const bad = validateSplitPaymentsWithStamp({
      netTtcCents: 200_000,
      splitPayments: [
        { mode: 'especes', amountDa: 1000 },
        { mode: 'carte', amountDa: 1000 },
      ],
      includeStampDuty: true,
    });
    assert.equal(bad.ok, false);
    assert.equal(bad.deltaCents, -1_000);
  });
});

// ---- P2-6 : parsage tiroir (parseMontantFormulaire) — modes de sortie sûrs
import { parseMontantFormulaire } from "../src/lib/money-dz.ts";

test("P2-6 : virgule décimale DZ acceptée, milliers rejetés (jamais de valeur fausse)", () => {
  assert.equal(parseMontantFormulaire("1250,50"), 1250.5);
  assert.equal(parseMontantFormulaire("1250.50"), 1250.5);
  assert.equal(parseMontantFormulaire(" 2500 "), 2500);
  assert.ok(Number.isNaN(parseMontantFormulaire("1.500,50")), "séparateur de milliers → NaN → rejet explicite côté action");
  assert.ok(Number.isNaN(parseMontantFormulaire("abc")));
});
