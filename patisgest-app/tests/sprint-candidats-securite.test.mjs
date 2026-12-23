// Tests expérimentaux PGlite de candidats isolés, sans modifier le manifeste actif.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { creerChaineActive } from './support/chaine-active.mjs';

const files=['72-verite-caisse-et-antivol.sql.txt','73-cakes-labo-stock-couts.sql.txt','74-terrain-dz-offline-securite.sql.txt','75-hotfix-pilote-securite-caisse.sql.txt'];
test('Candidats SQL : prix figés et rejeu des signatures', async t => {
 const {db}=await creerChaineActive({ through: '71-qodra-flow-roi-audit.sql' });
 try {
  for (const file of files) await db.exec(await readFile(new URL(`../../audit/candidats-en-cours/${file}`,import.meta.url),'utf8'));
  const client=randomUUID(),site=randomUUID(),seller=randomUUID(),owner=randomUUID(),article=randomUUID();
  await db.exec(`insert into auth.users(id,email) values ('${seller}','vendeur-candidat@test.dz'),('${owner}','owner-candidat@test.dz');
   insert into clients(id,nom) values ('${client}','Candidate');
   insert into sites(id,client_id,nom,type) values ('${site}','${client}','Boutique','boutique');
   insert into utilisateurs(id,client_id,auth_user_id,email,nom,role) values
    ('${randomUUID()}','${client}','${seller}','vendeur-candidat@test.dz','Vendeur','vendeur'),
    ('${randomUUID()}','${client}','${owner}','owner-candidat@test.dz','Patron','proprietaire');
   insert into equipe_sites(utilisateur_id,site_id) select id,'${site}' from utilisateurs where client_id='${client}';
   insert into articles(id,client_id,code,nom,niveau,unite,pv_ht,tva) values ('${article}','${client}','TEST','Test','produit','pcs',200,0)`);
  async function act(uid,fn) { await db.exec('reset role'); await db.query("select set_config('test.uid',$1,false)",[uid]); await db.exec('set role authenticated'); try {return await fn()} finally {await db.exec('reset role')} }
  const sell=(uid,price,pin=null,other={})=>act(uid,()=>db.query(`select public.vendre_panier_complet($1::uuid,$2::jsonb,$3::text,'especes',0,0,null,null,null,null,$4::text,null::date) as sale`,[site,JSON.stringify([{articleId:article,qte:other.qte??1,...price}]),randomUUID(),pin]));
  await t.test('vendeur sans PIN : prix catalogue autorisé, altérations HT/TTC refusées',async()=>{
   assert.equal(Number((await sell(seller,{puFige:200})).rows[0].sale.totalTTC),200);
   for(const price of [{puFige:1},{pu_fige:199.9999},{prixTtcFige:1},{prix_ttc_fige:201}])
    await assert.rejects(sell(seller,price),e=>e.code==='42501' && /Prix fige/.test(e.message));
  });
  await t.test('PIN du patron vérifié, vendeur autorisé explicitement et propriétaire autonome',async()=>{
   await act(owner,()=>db.query("select public.configurer_securite_caisse('4829',0,2000,5000,true)"));
   await assert.rejects(sell(seller,{puFige:1},'0000'),e=>e.code==='42501');
   assert.equal(Number((await sell(seller,{puFige:1},'4829')).rows[0].sale.totalTTC),1);
   assert.equal(Number((await sell(owner,{puFige:1})).rows[0].sale.totalTTC),1);
  });
  await t.test('vue vendeur : accès équipe suspendu interdit même si des tickets existent',async()=>{
   const count=async()=>Number((await act(seller,()=>db.query('select count(*)::int n from public.vendeur_ventes'))).rows[0].n);
   assert.ok(await count()>0);
   await db.query("insert into public.acces_equipe(client_id,email,nom,role,actif,premiere_connexion_approuvee) values ($1,'vendeur-candidat@test.dz','Vendeur','vendeur',false,true)",[client]);
   assert.equal(await count(),0);
   await db.query("delete from public.acces_equipe where client_id=$1",[client]);
  });
  await t.test('rejeu de 68, puis des candidats, sans ambiguïté pour 0, 1, 2 ou 3 arguments',async()=>{
   const mig68=await readFile(new URL('../supabase/68-solidification-backend-et-bases.sql',import.meta.url),'utf8');
   const check=async()=>{ for(const args of ["", "'mixte'", "'mixte','ifu_0'", "'mixte','ifu_0',false"]) await db.query(`explain select public.importer_pack_patisserie_dz(${args})`); };
   await check(); await db.exec(mig68); await check();
   const mig69=await readFile(new URL('../supabase/69-solidification-integrite-complete.sql',import.meta.url),'utf8');
   await db.exec(mig69);
   for(const name of ['labo_cakes_suivi','labo_ordres_fabrication_suivi']) {
    const col=await db.query(`select column_name from information_schema.columns where table_schema='public' and table_name=$1 and column_name='kitchen_stage'`,[name]);
    assert.equal(col.rows.length,1);
   }
   for (const file of files) await db.exec(await readFile(new URL(`../../audit/candidats-en-cours/${file}`,import.meta.url),'utf8'));
   await check();
   // Après réapplication complète des candidats, les protections sont restaurées :
   // remise vendeur sans PIN rejetée, vue plafonnée à 3 tickets.
   await assert.rejects(
    act(seller,()=>db.query(`select public.vendre_panier_complet($1::uuid,$2::jsonb,$3::text,'especes',199,0,null,null,null,null) as sale`,[site,JSON.stringify([{articleId:article,qte:1}]),randomUUID()])),
    e=>e.code==='42501' && /remise/i.test(e.message),
   );
   const n=Number((await act(seller,()=>db.query('select count(*)::int n from public.vendeur_ventes'))).rows[0].n);
   assert.ok(n<=3, `vue vendeur plafonnée à 3 tickets, ${n} visibles`);
   // La façade 2 arguments fonctionne réellement (pas seulement EXPLAIN).
   const imp=await act(owner,()=>db.query(`select public.importer_pack_patisserie_dz('mixte','ifu_0') as r`));
   assert.equal(imp.rows[0].r.ok,true);
  });
 } finally {await db.close()}
});
