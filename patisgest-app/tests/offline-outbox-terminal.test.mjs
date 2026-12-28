import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  enqueueOfflineOp,
  syncOfflineOps,
  MAX_TENTATIVES_SYNC,
  MESSAGE_NON_CONFIRMEE_FINALE,
} from '../src/lib/offline-outbox.ts';

const IDENTITE = { clientId: 'client-a', authUserId: 'user-1' };

function storeVide() {
  const data = new Map();
  return {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => { data.set(k, String(v)); },
    _data: data,
  };
}

function opCloture(payload = { type: 'tiroir', siteId: 's1', date: '2026-12-26' }, extra = {}) {
  return {
    kind: 'cloture', label: 'Clôture test', payload,
    scopeKey: IDENTITE.clientId, authUserId: IDENTITE.authUserId,
    ...extra,
  };
}

test('S11-F003 : un accusé ok sans operationId reste en attente sous le plafond (attempts++)', async () => {
  const storage = storeVide();
  const op = await enqueueOfflineOp(opCloture(), storage);
  const resultat = await syncOfflineOps(IDENTITE, async () => ({ ok: true }), storage);
  assert.equal(resultat.synced, 0);
  const restantes = JSON.parse(storage.getItem('patisgest.offline_ops.v1'));
  assert.equal(restantes.length, 1);
  assert.equal(restantes[0].status, 'pending');
  assert.equal(restantes[0].attempts, op.attempts + 1);
});

test('S11-F003 (état terminal) : au plafond d\'essais, l\'opération non confirmée passe en dead-letter visible', async () => {
  const storage = storeVide();
  // On sème une opération déjà à MAX-1 essais : la prochaine tentative non
  // confirmée doit la basculer en `failed` (état terminal, jamais re-enqueue
  // automatique), avec un message d'inspection explicite.
  await enqueueOfflineOp(opCloture({ type: 'tiroir', siteId: 's1', date: '2026-12-25' }), storage);
  const brutes = JSON.parse(storage.getItem('patisgest.offline_ops.v1'));
  brutes[0].attempts = MAX_TENTATIVES_SYNC - 1;
  storage.setItem('patisgest.offline_ops.v1', JSON.stringify(brutes));

  const resultat = await syncOfflineOps(IDENTITE, async () => ({ ok: true }), storage);
  assert.equal(resultat.synced, 0);
  assert.equal(resultat.failed, 1, 'l\'opération terminale est comptée en échec');
  const restantes = JSON.parse(storage.getItem('patisgest.offline_ops.v1'));
  assert.equal(restantes[0].status, 'failed', 'état terminal (avant correctif : pending infini)');
  assert.equal(restantes[0].lastError, MESSAGE_NON_CONFIRMEE_FINALE);
  assert.equal(restantes[0].attempts, MAX_TENTATIVES_SYNC);

  // Le sync suivant ne la rejoue PAS (les failed sont exclus de la boucle).
  const second = await syncOfflineOps(IDENTITE, async () => ({ ok: true }), storage);
  assert.equal(second.synced, 0);
  assert.equal(second.failed, 0);
});

test('S11-F003 : le même plafond s\'applique au chemin « résultat non confirmé » (erreur réseau)', async () => {
  const storage = storeVide();
  await enqueueOfflineOp(opCloture({ type: 'tiroir', siteId: 's2', date: '2026-12-24' }), storage);
  const brutes = JSON.parse(storage.getItem('patisgest.offline_ops.v1'));
  brutes[0].attempts = MAX_TENTATIVES_SYNC - 1;
  storage.setItem('patisgest.offline_ops.v1', JSON.stringify(brutes));

  await syncOfflineOps(IDENTITE, async () => ({ ok: false, transient: true, erreur: 'réseau indisponible' }), storage);
  const restantes = JSON.parse(storage.getItem('patisgest.offline_ops.v1'));
  assert.equal(restantes[0].status, 'failed');
  assert.equal(restantes[0].lastError, MESSAGE_NON_CONFIRMEE_FINALE);
});

test('S11-F001 : un quota plein à l\'écriture produit une erreur explicite (pas une DOMException brute)', async () => {
  const storage = {
    getItem: () => null,
    setItem: () => {
      const err = new Error('localStorage quota exceeded');
      err.name = 'QuotaExceededError';
      throw err;
    },
  };
  await assert.rejects(
    () => enqueueOfflineOp(opCloture(), storage),
    /Stockage local de l'appareil plein/,
    'message opérateur visible',
  );
});
