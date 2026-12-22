import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installer, session, fauxClient } from './harness-execution.mjs';

/*
 * `updateRawMaterialPurchasePriceAction` — coût d'achat d'une matière.
 *
 * L'action faisait DEUX écritures séquentielles (lots actifs, puis
 * `historique_prix`) et compensait mal : si la seconde échouait, les lots
 * portaient déjà le nouveau coût sans ligne d'historique — c'est écrit noir sur
 * blanc dans son ancien message (« Vérifiez leurs coûts »). La migration 69
 * fournit `maj_prix_achat_matiere` qui fait les deux dans une transaction.
 *
 * On vérifie donc : (1) une seule RPC, (2) aucune écriture directe sur `lots` ou
 * `historique_prix`, (3) un refus métier remonte un message, (4) un résultat
 * inattendu n'est jamais présenté comme un succès.
 */

const { updateRawMaterialPurchasePriceAction } = await import('../src/lib/actions-couts.ts');

const MATIERE = '123e4567-e89b-42d3-a456-426614174000';

function formulaire({ articleId = MATIERE, pu = '450' } = {}) {
  const fd = new FormData();
  fd.set('articleId', articleId);
  fd.set('pu', pu);
  return fd;
}

const PROPRIETAIRE = session({ role: 'proprietaire' });

test('coût matière : une seule RPC, plus d’écritures séparées', async () => {
  const client = fauxClient({ rpc: () => ({ data: { article_id: MATIERE, lots_mis_a_jour: 3, pu: 450 }, error: null }) });
  installer({ session: PROPRIETAIRE, client });
  const r = await updateRawMaterialPurchasePriceAction({}, formulaire());
  assert.equal(r.erreur, undefined, JSON.stringify(r));
  assert.match(String(r.succes), /3 lot\(s\)/);

  const rpcs = client.appels.filter((a) => a.op === 'rpc');
  assert.equal(rpcs.length, 1, 'une seule RPC attendue');
  assert.equal(rpcs[0].nom, 'maj_prix_achat_matiere');
  assert.equal(rpcs[0].args.p_article_id, MATIERE);
  assert.equal(rpcs[0].args.p_nouveau_pu, 450);

  // Aucune écriture directe : c'est tout l'intérêt de la migration 69.
  const ecritures = client.appels.filter((a) => a.op === 'update' || a.op === 'insert' || a.op === 'upsert');
  assert.deepEqual(ecritures, [], `écritures directes inattendues : ${JSON.stringify(ecritures)}`);
});

test('coût matière : le prix est arrondi au centime avant l’appel', async () => {
  const client = fauxClient({ rpc: () => ({ data: { lots_mis_a_jour: 0 }, error: null }) });
  installer({ session: PROPRIETAIRE, client });
  await updateRawMaterialPurchasePriceAction({}, formulaire({ pu: '449.999' }));
  const rpc = client.appels.find((a) => a.op === 'rpc');
  assert.equal(rpc.args.p_nouveau_pu, 450);
});

test('coût matière : un refus de la base remonte un message, pas un succès', async () => {
  const client = fauxClient({
    rpc: () => ({ data: null, error: { code: 'P0001', message: "Article ou prix d'achat invalide." } }),
  });
  installer({ session: PROPRIETAIRE, client });
  const r = await updateRawMaterialPurchasePriceAction({}, formulaire());
  assert.equal(r.succes, undefined);
  assert.ok(r.erreur);
  assert.doesNotMatch(String(r.erreur), /SQLSTATE|relation|column/i, 'aucun détail technique ne doit fuiter');
});

test('coût matière : un résultat sans compteur n’est pas annoncé comme réussi', async () => {
  const client = fauxClient({ rpc: () => ({ data: {}, error: null }) });
  installer({ session: PROPRIETAIRE, client });
  const r = await updateRawMaterialPurchasePriceAction({}, formulaire());
  assert.equal(r.succes, undefined);
  assert.match(String(r.erreur), /non confirmé/i);
});

test('coût matière : saisie invalide refusée avant toute écriture', async () => {
  const client = fauxClient({ rpc: () => ({ data: {}, error: null }) });
  installer({ session: PROPRIETAIRE, client });
  for (const fd of [
    formulaire({ articleId: 'pas-un-uuid' }),
    formulaire({ pu: '' }),
    formulaire({ pu: '-1' }),
    formulaire({ pu: 'NaN' }),
    formulaire({ pu: '100000001' }),
  ]) {
    const r = await updateRawMaterialPurchasePriceAction({}, fd);
    assert.ok(r.erreur, 'une saisie invalide doit être refusée');
  }
  assert.deepEqual(client.appels, [], 'la base ne doit pas être appelée sur une saisie invalide');
});

test('coût matière : un rôle non propriétaire est refusé sans appel base', async () => {
  for (const role of ['labo', 'vendeur']) {
    const client = fauxClient({ rpc: () => ({ data: {}, error: null }) });
    installer({ session: session({ role }), client });
    const r = await updateRawMaterialPurchasePriceAction({}, formulaire());
    assert.match(String(r.erreur), /propriétaire/i);
    assert.deepEqual(client.appels, [], `${role} ne doit rien écrire`);
  }
});
