import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resoudreStatutEssaiSurTimeout as resolve, GRACE_CACHE_ESSAI_MS } from '../src/lib/trial-timeout-policy.ts';

const now = Date.parse('2026-12-13T12:00:00Z');
const status = {clientId:'c1',statutAbonnement:'essai',verrouille:false,joursRestants:1,essaiFinAt:'2026-12-14T12:00:00Z'};
const entry = (s=status, verifiedAtMs=now) => ({status:s,verifiedAtMs});

test('essai : réponse fraîche prioritaire, absence de cache indisponible', () => {
  assert.equal(resolve(status,entry({...status,verrouille:true}),now),status);
  assert.equal(resolve(null,undefined,now),null);
});

test('essai : panne ne déverrouille ni suspension ni verrou confirmé', () => {
  for (const s of [{...status,verrouille:true},{...status,statutAbonnement:'suspendu'}]) {
    const resolved=resolve(null,entry(s,now-86400000),now);
    assert.equal(resolved.verrouille,true);
    assert.equal(resolved.joursRestants,0);
    assert.equal(s.joursRestants,1,'cache original non muté');
  }
});

test('essai : échéance atteinte ou illisible verrouillée même pendant la grâce', () => {
  for (const end of ['2026-12-13T12:00:00Z','2026-12-12T00:00:00Z','illisible']) {
    assert.equal(resolve(null,entry({...status,essaiFinAt:end}),now).verrouille,true);
  }
});

test('essai : fenêtre bornée, horloge reculée et valeurs non finies refusées', () => {
  assert.equal(resolve(null,entry(status,now-GRACE_CACHE_ESSAI_MS),now),status);
  assert.equal(resolve(null,entry(status,now-GRACE_CACHE_ESSAI_MS-1),now),null);
  assert.equal(resolve(null,entry(status,now+1),now),null);
  assert.equal(resolve(null,entry(status,NaN),now),null);
  assert.equal(resolve(null,entry(),now,Infinity),null);
});

test('payé : grâce bornée sans tenir compte de l’ancienne date d’essai', () => {
  const paid={...status,statutAbonnement:'paye',essaiFinAt:'2020-01-01'};
  assert.equal(resolve(null,entry(paid),now),paid);
  assert.equal(resolve(null,entry(paid,now-GRACE_CACHE_ESSAI_MS-1),now),null);
});
