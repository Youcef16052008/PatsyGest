import { test } from 'node:test';
import assert from 'node:assert/strict';
import { creerChaineActive } from './support/chaine-active.mjs';

const C='11111111-1111-4111-8111-111111111111';
const OTHER='22222222-2222-4222-8222-222222222222';
const U='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const R='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';

test('60/61: liaison transactionnelle, version, suppression historique, RLS et rollback', async () => {
 const {db}=await creerChaineActive();
 try {
  await db.exec(`insert into auth.users(id,email) values('${U}','liaison@example.test');
   insert into public.clients(id,nom) values('${C}','Test'),('${OTHER}','Autre');
   insert into public.utilisateurs(client_id,auth_user_id,email,nom,role) values('${C}','${U}','liaison@example.test','Patron','proprietaire');`);
  await db.query("select set_config('test.uid',$1,false)",[U]);
  await db.exec('set role authenticated');
  await db.query(`insert into public.recettes_libres(id,client_id,nom,parts,prix_vente_da,ingredients) values($1,$2,'Fraisier',10,300,$3)`,[R,C,JSON.stringify([{nom:'Fraise',qty:500,unite:'g',prix:1000,basePrix:'par_kg'}])]);
  let row=(await db.query('select * from public.recettes_libres_visibles where id=$1',[R])).rows[0];
  assert.ok(row.linked_article_id);assert.ok(row.linked_recipe_id);assert.equal(Number(row.cout_unitaire_da),50);
  const art=(await db.query('select * from public.articles where id=$1',[row.linked_article_id])).rows[0];
  assert.equal(art.origine,'recette');assert.equal(Number(art.pv_ht),300);
  await db.exec(`update public.recettes_libres set prix_vente_da=350 where id='${R}'`);
  assert.equal(Number((await db.query('select count(*) n from public.recette_versions where famille_id=$1',[row.linked_recipe_id])).rows[0].n),2);
  await assert.rejects(db.query(`insert into public.recettes_libres(client_id,nom) values($1,'Intrusion')`,[OTHER]));
  await assert.rejects(db.query(`update public.recettes_libres set ingredients=$1 where id=$2`,[JSON.stringify([{stockArticleId:'cccccccc-cccc-4ccc-8ccc-cccccccccccc',qty:1,prix:1}]),R]));
  assert.equal((await db.query('select prix_vente_da from public.recettes_libres_visibles where id=$1',[R])).rows[0].prix_vente_da,'350.00');
  const site=(await db.query("insert into public.sites(client_id,nom) values($1,'Labo') returning id",[C])).rows[0].id;
  const version=(await db.query('select id from public.recette_versions where famille_id=$1 and active',[row.linked_recipe_id])).rows[0].id;
  const options=await db.query('select * from public.cake_options_production()');
  assert.ok(options.rows.some(r=>r.version_id===version));
  const order=(await db.query("select public.creer_of($1,$2,6,current_date,'liaison-cout-seul') as r",[version,site])).rows[0].r;
  assert.ok(order.of_id);
  assert.deepEqual(order.besoins,[]);
  assert.equal(Number((await db.query('select count(*) n from public.lots where client_id=$1',[C])).rows[0].n),0);
  await db.query('delete from public.recettes_libres where id=$1',[R]);
  assert.equal((await db.query('select recette_active from public.catalogue_liaison() where article_id=$1',[row.linked_article_id])).rows[0].recette_active,false);
  assert.equal((await db.query('select origine from public.articles where id=$1',[row.linked_article_id])).rows[0].origine,'recette');
  assert.equal(Number((await db.query('select count(*) n from public.recette_versions where famille_id=$1',[row.linked_recipe_id])).rows[0].n),2);
  // Acces administrateur volontaire : prouver les triggers, pas seulement un refus RLS.
  await db.exec('reset role');
  await assert.rejects(db.query("insert into public.ventes(client_id,site_id,numero,ticket,lignes) values($1,$2,'TEST','TEST',$3)",[C,site,JSON.stringify([{articleId:row.linked_article_id,qty:1}])]),/Produit maison sans recette active/);
  await assert.rejects(db.query("insert into public.lots(client_id,article_id,site_id,numero,qte_init,qte_rest,pu,ref) values($1,$2,$3,'PROD-TEST',6,6,0,'Production du jour test')",[C,row.linked_article_id,site]),/Production reservee/);
  const resale=(await db.query("insert into public.articles(client_id,code,nom,niveau,origine) values($1,'REV-TEST','Baklawa','produit','revente') returning id",[C])).rows[0].id;
  await assert.rejects(db.query("insert into public.recette_familles(client_id,code,nom,produit_id) values($1,'REV-TEST','Interdit',$2)",[C,resale]),/achat-revente/);
 } finally {await db.close();}
});
