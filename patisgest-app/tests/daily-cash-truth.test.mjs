import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractSalePaymentBreakdown as split, computeDailyCashTruth as daily, withFondInitial, parseSyntheseJourCaisse } from '../src/lib/daily-cash-truth.ts';
import { computeCashReconciliation } from '../src/lib/reconciliation.ts';

const sale=(other={})=>({totalTtc:100,modePaiement:'especes',...other});
test('ventilation : aliases, crédit et mode inconnu ne gonflent pas les espèces',()=>{
  for(const mode of ['espèces',' CASH ','espece']) assert.equal(split(sale({modePaiement:mode})).especes,100);
  assert.equal(split(sale({modePaiement:'BaridiMob'})).mobile,100);
  assert.equal(split(sale({venteACredit:true})).credit,100);
  assert.equal(split(sale({modePaiement:null})).inconnu,100);
  assert.equal(split(sale({modePaiement:'mixte'})).inconnu,100);
});

test('ventilation : paiements mixtes réels et conservation du total en centimes',()=>{
  for(const detail of [[{mode:'especes',amountDa:30.25},{mode:'carte',montant:69.75}],JSON.stringify([{mode:'especes',amount:30.25},{mode:'carte',amountDa:69.75}])]){
    const p=split(sale({modePaiement:'mixte',paiementsDetail:detail}));
    assert.equal(p.especes,30.25); assert.equal(p.carte,69.75);
    assert.equal(Object.values(p).reduce((a,b)=>a+b,0),100);
  }
});

test('ventilation : détail invalide ou incohérent classé inconnu, aucun repli cash',()=>{
  for(const detail of ['invalide',{},[{mode:'cash',amountDa:1}],[{mode:'cash',amountDa:101}],[{mode:'cash',amountDa:true}],[{mode:'cash',amountDa:-100}],[{mode:'cash',amountDa:100},null]]){
    const p=split(sale({paiementsDetail:detail}));
    assert.equal(p.especes,0); assert.equal(p.inconnu,100);
  }
  for(const empty of [[], '[]',null,undefined]) assert.equal(split(sale({paiementsDetail:empty})).especes,100);
});

test('rapprochement branché : espèces mixtes seules dans le tiroir, import Z séparé',()=>{
  const rows=computeCashReconciliation([{id:'c',date:'2026-12-13',siteId:'s',revision:1,lignes:[],caisseBilan:{fondInitial:10,sortiesEspeces:0,especesComptees:40}}],[
    {siteId:'s',date:'2026-12-13',lignes:[],totalTTC:100,modePaiement:'mixte',paiementsDetail:[{mode:'especes',amountDa:30},{mode:'mobile',amountDa:70}]},
    {siteId:'s',date:'2026-12-13',lignes:[],totalTTC:50,modePaiement:'especes',source:'z-import'},
  ]);
  assert.equal(rows[0].ventesEspecesTTC,30);
  assert.equal(rows[0].ventesAutreTTC,70);
  assert.equal(rows[0].ventesImportZTTC,50);
  assert.equal(rows[0].ecartEspeces,0);
});

test('synthèse locale : crédits, avoirs, gâteaux et sorties restent des flux distincts',()=>{
  const result=daily({fondInitialDa:50,ventes:[sale()],avoirs:[{totalTtc:20,modeRetour:'remboursement'},{totalTtc:80,modeRetour:'echange'}],reglementsCredits:[{montantDa:10,modeReglement:'especes'},{montantDa:99,modeReglement:'carte'}],cakesPayments:[{montantDa:30,dateDz:'2026-12-13'},{montantDa:99,dateDz:'2026-12-14'}],targetDateDz:'2026-12-13',sortiesTiroir:[{amountDa:5}],avancesSalarialesDa:2});
  assert.equal(result.caNetTtcDa,110);
  assert.equal(result.especesAttenduesDa,113);
  assert.equal(result.attenduTiroirDa,163);
  const adjusted=withFondInitial(result,70);
  assert.equal(adjusted.attenduTiroirDa,183);
  assert.equal(result.fondInitialDa,50,'ne pas muter la synthèse originale');
});

test('ventilation : chaque mélange conserve exactement les centimes du ticket',()=>{
  for(let cash=0;cash<=10000;cash+=137){
    const detail=[];
    if(cash>0) detail.push({mode:'especes',amountDa:cash/100});
    if(cash<10000) detail.push({mode:'carte',amountDa:(10000-cash)/100});
    const p=split(sale({modePaiement:'mixte',paiementsDetail:detail}));
    assert.equal(Math.round(p.especes*100),cash);
    assert.equal(Math.round(Object.values(p).reduce((a,b)=>a+b,0)*100),10000);
  }
});


test('synthèse SQL : réponse absente, vide ou non numérique refusée',()=>{
  for(const raw of [null,[],{}, {ca_net_ttc_da:"invalide",ventes_brut_ttc_da:100}, {ca_net_ttc_da:0,ventes_brut_ttc_da:Infinity}]) assert.equal(parseSyntheseJourCaisse(raw),null);
  assert.equal(parseSyntheseJourCaisse({ca_net_ttc_da:"100.25",ventes_brut_ttc_da:"100.25"}),null,"réponse tronquée refusée");
});


test('gâteaux : filtrage par journée algérienne, paiement sans date exclu',()=>{
  const result=daily({ventes:[],targetDateDz:'2026-12-13',cakesPayments:[
    {montantDa:10,at:'2026-12-12T23:30:00Z'},
    {montantDa:20,at:'2026-12-13T23:30:00Z'},
    {montantDa:50},
  ]});
  assert.equal(result.cakesEncaissementsEspecesDa,10);
});
