import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installer, session, fauxClient } from './harness-execution.mjs';
const { receiveColisage } = await import('../src/lib/actions-stock.ts');
const articleId = '66666666-6666-4666-8666-666666666602';
const siteId = '22222222-2222-4222-8222-222222222202';
const input = { articleId, numero: 'VRAC-TEST', qte: 100, pu: 45 };

test('colisage : identité et rôle revérifiés, validation et coût unitaire', async () => {
  const ctx = session();
  for (const bad of [null, session({ role: 'vendeur' }), session({ mode: 'pilote-local' }), session({ clientId: siteId })]) {
    const client = fauxClient(); installer({ session: bad, client });
    assert.equal((await receiveColisage(ctx.clientId, ctx.authUserId, siteId, input)).ok, false);
    assert.equal(client.appels.length, 0);
  }
  for (const role of ['proprietaire', 'labo']) {
    const client = fauxClient(); installer({ session: session({ role }), client });
    const result = await receiveColisage(ctx.clientId, ctx.authUserId, siteId, input);
    assert.equal(result.ok, true);
    const rpc = client.appels.find(a => a.op === 'rpc');
    assert.equal(rpc.nom, 'receptionner_lot');
    assert.equal(rpc.args.p_qte, 100);
    assert.equal(rpc.args.p_pu, role === 'labo' ? 0 : 45);
  }
  const client = fauxClient(); installer({ session: ctx, client });
  assert.equal((await receiveColisage(ctx.clientId, ctx.authUserId, siteId, { ...input, qte: -1 })).ok, false);
  assert.equal(client.appels.filter(a => a.op === 'rpc').length, 0);
});
