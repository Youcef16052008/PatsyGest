// PostgreSQL jetable local uniquement ; jamais une base hébergée.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { chaineDeploiement, cheminMigration } from './migrations-historique.mjs';

const url = process.env.PATSYGEST_PG_URL;
const enabled = process.env.PATSYGEST_FLOW_DISPOSABLE_PG === '1' && !!url;

test('Phase 5 : RPC Flow et isolation sur PostgreSQL réel', { skip: !enabled, timeout: 180000 }, async () => {
  const adminUrl = new URL(url);
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(adminUrl.hostname));
  assert.equal(adminUrl.pathname, '/postgres');
  const name = `flow_test_${randomBytes(8).toString('hex')}`;
  const admin = new pg.Client({ connectionString: url });
  let db; let created = false;
  try {
    await admin.connect();
    await admin.query(`create database ${name} template template0 encoding 'UTF8'`);
    created = true;
    const dbUrl = new URL(url); dbUrl.pathname = `/${name}`;
    db = new pg.Client({ connectionString: dbUrl.toString() });
    await db.connect();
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
      try { await db.query(await readFile(new URL(`../supabase/${cheminMigration(file)}`, import.meta.url), 'utf8')); }
      catch (error) { throw new Error(`Migration ${file} : ${error.message}`, { cause: error }); }
    }
    const client = '55555555-5555-4555-8555-555555555501';
    const owner = '55555555-5555-4555-8555-555555555502';
    const seller = '55555555-5555-4555-8555-555555555503';
    const outsider = '55555555-5555-4555-8555-555555555504';
    await db.query(`insert into public.clients(id,nom) values($1,'Test')`, [client]);
    await db.query(`insert into public.utilisateurs(client_id,auth_user_id,email,nom,role) values
        ($1,$2,'owner@example.test','Owner','proprietaire'), ($1,$3,'seller@example.test','Seller','vendeur');`, [client, owner, seller]);
    await db.query(`insert into public.flow_decision_audit(client_id,decision_id,decision_date,source,title,impact_da,status)
      values($1,'test-estimation','2026-11-18','rescue_f3','Estimation',900,'valide')`, [client]);
    await db.query('set role authenticated');
    for (const uid of [seller, outsider, '']) {
      await db.query("select set_config('test.uid',$1,false)", [uid]);
      await assert.rejects(db.query('select public.patisgest_flow_context_snapshot(null)'), { code: '42501' });
      await assert.rejects(db.query("select public.patisgest_flow_roi_mensuel('2026-11',null)"), { code: '42501' });
    }
    await db.query("select set_config('test.uid',$1,false)", [owner]);
    const context = (await db.query('select public.patisgest_flow_context_snapshot(null) as result')).rows[0].result;
    assert.ok(Array.isArray(context.ingredients));
    const roi = (await db.query("select public.patisgest_flow_roi_mensuel('2026-11',null) as result")).rows[0].result;
    assert.equal(Number(roi.impact_estime_da), 900);
    assert.equal(Number(roi.impact_realise_da), 0);
    assert.equal(Number(roi.pertes_evitees_da), 0);
    await assert.rejects(db.query("select public.patisgest_flow_roi_mensuel('2026-13',null)"), { code: '22023' });
  } finally {
    if (db) await db.end();
    if (created) await admin.query(`drop database if exists ${name} with (force)`);
    await admin.end();
  }
});
