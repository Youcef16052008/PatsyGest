import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { creerChaineActive } from './support/chaine-active.mjs';

test('brouillon pertes : lot précis, rejeu, conflit, rôles et rollback', { timeout: 120000 }, async () => {
 const { db } = await creerChaineActive();
 try {
  await db.exec(await readFile(new URL('../supabase/assistant/production-pertes-brouillon.sql',import.meta.url),'utf8'));
  await db.exec(`insert into auth.users(id,email) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1','owner@example.test'),('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2','vendeur@example.test'),('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3','autre@example.test');
    insert into public.clients(id,nom) values ('11111111-1111-4111-8111-111111111111','Atelier'),('11111111-1111-4111-8111-111111111112','Autre');
    insert into public.utilisateurs(client_id,auth_user_id,email,nom,role) values
    ('11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1','owner@example.test','Owner','proprietaire'),
    ('11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2','vendeur@example.test','Vendeur','vendeur'),
    ('11111111-1111-4111-8111-111111111112','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3','autre@example.test','Autre','proprietaire');
    insert into public.sites(id,client_id,nom,type) values ('22222222-2222-4222-8222-222222222222','11111111-1111-4111-8111-111111111111','Boutique','boutique');
    insert into public.articles(id,client_id,code,nom,niveau,unite) values ('33333333-3333-4333-8333-333333333333','11111111-1111-4111-8111-111111111111','P1','Éclair','produit','pcs');
    insert into public.lots(id,client_id,site_id,article_id,numero,qte_init,qte_rest,pu) values ('44444444-4444-4444-8444-444444444444','11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222','33333333-3333-4333-8333-333333333333','L1',10,10,5);
    select set_config('test.uid','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',false); set role authenticated;`);
  const call="select public.pati_declarer_perte('44444444-4444-4444-8444-444444444444',$1,'Invendus','55555555-5555-4555-8555-555555555555') r";
  assert.equal((await db.query(call,[3])).rows[0].r.duplicate,false);
  assert.equal((await db.query(call,[3])).rows[0].r.duplicate,true);
  await assert.rejects(db.query(call,[4]),/Cle deja utilisee/);
  await assert.rejects(db.query("select public.pati_declarer_perte('44444444-4444-4444-8444-444444444444',8,'Invendus','66666666-6666-4666-8666-666666666666')"),/insuffisante/);
  await assert.rejects(db.query("select public.pati_declarer_perte('44444444-4444-4444-8444-444444444444',0.00001,'Invendus','66666666-6666-4666-8666-666666666666')"),/Saisie invalide/);
  assert.equal(Number((await db.query("select qte_rest from lots where id='44444444-4444-4444-8444-444444444444'")).rows[0].qte_rest),7);
  assert.equal(Number((await db.query("select count(*) n from mouvements where type='perte'")).rows[0].n),1);
  await db.exec("reset role; select set_config('test.uid','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',false); set role authenticated");
  await assert.rejects(db.query(call,[3]),/reserve au proprietaire/);
  await db.exec("reset role; select set_config('test.uid','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3',false); set role authenticated");
  await assert.rejects(db.query(call,[3]),/Lot introuvable/);
 } finally { await db.close(); }
});

test('brouillon production : finalisation idempotente et conflits fermés', { timeout: 120000 }, async () => {
 const { db } = await creerChaineActive();
 try {
  await db.exec(await readFile(new URL('../supabase/assistant/production-pertes-brouillon.sql',import.meta.url),'utf8'));
  await db.exec(`insert into auth.users(id,email) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1','owner@example.test');
   insert into public.clients(id,nom) values ('11111111-1111-4111-8111-111111111111','Atelier');
   insert into public.utilisateurs(client_id,auth_user_id,email,nom,role) values ('11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1','owner@example.test','Owner','proprietaire');
   insert into public.sites(id,client_id,nom,type) values ('22222222-2222-4222-8222-222222222222','11111111-1111-4111-8111-111111111111','Labo','laboratoire');
   insert into public.articles(id,client_id,code,nom,niveau,unite) values ('33333333-3333-4333-8333-333333333333','11111111-1111-4111-8111-111111111111','FAR','Farine','matiere','kg');
   insert into public.lots(client_id,site_id,article_id,numero,qte_init,qte_rest,pu) values ('11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222','33333333-3333-4333-8333-333333333333','FAR-1',10,10,100);
   select set_config('test.uid','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',false); set role authenticated;
   insert into public.recettes_libres(id,client_id,nom,parts,prix_vente_da,ingredients) values ('77777777-7777-4777-8777-777777777777','11111111-1111-4111-8111-111111111111','Fraisier',10,300,'[{"nom":"Farine","stockArticleId":"33333333-3333-4333-8333-333333333333","qty":1,"unite":"kg","prix":100,"basePrix":"par_kg"}]'::jsonb);`);
  const recipe=(await db.query("select linked_recipe_id from recettes_libres_visibles where id='77777777-7777-4777-8777-777777777777'")).rows[0].linked_recipe_id;
  const version=(await db.query('select id from recette_versions where famille_id=$1 and active',[recipe])).rows[0].id;
  const of=(await db.query("select public.creer_of($1,'22222222-2222-4222-8222-222222222222',10,current_date,'assistant-test-production') r",[version])).rows[0].r.of_id;
  await db.query('select public.demarrer_of($1)',[of]);
  const finish="select public.pati_terminer_of($1,$2,'TEST-PROD',current_date + 7,'55555555-5555-4555-8555-555555555555') r";
  await assert.rejects(db.query(finish,[of,0.0001]),/Saisie invalide/);
  const first=(await db.query(finish,[of,5])).rows[0].r;
  const second=(await db.query(finish,[of,5])).rows[0].r;
  assert.equal(first.duplicate,false); assert.equal(second.duplicate,true); assert.equal(first.lot_id,second.lot_id);
  await assert.rejects(db.query(finish,[of,6]),/Cle deja utilisee/);
  const order=await db.query('select qte_realisee from ordres_fabrication where id=$1',[of]);
  assert.equal(Number(order.rows[0].qte_realisee),5);
  assert.equal(Number((await db.query("select count(*) n from lots where numero='TEST-PROD'")).rows[0].n),1);
 } finally { await db.close(); }
});
