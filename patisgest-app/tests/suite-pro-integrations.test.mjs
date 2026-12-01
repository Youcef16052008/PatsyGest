import test from 'node:test';
import assert from 'node:assert/strict';
import {enqueueOfflineOp,parseOfflineOps,scopedOfflineOps,syncOfflineOps,OFFLINE_OPS_STORAGE_KEY} from '../src/lib/offline-ops-queue.ts';
import {projectSuiteProOperation,validSuiteLocalValue} from '../src/lib/suite-pro-cache.ts';
import {commitLocalBatch} from '../src/lib/local-batch.ts';
import {applyDemoSuiteClosing,applyDemoSuitePurchaseReceipt,demoActualPurchases30Days} from '../src/lib/suite-pro-demo.ts';
import {computeCashReconciliation,cashVarianceFromDeclaration} from '../src/lib/reconciliation.ts';
import {computeCashSummary} from '../src/lib/dashboard-insights.ts';
import {computeFreeRecipeSummary} from '../src/lib/free-recipes.ts';
import {computeConnectedRecipeUnitCosts} from '../src/lib/connected-recipe-costs.ts';
import {seed,createPurchase,transferStock} from '../src/lib/patisgest-store.ts';
import {oublierDonneesLocalesDeSession} from '../src/lib/deconnexion-locale.ts';
import {compterVentesEnAttente,snapshotAttenteCloture} from '../src/lib/file-attente-cloture.ts';
import {scopedQueueKey,createQueuedCartSale,enqueueSale,readQueueStrict} from '../src/lib/sale-queue.ts';

const identity={clientId:'tenant',authUserId:'owner'}, other={clientId:'other',authUserId:'seller'};
const today='2026-12-01', at=`${today}T21:00:00Z`;
const empty=()=>({config:null,targets:{},bankBalanceDa:0,history:[],attendance:[],debts:[],alerts:[],transfers:[],crm:[]});
function storage(initial={}) {
 const m=new Map(Object.entries(initial));
 return {get length(){return m.size;},key:i=>[...m.keys()][i]??null,getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,String(v)),removeItem:k=>m.delete(k)};
}
const operation=(kind,payload)=>({kind,payload,scopeKey:identity.clientId,authUserId:identity.authUserId,label:kind});

test('clôture/réception : le rechargement réutilise la même opération et refuse une correction ambiguë',async()=>{
 const s=storage();
 for(const [kind,payload] of [['cloture',{id:'a',siteId:'shop',date:today,especesComptees:500}],['reception',{id:'b',type:'achat',commandeId:'bc',receptions:[{index:0,qte:2}]}]]) {
  const first=await enqueueOfflineOp(operation(kind,payload),s);
  const replay=await enqueueOfflineOp(operation(kind,{...payload,id:'nouveau'}),s);
  assert.equal(replay.id,first.id);
  await assert.rejects(enqueueOfflineOp(operation(kind,{...payload,id:'correction',note:'changement'}),s),/déjà en attente/);
 }
 assert.equal(parseOfflineOps(s.getItem(OFFLINE_OPS_STORAGE_KEY)).total,2);
});

test('reprise : conserver les dépendances, toute erreur et les opérations d’un autre compte',async()=>{
 const s=storage();
 await enqueueOfflineOp(operation('transfert',{id:'bon'}),s);
 await enqueueOfflineOp(operation('reception',{id:'bon',type:'bon'}),s);
 await enqueueOfflineOp({...operation('dette',{id:'other'}),scopeKey:other.clientId,authUserId:other.authUserId},s);
 let calls=[];
 await syncOfflineOps(identity,async op=>{calls.push(op.kind);return {ok:false,erreur:'Module désactivé'};},s);
 assert.deepEqual(calls,['transfert']);
 calls=[];
 await syncOfflineOps(identity,async op=>{calls.push(op.kind);return {ok:true,operationId:op.id};},s);
 assert.deepEqual(calls,['transfert','reception']);
 assert.equal(scopedOfflineOps(parseOfflineOps(s.getItem(OFFLINE_OPS_STORAGE_KEY)),other).length,1);
});

test('cache : projection rejouable, réception minimale conserve les quantités et noms de départ',()=>{
 const slip={id:'bon',fromSiteId:'lab',fromSiteLabel:'Labo',toSiteId:'shop',toSiteLabel:'Centre',signedByLabo:'Chef',lines:[{articleId:'cake',articleNom:'Gâteau',unite:'pcs',qtySent:10,qtyReceived:null}]};
 let state=projectSuiteProOperation(empty(),'transfert',slip,at,'Chef');
 assert.equal(state.transfers[0].statut,'envoye_labo');
 state=projectSuiteProOperation(state,'transfert',slip,at,'Chef');
 assert.equal(state.transfers.length,1);
 state=projectSuiteProOperation(state,'reception',{id:'bon',type:'bon',signedByBoutique:'Vente',lines:[{articleId:'cake',qtyReceived:10}]},at,'Vente');
 assert.equal(state.transfers[0].statut,'recu_conforme');
 assert.equal(state.transfers[0].lines[0].articleNom,'Gâteau');
 assert.equal(state.transfers[0].lines[0].qtySent,10);
 assert.equal(validSuiteLocalValue('patisgest.signed_transfers.v1.t',state.transfers),true);
 assert.equal(validSuiteLocalValue('patisgest.signed_transfers.v1.t',[{id:'incomplet'}]),false);
 assert.equal(validSuiteLocalValue('patisgest.crm_clients.v1.t',[null]),false);
 const intent={id:'att',date:today,employeNom:'Chef',siteId:'shop',salaireJourDa:1000,avanceDa:500};
 const local=projectSuiteProOperation(state,'pointage',intent,at,'Patron');
 const fresh={...empty(),attendance:[{...intent,avanceDa:0},{...intent,id:'other',employeNom:'Autre'}]};
 const merged=projectSuiteProOperation(fresh,'pointage',intent,at,'Patron');
 assert.equal(local.attendance[0].avanceDa,500); assert.equal(merged.attendance.length,2); assert.equal(merged.attendance.find(r=>r.id==='att').avanceDa,500);
});

test('déconnexion : files durables préservées, caches privés supprimés et compte suivant isolé',async()=>{
 const s=storage({[scopedQueueKey(identity)]:JSON.stringify([{ticket:'vente'}]),[scopedQueueKey(other)]:JSON.stringify([{ticket:'autre'}]),'patisgest.attendance_advances.v1.tenant':'["privé"]','patisgest.session.v1':'session','patisgest.lang':'fr'});
 await enqueueOfflineOp(operation('cloture',{siteId:'shop',date:today}),s);
 oublierDonneesLocalesDeSession(s);
 assert.equal(s.getItem('patisgest.session.v1'),null); assert.equal(s.getItem('patisgest.attendance_advances.v1.tenant'),null); assert.equal(s.getItem('patisgest.lang'),'fr');
 assert.equal(parseOfflineOps(s.getItem(OFFLINE_OPS_STORAGE_KEY)).total,1);
 assert.equal(scopedOfflineOps(parseOfflineOps(s.getItem(OFFLINE_OPS_STORAGE_KEY)),other).length,0);
 assert.deepEqual(compterVentesEnAttente(s,other),{tickets:1,illisible:false});
 assert.equal(snapshotAttenteCloture(s,identity).tickets,1); assert.equal(snapshotAttenteCloture(s,other).tickets,1);
});

test('démo : lots/vente/carnet/CRM ne sont pas publiés si un maillon local échoue',()=>{
 const s=storage({debt:'ancien',crm:'ancien CRM'});
 let published=false;
 assert.throws(()=>commitLocalBatch(s,[{key:'debt',value:[1]},{key:'crm',value:[2]}],()=>false),/non enregistré/);
 assert.equal(s.getItem('debt'),'ancien'); assert.equal(s.getItem('crm'),'ancien CRM');
 const failing={...s,setItem:(k,v)=>{if(k==='crm'&&v!=='ancien CRM')throw new Error('quota');s.setItem(k,v);}};
 assert.throws(()=>commitLocalBatch(failing,[{key:'debt',value:[1]},{key:'crm',value:[2]}],()=>{published=true;return true;}),/quota/);
 assert.equal(published,false); assert.equal(s.getItem('debt'),'ancien');
 commitLocalBatch(s,[{key:'debt',value:[3]}],()=>{published=true;return true;});
 assert.equal(published,true); assert.equal(s.getItem('debt'),'[3]');
});

test('démo : comptage vendeur persistant, révision sans perdre les produits, avances exactement une fois',()=>{
 let state=structuredClone(seed);
 state.sales=[{id:'sale',site:'Boutique',date:today,totalTTC:1000,modePaiement:'especes'}, {id:'credit',site:'Boutique',date:today,totalTTC:9000,modePaiement:'cheque_virement',venteACredit:true}];
 const attendance=[{id:'a',date:today,siteId:'Boutique',avanceDa:500,prisAuTiroir:true}];
 state=applyDemoSuiteClosing(state,{siteId:'Boutique',date:today,fondInitial:100,especesComptees:600,attendu:999999},attendance);
 let closing=state.closings.at(-1);
 assert.equal(closing.caisseBilan.ecart,0); assert.equal(closing.caisseBilan.especes_attendues,500);
 state=applyDemoSuiteClosing(state,{type:'produits',siteId:'Boutique',date:today,revise:true,lignes:[{articleId:'eclair',produit:1,vendu:1,reporte:0,jete:0,casse:0,offert:0}],caisseBilan:{fondInitial:100,sortiesEspeces:100,especesComptees:500}},attendance);
 state=applyDemoSuiteClosing(state,{siteId:'Boutique',date:today,fondInitial:100,especesComptees:600},attendance);
 closing=state.closings.at(-1);
 assert.equal(closing.lines.length,1); assert.equal(closing.revision,3); assert.equal(closing.caisseBilan.avances_salariales_da,500);
 assert.equal(JSON.parse(JSON.stringify(state)).closings.length,3);
});

test('démo : réception de commande reste reliée au stock, pas une confirmation vide',()=>{
 const state=createPurchase(structuredClone(seed),seed.suppliers[0],'farine',3,1000), order=state.purchases.at(-1);
 const next=applyDemoSuitePurchaseReceipt(state,{type:'achat',commandeId:order.id,siteId:'Labo',receptions:[{index:0,qte:2,numero:'ACHAT-SUITE',dlc:'2099-01-01'}]});
 assert.equal(next.purchases.at(-1).status,'partiel'); assert.equal(next.purchases.at(-1).received,2);
 assert.equal(next.lots.at(-1).origin.purchaseId,order.id); assert.equal(next.lots.at(-1).qte,2);
 assert.equal(state.purchases.at(-1).received,0);
});

test('rapprochement : les deux formats de clôture, avoirs et avances ne créent pas de faux manquant',()=>{
 const sales=[{date:today,siteId:'b',totalTTC:1000,modePaiement:'especes',lignes:[]}];
 const close=caisseBilan=>[{id:'c',date:today,siteId:'b',revision:1,lignes:[],caisseBilan}];
 const declaration={fondInitial:100,especesComptees:400,sortiesEspeces:100,avances_salariales_da:500,remboursements_especes_da:100};
 assert.equal(computeCashReconciliation(close(declaration),sales)[0].ecartEspeces,0);
 const normalized={fond_ouverture:100,especes_comptees:400,especes_attendues:300,avances_salariales_da:500,remboursements_especes_da:100};
 const result=computeCashReconciliation(close(normalized),sales)[0];
 assert.equal(result.ecartEspeces,0); assert.equal(result.avancesSalarialesDa,500); assert.equal(result.attenduTiroir,400);
 assert.equal(cashVarianceFromDeclaration(declaration,1000),0);
 assert.equal(cashVarianceFromDeclaration(normalized,999999),0,'un attendu normalisé prévaut sur un historique brut incomplet');
 assert.equal(cashVarianceFromDeclaration({ecart:-75},999999),-75);
 assert.equal(cashVarianceFromDeclaration(null,1000),undefined);
 const summary=computeCashSummary([{date:today,totalTTC:1000,modePaiement:'credit'},{date:today,totalTTC:100,modePaiement:'especes'}],today);
 assert.equal(summary.cashDa,100); assert.equal(summary.transferDa,0); assert.equal(summary.totalDa,1100);
});

test('matières : hors MO/emballage des bases, couverture inconnue et unités incompatibles explicites',()=>{
 const line={id:'butter',nom:'Beurre',qty:500,unite:'g',prix:1000,basePrix:'par_kg'};
 const base={id:'base',nom:'Crème',portions:.5,unitePortion:'kg',emballageDa:50,cuissonMoDa:50,prixVenteDa:0,ingredients:[line]};
 const parent={...base,id:'parent',portions:1,emballageDa:10,cuissonMoDa:10,ingredients:[{...line,id:'sub',qty:100,subRecipeId:'base',prix:0}]};
 const result=computeFreeRecipeSummary(parent,[base,parent]);
 assert.equal(result.coutTotal,140); assert.equal(result.coutMatieres,100); assert.equal(result.costsComplete,true);
 assert.equal(computeFreeRecipeSummary({...parent,ingredients:[{...line,prix:0}]}).costsComplete,false);
 assert.deepEqual(computeFreeRecipeSummary({...parent,ingredients:[{...line,unite:'ml'}]}).invalidUnitLineIds,['butter']);
 assert.equal(computeFreeRecipeSummary({...parent,ingredients:[{...parent.ingredients[0],unite:'ml'}]},[base,parent]).costsComplete,false);
 const input={today,articles:[{id:'flour',code:'F',unite:'kg'}],families:[{id:'f',produit_id:'cake'}],versions:[{id:'v',famille_id:'f',version:1,active:true,rendement_qte:10,cuisson_perte_pct:0,mo_min:60,energie:50,emballage:25,frais_generaux:25,ingredients:[{articleId:'flour',q:.5,u:'kg'}]}],lotsByArticle:new Map([['flour',[{id:'l',qte_rest:10,pu:1000,dlc:null,date_reception:today,bloque:false,congele:false}]]]),hourlyRate:null,chargesPct:0};
 assert.equal(computeConnectedRecipeUnitCosts(input).cake,null);
 assert.equal(computeConnectedRecipeUnitCosts({...input,costScope:'materials'}).cake,50);
});

test('vente en file : identité fidélité et débiteur font partie de la signature immuable',()=>{
 const original=createQueuedCartSale({ticket:'ticket',siteId:'b',siteLabel:'Centre',lignes:[{articleId:'cake',articleLabel:'Gâteau',qte:1}],modePaiement:'cheque_virement',loyaltyTelephone:'213550123456',credit:{nomDebiteur:'Café',telephone:'0550123456',typeCompte:'cafe_entreprise'}});
 const queue=enqueueSale([],original);
 assert.deepEqual(readQueueStrict(storage({queue:JSON.stringify(queue)}),"queue"),queue);
 assert.throws(()=>enqueueSale(queue,{...original,credit:{...original.credit,nomDebiteur:'Autre'}}),/autre vente/);
 assert.throws(()=>enqueueSale(queue,{...original,loyaltyTelephone:'213660123456'}),/autre vente/);
 assert.equal(original.credit.nomDebiteur,'Café');
});


test('démo achats : quantité réceptionnée initiale après consommation/transfert, sans miroir ni correction positive',()=>{
 let state=createPurchase(structuredClone(seed),seed.suppliers[0],'farine',2,1000), order=state.purchases.at(-1);
 state=applyDemoSuitePurchaseReceipt(state,{type:'achat',commandeId:order.id,siteId:'Labo',receptions:[{index:0,qte:2,numero:'ACHAT-TRACE',dlc:'2099-01-01'}]});
 const receipt=state.lots.at(-1), date=receipt.date;
 assert.deepEqual(demoActualPurchases30Days(state,date),{Labo:2000});
 // Réserver ce lot comme seul candidat FEFO pour vérifier son vrai miroir.
 state={...state,lots:state.lots.map(l=>l.id===receipt.id?l:{...l,qte:0})};
 state=transferStock(state,'farine',1,'Labo','Boutique');
 assert.equal(state.lots.at(-1).origin.type,'transfer');
 state={...state,lots:state.lots.map(l=>({...l,qte:0})),movements:[...state.movements,{id:'correction',lotId:receipt.id,articleId:'farine',qte:500,reference:'Correction inventaire',date}]};
 assert.deepEqual(demoActualPurchases30Days(state,date),{Labo:2000});
 assert.deepEqual(demoActualPurchases30Days({...state,movements:state.movements.map(m=>({...m,date:'2020-01-01'}))},date),{});
});
