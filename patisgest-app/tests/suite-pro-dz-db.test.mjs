import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { creerChaineActive } from './support/chaine-active.mjs';
import { parseDashboardAggregate } from '../src/lib/dashboard-aggregate.ts';

const C = randomUUID(), C2 = randomUUID(), SHOP = randomUUID(), LAB = randomUUID(), OTHER = randomUUID();
const OWNER = randomUUID(), SELLER = randomUUID(), BAKER = randomUUID(), OUTSIDER = randomUUID();
const UO = randomUUID(), US = randomUUID(), UB = randomUUID(), UX = randomUUID();
const PRODUCT = randomUUID(), BUTTER = randomUUID();
const ownerEmail = 'suite-owner@example.test', sellerEmail = 'suite-seller@example.test';

async function as(db, uid, work) {
  await db.exec('reset role');
  await db.query("select set_config('test.uid',$1,false)", [uid ?? '']);
  await db.exec(uid === null ? 'set role anon' : 'set role authenticated');
  try { return await work(); }
  finally { await db.exec('reset role'); await db.query("select set_config('test.uid','',false)"); }
}
const rpc = (db, uid, sql, args = []) => as(db, uid, async () => (await db.query(sql, args)).rows[0].r);
const op = (db, uid, kind, data, operationId = randomUUID(), expected = C) => rpc(db, uid, 'select public.suite_pro_appliquer_operation($1,$2,$3,$4,$5) r', [operationId, kind, JSON.stringify(data), expected, uid]);
const stock = async (db, site) => Number((await db.query('select coalesce(sum(qte_rest),0) n from lots where client_id=$1 and site_id=$2 and article_id=$3',[C,site,PRODUCT])).rows[0].n);
const n = async (db, sql, args = []) => Number((await db.query(sql,args)).rows[0].n);

test('62 Suite Pro DZ : transactions réelles, isolement, reprise et agrégats volumineux', async t => {
  // Ce test rejoue volontairement la migration 62 et ses anciens wrappers.
  // L'isoler avant la phase 1 évite de mélanger ces définitions historiques
  // avec le pipeline de vente unifié ajouté ultérieurement.
  const {db, version} = await creerChaineActive({ through: '78-zzz' });
  const sql = await readFile(new URL('../supabase/62-suite-pro-dz.sql', import.meta.url),'utf8');
  try {
    assert.ok(version >= 62, `version attendue >= 62, reçu ${version}`);
    await db.exec(sql);
    await db.exec(`insert into auth.users(id,email) values ('${OWNER}','${ownerEmail}'),('${SELLER}','${sellerEmail}'),('${BAKER}','suite-baker@example.test'),('${OUTSIDER}','suite-other@example.test');
      insert into clients(id,nom) values ('${C}','Suite Pro DZ'),('${C2}','Autre établissement');
      insert into sites(id,client_id,nom,type) values ('${SHOP}','${C}','Boutique Centre','boutique'),('${LAB}','${C}','Labo','laboratoire'),('${OTHER}','${C2}','Hors périmètre','boutique');
      insert into utilisateurs(id,client_id,auth_user_id,email,nom,role) values
        ('${UO}','${C}','${OWNER}','${ownerEmail}','Patron','proprietaire'),('${US}','${C}','${SELLER}','${sellerEmail}','Vente','vendeur'),('${UB}','${C}','${BAKER}','suite-baker@example.test','Chef','labo'),('${UX}','${C2}','${OUTSIDER}','suite-other@example.test','Autre patron','proprietaire');
      insert into equipe_sites(utilisateur_id,site_id) values ('${US}','${SHOP}'),('${UB}','${SHOP}'),('${UB}','${LAB}');
      insert into articles(id,client_id,code,nom,niveau,unite,pv_ht,tva,origine) values
        ('${PRODUCT}','${C}','01234','Baklawa','produit','pcs',200,0,'revente'),('${BUTTER}','${C}','BEURRE','Beurre','matiere','kg',0,0,null);
      insert into lots(client_id,article_id,site_id,numero,qte_init,qte_rest,pu,date_reception,dlc) values
        ('${C}','${PRODUCT}','${SHOP}','SHOP-62',100,100,80,current_date,current_date+30),('${C}','${PRODUCT}','${LAB}','LAB-62',100,100,80,current_date,current_date+30);`);
    const today = (await db.query("select to_char((now() at time zone 'Africa/Algiers')::date,'YYYY-MM-DD') d")).rows[0].d;

    await t.test('avances : tiroir propriétaire, vendeur aveugle et clôture produits déduisent exactement une fois', async () => {
      const id = randomUUID(), advance = {id,siteId:SHOP,date:today,employeNom:'Amine',role:'vendeur',statut:'present',salaireJourDa:1800,avanceDa:500,prisAuTiroir:true};
      await op(db,OWNER,'pointage',advance);
      const operationId = randomUUID(), data = {siteId:SHOP,date:today,fondInitial:1000,especesComptees:500,attendu:0};
      const first = await op(db,OWNER,'cloture',data,operationId);
      assert.equal(first.caisse_bilan.especes_attendues,-500);
      assert.equal(first.caisse_bilan.avances_salariales_da,500);
      assert.equal(first.caisse_bilan.ecart,0);
      assert.deepEqual(await op(db,OWNER,'cloture',data,operationId),first);
      assert.equal(await n(db,'select count(*) n from clotures where site_id=$1',[SHOP]),1);
      await assert.rejects(op(db,OWNER,'cloture',{...data,especesComptees:0},operationId),/Reference deja utilisee/);
      await assert.rejects(op(db,OWNER,'pointage',{...advance,avanceDa:1000}),/Tiroir deja cloture/);
      const blind = await op(db,SELLER,'cloture',{...data,attendu:999999});
      assert.equal(blind.blind,true); assert.equal(blind.caisse_bilan,undefined);
      const b = (await db.query('select caisse_bilan b from clotures where site_id=$1 order by revision desc limit 1',[SHOP])).rows[0].b;
      assert.equal(b.especes_attendues,-500); assert.equal(b.ecart,0);
      const products = {siteId:SHOP,date:today,type:'produits',revise:true,lignes:[{articleId:PRODUCT,produit:0,vendu:0,reporte:0,jete:0,casse:0,offert:0}],caisseBilan:{fondInitial:1000,sortiesEspeces:100,especesComptees:400,motifSortie:'Livraison'}};
      await op(db,OWNER,'cloture',products);
      const p = (await db.query('select caisse_bilan b from clotures where site_id=$1 order by revision desc limit 1',[SHOP])).rows[0].b;
      assert.equal(p.avances_salariales_da,500); assert.equal(p.sortiesEspeces,100); assert.equal(p.especes_attendues,-600); assert.equal(p.ecart,0);
    });

    await t.test('bons signés : départ FEFO idempotent et réception physique sans deuxième mouvement', async () => {
      const id = randomUUID(), operationId = randomUUID();
      const data = {id,fromSiteId:LAB,toSiteId:SHOP,signedByLabo:'Chef',lines:[{articleId:PRODUCT,qtySent:10}]};
      const first = await op(db,BAKER,'transfert',data,operationId);
      assert.equal(first.data.signedByLabo,'Chef'); assert.equal(await stock(db,LAB),90); assert.equal(await stock(db,SHOP),110);
      assert.deepEqual(await op(db,BAKER,'transfert',data,operationId),first);
      assert.equal(await stock(db,LAB),90);
      const receptionId = randomUUID(), receipt = {id,type:'bon',signedByBoutique:'Vente',lines:[{articleId:PRODUCT,qtyReceived:8}]};
      const received = await op(db,SELLER,'reception',receipt,receptionId);
      assert.equal(received.data.statut,'ecart_signale'); assert.equal(received.data.lines[0].qtyReceived,8);
      await op(db,SELLER,'reception',receipt,receptionId);
      assert.equal(await stock(db,SHOP),110); assert.equal(await stock(db,LAB),90);
      await assert.rejects(op(db,SELLER,'reception',receipt),/deja receptionne/);
      await assert.rejects(op(db,OWNER,'transfert',{...data,id:randomUUID(),toSiteId:OTHER}),/Sites non autorises/);
      await assert.rejects(op(db,OWNER,'transfert',{...data,id:randomUUID(),lines:[...data.lines,...data.lines]}),/Article en double/);
      assert.equal(await stock(db,LAB),90,'une ligne invalide annule tout le départ');
    });

    await t.test('réceptions fournisseur : reprise atomique et achats réels hors miroirs de transfert', async () => {
      const supplier = randomUUID();
      await db.query('insert into fournisseurs(id,client_id,nom) values($1,$2,$3)',[supplier,C,'Laiterie']);
      const command = await rpc(db,OWNER,"select public.creer_commande($1,$2,'Suite 62') r",[supplier,JSON.stringify([{articleId:BUTTER,qte:2,pu:1000}])]);
      const operationId = randomUUID(), data = {type:'achat',commandeId:command.commande_id,siteId:LAB,receptions:[{index:0,qte:2,numero:'ACHAT-62',dlc:today}]};
      const received = await op(db,BAKER,'reception',data,operationId);
      assert.equal(received.statut,'recu');
      await op(db,BAKER,'reception',data,operationId);
      assert.equal(await n(db,"select count(*) n from lots where client_id=$1 and numero='ACHAT-62'",[C]),1);
      const purchase = await rpc(db,OWNER,'select public.achats_reels_30_jours($1) r',[today]);
      assert.equal(purchase.reduce((sum,r)=>sum+Number(r.montant_da),0),2000);
      assert.equal(purchase.find(r=>r.site_id===LAB).montant_da,2000);
    });

    await t.test('CRM : vente confirmée uniquement, fidélité et carnet atomiques, aucun point ou crédit en double', async () => {
      const lignes = JSON.stringify([{articleId:PRODUCT,qte:1}]);
      const first = await rpc(db,SELLER,"select public.vendre_panier_fidelite($1,$2,'LOYAL-62','especes','0550124578') r",[SHOP,lignes]);
      const after = await stock(db,SHOP);
      const again = await rpc(db,SELLER,"select public.vendre_panier_fidelite($1,$2,'LOYAL-62','especes','+213550124578') r",[SHOP,lignes]);
      assert.equal(again.sale_id,first.sale_id); assert.equal(await stock(db,SHOP),after);
      let customer = (await db.query("select * from crm_clients where client_id=$1 and telephone='213550124578'",[C])).rows[0];
      assert.equal(customer.visites,1); assert.equal(Number(customer.total_depense_da),200); assert.equal(customer.points,1);
      await assert.rejects(rpc(db,SELLER,"select public.vendre_panier_fidelite($1,$2,'LOYAL-62','especes','0662124578') r",[SHOP,lignes]),/autre client/);
      await assert.rejects(rpc(db,SELLER,"select public.vendre_panier_fidelite($1,$2,'LOYAL-FAIL','especes','bad') r",[SHOP,lignes]),/Telephone/);
      assert.equal(await n(db,"select count(*) n from ventes where ticket='LOYAL-FAIL'"),0);
      const debtor = JSON.stringify({nomDebiteur:'Café Centre',telephone:'0550124578',typeCompte:'cafe_entreprise'});
      const credit = await rpc(db,SELLER,"select public.vendre_panier_carnet($1,$2,'CREDIT-62',$3,'0550124578') r",[SHOP,lignes,debtor]);
      const replay = await rpc(db,SELLER,"select public.vendre_panier_carnet($1,$2,'CREDIT-62',$3,'0550124578') r",[SHOP,lignes,debtor]);
      assert.equal(credit.creditId,replay.creditId); assert.equal(await n(db,'select count(*) n from credits_clients where vente_id=$1',[credit.sale_id]),1);
      customer = (await db.query("select * from crm_clients where client_id=$1 and telephone='213550124578'",[C])).rows[0];
      assert.equal(customer.visites,2); assert.equal(customer.points,2);
      await assert.rejects(rpc(db,SELLER,"select public.vendre_panier_carnet($1,$2,'CREDIT-62',$3,'0550124578') r",[SHOP,lignes,JSON.stringify({nomDebiteur:'Autre',telephone:'0550124578',typeCompte:'particulier'})]),/autre debiteur/);
      const aggregate = await rpc(db,OWNER,'select public.dashboard_multi_boutiques_resume($1,$1) r',[today]);
      assert.equal(aggregate.daily.find(r=>r.mode_paiement==='credit').total_ttc,200,'le carnet ne gonfle pas les virements encaissés');
      const counted = await op(db,OWNER,'cloture',{siteId:SHOP,date:today,fondInitial:1000,especesComptees:700,attendu:999999});
      assert.equal(counted.caisse_bilan.especes_attendues,-300,'le patron recalcule les 200 DA espèces réels moins les 500 DA d’avance, pas le montant client');
      assert.equal(counted.caisse_bilan.ecart,0);
      const beforeFailure = await stock(db,SHOP);
      await db.exec("create function public.suite_test_reject_credit() returns trigger language plpgsql as $$begin raise exception 'Echec de dette simule'; end$$; create trigger suite_test_reject_credit before insert on credits_clients for each row execute function public.suite_test_reject_credit()");
      try {
        await assert.rejects(rpc(db,SELLER,"select public.vendre_panier_carnet($1,$2,'CREDIT-FAIL',$3,'0550124578') r",[SHOP,lignes,debtor]),/Echec de dette simule/);
        assert.equal(await stock(db,SHOP),beforeFailure,'le rejet de dette annule aussi la sortie FEFO');
        assert.equal(await n(db,"select count(*) n from ventes where ticket='CREDIT-FAIL'"),0);
        assert.equal(await n(db,"select visites n from crm_clients where client_id=$1 and telephone='213550124578'",[C]),2,'ni visite ni point sur vente annulée');
      } finally { await db.exec('drop trigger suite_test_reject_credit on credits_clients; drop function public.suite_test_reject_credit()'); }

    });

    await t.test('sous-recettes : cascade, rendement fractionnaire, regroupement stock et rollback des cycles', async () => {
      const base = randomUUID(), parent = randomUUID();
      const ingredient = [{id:'butter',nom:'Beurre',qty:500,unite:'g',prix:1000,basePrix:'par_kg',stockArticleId:BUTTER}];
      await as(db,OWNER,()=>db.query("insert into recettes_libres(id,client_id,nom,parts,rendement_qte,unite_portion,emballage_da,cuisson_mo_da,ingredients) values($1,$2,'Base crème',1,.5,'kg',0,0,$3)",[base,C,JSON.stringify(ingredient)]));
      const links = [{id:'cream',nom:'Crème',qty:100,unite:'g',prix:0,basePrix:'par_kg',subRecipeId:base},{id:'butter',nom:'Beurre',qty:.1,unite:'kg',prix:1000,basePrix:'par_kg',stockArticleId:BUTTER}];
      await as(db,OWNER,()=>db.query("insert into recettes_libres(id,client_id,nom,parts,ingredients) values($1,$2,'Gâteau crème',10,$3)",[parent,C,JSON.stringify(links)]));
      let row = (await db.query('select * from recettes_libres where id=$1',[parent])).rows[0];
      assert.equal(Number(row.cout_unitaire_da),20);
      await assert.rejects(as(db,OWNER,()=>db.query('update recettes_libres set ingredients=$1 where id=$2',[JSON.stringify([{...ingredient[0],unite:'ml'}]),base])),/Unite incompatible/);
      let version = (await db.query('select ingredients from recette_versions where famille_id=$1 and active',[row.linked_recipe_id])).rows[0];
      assert.equal(version.ingredients.length,1); assert.equal(version.ingredients[0].u,'kg'); assert.equal(version.ingredients[0].q,.2);
      await as(db,OWNER,()=>db.query('update recettes_libres set ingredients=$1 where id=$2',[JSON.stringify([{...ingredient[0],prix:2000}]),base]));
      row = (await db.query('select * from recettes_libres where id=$1',[parent])).rows[0];
      assert.equal(Number(row.cout_unitaire_da),30,'le prix de la base propage les coûts sans recopier son ancien prix');
      await assert.rejects(as(db,OWNER,()=>db.query('update recettes_libres set ingredients=$1 where id=$2',[JSON.stringify([{...links[0],subRecipeId:parent,unite:'pcs'}]),base])),/Cycle/);
      await assert.rejects(as(db,OWNER,()=>db.query('delete from recettes_libres where id=$1',[base])),/Base utilisee/);
      const masked = await as(db,BAKER,()=>db.query('select * from recettes_libres_visibles where id=$1',[base]));
      assert.equal(masked.rows[0].cout_unitaire_da,null); assert.equal(masked.rows[0].ingredients[0].prix,undefined);
      await as(db,BAKER,()=>db.query("update recettes_libres set ingredients=$1,prix_vente_da=0,statut_prix='a_verifier_patron' where id=$2",[JSON.stringify([{...ingredient[0],qty:250,prix:0}]),base]));
      const stored = (await db.query('select ingredients from recettes_libres where id=$1',[base])).rows[0].ingredients;
      assert.equal(stored[0].prix,2000,'le grammage labo ne remet pas à zéro un prix masqué');
    });

    await t.test('suivi anonyme : jeton opaque, projection blanche et aucune lecture directe des commandes', async () => {
      const cake = (await db.query("insert into cakes(client_id,numero,client_nom,telephone,date_event,nb_parts,notes) values($1,'CAKE-62','Nom secret','0550112233',current_date,12,'Allergie confidentielle') returning code_suivi",[C])).rows[0];
      assert.match(cake.code_suivi,/^[a-f0-9]{32}$/);
      await assert.rejects(rpc(db,null,'select public.suivi_gateaux_public($1) r',[cake.code_suivi]),/permission denied/);
      await assert.rejects(rpc(db,SELLER,'select public.suivi_gateaux_public($1) r',[cake.code_suivi]),/permission denied/);
      await assert.rejects(as(db,null,()=>db.query('select client_nom,telephone from cakes')),/permission denied/);
      // Le visiteur passe par la page Next, seule détentrice du rôle service.
      await db.exec('set role service_role');
      try {
        const projection = async code => (await db.query('select public.suivi_gateaux_public($1) r',[code])).rows[0].r;
        const publicResult = await projection(cake.code_suivi);
        assert.deepEqual(Object.keys(publicResult).sort(),['dateEvent','nbParts','statut']);
        assert.equal(publicResult.nbParts,12);
        assert.equal(await projection('invalide'),null);
        assert.equal(await projection('0'.repeat(32)),null);
      } finally { await db.exec('reset role'); }
    });

    await t.test('RLS, rôles, modules et session : tous les nouveaux chemins refusent les accès hors périmètre', async () => {
      for (const uid of [SELLER,BAKER,OUTSIDER]) {
        const rows = await as(db,uid,()=>db.query('select * from pointages_avances where client_id=$1',[C]));
        assert.equal(rows.rows.length,0);
        await assert.rejects(op(db,uid,'dette',{id:randomUUID(),fournisseurNom:'Intrus',montantTotalDa:100,montantRegleDa:0,statut:'ouvert'}),/Acces refuse|session a change/);
      }
      await assert.rejects(op(db,OWNER,'alerte_vitrine',{id:randomUUID(),siteId:OTHER,articleId:PRODUCT,qtyRequested:20,currentStock:0}),/Site non autorise/);
      await assert.rejects(as(db,SELLER,()=>db.query('select * from offline_operations')),/permission denied/);
      await assert.rejects(rpc(db,BAKER,'select public.dashboard_multi_boutiques_resume($1,$1) r',[today]),/Acces refuse/);
      const alertId = randomUUID(), payload = {id:alertId,siteId:SHOP,articleId:PRODUCT,qtyRequested:20,currentStock:2};
      const queuedId = randomUUID(); await op(db,SELLER,'alerte_vitrine',payload,queuedId);
      await db.query("insert into acces_modules(utilisateur_id,module,actif) values($1,'caisse',false)",[US]);
      await assert.rejects(op(db,SELLER,'alerte_vitrine',payload,queuedId),/Module desactive/,'même un rejeu exact respecte les droits actuels');
      await db.query("delete from acces_modules where utilisateur_id=$1 and module='caisse'",[US]);
      await op(db,BAKER,'alerte_vitrine',{id:alertId,action:'statut',statut:'en_preparation'});
      assert.equal((await db.query('select statut from alertes_vitrine where id=$1',[alertId])).rows[0].statut,'en_preparation');
    });

    await t.test('20 005 tickets SQL : aucune troncature et aucun double CA après expansion des lignes', async () => {
      await db.query(`insert into ventes(client_id,site_id,numero,ticket,date_vente,source,mode_paiement,total_ht,total_ttc,lignes)
        select $1,$2,'BENCH-'||i,'BENCH-'||i,current_date-1,'caisse','especes',12,12,jsonb_build_array(jsonb_build_object('articleId',$3::text,'qty',1,'totalTTC',5),jsonb_build_object('articleId',$3::text,'qty',2,'totalTTC',7)) from generate_series(1,20005) i`,[C,SHOP,PRODUCT]);
      const yesterday = (await db.query("select to_char(current_date-1,'YYYY-MM-DD') d")).rows[0].d;
      const raw = await rpc(db,OWNER,'select public.dashboard_multi_boutiques_resume($1,$1) r',[yesterday]);
      const result = parseDashboardAggregate(raw);
      assert.ok(result); assert.equal(result.totalTickets,20005);
      assert.equal(result.rows.reduce((s,r)=>s+r.totalTTC,0),240060);
      assert.equal(result.rows.flatMap(r=>r.lignes).reduce((s,r)=>s+r.qty,0),60015);
      assert.equal(result.rows.reduce((s,r)=>s+(r.ticketCount??0),0),20005);
      assert.equal(raw.products[0].total_ttc,240060);
    });

    await t.test('migration 62 rejouée après données : ne double ni versions, ni points, ni avances', async () => {
      const before = await n(db,'select count(*) n from recette_versions');
      const points = await n(db,'select sum(points) n from crm_clients where client_id=$1',[C]);
      await db.exec(sql);
      assert.equal(await n(db,'select count(*) n from recette_versions'),before);
      assert.equal(await n(db,'select sum(points) n from crm_clients where client_id=$1',[C]),points);
      assert.equal(await n(db,'select sum(avance_da) n from pointages_avances where client_id=$1',[C]),500);
      assert.ok((await n(db,'select version n from app_schema_version')) >= 62);
    });
  } finally { await db.close(); }
});
