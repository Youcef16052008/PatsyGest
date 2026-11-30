// Tests navigateur exclusivement sur une démo locale explicitement activée.
// PATISGEST_DEMO_E2E=true PATSYGEST_E2E_BASE=http://127.0.0.1:3000
// Utiliser PATISGEST_CHROMIUM_PATH/PATISGEST_CHROMIUM_LIBS si Chromium est externe.
import test from 'node:test';
import assert from 'node:assert/strict';
import {ouvrirNavigateur, BASE} from './helpers.mjs';
const options={skip:process.env.PATISGEST_DEMO_E2E!=='true',timeout:180000};
test('dashboard démo desktop/mobile : six écrans, console, overflow et revente',options,async()=>{
const browser=await ouvrirNavigateur();
try {
const results=[];
for(const viewport of [{width:1440,height:900},{width:390,height:844}]){
 const ctx=await browser.newContext({viewport});const page=await ctx.newPage();
 const errors=[]; page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
 await page.goto(`${BASE}/connexion`);
 await page.getByRole('button',{name:'Essayer · Propriétaire'}).click();
 await page.waitForURL('**/tableau-de-bord');
 await page.getByText('Ventes du jour',{exact:true}).first().waitFor({timeout:60000});

 const widths=[];
 for(const route of ['tableau-de-bord','recettes','production','caisse','stocks','cake-design']){
   await page.goto(`${BASE}/${route}`);await page.waitForLoadState('networkidle');
   const overflow=await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth);
   widths.push({route,overflow});assert.equal(overflow,0,route+' overflow');
   if(route==='tableau-de-bord'){
     await page.getByRole('button',{name:'30 j',exact:true}).click();
     await page.getByRole('button',{name:'Courbe',exact:true}).click();
     assert.equal(await page.getByRole('button',{name:'Courbe',exact:true}).getAttribute('aria-pressed'),'true');
     await page.getByRole('button',{name:'7 j',exact:true}).click();
     const chart=page.getByRole('img',{name:"Diagramme circulaire de répartition du chiffre d'affaires sur 7 jours"});
     const circles=await chart.locator('circle[stroke-dasharray]').count();assert.ok(circles>0);
     if(viewport.width===1440){
       const rect=await page.locator('.pg-chart-card').boundingBox();assert.ok(rect.y<900,'graphiques au-dessus de la ligne de flottaison');
     }
   }
   if(route==='production')assert.equal(await page.getByText(/Baklawa royale/).count(),0);
   if(route==='caisse')assert.ok(await page.getByRole('button',{name:/Baklawa royale/}).count()>0);
   if(route==='stocks'){await page.getByRole('button',{name:'Achat-revente',exact:true}).click();await page.locator('.pg-stock-name').filter({hasText:'Baklawa royale'}).waitFor();}
 }
 results.push({viewport,widths,errors});await ctx.close();
}

assert.ok(results.every(r=>r.errors.length===0),JSON.stringify(results));

} finally {await browser.close();}
});
test('recette Fraisier : production +6, caisse puis suppression totale',options,async()=>{
const browser=await ouvrirNavigateur();
try {
const page=await browser.newPage({viewport:{width:1440,height:900}});
const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
const go=async route=>{await page.goto(`${BASE}/${route}`);await page.waitForLoadState('networkidle');};
await go('connexion');await page.getByRole('button',{name:'Essayer · Propriétaire'}).click();await page.waitForURL('**/tableau-de-bord');
await go('recettes');await page.getByRole('button',{name:'Nouvelle recette',exact:true}).click();
const form=page.getByRole('region',{name:'Fiche de la recette'});
await form.getByLabel('Nom de la recette',{exact:true}).fill('Fraisier maison validation');
await form.getByLabel('Combien de parts / pièces ?',{exact:true}).fill('10');
await form.getByLabel('Prix de vente (DA)',{exact:true}).fill('350');
await form.getByLabel('Ingrédient 1',{exact:true}).fill('Fraises fraîches');
await form.getByLabel('Quantité',{exact:true}).fill('500');
await form.getByLabel(/Prix au kilo/).fill('1000');
await form.getByRole('button',{name:'Enregistrer la recette',exact:true}).click();
await page.getByRole('heading',{name:'Fraisier maison validation',exact:true}).waitFor();
await go('production');assert.equal(await page.locator('li').filter({hasText:'Baklawa royale'}).count(),0);
const row=page.locator('li').filter({has:page.getByLabel('Quantité produite pour Fraisier maison validation',{exact:true})});
await page.getByLabel('Quantité produite pour Fraisier maison validation',{exact:true}).fill('6');

await row.getByRole('button',{name:/Ajouter|boutique|Produire/}).last().click();
await go('caisse');
await page.getByRole('button',{name:/Fraisier maison validation/}).waitFor();
assert.match(await page.getByRole('button',{name:/Fraisier maison validation/}).innerText(),/6 pcs/);await page.getByRole('button',{name:/Baklawa royale/}).waitFor();
await go('recettes');
while(await page.getByRole('button',{name:'Supprimer',exact:true}).count()){
 await page.getByRole('button',{name:'Supprimer',exact:true}).first().click();
 await page.getByRole('button',{name:'Confirmer',exact:true}).click();
}
await go('production');await page.getByText('Aucune recette — production maison en pause',{exact:true}).waitFor();
await go('cake-design');await page.getByRole('heading',{name:'Aucune recette — commandes maison en pause'}).waitFor();
await go('caisse');assert.equal(await page.getByRole('button',{name:/Fraisier maison validation/}).count(),0);await page.getByRole('button',{name:/Baklawa royale/}).waitFor();
assert.deepEqual(errors,[]);
} finally {await browser.close();}
});
