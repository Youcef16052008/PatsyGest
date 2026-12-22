import test from 'node:test';
import assert from 'node:assert/strict';
import {lireHistoriqueCaisse,lireVentesPeriode,lireVentesDashboard} from '../src/lib/workspace-read.ts';

// Vraie interface thenable du client PostgREST, sans appel réseau.
function dbStub(answer,rpc=async()=>({data:null,error:{code:'PGRST202'}})) {
  const calls=[];
  return {calls,rpc,from(table) {
    const q={table}; calls.push(q);
    const chain={then(resolve,reject){return Promise.resolve(answer(q)).then(resolve,reject);}};
    for(const method of ['select','eq','gte','lte','order','limit','range','overrideTypes']) {
      chain[method]=(...args)=>{if(method!=='overrideTypes')q[method]=method==='select'?args[0]:args;return chain;};
    }
    return chain;
  }};
}
const raw={id:'ticket',site_id:'b',date_vente:'2026-12-01',created_at:'2026-12-01T10:00:00Z',total_ttc:1200,source:'caisse',mode_paiement:'cheque_virement',vente_a_credit:true,lignes:[{articleId:'cake',qty:4,totalTTC:1200}]};
const noCredit=()=>{const row={...raw};delete row.vente_a_credit;return row;};

test('lectures caisse : un crédit garde son CA mais jamais le mode virement/espèces',async()=>{
  const db=dbStub(()=>({data:[raw],error:null}));
  const history=await lireHistoriqueCaisse(db,'tenant',[],[{id:'b',label:'Centre'}]);
  const period=await lireVentesPeriode(db,'tenant','2026-11-01','2026-12-01');
  assert.equal(history[0].modePaiement,'credit');
  assert.equal(history[0].site,'Centre');
  assert.equal(period.rows[0].modePaiement,'credit');
  assert.equal(period.rows[0].totalTTC,1200);
  assert.deepEqual(period.rows[0].lignes,[{articleId:'cake',qty:4,totalTTC:1200}]);
  assert.ok(db.calls.every(q=>q.select.includes('vente_a_credit')));
});

test('migration absente : historique et période retentent sans vente_a_credit ni faux crédit',async()=>{
  for(const code of ['42703','PGRST204']) {
    const db=dbStub(q=>q.select.includes('vente_a_credit')?{data:null,error:{code}}:{data:[noCredit()],error:null});
    const history=await lireHistoriqueCaisse(db,'tenant',[],[]);
    const period=await lireVentesPeriode(db,'tenant','2026-11-01','2026-12-01');
    assert.equal(history[0].modePaiement,'cheque_virement');
    assert.equal(period.rows[0].modePaiement,'cheque_virement');
    assert.equal(period.truncated,false);
    assert.equal(db.calls.length,4,'une seule reprise par lecture');
    assert.ok(!db.calls[1].select.includes('vente_a_credit'));
  }
});

test('ancien mode absent ou refus RLS : replis bornés, jamais de résultat partiel après erreur',async()=>{
  const db=dbStub(q=>q.select.includes('mode_paiement')?{data:null,error:{code:'42703'}}:{data:[{...noCredit(),mode_paiement:undefined}],error:null});
  assert.equal((await lireHistoriqueCaisse(db,'tenant',[],[]))[0].modePaiement,null);
  assert.equal((await lireVentesPeriode(db,'tenant','2026-11-01')).rows[0].modePaiement,null);
  assert.equal(db.calls.length,6);
  const denied=dbStub(()=>({data:null,error:{code:'42501'}}));
  assert.equal(await lireVentesPeriode(denied,'tenant','2026-11-01'),null);
  assert.equal(denied.calls.length,1);
});

test('dashboard : agrégat 20 005 tickets, aucun accès brut et aucune duplication du CA produit',async()=>{
  const payload={version:1,total_tickets:20005,daily:[{site_id:'b',date_vente:'2026-12-01',tickets:20005,total_ttc:240060,mode_paiement:'credit',shift:'matin'}],products:[{site_id:'b',date_vente:'2026-12-01',article_id:'cake',qty:60015,total_ttc:240060}]};
  const db=dbStub(()=>{throw new Error('Ne pas charger 20 005 tickets');},async(name,args)=>{assert.equal(name,'dashboard_multi_boutiques_resume');assert.equal(args.p_jusqua,'2026-12-01');return {data:payload,error:null};});
  const result=await lireVentesDashboard(db,'tenant','2026-11-01','2026-12-01');
  assert.equal(result.truncated,false);
  assert.equal(result.rows.reduce((s,r)=>s+r.totalTTC,0),240060);
  assert.equal(result.rows.reduce((s,r)=>s+(r.ticketCount??1),0),20005);
  assert.equal(result.rows[0].modePaiement,'credit');
  assert.equal(result.rows[0].shift,'matin');
  assert.equal(db.calls.length,0);
  const denied=dbStub(()=>{throw new Error('Pas de repli après un refus');},async()=>({data:null,error:{code:'42501'}}));
  assert.equal(await lireVentesDashboard(denied,'tenant','2026-11-01','2026-12-01'),null);
});
