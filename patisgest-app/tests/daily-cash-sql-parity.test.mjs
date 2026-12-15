// Parité du moteur local sur flux valides, dans PGlite uniquement.
// Les candidats sont appliqués à une base éphémère, jamais au manifeste actif.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { creerChaineActive } from './support/chaine-active.mjs';
import { computeDailyCashTruth, parseSyntheseJourCaisse } from '../src/lib/daily-cash-truth.ts';

const candidates=['72-verite-caisse-et-antivol.sql.txt','73-cakes-labo-stock-couts.sql.txt','74-terrain-dz-offline-securite.sql.txt','75-hotfix-pilote-securite-caisse.sql.txt'];
test('synthèse journalière : parité des champs TS / SQL candidat, sans déploiement',async t=>{
  const {db}=await creerChaineActive({ through: '71-qodra-flow-roi-audit.sql' });
  try {
    for(const file of candidates) await db.exec(await readFile(new URL(`../../audit/candidats-en-cours/${file}`,import.meta.url),'utf8'));
    const client=randomUUID(),site=randomUUID(),otherSite=randomUUID(),article=randomUUID();
    await db.query('insert into clients(id,nom) values ($1,$2)',[client,'Parité caisse']);
    for(const id of [site,otherSite]) await db.query("insert into sites(id,client_id,nom,type) values ($1,$2,'Boutique','boutique')",[id,client]);
    await db.query("insert into articles(id,client_id,code,nom,niveau,unite,pv_ht,tva) values ($1,$2,'PAR','Produit','produit','pcs',100,0)",[article,client]);
    const sales=[
      {id:randomUUID(),totalTtc:100,modePaiement:'especes',paiementsDetail:[{mode:'especes',amountDa:40},{mode:'carte',amountDa:60}],timbreFiscalDa:1},
      {id:randomUUID(),totalTtc:80,modePaiement:'especes',venteACredit:true,paiementsDetail:[{mode:'especes',amountDa:80}]},
      {id:randomUUID(),totalTtc:1000,modePaiement:'especes'},
      {id:randomUUID(),totalTtc:30,modePaiement:'mobile'},
      {id:randomUUID(),totalTtc:20,modePaiement:'cheque_virement'},
    ];
    for(const [index,s] of sales.entries()) { const stored=await db.query(`insert into ventes(id,client_id,site_id,numero,ticket,date_vente,total_ttc,total_ht,mode_paiement,vente_a_credit,paiements_detail,timbre_fiscal_da) values($1,$2,$3,$4,$4,'2026-12-13',$5,$5,$6,$7,$8::jsonb,$9) returning timbre_fiscal_da`,[s.id,client,site,`PAR-${index}`,s.totalTtc,s.modePaiement,s.venteACredit??false,JSON.stringify(s.paiementsDetail??[]),s.timbreFiscalDa??0]); s.timbreFiscalDa=Number(stored.rows[0].timbre_fiscal_da); }
    assert.ok(sales.some(s=>s.timbreFiscalDa>0),"fixture avec timbre réellement calculé par le trigger fiscal");
    const avoirs=[
      {totalTtc:30,venteId:sales[0].id},
      {totalTtc:30,venteId:sales[0].id},
      {totalTtc:10,venteId:sales[1].id},
    ];
    for(const [i,a] of avoirs.entries()) await db.query(`insert into avoirs(client_id,site_id,vente_id,article_id,numero,qte,total_ttc,mode,motif,cree_le) values ($1,$2,$3,$4,$5,0.1,$6,'remise_en_stock','Parité caisse','2026-12-13T12:00:00Z')`,[client,site,a.venteId,article,`AV-${i}`,a.totalTtc]);
    const cakes=[
      {montantDa:25,type:'acompte',modePaiement:'especes',at:'2026-12-12T23:30:00Z'},
      {montantDa:15,type:'solde',modePaiement:'especes',dateDz:'2026-12-13'},
      {montantDa:12,type:'solde',modePaiement:'carte',dateDz:'2026-12-13'},
      {montantDa:13,type:'solde',modePaiement:'mobile',dateDz:'2026-12-13'},
      {montantDa:14,type:'solde',modePaiement:'cheque_virement',dateDz:'2026-12-13'},
      {montantDa:-5,type:'remboursement_acompte',modePaiement:'especes',dateDz:'2026-12-13'},
      {montantDa:-2,type:'remboursement_acompte',modePaiement:'carte',dateDz:'2026-12-13'},
      {montantDa:900,type:'acompte',modePaiement:'especes',at:'2026-12-13T23:30:00Z'},
    ];
    await db.query(`insert into cakes(client_id,site_id,numero,client_nom,date_event,paiements) values($1,$2,'CAKE-PAR','Test','2026-12-20',$3::jsonb)`,[client,site,JSON.stringify(cakes.map(c=>({montant:c.montantDa,type:c.type,mode:c.modePaiement,date_dz:c.dateDz,at:c.at})))]);
    await db.query(`insert into credits_clients(client_id,nom_debiteur,montant_total_da,reglements) values($1,'Test',1000,$2::jsonb)`,[client,JSON.stringify([{montant_da:9,mode:'especes',site_id:site,at:'2026-12-13T12:00:00Z'},{montant_da:99,mode:'carte',site_id:site,at:'2026-12-13T12:00:00Z'},{montant_da:500,mode:'especes',site_id:otherSite,at:'2026-12-13T12:00:00Z'}])]);
    const outs=[{amountDa:3,category:'achat_marche'},{amountDa:4,category:'avance_ouvrier'},{amountDa:5,category:'retrait_patron'}];
    for(const out of outs) await db.query(`insert into sorties_tiroir(id,client_id,site_id,date_sortie,categorie,montant_da,libelle) values($1,$2,$3,'2026-12-13',$4,$5,'Test')`,[randomUUID(),client,site,out.category,out.amountDa]);
    await db.query(`insert into pointages_avances(id,client_id,site_id,date_pointage,employe_nom,role_employe,statut,salaire_jour_da,avance_da,pris_au_tiroir) values($1,$2,$3,'2026-12-13','Test','vendeur','present',100,6,true)`,[randomUUID(),client,site]);
    const input={fondInitialDa:50,ventes:sales,avoirs,reglementsCredits:[{montantDa:9,modeReglement:'especes'}],sortiesTiroir:outs,avancesSalarialesDa:6,cakesPayments:cakes,targetDateDz:'2026-12-13'};
    async function compare(local,day='2026-12-13',s=site){
      const raw=(await db.query('select public.patisgest_synthese_jour_caisse($1,$2,$3::date,$4,$5) as r',[client,s,day,local.fondInitialDa??0,local.inclureTimbre??true])).rows[0].r;
      const parsed=parseSyntheseJourCaisse(raw);
      assert.ok(parsed,'réponse complète SQL reconnue');
      assert.deepEqual(computeDailyCashTruth(local),parsed);
    }
    await t.test('tous les flux, avoirs plafonnés par vente et timbre actif',()=>compare(input));
    await t.test('timbre exclu du tiroir mais conservé dans le détail',()=>compare({...input,inclureTimbre:false}));
    await t.test('autre site : crédits encaissés au bon comptoir seulement',()=>compare({ventes:[],reglementsCredits:[{montantDa:500,modeReglement:'especes'}]},'2026-12-13',otherSite));
    await t.test('jour suivant : acompte déjà compté exclu, frontière UTC+1 respectée',()=>compare({ventes:[],cakesPayments:cakes,targetDateDz:'2026-12-14'},'2026-12-14'));
    await t.test('jour vide : aucune reprise des flux de la veille',()=>compare({ventes:[]},'2026-12-15'));
  } finally {await db.close();}
});
