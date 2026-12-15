import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enqueueOfflineOp, syncOfflineOps, retryOfflineOp, dismissOfflineOp, projectableOfflineOps, parseOfflineOps, OFFLINE_OPS_STORAGE_KEY } from '../src/lib/offline-ops-queue.ts';
const id = {clientId:'tenant', authUserId:'alice'};
function storage() { const m=new Map(); return {getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,String(v)),removeItem:k=>m.delete(k)}; }
const entry=(kind,payload,authUserId='alice')=>({kind,payload,scopeKey:'tenant',authUserId,label:kind});
const rows=s=>parseOfflineOps(s.getItem(OFFLINE_OPS_STORAGE_KEY)).items;
test('refus confirmé isolé : opérations indépendantes synchronisées, réception bloquée', async()=>{
 const s=storage(); const transfer=await enqueueOfflineOp(entry('transfert',{id:'bon'}),s);
 const receipt=await enqueueOfflineOp(entry('reception',{id:'bon',type:'bon'}),s);
 await enqueueOfflineOp(entry('dette',{id:'facture'}),s);
 const calls=[];
 const result=await syncOfflineOps(id,async op=>{calls.push(op.kind); return op.id===transfer.id ? {ok:false,permanent:true,erreur:'Refus métier'} : {ok:true,operationId:op.id};},s);
 assert.deepEqual(calls,['transfert','dette']); assert.deepEqual(result,{synced:1,failed:1,pausedAuth:0,remaining:2});
 assert.equal(rows(s).find(op=>op.id===transfer.id).status,'failed');
 await assert.rejects(dismissOfflineOp(id,transfer.id,s),/réception dépend/);
 assert.equal(await dismissOfflineOp(id,receipt.id,s),false);
 assert.equal(await retryOfflineOp({clientId:'tenant',authUserId:'bob'},transfer.id,s),false);
 assert.equal(await retryOfflineOp(id,transfer.id,s),true);
 const resent=[]; await syncOfflineOps(id,async op=>{resent.push(op.id); return {ok:true,operationId:op.id};},s);
 assert.deepEqual(resent,[transfer.id,receipt.id]); assert.equal(rows(s).length,0);
});
test('résultat inconnu, mauvais accusé ou erreur non classifiée : arrêt et aucune suppression', async()=>{
 for (const ack of [{ok:false,erreur:'Refus non classifié'},{ok:true,operationId:'incorrect'},{ok:false,permanent:true,transient:true}]) {
  const s=storage();const first=await enqueueOfflineOp(entry('dette',{id:'a'}),s); await enqueueOfflineOp(entry('crm',{id:'b'}),s);
  const calls=[];const result=await syncOfflineOps(id,async op=>{calls.push(op.id);return ack;},s);
  assert.deepEqual(calls,[first.id]);assert.equal(result.failed,0);assert.equal(rows(s).length,2);
  assert.equal(await dismissOfflineOp(id,first.id,s),false);
 }
});
test('un départ d’un autre compte bloque sa réception',async()=>{
 const s=storage(); const transfer=await enqueueOfflineOp(entry('transfert',{id:'bon'},'bob'),s);
 const receipt=await enqueueOfflineOp(entry('reception',{id:'bon',type:'bon'}),s);
 let calls=0;await syncOfflineOps(id,async op=>{calls++;return {ok:true,operationId:op.id}},s);
 assert.equal(calls,0);assert.deepEqual(rows(s).map(r=>r.id),[transfer.id,receipt.id]);
 await syncOfflineOps({clientId:'tenant',authUserId:'bob'},async op=>({ok:true,operationId:op.id}),s);
 await syncOfflineOps(id,async op=>({ok:true,operationId:op.id}),s);assert.equal(rows(s).length,0);
});


test('déduplication : les identifiants imbriqués restent dans la signature métier', async()=>{
 const s=storage();
 const first=await enqueueOfflineOp(entry('reception',{id:'op-1',type:'achat',commandeId:'bc-1',receptions:[{article:{id:'article-A'},qte:2}]}),s);
 const same=await enqueueOfflineOp(entry('reception',{id:'op-2',commandeId:'bc-1',type:'achat',receptions:[{qte:2,article:{id:'article-A'}}]}),s);
 assert.equal(same.id,first.id);
 await assert.rejects(enqueueOfflineOp(entry('reception',{id:'op-3',type:'achat',commandeId:'bc-1',receptions:[{article:{id:'article-B'},qte:2}]}),s),/déjà en attente/);
 assert.equal(rows(s).length,1);
});


test('projection du cache : les refus et leurs dépendances restent isolés', async()=>{
 const s=storage();
 const transfer=await enqueueOfflineOp(entry('transfert',{id:'bon'}),s);
 await enqueueOfflineOp(entry('reception',{id:'bon',type:'bon'}),s);
 const independent=await enqueueOfflineOp(entry('dette',{id:'facture'}),s);
 await syncOfflineOps(id,async op=>op.id===transfer.id?{ok:false,permanent:true,erreur:'Refus'}:{ok:false,erreur:'Attente'},s);
 const snapshot=parseOfflineOps(s.getItem(OFFLINE_OPS_STORAGE_KEY));
 assert.deepEqual(projectableOfflineOps(snapshot,id).map(op=>op.id),[independent.id]);
 assert.equal(rows(s).length,3);
 await retryOfflineOp(id,transfer.id,s);
 assert.equal(projectableOfflineOps(parseOfflineOps(s.getItem(OFFLINE_OPS_STORAGE_KEY)),id).length,3);
});
