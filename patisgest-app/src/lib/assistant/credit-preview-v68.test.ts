import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseCreditPreview, prepareCreditPreview } from './credit-preview-v68.ts';
import type { CockpitSummary } from './engine.ts';

const cle = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const summary = { allDebtors: [{ id, name: 'Ahmed Benali', balanceDa: 500 }] } as CockpitSummary;
describe('assistant : aperçu règlement', () => {
  it('exige un nom unique, un montant explicite et un solde suffisant', () => {
    const p = prepareCreditPreview('Ahmed Benali a payé 250 DA', summary, cle);
    assert.deepEqual(p, { cle, creditId: id, nom: 'Ahmed Benali', montantDa: 250, attempted: false });
    assert.equal(prepareCreditPreview('Ahmed Benali a payé 600 DA', summary, cle), null);
    assert.equal(prepareCreditPreview('Ahmed Benali a payé 250 DA et 10 DA', summary, cle), null);
    assert.equal(prepareCreditPreview('Ahmed Benali a payé moins 250 DA', summary, cle), null);
    assert.equal(prepareCreditPreview('Ahmed Benali a payé -250 DA', summary, cle), null);
    assert.equal(prepareCreditPreview('Ahmed Benali a payé 250 DA puis 10', summary, cle), null);
    assert.equal(prepareCreditPreview('Ahmed Benali ne paye pas 250 DA', summary, cle), null);
    assert.equal(prepareCreditPreview('Ahmed Benali a payé 250', summary, cle), null);
    assert.equal(prepareCreditPreview('Ahmed a payé 250 DA', { ...summary, allDebtors: [...summary.allDebtors, { id: cle, name: 'Ahmed Salhi', balanceDa: 500 }] }, cle), null);
  });
  it('restaure seulement un aperçu strictement valide, avec la même clé', () => {
    const p = prepareCreditPreview('Ahmed Benali a payé 250 DA', summary, cle)!;
    assert.deepEqual(parseCreditPreview(JSON.stringify({ ...p, attempted: true })), { ...p, attempted: true });
    assert.equal(parseCreditPreview(JSON.stringify({ ...p, montantDa: -1 })), null);
    assert.equal(parseCreditPreview(JSON.stringify({ ...p, cle: 'x' })), null);
    assert.equal(parseCreditPreview('{'), null);
  });
});
