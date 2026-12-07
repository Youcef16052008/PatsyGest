import { test } from "node:test";
import { strict as assert } from "node:assert";
import { prepareLossPreview } from "./loss-preview.ts";
const key="55555555-5555-4555-8555-555555555555";
const articles=[{id:"33333333-3333-4333-8333-333333333333",nom:"Croissant",code:"CRO",niveau:"produit",unite:"pcs",seuil:0}];
const sites=[{id:"22222222-2222-4222-8222-222222222222",label:"Boutique",type:"boutique"}];
const lots=[{id:"44444444-4444-4444-8444-444444444444",articleId:articles[0].id,siteId:sites[0].id,numero:"L1",qte:10,dlc:null,bloque:false,congele:false,recu:"2026-01-01"}];
test("perte : produit unique, un seul lot explicite dans l'aperçu et quantité exacte",()=>{
 const p=prepareLossPreview("Déclarer 6 croissants invendus",articles,lots,sites,key);
 assert.equal(p?.quantity,6); assert.equal(p?.lotId,lots[0].id); assert.equal(p?.available,10);
 for (const text of ["Déclarer 11 croissants invendus","Déclarer -6 croissants invendus","Ne pas déclarer 6 croissants invendus","Déclarer 6 croissants et 2 invendus","Déclarer 0,00001 croissants invendus","Déclarer 6 kg de croissants invendus"]) assert.equal(prepareLossPreview(text,articles,lots,sites,key),null,text);
 assert.equal(prepareLossPreview("Déclarer 6 croissants invendus",articles,[...lots,{...lots[0],id:"44444444-4444-4444-8444-444444444445"}],sites,key),null);
 assert.equal(prepareLossPreview("Déclarer 6 croissants invendus",articles,lots,[],key),null);
});
