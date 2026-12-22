// RT-06 : cloisonnement du stockage navigateur sur poste partagé.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  scopedStorageKey,
  isSensitiveStorageKey,
  purgeSensitiveStorage,
  stripOwnerSecretsForLocalCache,
  SENSITIVE_STORAGE_PREFIXES,
} from '../src/lib/client-storage-isolation.ts';

function fauxStorage(cles) {
  const map = new Map(cles.map((k) => [k, 'valeur']));
  return {
    get length() { return map.size; },
    key(i) { return [...map.keys()][i] ?? null; },
    removeItem(k) { map.delete(k); },
    _map: map,
  };
}

test('scopedStorageKey : scope client/utilisateur/rôle et assainissement', () => {
  assert.equal(
    scopedStorageKey('patisgest.cache', { clientId: 'c1', authUserId: 'u1', role: 'vendeur' }),
    'patisgest.cache:~c1:~u1:~vendeur',
  );
  // Segments vides ou invalides -> replis anonymes.
  assert.equal(
    scopedStorageKey('p', { clientId: null, authUserId: '', role: undefined }),
    'p:anon-client:anon-user:unknown',
  );
  // Les séparateurs sont encodés, jamais supprimés.
  assert.equal(
    scopedStorageKey('p', { clientId: 'a:b/c', authUserId: 'u 1', role: 'proprio!' }),
    'p:~a%3Ab%2Fc:~u%201:~proprio!',
  );
});

test('isSensitiveStorageKey : préfixes sensibles, insensible à la casse', () => {
  assert.ok(isSensitiveStorageKey('patisgest_salaires_janvier'));
  assert.ok(isSensitiveStorageKey('PATISGEST-SIG-HISTORY'));
  assert.ok(isSensitiveStorageKey('patisgest-bank-balance'));
  assert.ok(isSensitiveStorageKey('patisgest_owner_settings'));
  assert.equal(isSensitiveStorageKey('patisgest.lang'), false);
  assert.equal(isSensitiveStorageKey('patisgest.theme'), false);
  assert.equal(isSensitiveStorageKey('autre-app'), false);
  assert.ok(SENSITIVE_STORAGE_PREFIXES.length >= 20);
});

test('purgeSensitiveStorage : supprime uniquement les clés sensibles', () => {
  const st = fauxStorage([
    'patisgest.lang',
    'patisgest_salaires_2026',
    'patisgest.theme',
    'patisgest-sig-history',
    'patisgest_pos_queue',
  ]);
  const supprimees = purgeSensitiveStorage(st);
  assert.deepEqual(supprimees.sort(), [
    'patisgest_salaires_2026',
    'patisgest-sig-history',
  ].sort());
  assert.ok(st._map.has('patisgest.lang'));
  assert.ok(st._map.has('patisgest.theme'));
  assert.equal(st._map.size, 3);
  assert.ok(st._map.has('patisgest_pos_queue'));
});

test('purgeSensitiveStorage : stockage nul ou clé récalcitrante', () => {
  assert.deepEqual(purgeSensitiveStorage(null), []);
  assert.deepEqual(purgeSensitiveStorage(undefined), []);
  const st = fauxStorage(['patisgest_salaires_x']);
  st.removeItem = () => { throw new Error('verrouillé'); };
  // Une clé récalcitrante ne fait pas échouer la purge.
  assert.deepEqual(purgeSensitiveStorage(st), []);
});

test('stripOwnerSecretsForLocalCache : zéro les secrets sans muter l’original', () => {
  const original = {
    bankBalanceDa: 500000,
    monthlySalariesDa: 120000,
    employees: [
      { nom: 'A', baseSalaryDa: 40000, salaireBaseDa: 40000 },
      { nom: 'B', baseSalaryDa: 30000 },
      'non-objet',
    ],
    autreChamp: 'conservé',
  };
  const nettoye = stripOwnerSecretsForLocalCache(original);
  assert.equal(nettoye.bankBalanceDa, 0);
  assert.equal(nettoye.monthlySalariesDa, 0);
  assert.equal(nettoye.employees[0].baseSalaryDa, 0);
  assert.equal(nettoye.employees[0].salaireBaseDa, 0);
  assert.equal(nettoye.employees[1].baseSalaryDa, 0);
  assert.equal(nettoye.employees[2], 'non-objet');
  assert.equal(nettoye.autreChamp, 'conservé');
  // L'original est intact.
  assert.equal(original.bankBalanceDa, 500000);
  assert.equal(original.employees[0].baseSalaryDa, 40000);
});


test('clés distinctes même avec séparateurs ou noms de replis', () => {
  const scope = clientId => scopedStorageKey('p', {clientId});
  assert.notEqual(scope('a:b'), scope('ab'));
  assert.notEqual(scope('anon-client'), scope(null));
  assert.notEqual(scope('a%3Ab'), scope('a:b'));
});

test('les files de ventes, clôtures et avoirs ne sont jamais des caches purgeables', () => {
  for (const key of ['patisgest_pos_queue', 'patisgest_closing_queue', 'patisgest_avoir_queue']) {
    assert.equal(isSensitiveStorageKey(key), false);
  }
});
