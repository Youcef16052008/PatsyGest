import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installer, session, fauxClient } from './harness-execution.mjs';

const { appliquerInventairePhysiqueAction } = await import('../src/lib/actions-stock.ts');
const site = '22222222-2222-4222-8222-222222222222';
const article = '33333333-3333-4333-8333-333333333333';
const operation = '44444444-4444-4444-8444-444444444444';
const form = (lines = [{ articleId: article, countedQty: 2, varianceQty: -1 }], options = {}) => {
  const fd = new FormData(); fd.set('adjustments', JSON.stringify(lines)); fd.set('siteId', options.site ?? site); fd.set('operationId', options.operation ?? operation); return fd;
};

test('inventaire action : vendeur, mode local, UUID, doublons et précision refusés sans RPC', async () => {
  for (const ctx of [null, session({ role: 'vendeur' }), session({ mode: 'pilote-local' })]) {
    const db = fauxClient(); installer({ session: ctx, client: db });
    assert.ok((await appliquerInventairePhysiqueAction({}, form())).erreur); assert.equal(db.appels.length, 0);
  }
  const db = fauxClient(); installer({ session: session(), client: db });
  for (const fd of [form([], {}), form([{ articleId: article, countedQty: 2, varianceQty: 0 }]), form([{ articleId: article, countedQty: 2, varianceQty: 1.00001 }]), form([{ articleId: article, countedQty: 2, varianceQty: 1 }, { articleId: article, countedQty: 3, varianceQty: 1 }]), form(undefined, { operation: 'invalid' })]) assert.ok((await appliquerInventairePhysiqueAction({}, fd)).erreur);
  assert.equal(db.appels.length, 0);
});

test('inventaire action : unique RPC de lot, site et référence identiques au rejeu', async () => {
  let calls = 0;
  const db = fauxClient({ rpc: () => ({ data: { ok: true, count: 1, duplicate: calls++ > 0 }, error: null }) });
  installer({ session: session({ role: 'labo' }), client: db });
  assert.match((await appliquerInventairePhysiqueAction({}, form())).succes, /1 article/);
  assert.match((await appliquerInventairePhysiqueAction({}, form())).succes, /déjà enregistré/);
  assert.deepEqual(db.appels.filter(a => a.op === 'rpc'), [
    { op: 'rpc', nom: 'appliquer_inventaire_physique_lot', args: { p_site_id: site, p_lignes: [{ articleId: article, delta: -1 }], p_operation_id: operation, p_motif: 'Inventaire physique' } },
    { op: 'rpc', nom: 'appliquer_inventaire_physique_lot', args: { p_site_id: site, p_lignes: [{ articleId: article, delta: -1 }], p_operation_id: operation, p_motif: 'Inventaire physique' } },
  ]);
});

test('inventaire action : aucun repli par article ni succès en cas de réponse incertaine', async () => {
  for (const response of [{ data: null, error: { code: 'PGRST202', message: 'missing' } }, { data: null, error: null }, { data: { duplicate: true, count: 0 }, error: null }, { data: null, error: { code: 'P0001', message: 'Aucun ajustement du lot applique' } }]) {
    const db = fauxClient({ rpc: () => response }); installer({ session: session(), client: db });
    assert.ok((await appliquerInventairePhysiqueAction({}, form())).erreur);
    assert.deepEqual(db.appels.filter(a => a.op === 'rpc').map(a => a.nom), ['appliquer_inventaire_physique_lot']);
  }
});
