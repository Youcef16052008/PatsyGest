// Revue B-007 (vérification réelle) : deux appels SIMULTANÉS sur un vrai PostgreSQL.
// PGlite est mono-connexion ; ce test ne l'est pas. Il est ignoré sans PATSYGEST_PG_URL.
// Exemple : PATSYGEST_PG_URL=postgres://postgres@127.0.0.1:5432/postgres npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { chaineDeploiement, cheminMigration } from './migrations-historique.mjs';

const URL_ADMIN = process.env.PATSYGEST_PG_URL;
const CLIENT = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const USER = '11111111-1111-1111-1111-111111111111';
const AUTH = '10000000-0000-0000-0000-000000000001';
const SITE_A = 'dddddddd-dddd-dddd-dddd-dddddddddd01';
const SITE_B = 'dddddddd-dddd-dddd-dddd-dddddddddd02';
const ART = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee01';
const REF = 'REF-CONCURRENTE-0001';

const sansBase = test.skip;
const lancer = URL_ADMIN ? test : sansBase;

async function nouvelleBase() {
  const nom = `pgtest_${process.pid}_${Date.now()}`;
  const admin = new pg.Client({ connectionString: URL_ADMIN });
  await admin.connect();
  await admin.query(`create database ${nom}`);
  await admin.end();
  const url = new URL(URL_ADMIN);
  url.pathname = `/${nom}`;
  const db = new pg.Client({ connectionString: url.toString() });
  await db.connect();
  await db.query(`do $$ begin
      create role authenticated nologin; exception when duplicate_object then null; end $$;`);
  await db.query(`do $$ begin create role anon nologin; exception when duplicate_object then null; end $$;`);
  await db.query(`do $$ begin create role service_role nologin bypassrls; exception when duplicate_object then null; end $$;`);
  await db.query(`create schema auth; grant usage on schema public,auth to authenticated,anon,service_role;
   create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
   create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,deleted_at timestamptz);
   create function public.rls_auto_enable() returns event_trigger language plpgsql as $$begin end$$;
   alter default privileges in schema public grant all on tables to authenticated,service_role;
   alter default privileges in schema public grant execute on functions to authenticated,service_role;
   grant execute on function auth.uid() to authenticated,anon,service_role;`);
  for (const file of chaineDeploiement()) {
    if (file.startsWith('07-')) await db.query("create function public.creer_of(uuid,uuid,numeric,date) returns jsonb language sql as $$select '{}'::jsonb$$");
    if (file.startsWith('09-')) await db.query('alter table public.clotures add column if not exists revision integer default 1');
    const sql = (await readFile(new URL(`../supabase/${cheminMigration(file)}`, import.meta.url), 'utf8')).replace('create extension if not exists pgcrypto;', '');
    try { await db.query(sql); } catch (e) { throw new Error(`${file}: ${e.message}`, { cause: e }); }
  }
  await db.query(`insert into clients(id,nom) values ('${CLIENT}','Atelier');
   insert into utilisateurs(id,client_id,auth_user_id,email,nom,role) values ('${USER}','${CLIENT}','${AUTH}','owner@example.test','Propriétaire','proprietaire');
   insert into sites(id,client_id,nom,type) values ('${SITE_A}','${CLIENT}','Labo','laboratoire'), ('${SITE_B}','${CLIENT}','Boutique','boutique');
   insert into articles(id,client_id,code,nom,niveau,unite,pv_ht,tva) values ('${ART}','${CLIENT}','P1','Éclair','produit','piece',100,9);
   insert into lots(client_id,article_id,site_id,numero,qte_init,qte_rest,pu,date_reception,bloque,congele)
     values ('${CLIENT}','${ART}','${SITE_A}','L1',10,10,5,'2026-11-01',false,false);`);
  return { db, url: url.toString(), nom };
}

// Une connexion distincte par appel, comme deux requêtes HTTP simultanées.
async function appelSur(url, sql, params, auth = AUTH) {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    await c.query("select set_config('test.uid',$1,false)", [auth]);
    await c.query('set role authenticated');
    return (await c.query(sql, params)).rows[0].r;
  } catch (e) {
    return { erreur: e.message };
  } finally {
    await c.end();
  }
}

async function stockSiteA(db) {
  return Number((await db.query(`select coalesce(sum(qte_rest),0)::numeric as s from lots where article_id='${ART}' and site_id='${SITE_A}'`)).rows[0].s);
}

lancer('D2/D4/D7/D9 : les garde-fous tenant 39 tiennent sur PostgreSQL réel', async () => {
  const { db, nom } = await nouvelleBase();
  try {
    const CLIENT_B = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
    const AUTH_B = '10000000-0000-0000-0000-000000000002';
    const ARTICLE_B = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee02';
    await db.query(`insert into clients(id,nom) values ('${CLIENT_B}','Tenant B fictif');
      insert into utilisateurs(id,client_id,auth_user_id,email,nom,role)
        values ('22222222-2222-2222-2222-222222222222','${CLIENT_B}','${AUTH_B}','b@example.test','Propriétaire B','proprietaire');
      insert into articles(id,client_id,code,nom,niveau,unite,pv_ht,tva)
        values ('${ARTICLE_B}','${CLIENT_B}','B1','Article B','matiere','kg',10,9);
      update sites set subdomain='security-39', publication='publiee' where id='${SITE_B}';
      insert into recette_familles(client_id,code,nom,cle_nom,visible_vitrine)
        values ('${CLIENT}','SEC39','Famille publique','famille-sec39',true);
      select set_config('test.uid','${AUTH}',false);
      set role anon;`);
    const catalogue = await db.query("select * from public.vitrine_catalogue where subdomain='security-39'");
    assert.equal(catalogue.rows.length, 1);
    assert.ok(!catalogue.fields.some((field) => field.name === 'client_id'), 'D2: aucun client_id dans le schéma PostgREST public');

    await db.query('reset role; set role authenticated');
    await assert.rejects(
      db.query(`update sites set publication='brouillon',subdomain='support' where id='${SITE_B}'`),
      undefined,
      'D4: les colonnes publication/domaine sont interdites en UPDATE direct',
    );
    await assert.rejects(
      db.query(`update clients set offre='enterprise' where id='${CLIENT}'`),
      undefined,
      'D9: un tenant ne modifie pas son offre en direct',
    );

    const dump = {
      version: 1,
      client_id: CLIENT,
      tables: [{table:'recette_familles',lignes:[{
        id:'cccccccc-0000-0000-0000-000000000039', client_id:CLIENT,
        code:'CROSS-TENANT', nom:'Famille fictive', produit_id:ARTICLE_B,
        visible_vitrine:false, ordre_vitrine:100,
      }]}],
    };
    await assert.rejects(
      db.query('select public.restaurer_sauvegarde($1::jsonb)', [JSON.stringify(dump)]),
      /permission denied/,
      'D7: la façade publique est fermée au propriétaire depuis la migration 76',
    );
    await db.query('reset role; set role service_role');
    await assert.rejects(
      db.query('select public.patisgest_restaurer_sauvegarde_admin($1::jsonb,$2::uuid,false)', [JSON.stringify(dump), AUTH]),
      /Reference etrangere inter-tenant detectee/,
      'D7: même le chemin serveur refuse une famille liée à un article d’un autre tenant',
    );
    await db.query('reset role');
    const restored = await db.query("select count(*)::int as n from recette_familles where id='cccccccc-0000-0000-0000-000000000039'");
    assert.equal(restored.rows[0].n, 0, 'D7: rejet avant toute insertion');
  } finally {
    await db.end();
    await supprimer(nom);
  }
});

lancer('B-007 réel : deux appels simultanés de même référence déplacent le stock une seule fois', async () => {
  const { db, url, nom } = await nouvelleBase();
  try {
    const sql = 'select public.transferer_article_ref($1,$2,$3,$4,$5,$6,$7) as r';
    const p = [ART, SITE_A, SITE_B, 4, 'test', null, REF];
    const [a, b] = await Promise.all([appelSur(url, sql, p), appelSur(url, sql, p)]);
    const reussis = [a, b].filter((r) => !r.erreur);
    assert.equal(reussis.length, 2, `les deux appels doivent répondre (rejeu, pas d’erreur) : ${JSON.stringify([a, b])}`);
    assert.equal(reussis.filter((r) => r.rejoue === false).length, 1, 'un seul transfert réel');
    assert.equal(reussis.filter((r) => r.rejoue === true).length, 1, 'l’autre est un rejeu');
    assert.equal(a.transfert_id, b.transfert_id, 'même transfert');
    assert.equal(await stockSiteA(db), 6, 'stock déplacé une seule fois (10 - 4)');
    assert.equal((await db.query(`select count(*)::int as n from transferts where client_ref='${REF}'`)).rows[0].n, 1);
  } finally {
    await db.end();
    await supprimer(nom);
  }
});

lancer('B-007 réel : deux transferts simultanés SANS référence ne dépassent pas le stock', async () => {
  const { db, url, nom } = await nouvelleBase();
  try {
    const sql = 'select public.transferer_article($1,$2,$3,$4,$5,$6) as r';
    const p = [ART, SITE_A, SITE_B, 6, 'test', null];
    const [a, b] = await Promise.all([appelSur(url, sql, p), appelSur(url, sql, p)]);
    const ok = [a, b].filter((r) => !r.erreur).length;
    assert.equal(ok, 1, `un seul doit réussir (stock 10, 6 + 6) : ${JSON.stringify([a, b])}`);
    const stock = await stockSiteA(db);
    assert.ok(stock >= 0, 'pas de stock négatif');
    assert.equal(stock, 4, 'exactement 6 sortis du site A');
    const dest = Number((await db.query(`select coalesce(sum(qte_rest),0)::numeric as s from lots where site_id='${SITE_B}'`)).rows[0].s);
    assert.equal(dest, 6, 'exactement 6 arrivés au site B');
  } finally {
    await db.end();
    await supprimer(nom);
  }
});

lancer('Assistant : règlement atomique, rejeux concurrents, périmètre et rollback sur PostgreSQL réel', async () => {
  const { db, url, nom } = await nouvelleBase();
  try {
    const credit = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee02';
    const key = 'ffffffff-ffff-4fff-8fff-fffffffffff1';
    const key2 = 'ffffffff-ffff-4fff-8fff-fffffffffff2';
    const key3 = 'ffffffff-ffff-4fff-8fff-fffffffffff3';
    await db.query(`insert into credits_clients(id, client_id, nom_debiteur, montant_total_da)
      values ($1, $2, 'Client', 100)`, [credit, CLIENT]);
    const sql = 'select public.pati_regler_credit($1,$2,$3,$4,$5) as r';
    const params = [CLIENT, AUTH, key, credit, 30];
    const sellerAuth = '10000000-0000-0000-0000-000000000002';
    await db.query(`insert into utilisateurs(id,client_id,auth_user_id,email,nom,role)
      values ('22222222-2222-4222-8222-222222222222',$1,$2,'seller@example.test','Vendeur','vendeur')`, [CLIENT, sellerAuth]);
    const seller = await appelSur(url, sql, [CLIENT, sellerAuth, key, credit, 30], sellerAuth);
    assert.match(seller.erreur, /Acces reserve/);
    await db.query("insert into acces_modules(utilisateur_id,module,actif) values ($1,'caisse',false)", [USER]);
    const disabled = await appelSur(url, sql, params);
    assert.match(disabled.erreur, /Module desactive/);
    await db.query("delete from acces_modules where utilisateur_id=$1 and module='caisse'", [USER]);
    // Une panne APRES la mutation métier mais avant le reçu annule les deux.
    await db.query(`create function public.test_refuser_recu() returns trigger language plpgsql as $$ begin raise exception 'panne recue'; end $$;
      create trigger test_refuser_recu before insert on public.pati_reglements_requetes for each row execute function public.test_refuser_recu()`);
    const failed = await appelSur(url, sql, params);
    assert.match(failed.erreur, /panne recue/);
    assert.equal(Number((await db.query('select montant_regle_da from credits_clients where id=$1', [credit])).rows[0].montant_regle_da), 0);
    assert.equal((await db.query('select count(*)::int n from pati_reglements_requetes')).rows[0].n, 0);
    await db.query('drop trigger test_refuser_recu on public.pati_reglements_requetes; drop function public.test_refuser_recu()');
    const results = await Promise.all([appelSur(url, sql, params), appelSur(url, sql, params)]);
    assert.deepEqual(results.map(r => r.duplicate).sort(), [false, true], JSON.stringify(results));
    assert.deepEqual(results.map(r => r.id), [credit, credit]);
    const altered = await appelSur(url, sql, [CLIENT, AUTH, key, credit, 31]);
    assert.match(altered.erreur, /Cle deja utilisee/);
    const wrongSession = await appelSur(url, sql, [CLIENT, USER, key2, credit, 20]);
    assert.match(wrongSession.erreur, /Session modifiee/);
    const wrongTenant = await appelSur(url, sql, [USER, AUTH, key2, credit, 20]);
    assert.match(wrongTenant.erreur, /Acces reserve/);
    const tooPrecise = await appelSur(url, sql, [CLIENT, AUTH, key2, credit, 0.001]);
    assert.match(tooPrecise.erreur, /Reglement invalide/);
    const otherCredit = await appelSur(url, sql, [CLIENT, AUTH, key2, USER, 20]);
    assert.match(otherCredit.erreur, /Credit introuvable/);
    const race = await Promise.all([
      appelSur(url, sql, [CLIENT, AUTH, key2, credit, 50]),
      appelSur(url, sql, [CLIENT, AUTH, key3, credit, 50]),
    ]);
    assert.equal(race.filter(r => r.duplicate === false).length, 1, JSON.stringify(race));
    assert.equal(race.filter(r => /depasse/.test(r.erreur ?? '')).length, 1, JSON.stringify(race));
    const c = (await db.query('select montant_regle_da, jsonb_array_length(reglements) n from credits_clients where id=$1', [credit])).rows[0];
    assert.equal(Number(c.montant_regle_da), 80);
    assert.equal(c.n, 2);
    assert.equal((await db.query('select count(*)::int n from pati_reglements_requetes')).rows[0].n, 2);
    const direct = new pg.Client({ connectionString: url }); await direct.connect();
    try { await direct.query('set role authenticated'); await assert.rejects(direct.query('select * from public.pati_reglements_requetes'), /permission denied/); }
    finally { await direct.end(); }
  } finally { await db.end(); await supprimer(nom); }
});

lancer('Caisse 68 : ticket simultané idempotent et rollback paiement sur PostgreSQL réel', async () => {
  const { db, url, nom } = await nouvelleBase();
  try {
    const sql = `select public.vendre_panier_complet($1,$2::jsonb,$3,'especes',0,0,null,$4::jsonb,null,null) as r`;
    const lines = JSON.stringify([{ articleId: ART, qte: 4 }]);
    const params = [SITE_A, lines, 'TICKET-CONCURRENT', '[]'];
    const results = await Promise.all([appelSur(url, sql, params), appelSur(url, sql, params)]);
    assert.deepEqual(results.map(r => r.duplicate).sort(), [false, true], JSON.stringify(results));
    assert.equal(results[0].sale_id, results[1].sale_id);
    assert.equal(await stockSiteA(db), 6);
    const mismatch = await appelSur(url, sql, [SITE_A, JSON.stringify([{ articleId: ART, qte: 3 }]), 'TICKET-CONCURRENT', '[]']);
    assert.match(mismatch.erreur, /Ticket deja utilise/);
    const invalid = await appelSur(url, sql, [SITE_A, lines, 'TICKET-ROLLBACK', JSON.stringify([{mode:'especes',amountDa:1}])]);
    assert.match(invalid.erreur, /somme des paiements mixtes/);
    assert.equal(await stockSiteA(db), 6);
    assert.equal((await db.query("select count(*)::int n from ventes where ticket='TICKET-ROLLBACK'")).rows[0].n, 0);
    assert.equal((await db.query("select count(*)::int n from mouvements where ref='TICKET-ROLLBACK'")).rows[0].n, 0);
  } finally { await db.end(); await supprimer(nom); }
});

lancer('Perte expérimentale : clôtures concurrentes et résidu multi-lots sur PostgreSQL réel', async () => {
  const { db, url, nom } = await nouvelleBase();
  try {
    await db.query(await readFile(new URL('../supabase/brouillons/102-cout-of-partiel.sql', import.meta.url), 'utf8'));
    await db.query(await readFile(new URL('../migrations/propositions/cloture-of-perte-experimentale.sql', import.meta.url), 'utf8'));
    const family = 'f0000000-0000-4000-8000-000000000001';
    const version = 'f0000000-0000-4000-8000-000000000002';
    const ofId = 'f0000000-0000-4000-8000-000000000003';
    await db.query("insert into recette_familles(id,client_id,code,nom,produit_id) values ($1,$2,'REC','Recette',$3)", [family, CLIENT, ART]);
    await db.query('insert into recette_versions(id,client_id,famille_id,rendement_qte) values ($1,$2,$3,3)', [version, CLIENT, family]);
    await db.query(`insert into ordres_fabrication(id,client_id,famille_id,version_id,site_id,numero,qte_prevue,statut,consommations)
        values ($1,$2,$3,$4,$5,'OF-ARRONDI',3,'encours','[{"qty":1,"pu":1}]')`, [ofId, CLIENT, family, version, SITE_A]);
    const makeLot = 'select public.terminer_of($1,$2,$3,current_date+1) as r';
    for (const numero of ['TEST-LOT-1', 'TEST-LOT-2']) {
      const result = await appelSur(url, makeLot, [ofId,1,numero]);
      assert.ok(!result.erreur, JSON.stringify(result));
    }
    const sql = 'select public.patisgest_clore_of_perte_experimentale($1,$2) as r';
    const results = await Promise.all([appelSur(url, sql, [ofId, 'Pertes de cuisson']), appelSur(url, sql, [ofId, 'Pertes de cuisson'])]);
    assert.deepEqual(results.map(r => r.deja_enregistree).sort(), [false,true], JSON.stringify(results));
    assert.equal(results[0].perte_id, results[1].perte_id);
    assert.equal(Number(results[0].montant_matiere), 0.34);
    const order = (await db.query('select cout_reel, statut from ordres_fabrication where id=$1', [ofId])).rows[0];
    assert.equal(Number(order.cout_reel), 0.66);
    assert.equal(order.statut, 'termine');
    assert.equal((await db.query('select count(*)::int n from of_pertes_matiere_experimentales')).rows[0].n,1);
  } finally { await db.end(); await supprimer(nom); }
});

async function supprimer(nom) {
  const admin = new pg.Client({ connectionString: URL_ADMIN });
  await admin.connect();
  await admin.query(`drop database if exists ${nom} with (force)`);
  await admin.end();
}
