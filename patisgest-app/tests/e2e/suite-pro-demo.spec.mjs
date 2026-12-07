// Démo locale uniquement. Aucun compte réel, aucune mutation Supabase.
// PATISGEST_DEMO_E2E=true PATSYGEST_E2E_BASE=http://127.0.0.1:3000
import test from 'node:test';
import assert from 'node:assert/strict';
import {ouvrirNavigateur,BASE} from './helpers.mjs';

const options={skip:process.env.PATISGEST_DEMO_E2E!=='true',timeout:180000};
const STATE='patisgest-demo-v1';
const normalize=text=>text.replace(/\s+/g,' ');
const money=value=>normalize(`${value.toLocaleString('fr-FR',{maximumFractionDigits:2})} DA`);
async function login(page,role='Propriétaire') {
  await page.goto(`${BASE}/connexion`);
  await page.getByRole('button',{name:`Essayer · ${role}`}).click();
  await page.waitForURL('**/tableau-de-bord');
  await page.waitForLoadState('networkidle');
}
async function go(page,path) {await page.goto(`${BASE}/${path}`);await page.waitForLoadState('networkidle');}
async function read(page,key=STATE) {return page.evaluate(key=>JSON.parse(localStorage.getItem(key)),key);}
// Attentes sur le stockage réellement écrit, pas seulement sur un message visuel.
async function waitCollection(page,key,length) {await page.waitForFunction(({key,length})=>JSON.parse(localStorage.getItem(key)??'[]').length===length,{key,length});}

// Réception -> achats SIG -> pointage -> clôture -> rechargement -> digest.
test('Suite Pro navigateur : réception réelle, SIG labo, avance et clôture persistantes sans double comptage',options,async()=>{
  const browser=await ouvrirNavigateur();
  try {
    const page=await browser.newPage({viewport:{width:1440,height:1000}}), errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await login(page);await go(page,'achats');
    const create=page.locator('section').filter({has:page.getByRole('heading',{name:'Créer un bon de commande',exact:true})});
    await create.getByLabel(/^Article/).selectOption({label:'Farine pâtissière'});
    await create.getByLabel('Quantité',{exact:true}).fill('3');
    await create.getByRole('button',{name:'Créer le bon',exact:true}).click();
    await page.waitForFunction(()=>Boolean(localStorage.getItem('patisgest-demo-v1')));
    let state=await read(page),order=state.purchases.at(-1);
    assert.equal(order.qty,3);
    const receipt=page.locator('form').filter({has:page.getByLabel(`Quantité reçue ${order.numero}`,{exact:true})});
    await receipt.getByLabel(`Quantité reçue ${order.numero}`,{exact:true}).fill('2');
    await receipt.getByLabel(`Lot ${order.numero}`,{exact:true}).fill('NAV-SUITE-62');
    await receipt.getByLabel(`DLC ${order.numero}`,{exact:true}).fill('2099-01-01');
    await receipt.getByLabel(`Site ${order.numero}`,{exact:true}).selectOption('Labo');
    await receipt.getByRole('button',{name:'Réceptionner',exact:true}).click();
    await page.waitForFunction(()=>JSON.parse(localStorage.getItem('patisgest-demo-v1')).lots.some(l=>l.numero==='NAV-SUITE-62'));
    state=await read(page);
    assert.equal(state.purchases.at(-1).received,2);
    assert.equal(state.lots.at(-1).origin.type,'purchase');
    assert.equal(state.lots.at(-1).qte,2);
    // Les coûts se règlent désormais dans Calcul & Prix, pas dans Achats.
    await go(page,'simulation');
    await page.getByRole('button',{name:'Matières & Hausses',exact:true}).click();
    const material=page.locator('form').filter({has:page.getByText('Farine pâtissière',{exact:true})});
    await material.getByLabel('Prix d’achat Farine pâtissière',{exact:true}).fill('1000');
    await material.getByRole('button',{name:'Mettre à jour',exact:true}).click();
    await page.waitForFunction(()=>JSON.parse(localStorage.getItem('patisgest-demo-v1')).lots.find(l=>l.numero==='NAV-SUITE-62')?.pu===1000);


    await go(page,'tableau-de-bord');
    // Fixture : le premier tiroir doit être ouvert pour saisir le pointage.
    await page.evaluate(()=>{
      const data=JSON.parse(localStorage.getItem('patisgest-demo-v1'));
      const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Algiers',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
      data.closings=data.closings.filter(c=>!(c.site==='Boutique'&&c.date===today));
      localStorage.setItem('patisgest-demo-v1',JSON.stringify(data));window.dispatchEvent(new Event('patisgest-demo-workspace-updated'));
    });
    const showAll=page.getByRole('button',{name:'Afficher tout l’atelier',exact:true});
    if (await showAll.count()) await showAll.click();
    await page.getByRole('button',{name:'Rentabilité & SIG',exact:true}).first().click();
    await page.getByRole('button',{name:'Injecter achats + CA des 30 jours (réseau)',exact:true}).click();
    await page.waitForFunction(()=>JSON.parse(localStorage.getItem('patisgest-monthly-finance-v1-demo')??'null')?.bySite?.Labo?.manualMaterialsDa===2000);
    const config=await read(page,'patisgest-monthly-finance-v1-demo');
    assert.equal(config.bySite.Labo.manualMaterialsDa,2000);
    assert.equal(config.bySite.Boutique.manualMaterialsDa,0);
    await page.getByRole('button',{name:'Figer ce mois',exact:true}).click();
    await waitCollection(page,'patisgest.sig_history.v1.demo',1);
    assert.equal((await read(page,'patisgest.sig_history.v1.demo'))[0].matieresDa,2000,'achats labo inclus une seule fois');

    const finance=page.getByRole('region',{name:'Trésorerie, équipe et avances'});
    await finance.getByLabel('Employé',{exact:true}).fill('Validation navigateur');
    await finance.getByLabel(/^Site/).selectOption('Boutique');
    await finance.getByLabel(/^Équipe/).selectOption('vendeur');
    await finance.getByLabel('Salaire journalier (DA)',{exact:true}).fill('1800');
    await finance.getByRole('button',{name:'500 DA',exact:true}).click();
    await finance.getByRole('button',{name:'Enregistrer le pointage',exact:true}).click();
    await waitCollection(page,'patisgest.attendance_advances.v1.demo',1);
    const attendance=(await read(page,'patisgest.attendance_advances.v1.demo'))[0];
    assert.equal(attendance.avanceDa,500);assert.equal(attendance.salaireJourDa,1800);
    await finance.getByRole('button',{name:/^Boutique Centre-Ville · SIG/}).click();
    await page.waitForFunction(()=>JSON.parse(localStorage.getItem('patisgest-monthly-finance-v1-demo')).bySite.Boutique.payrollSource==='attendance');
    const closing=page.locator('section').filter({has:page.getByRole('heading',{name:'Fermeture de caisse du jour',exact:true})});
    assert.match(await closing.innerText(),/avances de salaire/);
    state=await read(page);
    const cash=state.sales.filter(s=>s.site==='Boutique'&&s.date.slice(0,10)===attendance.date&&!s.venteACredit&&(s.modePaiement==='especes'||s.modePaiement==null)).reduce((sum,s)=>sum+Math.round(s.totalTTC*100),0)/100;
    await closing.getByLabel('Fond de caisse du matin (DA)',{exact:true}).fill('1000');
    await closing.getByLabel('Espèces comptées ce soir (DA)',{exact:true}).fill(String(Math.round((1000+cash-500)*100)/100));
    await closing.getByRole('button',{name:'Valider le comptage',exact:true}).click();
    await page.waitForFunction(()=>JSON.parse(localStorage.getItem('patisgest-demo-v1')).closings.at(-1)?.caisseBilan?.avances_salariales_da===500);
    const counted=(await read(page)).closings.at(-1).caisseBilan;
    assert.equal(counted.ecart,0);assert.equal(counted.especes_attendues,Math.round((cash-500)*100)/100);
    await page.reload();await page.waitForLoadState('networkidle');
    assert.equal((await read(page,'patisgest.attendance_advances.v1.demo')).length,1);
    assert.equal((await read(page)).closings.at(-1).caisseBilan.ecart,0);
    const evening=page.getByRole('region',{name:'Bilan du soir WhatsApp et Ticket Z'});
    const allToday=(await read(page)).sales.filter(s=>s.date.slice(0,10)===attendance.date).reduce((sum,s)=>sum+Math.round(s.totalTTC*100),0)/100;
    assert.ok(normalize(await evening.locator('pre').innerText()).includes(`Ventes du jour : ${money(Math.round(allToday))}`), `Ticket: ${normalize(await evening.locator('pre').innerText())} ; attendu ${money(Math.round(allToday))}`);
    assert.deepEqual(errors,[]);
  } finally {await browser.close();}
});

test('Suite Pro navigateur : Rush, F2/F9, fidélité, pesée tactile et minuteries au rechargement',options,async()=>{
  const browser=await ouvrirNavigateur();
  try {
    const page=await browser.newPage({viewport:{width:1440,height:1000}}), errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await login(page);await go(page,'caisse');
    await page.getByRole('button',{name:'⚡ Rush tactile',exact:true}).click();
    assert.equal(await page.getByRole('button',{name:'⚡ Rush activé',exact:true}).getAttribute('aria-pressed'),'true');
    assert.equal(await page.locator('.pg-product-grid').evaluate(el=>getComputedStyle(el).gridTemplateColumns.split(' ').length),2);
    await page.keyboard.press('F2');assert.equal(await page.getByRole('searchbox',{name:'Chercher un produit'}).evaluate(el=>el===document.activeElement),true);
    const product=page.getByRole('button',{name:/Éclair chocolat/}).first();await product.click();
    const badge=product.locator('.pg-product-select');
    assert.equal(await badge.evaluate(el=>el.style.width),'auto');
    assert.equal(await badge.evaluate(el=>el.style.minWidth),'2.25rem');
    await page.getByLabel(/^Fidélité · téléphone/).fill('0550123456');
    await page.getByRole('button',{name:'+1000 DA',exact:true}).click();
    await page.keyboard.press('F9');
    await waitCollection(page,'patisgest.crm_clients.v1.demo',1);
    assert.equal((await read(page,'patisgest.crm_clients.v1.demo'))[0].visites,1);
    await page.keyboard.press('F9');
    assert.equal((await read(page,'patisgest.crm_clients.v1.demo'))[0].visites,1,'aucun point au second raccourci sans panier');
    await go(page,'recettes');await page.getByRole('button',{name:'⚖ Peser · mains farinées',exact:true}).first().click();
    const dialog=page.getByRole('dialog');
    await dialog.getByRole('button',{name:'×2',exact:true}).click();
    assert.doesNotMatch(await dialog.getByRole('button',{name:'×2',exact:true}).getAttribute('class'),/transition-colors/);
    assert.equal(await dialog.getByLabel('Multiplicateur',{exact:true}).evaluate(el=>el.style.width),'4.5rem');
    await dialog.getByRole('checkbox').first().check();
    assert.match(await dialog.getByRole('status').innerText(),/^1\//);
    await dialog.getByRole('button',{name:'Fermer ✕',exact:true}).click();
    const timers=page.locator('details').filter({has:page.locator('summary').filter({hasText:'Minuteries de four'})});
    // Le panneau embarque un <details> imbriqué (sélecteur des 12 profils
    // d'alarme, guide étape 9) : viser le summary direct du panneau, sinon
    // le locator strict résout à deux éléments.
    await timers.locator('summary').first().click();
    await timers.getByLabel('Four / fournée',{exact:true}).fill('Four validation');
    await timers.getByLabel('Minutes',{exact:true}).fill('20');
    await timers.getByRole('button',{name:'Activer le son & démarrer',exact:true}).click();
    await waitCollection(page,'patisgest.oven_timers.v1.demo',1);
    const first=(await read(page,'patisgest.oven_timers.v1.demo'))[0];
    await timers.getByLabel('Four / fournée',{exact:true}).fill('Four 2 validation');
    await timers.getByRole('button',{name:'Activer le son & démarrer',exact:true}).click();
    await waitCollection(page,'patisgest.oven_timers.v1.demo',2);
    await page.reload();await page.waitForLoadState('networkidle');
    assert.equal((await read(page,'patisgest.oven_timers.v1.demo'))[0].deadline,first.deadline);
    await page.setViewportSize({width:390,height:844});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0);
    await go(page,'caisse');
    assert.equal(await page.locator('.pg-product-grid').evaluate(el=>getComputedStyle(el).gridTemplateColumns.split(' ').length),1);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0);
    assert.equal((await read(page,'patisgest.crm_clients.v1.demo'))[0].visites,1);
    assert.deepEqual(errors,[]);
  } finally {await browser.close();}
});

test('Suite Pro navigateur : file durable au rechargement, statut hors ligne et compte suivant cloisonné',options,async()=>{
  const browser=await ouvrirNavigateur();
  try {
    const context=await browser.newContext({viewport:{width:1440,height:1000}}),page=await context.newPage();
    await login(page);
    const now=new Date().toISOString(),tenant='11111111-1111-4111-8111-111111111111';
    // Identités de démonstration, reprises de pilot-accounts.ts.
    const entry=(id,user,label)=>({id,kind:'cloture',label,payload:{id,siteId:'Boutique',date:now.slice(0,10),especesComptees:500},scopeKey:tenant,authUserId:user,createdAt:now,attempts:0});
    const rows=[entry('owner-pending','33333333-3333-4333-8333-333333333301','Comptage propriétaire en attente'),entry('seller-pending','33333333-3333-4333-8333-333333333303','Comptage vendeur en attente')];
    await page.evaluate(rows=>{localStorage.setItem('patisgest.offline_ops.v1',JSON.stringify(rows));window.dispatchEvent(new Event('patisgest-offline-ops-updated'));},rows);
    await page.getByRole('button',{name:'Synchroniser 1 opération(s)',exact:true}).waitFor();
    assert.match(await page.locator('#operations-hors-ligne').innerText(),/Comptage propriétaire/);
    assert.doesNotMatch(await page.locator('#operations-hors-ligne').innerText(),/Comptage vendeur/);
    await context.setOffline(true);
    await page.getByText('Mode hors-ligne actif',{exact:true}).waitFor();
    assert.match(await page.getByText(/Mode hors-ligne actif/).first().locator('..').innerText(),/1 élément/);
    await context.setOffline(false);await page.reload();await page.waitForLoadState('networkidle');
    assert.deepEqual(await read(page,'patisgest.offline_ops.v1'),rows);
    await page.getByRole('button',{name:'Déconnexion',exact:true}).click();await page.waitForURL('**/connexion');
    assert.deepEqual(await read(page,'patisgest.offline_ops.v1'),rows,'la déconnexion ne perd pas les opérations non confirmées');
    await login(page,'Vendeur');
    await page.getByRole('button',{name:'Synchroniser 1 opération(s)',exact:true}).waitFor();
    assert.doesNotMatch(await page.locator('body').innerText(),/Comptage propriétaire en attente/);
    assert.equal((await read(page,'patisgest.offline_ops.v1')).length,2);
  } finally {await browser.close();}
});

test('Suite Pro navigateur : départ signé FEFO, écart reçu sans double stock et réassort caisse → labo',options,async()=>{
  const browser=await ouvrirNavigateur();
  try {
    const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await login(page);await go(page,'achats');
    // Une commande non réceptionnée persiste l’état initial, sans modifier les lots.
    const create=page.locator('section').filter({has:page.getByRole('heading',{name:'Créer un bon de commande',exact:true})});
    await create.getByLabel(/^Article/).selectOption('farine');
    await create.getByLabel('Quantité',{exact:true}).fill('1');
    await create.getByRole('button',{name:'Créer le bon',exact:true}).click();
    await page.waitForFunction(()=>Boolean(localStorage.getItem('patisgest-demo-v1')));
    await go(page,'transferts');
    const slips=page.getByRole('region',{name:'Bons de transfert signés'});
    const before=await read(page);
    const stock=(state,site)=>state.lots.filter(l=>l.articleId==='farine'&&l.site===site).reduce((sum,l)=>sum+l.qte,0);
    await slips.getByLabel(/^Article/).selectOption('farine');
    await slips.getByLabel(/^Départ/).selectOption('Labo');
    await slips.getByLabel(/^Arrivée/).selectOption('Boutique');
    await slips.getByLabel('Quantité envoyée',{exact:true}).fill('10');
    await slips.getByLabel('Signature départ',{exact:true}).fill('Laboratoire validation');
    await slips.getByRole('button',{name:'Signer & enregistrer le départ',exact:true}).click();
    await waitCollection(page,'patisgest.signed_transfers.v1.demo',1);
    const sent=await read(page),slip=(await read(page,'patisgest.signed_transfers.v1.demo'))[0];
    assert.ok(Math.abs(stock(sent,'Labo')-(stock(before,'Labo')-10))<1e-8);
    assert.ok(Math.abs(stock(sent,'Boutique')-(stock(before,'Boutique')+10))<1e-8);
    assert.equal(sent.transfers.length,before.transfers.length+1);
    assert.equal(slip.signedByLabo,'Laboratoire validation');
    assert.equal(slip.lines[0].qtySent,10);
    assert.equal(slip.statut,'envoye_labo');
    await go(page,'caisse');
    const reception=page.getByRole('region',{name:'Bons de transfert signés'});
    await reception.getByRole('button',{name:'Compter & signer la réception',exact:true}).click();
    await reception.getByLabel('Quantité physiquement reçue · Farine pâtissière',{exact:true}).fill('8');
    await reception.getByLabel('Signature de réception',{exact:true}).fill('Boutique validation');
    await reception.getByRole('button',{name:'Valider le comptage reçu',exact:true}).click();
    await page.waitForFunction(()=>JSON.parse(localStorage.getItem('patisgest.signed_transfers.v1.demo'))[0].statut==='ecart_signale');
    const received=(await read(page,'patisgest.signed_transfers.v1.demo'))[0];
    assert.equal(received.lines[0].qtyReceived,8);
    assert.equal(received.lines[0].qtySent,10);
    assert.equal(received.signedByBoutique,'Boutique validation');
    assert.deepEqual((await read(page)).lots,sent.lots,'la réception ne déplace pas à nouveau les lots');
    await page.reload();await page.waitForLoadState('networkidle');
    await reception.getByText('Écart signalé',{exact:true}).waitFor();
    assert.equal(await reception.getByRole('button',{name:'Compter & signer la réception',exact:true}).count(),0);

    // Seul le stock bas est une fixture : la demande et ses statuts passent par les vrais boutons.
    await page.evaluate(()=>{
      const state=JSON.parse(localStorage.getItem('patisgest-demo-v1'));
      const lots=state.lots.filter(l=>l.articleId==='eclair'&&l.site==='Boutique');
      lots.forEach(l=>{l.qte=0;});lots[0].qte=5;lots[0].dlc='2099-01-01';
      localStorage.setItem('patisgest-demo-v1',JSON.stringify(state));window.dispatchEvent(new Event('patisgest-demo-workspace-updated'));
    });
    const product=page.getByRole('button',{name:/Éclair chocolat/}).first();
    await product.locator('..').getByRole('button',{name:'+20 au labo',exact:true}).click();
    await waitCollection(page,'patisgest.vitrine_alerts.v1.demo',1);
    const alert=(await read(page,'patisgest.vitrine_alerts.v1.demo'))[0];
    assert.equal(alert.articleId,'eclair');assert.equal(alert.siteId,'Boutique');assert.equal(alert.qtyRequested,20);assert.equal(alert.currentStock,5);
    assert.equal(await product.locator('..').getByRole('button',{name:'Réassort demandé ✓',exact:true}).isDisabled(),true);
    const beforeStatus=(await read(page)).lots;
    await go(page,'production');
    await page.locator('summary').filter({hasText:'Écran labo & commandes spéciales'}).click();
    const lab=page.getByRole('region',{name:'Écran Cuisine et Laboratoire'});
    assert.match(await lab.innerText(),/Éclair chocolat · \+20/);
    await lab.getByRole('button',{name:'Prendre en préparation',exact:true}).click();
    await page.waitForFunction(()=>JSON.parse(localStorage.getItem('patisgest.vitrine_alerts.v1.demo'))[0].statut==='en_preparation');
    await lab.getByRole('button',{name:'Marquer envoyé',exact:true}).click();
    await page.waitForFunction(()=>JSON.parse(localStorage.getItem('patisgest.vitrine_alerts.v1.demo'))[0].statut==='envoye');
    assert.deepEqual((await read(page)).lots,beforeStatus,'un changement de statut ne crée pas de stock');
    assert.deepEqual(errors,[]);
  } finally {await browser.close();}
});
