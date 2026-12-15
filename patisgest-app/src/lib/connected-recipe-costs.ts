import { computeFefoCost, type FefoLot } from './fefo-cost.ts';

export type ConnectedCostArticle = {id:string;code:string;unite:string};
export type ConnectedCostVersion = {
 id:string;famille_id:string;version:number;active:boolean;rendement_qte:number;cuisson_perte_pct:number;
 mo_min:number;energie:number;emballage:number;frais_generaux:number;ingredients:unknown;
};
export type ConnectedCostFamily = {id:string;produit_id:string|null};
export type CostConversion = {from:string;to:string;factor:number};

export type CumpLotInput = {
  article_id: string;
  qte_rest: number;
  pu: number;
  bloque?: boolean | null;
};

/**
 * ML-06 : Calcule le Coût Unitaire Moyen Pondéré (CUMP) actif par article sur les lots
 * non bloqués avec stock > 0 (`Σ(qte_rest × pu) / Σ(qte_rest)`), avec repli automatique
 * sur le dernier prix d'achat connu (`fallbackPuByArticle`) lorsqu'un article est à stock 0.
 */
export function computeActiveCumpByArticle(
  lots: readonly CumpLotInput[],
  fallbackPuByArticle?: ReadonlyMap<string, number>,
): Map<string, number> {
  const weightedSum = new Map<string, number>();
  const qtySum = new Map<string, number>();
  const latestAnyLotPu = new Map<string, number>();

  for (const l of lots) {
    const pu = Number(l.pu ?? 0);
    const qte = Number(l.qte_rest ?? 0);
    if (!Number.isFinite(pu) || pu <= 0) continue;
    if (!latestAnyLotPu.has(l.article_id)) {
      latestAnyLotPu.set(l.article_id, pu);
    }
    if (l.bloque || !Number.isFinite(qte) || qte <= 0) continue;
    weightedSum.set(l.article_id, (weightedSum.get(l.article_id) ?? 0) + qte * pu);
    qtySum.set(l.article_id, (qtySum.get(l.article_id) ?? 0) + qte);
  }

  const out = new Map<string, number>();
  for (const [artId, totalQty] of qtySum.entries()) {
    if (totalQty > 0) {
      const avg = (weightedSum.get(artId) ?? 0) / totalQty;
      if (Number.isFinite(avg) && avg > 0) {
        out.set(artId, Math.round(avg * 10000) / 10000);
      }
    }
  }
  if (fallbackPuByArticle) {
    for (const [artId, fbPu] of fallbackPuByArticle.entries()) {
      if (!out.has(artId) && Number.isFinite(fbPu) && fbPu > 0) {
        out.set(artId, Math.round(fbPu * 10000) / 10000);
      }
    }
  }
  for (const [artId, lotPu] of latestAnyLotPu.entries()) {
    if (!out.has(artId) && Number.isFinite(lotPu) && lotPu > 0) {
      out.set(artId, Math.round(lotPu * 10000) / 10000);
    }
  }
  return out;
}

/** Coût FEFO d'une série complète, y compris sous-recettes, parage, cuisson et MO.
 * Aucun accès DB/DOM. Une pénurie sans coût de repli, conversion absente ou boucle donne null.
 */
export function computeConnectedRecipeUnitCosts(input:{
 today:string;articles:readonly ConnectedCostArticle[];families:readonly ConnectedCostFamily[];
 versions:readonly ConnectedCostVersion[];lotsByArticle:ReadonlyMap<string,FefoLot[]>;
 hourlyRate:number|null;chargesPct:number;conversions?:readonly CostConversion[];costScope?:"full"|"materials";
 /** ML-06 : Dernier prix d'achat / CUMP connu par article (repli lorsque le stock FEFO est à 0). */
 fallbackUnitCostByArticle?:ReadonlyMap<string,number>;
}):Record<string,number|null>{
 const articles=new Map(input.articles.map(a=>[a.id,a]));
 const codes=new Map(input.articles.map(a=>[a.code,a]));
 const versions=new Map(input.versions.map(v=>[v.id,v]));
 const memo=new Map<string,number|null>();
 const numeric=(x:unknown)=>typeof x==='number'?x:Number(x);
 const unit=(u:string)=>{const n=u.trim().toLowerCase();return ["pcs","pce","piece","pieces","pièce","pièces","part","parts","unite","unites","unité","unités"].includes(n)?"pcs":n;};
 function convert(q:number,from:string,to:string):number|null{
  const a=unit(from),b=unit(to);
  if(a===b)return q;
  const base:Record<string,[string,number]>={g:['mass',.001],kg:['mass',1],ml:['volume',.001],cl:['volume',.01],l:['volume',1]};
  if(base[a]&&base[b]&&base[a][0]===base[b][0])return q*base[a][1]/base[b][1];
  for(const c of input.conversions??[]){
   if(unit(c.from)===a&&unit(c.to)===b&&c.factor>0)return q*c.factor;
   if(unit(c.from)===b&&unit(c.to)===a&&c.factor>0)return q/c.factor;
  }
  return null;
 }
 function cost(id:string,path:ReadonlySet<string>):number|null{
  if(memo.has(id))return memo.get(id)!;
  const v=versions.get(id);
  if(!v||path.has(id)||path.size>20||!Array.isArray(v.ingredients))return null;
  const net=numeric(v.rendement_qte)*(1-numeric(v.cuisson_perte_pct)/100);
  if(!(net>0))return null;
  const minutes=numeric(v.mo_min);
  if(input.costScope!=="materials"&&minutes>0&&input.hourlyRate==null)return null;
  let total=input.costScope==="materials" ? 0 : numeric(v.energie)+numeric(v.emballage)+numeric(v.frais_generaux)+minutes/60*(input.hourlyRate??0)*(1+input.chargesPct/100);
  const next=new Set([...path,id]);
  for(const raw of v.ingredients){
   if(!raw||typeof raw!=='object')return null;
   const l=raw as Record<string,unknown>;
   const q=numeric(l.q),parage=numeric(l.parage??0);
   if(!(q>0)||parage<0||!Number.isFinite(parage))return null;
   if(typeof l.subVersionId==='string'){
    const sub=versions.get(l.subVersionId);
    const subCost=cost(l.subVersionId,next);
    // Les sous-recettes sont exprimées dans l'unité de leur famille produit.
    const family=sub&&input.families.find(f=>f.id===sub.famille_id);
    const article=family?.produit_id?articles.get(family.produit_id):undefined;
    if(subCost==null||!article)return null;
    const qty=convert(q*(1+parage/100),String(l.u??article.unite),article.unite);
    if(qty==null)return null;
    total+=qty*subCost;
   }else{
    const article=typeof l.articleId==='string'?articles.get(l.articleId):codes.get(String(l.code??''));
    if(!article)return null;
    const qty=convert(q*(1+parage/100),String(l.u??article.unite),article.unite);
    if(qty==null)return null;
    const result=computeFefoCost(input.lotsByArticle.get(article.id)??[],qty,input.today);
    if(result.insuffisant){
     const fallbackPu=input.fallbackUnitCostByArticle?.get(article.id);
     if(fallbackPu!=null&&Number.isFinite(fallbackPu)&&fallbackPu>0){
      const missingQty=Math.max(0,qty-result.couvert);
      total+=result.cout+missingQty*fallbackPu;
     }else{
      return null;
     }
    }else{
     total+=result.cout;
    }
   }
  }
  const value=Number.isFinite(total)&&total>=0?Math.round(total/net*100)/100:null;
  memo.set(id,value);return value;
 }
 const map:Record<string,number|null>={};
 for(const f of input.families){
  if(!f.produit_id)continue;
  const current=input.versions.filter(v=>v.famille_id===f.id&&v.active).sort((a,b)=>b.version-a.version)[0];
  map[f.produit_id]=current?cost(current.id,new Set()):null;
 }
 return map;
}
