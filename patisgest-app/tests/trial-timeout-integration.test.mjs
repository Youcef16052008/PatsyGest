import { test, mock } from 'node:test';
import assert from 'node:assert/strict';

let session='A', calls=0, mode='ok', cookieOverride=null;
let current={client_id:'client-A',client_nom:'A',statut_abonnement:'suspendu',verrouille:true,essai_fin_at:'2026-12-01T00:00:00Z'};
mock.module(new URL('./mocks/next-stubs.mjs',import.meta.url).href, {namedExports:{
  cookies:async()=>({getAll:()=>cookieOverride ?? (session ? [{name:'sb-test-auth-token',value:session}] : [])}),
}});
mock.module(new URL('../src/lib/supabase/server.ts',import.meta.url).href,{namedExports:{
  createClient:async()=>({rpc:async()=>{
    calls++;
    if(mode==='pending') return new Promise(()=>{});
    if(mode==='error') return {data:null,error:{message:'réseau'}};
    return {data:current,error:null};
  }}),
}});
const {lireStatutEssaiPartage:read,reinitialiserStatutEssaiPartage:reset}=await import('../src/lib/trial-server.ts');

test('timeout intégré : verrou conservé, sessions isolées, réponse fraîche et cache anonyme',async()=>{
  reset(15);
  const locked=await read();
  assert.equal(locked.clientId,'client-A');
  assert.equal(locked.verrouille,true);
  mode='pending';
  assert.equal((await read()).verrouille,true,'timeout ne déverrouille pas A');
  session='B';
  assert.equal(await read(),null,'B ne doit pas recevoir le cache de A');
  session='A'; mode='error';
  assert.equal((await read()).verrouille,true,'erreur RPC ne déverrouille pas A');
  mode='ok'; current={...current,statut_abonnement:'paye',verrouille:false};
  assert.equal((await read()).verrouille,false,'réponse fraîche de paiement prioritaire');
  mode='error';
  assert.equal((await read()).verrouille,false,'paiement conservé pendant grâce');
  session=''; mode='ok'; await read(); mode='error';
  assert.equal(await read(),null,'aucun cache partagé entre requêtes anonymes');
  assert.ok(calls>=8);
  reset();
});

test('cookies fractionnés : ordre stable, changement de jeton isolé et noms voisins exclus', async () => {
  reset(15);
  cookieOverride=[{name:'sb-test-auth-token.1',value:'partie-1'},{name:'sb-test-auth-token.0',value:'partie-0'}];
  mode='ok'; current={...current,statut_abonnement:'suspendu',verrouille:true};
  await read();
  cookieOverride.reverse(); mode='error';
  assert.equal((await read()).verrouille,true,'ordre des morceaux ne doit pas changer la session');
  cookieOverride=[...cookieOverride,{name:'sb-test-auth-token-code-verifier',value:'autre'}];
  assert.equal((await read()).verrouille,true,'PKCE verifier ne doit pas changer la clé');
  cookieOverride=[{name:'sb-test-auth-token.0',value:'autre-jeton'}];
  assert.equal(await read(),null,'autre jeton ne doit pas recevoir le statut précédent');
  cookieOverride=null; reset();
});

test('requêtes sans cookie : aucune promesse partagée entre identités inconnues', async () => {
  reset(15); session=''; cookieOverride=null; mode='pending';
  const before=calls;
  assert.deepEqual(await Promise.all([read(),read()]),[null,null]);
  assert.equal(calls-before,2);
  reset();
});

test('requêtes identifiées : déduplication en vol et libération après timeout', async () => {
  reset(15); session='C'; cookieOverride=null; mode='pending';
  const before=calls;
  assert.deepEqual(await Promise.all([read(),read()]),[null,null]);
  assert.equal(calls-before,1,'une seule RPC par cookie identifié en vol');
  await read();
  assert.equal(calls-before,2,'le timeout libère la promesse');
  reset();
});
