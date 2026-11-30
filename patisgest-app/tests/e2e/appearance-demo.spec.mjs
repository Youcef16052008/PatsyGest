import test from 'node:test';
import assert from 'node:assert/strict';
import {ouvrirNavigateur,BASE} from './helpers.mjs';

test('Apparence : cinq cartes, palettes clair/sombre et persistance sans erreur hydration', {skip:process.env.PATISGEST_DEMO_E2E!=='true',timeout:180000},async()=>{
 const browser=await ouvrirNavigateur();
 try {
 const page=await browser.newPage({viewport:{width:1440,height:900}});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
 await page.goto(`${BASE}/connexion`);await page.getByRole('button',{name:'Essayer · Propriétaire'}).click();await page.waitForURL('**/tableau-de-bord');
 for(const [id,name,light,dark] of [['atelier','Atelier','rgb(44, 94, 71)','rgb(47, 107, 80)'],['pilotage','Pilotage','rgb(37, 78, 166)','rgb(45, 91, 184)'],['fabrication','Mise en place','rgb(154, 69, 16)','rgb(166, 76, 20)'],['comptoir','Comptoir','rgb(158, 28, 70)','rgb(171, 34, 78)'],['essentiel','Essentiel','rgb(102, 60, 153)','rgb(109, 66, 163)']]){
  await page.goto(`${BASE}/parametres`);await page.waitForLoadState('networkidle');
  await page.locator(`.pg-design-card[data-design-preview='${id}']`).click();
  for(const [mode,expected] of [['light',light],['dark',dark]]){
   await page.getByRole('button',{name:mode==='light'?'Clair':'Sombre',exact:true}).click();
   const cards=await page.locator('.pg-design-card').evaluateAll(els=>els.map(el=>el.getBoundingClientRect().top));
   assert.equal(cards.length,5);assert.ok(cards.every(y=>Math.abs(y-cards[0])<2),`${id} ${mode}: cinq cartes sur une ligne`);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0);
   assert.equal(await page.locator('.pg-design-shot').first().evaluate(el=>Math.round(el.getBoundingClientRect().height)),116);
   await page.waitForTimeout(300);
   assert.equal(await page.locator('.pg-tour-fab').evaluate(el=>getComputedStyle(el).backgroundColor),expected);
   await page.goto(`${BASE}/tableau-de-bord`);await page.waitForLoadState('networkidle');
   assert.equal(await page.locator('html').getAttribute('data-design'),id);assert.equal(await page.locator('html').getAttribute('data-mode'),mode);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0);
   await page.goto(`${BASE}/parametres`);await page.waitForLoadState('networkidle');
  }
 }
 await page.setViewportSize({width:390,height:844});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0);
 assert.deepEqual(errors,[]);
 } finally {await browser.close();}
});
