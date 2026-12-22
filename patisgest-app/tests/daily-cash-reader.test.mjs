import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lireVentesPeriode } from '../src/lib/workspace-read.ts';
import { computeCashReconciliation } from '../src/lib/reconciliation.ts';

function fakeDb({legacy=false,error=null,missingCredit=false}={}) {
  const selects=[];
  const db={from(){let cols; const q={select(c){cols=c;selects.push(c);return q;},eq(){return q;},gte(){return q;},lte(){return q;},order(){return q;},range(){return q;},async overrideTypes(){
    if(error) return {data:null,error};
    if(missingCredit && cols.includes('vente_a_credit')) return {data:null,error:{code:'PGRST204',message:'vente_a_credit is absent'}};
    if(legacy && cols.includes('paiements_detail')) return {data:null,error:{code:'42703',message:'column paiements_detail does not exist'}};
    return {error:null,data:[{site_id:'s',date_vente:'2026-12-13',total_ttc:100,mode_paiement:legacy?'especes':'mixte',vente_a_credit:false,lignes:[],...(!legacy?{paiements_detail:[{mode:'especes',amountDa:40},{mode:'carte',amountDa:60}]}:{})}]};
  }};return q;}};
  return {db,selects};
}

test('lecture cloud vers rapprochement : détail mixte transmis sans perte',async()=>{
  const {db,selects}=fakeDb();
  const res=await lireVentesPeriode(db,'client','2026-12-13','2026-12-13');
  assert.equal(res.rows[0].paiementsDetail.length,2);
  assert.match(selects[0],/paiements_detail/);
  const result=computeCashReconciliation([{id:'c',siteId:'s',date:'2026-12-13',revision:1,lignes:[],caisseBilan:{fondInitial:0,sortiesEspeces:0,especesComptees:40}}],res.rows);
  assert.equal(result[0].ventesEspecesTTC,40);
  assert.equal(result[0].ecartEspeces,0);
});

test('lecture cloud : ancienne colonne absente autorise un repli explicite',async()=>{
  const {db,selects}=fakeDb({legacy:true});
  const res=await lireVentesPeriode(db,'client','2026-12-13');
  assert.equal(selects.length,2);
  assert.equal(res.rows[0].modePaiement,'especes');
  assert.equal(res.rows[0].paiementsDetail,undefined);
});

test('lecture cloud : erreur de droits ne devient pas une liste vide ou un repli',async()=>{
  const {db,selects}=fakeDb({error:{code:'42501'}});
  assert.equal(await lireVentesPeriode(db,'client','2026-12-13'),null);
  assert.equal(selects.length,1);
});


test('colonne crédit absente et nommée : conserver le détail de paiement disponible', async()=>{
  const {db,selects}=fakeDb({missingCredit:true});
  const res=await lireVentesPeriode(db,'client','2026-12-13');
  assert.equal(selects.length,2);
  assert.match(selects[1],/paiements_detail/);
  assert.equal(res.rows[0].paiementsDetail[0].amountDa,40);
});
