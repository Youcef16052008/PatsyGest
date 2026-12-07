import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installer, session, fauxClient } from './harness-execution.mjs';
import { assistantModulesAutorises } from '../src/lib/assistant/access.ts';
const { getPatiCockpitAction } = await import('../src/lib/assistant/actions-assistant.ts');

test('assistant : réservé au propriétaire authentifié et cloud', async () => {
  for (const context of [null, session({ role: 'vendeur' }), session({ role: 'labo' }), session({ mode: 'pilote-local' })]) {
    const client = fauxClient(); installer({ session: context, client });
    const result = await getPatiCockpitAction();
    assert.equal(result.ok, false);
    assert.equal(client.appels.length, 0);
  }
});

test('assistant : modules requis activés, refus en cas de panne ou désactivation', async () => {
  assert.equal(assistantModulesAutorises(null), false);
  assert.equal(assistantModulesAutorises(new Set()), true);
  for (const moduleName of ['caisse', 'cloture', 'stocks', 'recettes', 'simulation', 'cake-design']) {
    assert.equal(assistantModulesAutorises(new Set([moduleName])), false);
    const client = fauxClient({rpc: () => ({data: [moduleName], error: null})});
    installer({ session: session(), client });
    const result = await getPatiCockpitAction();
    assert.equal(result.ok, false);
    assert.equal(client.appels.filter(a => a.op === 'from').length, 0);
  }
  const client = fauxClient({rpc: () => ({data: null, error: {message: 'offline'}})});
  installer({ session: session(), client });
  assert.equal((await getPatiCockpitAction()).ok, false);
  assert.equal(client.appels.filter(a => a.op === 'from').length, 0);
});

test('assistant : confirmation propriétaire et session exacte, RPC unique et rejeu', async () => {
  const { confirmerReglementPati } = await import('../src/lib/assistant/actions-assistant.ts');
  process.env.PATISGEST_ASSISTANT_CREDIT_V68_WRITES = '1';
  const ctx = session();
  const input = { clientId: ctx.clientId, authUserId: ctx.authUserId, cle: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', creditId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', montantDa: 25.5 };
  for (const context of [null, session({ role: 'vendeur' }), session({ mode: 'pilote-local' }), session({clientId: '99999999-9999-4999-8999-999999999999'})]) {
    const client = fauxClient(); installer({ session: context, client });
    assert.equal((await confirmerReglementPati(input)).ok, false);
    assert.equal(client.appels.length, 0);
  }
  for (const inputBad of [{ ...input, montantDa: 0 }, { ...input, montantDa: 3.123 }, { ...input, creditId: 'invalide' }]) {
    const client = fauxClient(); installer({ session: ctx, client });
    assert.equal((await confirmerReglementPati(inputBad)).ok, false);
    assert.equal(client.appels.length, 0);
  }
  const client = fauxClient({ rpc: name => name === 'mes_modules_desactives' ? {data: [], error: null} : {data: {duplicate: true}, error: null} });
  installer({ session: ctx, client });
  assert.deepEqual(await confirmerReglementPati(input), {ok: true, duplicate: true});
  const calls = client.appels.filter(x => x.op === 'rpc');
  assert.deepEqual(calls.map(x => x.nom), ['mes_modules_desactives', 'pati_regler_credit']);
  assert.equal(calls[1].args.p_cle, input.cle);
  assert.equal(calls[1].args.p_client_attendu, ctx.clientId);
});

test('assistant 68 : flag explicite et modules requis avant tout règlement', async () => {
  const { confirmerReglementPati } = await import('../src/lib/assistant/actions-assistant.ts');
  const ctx = session();
  const input = { clientId: ctx.clientId, authUserId: ctx.authUserId, cle: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', creditId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', montantDa: 25 };
  delete process.env.PATISGEST_ASSISTANT_CREDIT_V68_WRITES;
  let db = fauxClient(); installer({ session:ctx, client:db });
  assert.equal((await confirmerReglementPati(input)).ok, false);
  assert.equal(db.appels.length, 0);
  process.env.PATISGEST_ASSISTANT_CREDIT_V68_WRITES = '1';
  db = fauxClient({rpc: () => ({data: ['caisse'], error: null})}); installer({session:ctx, client:db});
  assert.equal((await confirmerReglementPati(input)).ok, false);
  assert.deepEqual(db.appels.filter(a => a.op === 'rpc').map(a => a.nom), ['mes_modules_desactives']);
});
