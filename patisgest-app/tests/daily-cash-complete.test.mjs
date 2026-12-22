import {test} from 'node:test';
import assert from 'node:assert/strict';
import {computeDailyCashTruth as daily, extractSalePaymentBreakdown as split, parseSyntheseJourCaisse as parse, withFondInitial} from '../src/lib/daily-cash-truth.ts';
import {computeCashReconciliation} from '../src/lib/reconciliation.ts';

function wire(s) {return Object.fromEntries(Object.entries(s).map(([key,value])=>[key.replace(/[A-Z]/g,m=>'_'+m.toLowerCase()),value]));}
const sale={id:'s',totalTtc:100,modePaiement:'especes',paiementsDetail:[{mode:'especes',amountDa:40},{mode:'carte',amountDa:60}]};

test('crédit : un ancien détail espèces ne crée aucun encaissement fictif',()=>{
  const p=split({...sale,venteACredit:true});
  assert.equal(p.especes,0); assert.equal(p.credit,100);
});

test('avoirs : plafond cash par vente, vente crédit sans cash et échanges exclus',()=>{
  const credit={id:'c',totalTtc:80,venteACredit:true};
  const result=daily({ventes:[],avoirs:[
    {totalTtc:30,venteInitiale:sale}, {totalTtc:30,venteInitiale:sale},
    {totalTtc:10,venteInitiale:credit}, {totalTtc:100,venteInitiale:sale,modeRetour:'echange'},
  ]});
  assert.equal(result.avoirsTtcDa,70);
  assert.equal(result.avoirsEspecesDa,40);
  assert.throws(()=>daily({ventes:[],avoirs:[{totalTtc:10,venteId:'inconnue'}]}),/origine manquante/);
});

test('timbre : option appliquée au tiroir seulement, jamais au chiffre d’affaires',()=>{
  const input={fondInitialDa:50,ventes:[{totalTtc:100,modePaiement:'especes',timbreFiscalDa:5}]};
  const withTax=daily(input), without=daily({...input,inclureTimbre:false});
  assert.equal(withTax.caNetTtcDa,100); assert.equal(without.caNetTtcDa,100);
  assert.equal(withTax.attenduTiroirDa,155); assert.equal(without.attenduTiroirDa,150);
  assert.equal(without.timbreFiscalDa,5);
  assert.deepEqual(parse(wire(withTax)),withTax);
  assert.deepEqual(parse(wire(without)),without);
});

test('parseur : tous les champs requis, bloc gâteau atomique, alias et équations cohérents',()=>{
  const empty=wire(daily({ventes:[]}));
  assert.ok(parse(empty));
  for(const key of Object.keys(empty)) {
    const partial={...empty};delete partial[key];
    assert.equal(parse(partial),null,`${key} manquant ne doit pas devenir zéro`);
  }
  const legacy={...empty};for(const key of Object.keys(legacy)) if(key.startsWith('cakes_')) delete legacy[key];
  assert.equal(parse(legacy),null,'absence du bloc ne prouve pas un ancien profil');
  assert.ok(parse(legacy,{allowLegacyWithoutCakes:true}),'profil SQL 72 explicite sans bloc gâteaux');
  for(const value of [null,'',false,Infinity,'NaN',{}]) assert.equal(parse({...empty,ventes_brut_ttc_da:value}),null);
  assert.equal(parse({...empty,tickets_count:1.5}),null);
  assert.equal(parse({...empty,fond_ouverture:1}),null,'alias contradictoires refusés');
  assert.equal(parse({...empty,attendu_tiroir_da:20}),null,'équation tiroir incohérente refusée');
  assert.equal(parse({...empty,ca_net_ttc_da:20}),null,'CA incohérent refusé');
});

test('montants invalides : refus explicite, jamais un zéro fabriqué',()=>{
  for(const value of [NaN,Infinity,-1,Number.MAX_VALUE,'100',false]) {
    assert.throws(()=>daily({ventes:[{totalTtc:value}]}),/invalide/);
    assert.throws(()=>withFondInitial(daily({ventes:[]}),value),/invalide/);
  }
  assert.throws(()=>daily({ventes:[],cakesPayments:[{montantDa:10,type:'remboursement_acompte'}]}),/négatif/);
  assert.throws(()=>daily({ventes:[],targetDateDz:'2026-02-31'}),/Journée/);
});

test('flux décimaux, soldes négatifs et remboursement gâteau non espèces',()=>{
  const result=daily({ventes:[{totalTtc:0.1,modePaiement:'especes'},{totalTtc:0.2,modePaiement:'especes'}],cakesPayments:[{montantDa:-5,modePaiement:'carte'}],sortiesTiroir:[{amountDa:1}]});
  assert.equal(result.ventesBrutTtcDa,0.3);
  assert.equal(result.caNetTtcDa,-4.7);
  assert.equal(result.especesAttenduesDa,-0.7);
  assert.deepEqual(parse(wire(result)),result);
});

test('clôture serveur normalisée : ne pas déduire une seconde fois avances et remboursements',()=>{
  const row=computeCashReconciliation([{id:'c',date:'2026-12-13',siteId:'s',revision:1,lignes:[],caisseBilan:{fondInitial:50,sortiesEspeces:10,avances_salariales_da:20,remboursements_especes_da:30,especes_attendues:40,especesComptees:90}}],[{date:'2026-12-13',siteId:'s',totalTTC:100,modePaiement:'especes',lignes:[]}])[0];
  assert.equal(row.attenduTiroir,90);assert.equal(row.ecartEspeces,0);
});
