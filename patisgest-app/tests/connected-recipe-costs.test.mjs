import test from 'node:test';
import assert from 'node:assert/strict';
import {computeConnectedRecipeUnitCosts} from '../src/lib/connected-recipe-costs.ts';
const base=()=>({today:'2026-11-30',articles:[{id:'flour',code:'F',unite:'kg'},{id:'cake',code:'C',unite:'pce'}],families:[{id:'f',produit_id:'cake'}],versions:[{id:'v',famille_id:'f',version:1,active:true,rendement_qte:10,cuisson_perte_pct:0,mo_min:60,energie:50,emballage:25,frais_generaux:25,ingredients:[{articleId:'flour',q:500,u:'g',parage:0}]}],lotsByArticle:new Map([['flour',[{id:'l',qte_rest:10,pu:1000,dlc:null,date_reception:'2026-11-29',bloque:false,congele:false}]]]),hourlyRate:100,chargesPct:0});
test('coût connecté : FEFO, conversion, MO et charges sans DOM',()=>{
 const input=base();assert.equal(computeConnectedRecipeUnitCosts(input).cake,70);
 input.versions[0].cuisson_perte_pct=50;assert.equal(computeConnectedRecipeUnitCosts(input).cake,140);
});
test('coût connecté : prix absent, stock insuffisant, conversion absente et MO inconnue restent inconnus',()=>{
 for(const mutate of [x=>x.lotsByArticle.clear(),x=>x.lotsByArticle.get('flour')[0].pu=0,x=>x.versions[0].ingredients[0].u='sac',x=>x.hourlyRate=null]){
  const input=base();mutate(input);assert.equal(computeConnectedRecipeUnitCosts(input).cake,null);
 }
});
