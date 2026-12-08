// Pile Supabase CLI locale et jetable uniquement, amorcée par bootstrap-ci.mjs.
// Ne jamais viser un projet Supabase hébergé.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import postgres from 'postgres';
import { createClient } from '@supabase/supabase-js';

const { API_URL, ANON_KEY, DB_URL, PATSYGEST_DISPOSABLE } = process.env;
assert.equal(PATSYGEST_DISPOSABLE, 'yes');
for (const [value, port] of [[API_URL, '54321'], [DB_URL, '54322']]) {
  const url = new URL(value);
  assert.ok(['localhost', '127.0.0.1', '::1'].includes(url.hostname), 'Hôte non local interdit');
  assert.equal(url.port, port, 'Port local inattendu');
}
const root = fileURLToPath(new URL('../..', import.meta.url));
const clientId = '11111111-1111-4111-8111-111111111111';
const siteId = '22222222-2222-4222-8222-222222222202';
const articleId = '66666666-6666-4666-8666-666666666601';
const ticket = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1';
const collisionTicket = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc2';
const concurrentTicket = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc3';
const sql = postgres(DB_URL, { max: 1, onnotice: () => {} });
const client = () => createClient(API_URL, ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });

test('chaîne active 68 : vente HTTP, rejeu, collision et concurrence PostgREST', { timeout: 240000 }, async () => {
  const app = spawn(path.join(root, 'node_modules', '.bin', 'next'), ['dev', '-p', '3414', '-H', '127.0.0.1'], {
    cwd: root, env: { ...process.env, VERCEL_ENV: '', PATISGEST_DEMO_MODE: 'false', NEXT_PUBLIC_SUPABASE_URL: API_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY: ANON_KEY }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  app.stdout.on('data', chunk => { logs = (logs + chunk).slice(-4000); });
  app.stderr.on('data', chunk => { logs = (logs + chunk).slice(-4000); });
  try {
    const schema = await sql`select version from public.app_schema_version`;
    assert.equal(schema[0].version, 69, 'La vraie chaîne principale doit installer la version 69');
    const rpc = await sql`select to_regprocedure('public.vendre_panier_complet(uuid,jsonb,text,text,numeric,numeric,text,jsonb,jsonb,text)')::text as signature`;
    assert.ok(rpc[0].signature, 'RPC 68 absente');
    await sql`update public.lots set dlc = '2099-01-01' where article_id = ${articleId} and site_id = ${siteId}`;
    let ready = false;
    for (let i = 0; i < 120; i++) {
      if (app.exitCode !== null) throw new Error(`Next arrêté : ${logs}`);
      try { if ((await fetch('http://127.0.0.1:3414/connexion')).status === 200) { ready = true; break; } } catch {}
      await sleep(500);
    }
    assert.ok(ready, `Next ne démarre pas : ${logs}`);
    const owner = client();
    const login = await owner.auth.signInWithPassword({ email: 'amina@patisserie.dz', password: 'PatisGest2026!' });
    assert.ifError(login.error);
    const session = login.data.session;
    assert.ok(session);
    const cookieName = `sb-${new URL(API_URL).hostname.split('.')[0]}-auth-token`;
    const cookie = `${cookieName}=base64-${Buffer.from(JSON.stringify(session)).toString('base64url')}`;
    const page = await fetch('http://127.0.0.1:3414/caisse', { headers: { cookie }, redirect: 'manual' });
    assert.equal(page.status, 200, 'Page caisse accessible');
    await page.text();
    const manifest = JSON.parse(await readFile(path.join(root, '.next/dev/server/app/(app)/[module]/page/server-reference-manifest.json'), 'utf8'));
    const action = Object.entries(manifest.node).find(([, v]) => v.filename?.replaceAll('\\', '/').endsWith('src/lib/actions-caisse.ts') && v.exportedName === 'sellCart')?.[0];
    assert.ok(action, 'Action caisse introuvable');
    async function envoyerVente(expectedUser, saleTicket = ticket, qte = 1) {
      const body = new FormData();
      for (const [k, v] of Object.entries({ expectedClientId: clientId, expectedAuthUserId: expectedUser, siteId, ticket: saleTicket, modePaiement: 'especes', lignesJson: JSON.stringify([{ articleId, qte }]) })) body.set(`_1_${k}`, v);
      body.set('0', JSON.stringify([{}, '$K1']));
      const res = await fetch('http://127.0.0.1:3414/caisse', { method: 'POST', headers: { cookie, origin: 'http://127.0.0.1:3414', 'next-action': action }, body });
      assert.equal(res.status, 200);
      return res.text();
    }
    assert.match(await envoyerVente('22222222-2222-4222-8222-222222222222'), /La session a changé/);
    assert.equal((await sql`select count(*)::int n from ventes where ticket=${ticket}`)[0].n, 0);
    const first = await envoyerVente(session.user.id);
    assert.match(first, /Vente enregistrée/, `Vente HTTP : ${first.slice(0, 1000)}`);
    assert.match(await envoyerVente(session.user.id), /déjà enregistré/);
    assert.match(await envoyerVente(session.user.id, ticket, 2), /Conflit lors de la vente/);
    assert.equal((await sql`select count(*)::int n from ventes where ticket=${ticket}`)[0].n, 1);
    await sql.unsafe(`create function public.test_collision_vente() returns trigger language plpgsql as $$begin if new.ticket='${collisionTicket}' then raise exception 'collision fictive' using errcode='23505'; end if; return new; end$$`);
    await sql.unsafe('create trigger test_collision_vente before insert on public.ventes for each row execute function public.test_collision_vente()');
    try {
      assert.match(await envoyerVente(session.user.id, collisionTicket), /Conflit lors de la vente/);
      assert.equal((await sql`select count(*)::int n from ventes where ticket=${collisionTicket}`)[0].n, 0);
    } finally {
      await sql.unsafe('drop trigger test_collision_vente on public.ventes');
      await sql.unsafe('drop function public.test_collision_vente()');
    }
    const args = { p_site_id: siteId, p_lignes: [{ articleId, qte: 1 }], p_ticket: concurrentTicket, p_mode_paiement: 'especes' };
    const results = await Promise.all([owner.rpc('vendre_panier_complet', args), owner.rpc('vendre_panier_complet', args)]);
    for (const result of results) assert.ifError(result.error);
    assert.deepEqual(results.map(r => r.data.duplicate).sort(), [false, true]);
    assert.equal(results[0].data.sale_id, results[1].data.sale_id);
    assert.equal((await sql`select count(*)::int n from ventes where ticket=${concurrentTicket}`)[0].n, 1);
  } finally {
    app.kill('SIGTERM');
    await sql.end();
  }
});
