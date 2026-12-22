import test from 'node:test';
import assert from 'node:assert/strict';
import {buildMonthlySigReport, createDefaultMonthlyFinanceConfig, injectActualPurchases30Days, buildSigCsv} from '../src/lib/monthly-finance.ts';

const sites=[{id:'lab',label:'Laboratoire',type:'laboratoire'},...['b1','b2','b3'].map(id=>({id,label:id,type:'boutique'}))];
const snapshots=sites.slice(1).map(s=>({siteId:s.id,label:s.label,revenuePeriodDa:70000}));
function report(config,selectedSnapshots=snapshots) {
  return buildMonthlySigReport({sites,allSnapshots:snapshots,selectedSnapshots,periodDays:7,config});
}

test('achats 30 j : laboratoire et boutiques entrent une fois dans le SIG, injection rejouable',()=>{
  const original=createDefaultMonthlyFinanceConfig(sites,false);
  original.bySite.lab.rentDa=30000;
  const purchases={lab:100001,b1:2000,b2:3000,b3:4000}, revenues={b1:100000,b2:100000,b3:100000};
  const config=injectActualPurchases30Days(original,sites,purchases,revenues);
  config.labAllocationMode='equal';
  assert.equal(original.bySite.lab.materialsMode,'ratio','aucune mutation de la configuration source');
  assert.equal(config.bySite.lab.manualMaterialsDa,100001,'le labo reste la source');
  assert.equal(config.bySite.b1.manualMaterialsDa,2000,'ne pas copier une quote-part dans les achats propres');
  assert.deepEqual(injectActualPurchases30Days(config,sites,purchases,revenues),config);
  const result=report(config);
  assert.equal(result.labMaterialsDa,100001);
  assert.equal(result.consolidated.materialsCostDa,109001);
  assert.equal(result.consolidated.labMaterialsShareDa,100001);
  assert.equal(result.byBoutique.reduce((s,b)=>s+b.labMaterialsShareDa,0),100001);
  assert.deepEqual(result.byBoutique.map(b=>b.labMaterialsShareDa),[33334,33334,33333]);
  assert.equal(result.consolidated.externalChargesDa,30000,'les matières ne sont pas des frais fixes');
  assert.equal(result.consolidated.ebeDa,300000-109001-30000);
  assert.equal(report(config,[snapshots[1]]).consolidated.materialsCostDa,36334,'filtre : seulement les achats propres + la quote-part, pas tout le labo');
  assert.match(buildSigCsv(result),/Dont quote-part Labo matières/);
});

test('achats 30 j : clé CA stable hors filtre et CA nul explicite, jamais une projection de substitution',()=>{
  const config=injectActualPurchases30Days(createDefaultMonthlyFinanceConfig(sites,false),sites,{lab:90000,b1:1000,b2:2000},{b1:600000,b2:300000,b3:0});
  const result=report(config);
  assert.deepEqual(result.byBoutique.map(b=>b.labMaterialsShareDa),[60000,30000,0]);
  assert.equal(result.byBoutique[2].monthlyRevenueDa,0,'0 DA réellement encaissé n’est pas 300 000 DA projetés');
  assert.equal(result.consolidated.monthlyRevenueDa,900000);
  assert.equal(report(config,[snapshots[1]]).consolidated.materialsCostDa,32000);
  assert.equal(report({...config,labAllocationMode:'equal'},[snapshots[1]]).consolidated.materialsCostDa,32000);
  const none=injectActualPurchases30Days(config,sites,{},{});
  assert.equal(report(none).consolidated.materialsCostDa,0,'remplacement, pas cumul des réceptions précédentes');
  assert.equal(report(none).consolidated.monthlyRevenueDa,0);
});
