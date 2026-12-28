import { test } from 'node:test';
import assert from 'node:assert/strict';
import { jourLocal } from '../src/lib/dz-date.ts';
import { dateAlgiersIso } from '../src/lib/sale-queue.ts';

/*
 * Sweep P2-2 (S08-F001/S10-F004) : plus AUCUN hack UTC+1 codé en dur
 * (`+ 3_600_000` / `+ 60*60*1000`) ni de date UTC du jour dans les writers.
 * Le test MORD : à 23:30 UTC, Alger est déjà au lendemain — l'ancien hack
 * (TZ=UTC+1 sans DST) donnait la bonne réponse « par chance », mais une date
 * UTC du jour donnait la veille ; et à 22:30 UTC, l'ancien hack +1h était
 * correct tandis que la date UTC était fausse. `jourLocal` est le miroir
 * exact du `at time zone 'Africa/Algiers'` SQL sur TOUT l'horizon.
 */

test('jourLocal : 23:30 UTC = lendemain à Alger (le hack +1h réussissait, la date UTC échouait)', () => {
  assert.equal(jourLocal('2026-01-05T23:30:00Z'), '2026-01-06');
});

test('jourLocal : 22:30 UTC = même jour à Alger (le hack +1h réussissait, la date UTC échouait)', () => {
  assert.equal(jourLocal('2026-01-05T22:30:00Z'), '2026-01-05');
});

test('jourLocal : 20:59 UTC = même jour (toute formule naïve donnait la veille le soir)', () => {
  assert.equal(jourLocal('2026-01-05T20:59:00Z'), '2026-01-05');
});

test('dateAlgiersIso (file de ventes) suit la journée métier, pas un décalage codé en dur', () => {
  assert.equal(dateAlgiersIso(new Date('2026-01-05T23:30:00Z')), '2026-01-06');
  assert.equal(dateAlgiersIso(new Date('2026-01-05T22:30:00Z')), '2026-01-05');
});

test('aucun hack horaire résiduel dans les moteurs balayés', async () => {
  const { readFile } = await import('node:fs/promises');
  for (const f of ['daily-cash-truth.ts', 'sale-queue.ts']) {
    const t = await readFile(new URL(`../src/lib/${f}`, import.meta.url), 'utf8');
    assert.ok(!t.includes('3_600_000'), `${f} : hack +1h résiduel`);
    assert.ok(!t.includes('60 * 60 * 1000).toISOString'), `${f} : repli +1h résiduel`);
  }
});
