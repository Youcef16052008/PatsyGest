// Vrai PostgreSQL jetable local uniquement. N'utiliser ni Supabase hébergé ni une base réelle.
// PATSYGEST_ASSISTANT_DISPOSABLE_PG=1 PATSYGEST_PG_URL=postgres://postgres@127.0.0.1:55432/postgres node --test tests/pati-assistant-concurrence.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { chaineDeploiement, cheminMigration } from './migrations-historique.mjs';

const url = process.env.PATSYGEST_PG_URL;
const enabled = process.env.PATSYGEST_ASSISTANT_DISPOSABLE_PG === '1' && !!url;
const owner = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const client = '11111111-1111-4111-8111-111111111111';
const site = '22222222-2222-4222-8222-222222222222';
const shop = '22222222-2222-4222-8222-222222222223';
const article = '33333333-3333-4333-8333-333333333333';
const credit = '44444444-4444-4444-8444-444444444444';
const key1 = '55555555-5555-4555-8555-555555555555';
const key2 = '66666666-6666-4666-8666-666666666666';
const key3 = '77777777-7777-4777-8777-777777777777';
const key4 = '88888888-8888-4888-8888-888888888888';

test('PostgreSQL réel : deux requêtes simultanées ne créent ni double règlement ni double réception', { skip: !enabled, timeout: 180000 }, async () => {
  const adminUrl = new URL(url);
  assert.ok(['127.0.0.1', 'localhost', '::1'].includes(adminUrl.hostname), 'Refus : PostgreSQL doit être local et jetable');
  assert.equal(adminUrl.pathname, '/postgres', 'Refus : base administrative postgres attendue');
  const name = `pati_test_${randomBytes(8).toString('hex')}`;
  const admin = new pg.Client({ connectionString: url });
  let created = false; let db;
  try {
    await admin.connect();
    await admin.query(`create database ${name} template template0 encoding 'UTF8'`); created = true;
    const dbUrl = new URL(url); dbUrl.pathname = `/${name}`;
    db = new pg.Client({ connectionString: dbUrl.toString() }); await db.connect();
    await db.query(`
      do $$begin create role authenticated nologin; exception when duplicate_object then null; end$$;
      do $$begin create role anon nologin; exception when duplicate_object then null; end$$;
      do $$begin create role service_role nologin bypassrls; exception when duplicate_object then null; end$$;
      create schema auth; grant usage on schema public,auth to authenticated,anon,service_role;
      create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
      create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,deleted_at timestamptz);
      create function public.rls_auto_enable() returns event_trigger language plpgsql as $$begin end$$;
      alter default privileges in schema public grant all on tables to authenticated,service_role;
      alter default privileges in schema public grant execute on functions to authenticated,service_role;
      grant execute on function auth.uid() to authenticated,anon,service_role;
    `);
    for (const file of chaineDeploiement()) {
      if (file.startsWith('07-')) await db.query("create function public.creer_of(uuid,uuid,numeric,date) returns jsonb language sql as $$select '{}'::jsonb$$");
      if (file.startsWith('09-')) await db.query('alter table public.clotures add column if not exists revision integer default 1');
      const sql = await readFile(new URL(`../supabase/${cheminMigration(file)}`, import.meta.url), 'utf8');
      try { await db.query(sql); } catch (error) { throw new Error(`Migration ${file} : ${error.message}`); }
    }
    await db.query(await readFile(new URL('../supabase/assistant/ecritures-idempotentes-brouillon.sql', import.meta.url), 'utf8'));
    await db.query(await readFile(new URL('../supabase/assistant/production-pertes-brouillon.sql', import.meta.url), 'utf8'));
    await db.query(`
      insert into auth.users(id,email) values('${owner}','pati-test@example.test');
      insert into public.clients(id,nom) values('${client}','Atelier test');
      insert into public.utilisateurs(client_id,auth_user_id,email,nom,role) values('${client}','${owner}','pati-test@example.test','Propriétaire','proprietaire');
      insert into public.sites(id,client_id,nom,type) values('${site}','${client}','Labo','laboratoire'),('${shop}','${client}','Boutique','boutique');
      insert into public.articles(id,client_id,code,nom,niveau,unite) values('${article}','${client}','FAR','Farine','matiere','kg');
      insert into public.credits_clients(id,client_id,nom_debiteur,montant_total_da) values('${credit}','${client}','Client',1000);
    `);
    async function call(sql, values) {
      const connection = new pg.Client({ connectionString: dbUrl.toString() }); await connection.connect();
      try {
        await connection.query("select set_config('test.uid',$1,false)", [owner]);
        await connection.query('set role authenticated');
        return (await connection.query(sql, values)).rows[0].r;
      } finally { await connection.end(); }
    }
    const payment = 'select public.pati_encaisser_credit($1,$2,$3,$4) r';
    const paid = await Promise.all([call(payment, [credit, 300, key1, shop]), call(payment, [credit, 300, key1, shop])]);
    assert.deepEqual(paid.map(x => x.duplicate).sort(), [false, true]);
    const balances = await db.query('select montant_regle_da, jsonb_array_length(reglements) n from public.credits_clients where id=$1', [credit]);
    assert.equal(Number(balances.rows[0].montant_regle_da), 300); assert.equal(balances.rows[0].n, 1);
    await assert.rejects(call(payment, [credit, 301, key1, shop]), /Cle deja utilisee/);
    const competingPayments = await Promise.allSettled([call(payment, [credit, 100, key3, shop]), call(payment, [credit, 200, key3, shop])]);
    assert.equal(competingPayments.filter(x => x.status === 'fulfilled').length, 1);
    const payError = competingPayments.find(x => x.status === 'rejected');
    assert.match(payError.reason.message, /Cle deja utilisee/);
    const afterConflict = await db.query('select montant_regle_da, jsonb_array_length(reglements) n from public.credits_clients where id=$1', [credit]);
    assert.ok([400, 500].includes(Number(afterConflict.rows[0].montant_regle_da))); assert.equal(afterConflict.rows[0].n, 2);
    const receipt = 'select public.pati_receptionner_lot($1,$2,$3,$4,null,$5) r';
    const received = await Promise.all([call(receipt, [article, site, 5, 100, key2]), call(receipt, [article, site, 5, 100, key2])]);
    assert.deepEqual(received.map(x => x.duplicate).sort(), [false, true]);
    assert.equal(received[0].lot_id, received[1].lot_id);
    const counts = await db.query("select count(*)::int n, sum(qte_init) q from public.lots where client_id=$1 and numero=$2", [client, `PATI-${key2}`]);
    assert.equal(counts.rows[0].n, 1); assert.equal(Number(counts.rows[0].q), 5);
    await assert.rejects(call(receipt, [article, site, 6, 100, key2]), /Cle deja utilisee/);
    const competingReceipts = await Promise.allSettled([call(receipt, [article, site, 7, 100, key4]), call(receipt, [article, site, 8, 100, key4])]);
    assert.equal(competingReceipts.filter(x => x.status === 'fulfilled').length, 1);
    const stockError = competingReceipts.find(x => x.status === 'rejected');
    assert.match(stockError.reason.message, /Cle deja utilisee/);
    const conflictLots = await db.query('select count(*)::int n from public.lots where client_id=$1 and numero=$2', [client, `PATI-${key4}`]);
    assert.equal(conflictLots.rows[0].n, 1);
    const loss = "select public.pati_declarer_perte($1,$2,'Invendus',$3) r";
    const kLoss = '99999999-9999-4999-8999-999999999999';
    const lossResults = await Promise.all([call(loss,[received[0].lot_id,2,kLoss]),call(loss,[received[0].lot_id,2,kLoss])]);
    assert.deepEqual(lossResults.map(x => x.duplicate).sort(), [false,true]);
    const left = await db.query('select qte_rest from lots where id=$1',[received[0].lot_id]);
    assert.equal(Number(left.rows[0].qte_rest), 3);
    const concurrentLoss = await Promise.allSettled([
      call(loss,[received[0].lot_id,2,'aaaaaaaa-1111-4111-8111-111111111111']),
      call(loss,[received[0].lot_id,2,'bbbbbbbb-1111-4111-8111-111111111111'])
    ]);
    assert.equal(concurrentLoss.filter(x => x.status === 'fulfilled').length, 1);
    assert.match(concurrentLoss.find(x => x.status === 'rejected').reason.message, /insuffisante/);
    assert.equal(Number((await db.query('select qte_rest from lots where id=$1',[received[0].lot_id])).rows[0].qte_rest),1);

  } finally {
    if (db) await db.end();
    if (created) await admin.query(`drop database ${name} with (force)`);
    await admin.end();
  }
});
