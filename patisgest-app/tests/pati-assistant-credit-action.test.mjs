import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installer, session, fauxClient as makeClient } from './harness-execution.mjs';

const fauxClient = (opts = {}) => makeClient({ ...opts, rpc: (name, args) => name === 'mes_modules_desactives' ? {data: [], error: null} : opts.rpc ? opts.rpc(name, args) : {data: opts.data ?? null, error: opts.error ?? null} });
const scope = { clientId: session().clientId, authUserId: session().authUserId };

const { confirmPatiCreditAction } = await import('../src/lib/assistant/actions-assistant.ts');
const input = { ...scope, creditId: '44444444-4444-4444-8444-444444444444', idempotencyKey: '55555555-5555-4555-8555-555555555555', amountDa: 300 };

test('règlement assistant : arrêté par défaut, même pour le propriétaire', async () => {
  delete process.env.PATISGEST_ASSISTANT_CREDIT_WRITES;
  const db = fauxClient({ data: { id: input.creditId } }); installer({ session: session(), client: db });
  assert.equal((await confirmPatiCreditAction(input)).ok, false);
  assert.equal(db.appels.length, 0);
});

test('règlement assistant : authentification propriétaire et montant validés avant accès DB', async () => {
  process.env.PATISGEST_ASSISTANT_CREDIT_WRITES = '1';
  for (const ctx of [null, session({ mode: 'pilote-local' }), session({ role: 'vendeur' }), session({ role: 'labo' })]) {
    const db = fauxClient(); installer({ session: ctx, client: db });
    assert.equal((await confirmPatiCreditAction(input)).ok, false);
    assert.equal(db.appels.length, 0);
  }
  const db = fauxClient(); installer({ session: session(), client: db });
  assert.equal((await confirmPatiCreditAction({ ...input, amountDa: 0.001 })).ok, false);
  assert.equal(db.appels.length, 0);
});

test('règlement assistant : périmètre session et référence identique transmis à la RPC', async () => {
  process.env.PATISGEST_ASSISTANT_CREDIT_WRITES = '1';
  const db = fauxClient({ data: { id: input.creditId }, rpc: () => ({ data: { duplicate: true }, error: null, status: 200 }) });
  installer({ session: session(), client: db });
  assert.deepEqual(await confirmPatiCreditAction(input), { ok: true, duplicate: true });
  assert.ok(db.appels.some(a => a.op === 'eq' && a.args[0] === 'client_id' && a.args[1] === scope.clientId));
  const rpc = db.appels.find(a => a.op === 'rpc' && a.nom !== 'mes_modules_desactives');
  assert.equal(rpc.nom, 'pati_encaisser_credit');
  assert.deepEqual(rpc.args, { p_credit_id: input.creditId, p_montant_da: 300, p_cle: input.idempotencyKey });
});

test('règlement assistant : aucun repli en cas de RPC absente ou de réponse incertaine', async () => {
  process.env.PATISGEST_ASSISTANT_CREDIT_WRITES = '1';
  const missing = fauxClient({ data: { id: input.creditId }, rpc: () => ({ data: null, error: { code: 'PGRST202' }, status: 404 }) });
  installer({ session: session(), client: missing });
  assert.equal((await confirmPatiCreditAction(input)).ok, false);
  assert.deepEqual(missing.appels.filter(a => a.op === 'rpc' && a.nom !== 'mes_modules_desactives').map(a => a.nom), ['pati_encaisser_credit']);
  const uncertain = fauxClient({ data: { id: input.creditId }, rpc: () => ({ data: null, error: { message: 'network' }, status: 0 }) });
  installer({ session: session(), client: uncertain });
  assert.equal((await confirmPatiCreditAction(input)).uncertain, true);
});

test('aperçu réception : jamais de provisionnement automatique de site, même si la liste est vide', async () => {
  const { preparePatiStockAction } = await import('../src/lib/assistant/actions-assistant.ts');
  const db = fauxClient({ data: [] });
  installer({ session: session(), client: db });
  assert.equal((await preparePatiStockAction('Ajouter 2 sacs de farine à 2200 DA')).ok, false);
  assert.equal(db.appels.some(a => a.op === 'insert' || a.op === 'upsert'), false);
  assert.ok(db.appels.some(a => a.op === 'eq' && a.args[0] === 'client_id' && a.args[1] === session().clientId));
  assert.deepEqual(db.appels.filter(a => a.op === 'rpc' && a.nom !== 'mes_modules_desactives').map(a => a.nom), ['catalogue_liaison']);
});

test('aperçu réception : session propriétaire obligatoire', async () => {
  const { preparePatiStockAction } = await import('../src/lib/assistant/actions-assistant.ts');
  for (const ctx of [null, session({ role: 'labo' }), session({ role: 'vendeur' }), session({ mode: 'pilote-local' })]) {
    const db = fauxClient(); installer({ session: ctx, client: db });
    assert.equal((await preparePatiStockAction('Ajouter 2 sacs de farine à 2200 DA')).ok, false);
    assert.equal(db.appels.length, 0);
  }
});

test('réception assistant : drapeau, rôle et précision contrôlés avant accès DB', async () => {
  const { confirmPatiStockAction } = await import('../src/lib/assistant/actions-assistant.ts');
  const receipt = { ...scope, articleId: '33333333-3333-4333-8333-333333333333', siteId: '22222222-2222-4222-8222-222222222222', idempotencyKey: input.idempotencyKey, quantity: 50, unitPriceDa: 88 };
  delete process.env.PATISGEST_ASSISTANT_STOCK_WRITES;
  const db = fauxClient({ data: { id: receipt.articleId } }); installer({ session: session(), client: db });
  assert.equal((await confirmPatiStockAction(receipt)).ok, false); assert.equal(db.appels.length, 0);
  process.env.PATISGEST_ASSISTANT_STOCK_WRITES = '1';
  for (const ctx of [null, session({ role: 'labo' }), session({ role: 'vendeur' }), session({ mode: 'pilote-local' })]) {
    const client = fauxClient(); installer({ session: ctx, client });
    assert.equal((await confirmPatiStockAction(receipt)).ok, false); assert.equal(client.appels.length, 0);
  }
  installer({ session: session(), client: db });
  assert.equal((await confirmPatiStockAction({ ...receipt, quantity: 0.00001 })).ok, false);
  assert.equal((await confirmPatiStockAction({ ...receipt, unitPriceDa: 1.001 })).ok, false);
  assert.equal(db.appels.length, 0);
});

test('réception assistant : périmètre de session et unique RPC idempotente', async () => {
  const { confirmPatiStockAction } = await import('../src/lib/assistant/actions-assistant.ts');
  process.env.PATISGEST_ASSISTANT_STOCK_WRITES = '1';
  const receipt = { ...scope, articleId: '33333333-3333-4333-8333-333333333333', siteId: '22222222-2222-4222-8222-222222222222', idempotencyKey: input.idempotencyKey, quantity: 50, unitPriceDa: 88 };
  const db = fauxClient({ data: { id: receipt.articleId }, rpc: () => ({ data: { duplicate: true }, error: null, status: 200 }) });
  installer({ session: session(), client: db });
  assert.deepEqual(await confirmPatiStockAction(receipt), { ok: true, duplicate: true });
  assert.equal(db.appels.filter(a => a.op === 'eq' && a.args[0] === 'client_id' && a.args[1] === scope.clientId).length, 2);
  const rpc = db.appels.filter(a => a.op === 'rpc' && a.nom !== 'mes_modules_desactives');
  assert.equal(rpc.length, 1); assert.equal(rpc[0].nom, 'pati_receptionner_lot');
  assert.deepEqual(rpc[0].args, { p_article_id: receipt.articleId, p_site_id: receipt.siteId, p_qte: 50, p_pu: 88, p_dlc: null, p_cle: receipt.idempotencyKey });
  const missing = fauxClient({ data: { id: receipt.articleId }, rpc: () => ({ data: null, error: { code: 'PGRST202' }, status: 404 }) });
  installer({ session: session(), client: missing });
  assert.equal((await confirmPatiStockAction(receipt)).ok, false);
  assert.deepEqual(missing.appels.filter(a => a.op === 'rpc' && a.nom !== 'mes_modules_desactives').map(a => a.nom), ['pati_receptionner_lot']);
});

test('production et pertes : flags, session, périmètre, précision et RPC idempotentes', async () => {
  const { confirmPatiProductionAction, confirmPatiLossAction } = await import('../src/lib/assistant/actions-assistant.ts');
  const production = { ...scope, ofId: '33333333-3333-4333-8333-333333333333', quantity: 3, lotNumber: 'LOT-1', expiryDate: '2027-12-31', idempotencyKey: input.idempotencyKey };
  const loss = { ...scope, lotId: production.ofId, quantity: 2, reason: 'Invendus', idempotencyKey: input.idempotencyKey };
  delete process.env.PATISGEST_ASSISTANT_PRODUCTION_WRITES; delete process.env.PATISGEST_ASSISTANT_LOSS_WRITES;
  let db = fauxClient(); installer({ session: session(), client: db });
  assert.equal((await confirmPatiProductionAction(production)).ok,false);
  assert.equal((await confirmPatiLossAction(loss)).ok,false); assert.equal(db.appels.length,0);
  process.env.PATISGEST_ASSISTANT_PRODUCTION_WRITES='1'; process.env.PATISGEST_ASSISTANT_LOSS_WRITES='1';
  for (const ctx of [null, session({ role: 'labo' }), session({ role: 'vendeur' }), session({ mode: 'pilote-local' })]) {
    db = fauxClient(); installer({ session: ctx, client: db });
    assert.equal((await confirmPatiProductionAction(production)).ok,false);
    assert.equal((await confirmPatiLossAction(loss)).ok,false); assert.equal(db.appels.length,0);
  }
  db = fauxClient({ data: { id: production.ofId }, rpc: () => ({ data: { duplicate: true }, error: null, status: 200 }) });
  installer({ session: session(), client: db });
  assert.equal((await confirmPatiProductionAction({...production,quantity:1.0001})).ok,false);
  assert.equal((await confirmPatiProductionAction({...production,expiryDate:'2027-02-30'})).ok,false);
  assert.equal((await confirmPatiLossAction({...loss,quantity:1.00001})).ok,false);
  assert.equal(db.appels.length,0);
  assert.deepEqual(await confirmPatiProductionAction(production),{ok:true,duplicate:true});
  assert.deepEqual(await confirmPatiLossAction(loss),{ok:true,duplicate:true});
  assert.equal(db.appels.filter(a=>a.op==='eq' && a.args[0]==='client_id' && a.args[1]===scope.clientId).length,2);
  assert.deepEqual(db.appels.filter(a=>a.op==='rpc' && a.nom !== 'mes_modules_desactives').map(a=>a.nom),['pati_terminer_of','pati_declarer_perte']);
  db=fauxClient({data:{id:loss.lotId},rpc:()=>({data:null,error:{code:'PGRST202'},status:404})}); installer({session:session(),client:db});
  assert.equal((await confirmPatiLossAction(loss)).uncertain,true);
  assert.deepEqual(db.appels.filter(a=>a.op==='rpc' && a.nom !== 'mes_modules_desactives').map(a=>a.nom),['pati_declarer_perte']);
});

test('confirmations : session changée et modules indisponibles refusent les écritures', async () => {
  const { confirmPatiStockAction, confirmPatiLossAction, confirmPatiProductionAction } = await import('../src/lib/assistant/actions-assistant.ts');
  process.env.PATISGEST_ASSISTANT_CREDIT_WRITES = '1';
  process.env.PATISGEST_ASSISTANT_STOCK_WRITES = '1';
  process.env.PATISGEST_ASSISTANT_LOSS_WRITES = '1';
  process.env.PATISGEST_ASSISTANT_PRODUCTION_WRITES = '1';
  const id = '33333333-3333-4333-8333-333333333333';
  const calls = [
    [confirmPatiCreditAction, input],
    [confirmPatiStockAction, {...scope, articleId:id, siteId:id, quantity:1, unitPriceDa:1, idempotencyKey:input.idempotencyKey}],
    [confirmPatiLossAction, {...scope, lotId:id, quantity:1, reason:'Perte', idempotencyKey:input.idempotencyKey}],
    [confirmPatiProductionAction, {...scope, ofId:id, quantity:1, lotNumber:'LOT', expiryDate:'2027-12-31', idempotencyKey:input.idempotencyKey}],
  ];
  for (const [action, args] of calls) {
    let db = makeClient(); installer({session: session({clientId:'autre-tenant'}), client:db});
    assert.equal((await action(args)).ok, false); assert.equal(db.appels.length, 0);
    db = makeClient({rpc: () => ({data:['stocks'], error:null})}); installer({session:session(), client:db});
    assert.equal((await action(args)).ok, false);
    assert.deepEqual(db.appels.filter(a => a.op === 'rpc').map(a => a.nom), ['mes_modules_desactives']);
    assert.equal(db.appels.some(a => a.op === 'from'), false);
  }
});
