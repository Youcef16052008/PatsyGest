import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { construireSauvegarde, MAX_OCTETS_ACTION_SAUVEGARDE, MAX_OCTETS_RESTAURATION, MAX_OCTETS_SAUVEGARDE } from '../src/lib/sauvegarde.ts';
import { resoudreSecretHmacSauvegarde, signerSauvegardeHmac, verifierSignatureHmacSauvegarde } from '../src/lib/sauvegarde-hmac.ts';

const client = '11111111-1111-4111-8111-111111111111';
const owner = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const secret = 'test-backup-secret-1234567890123456789';
const state = { role: 'proprietaire', calls: [], admin: true, disabled: new Set(), reads: [] };
const fake = { from(table) { state.reads.push(table); const q = { eq: () => q, order: () => q, select: () => q, range: async () => ({ data: [], error: null }) }; return q; } };
const ctx = () => ({ clientId: client, authUserId: owner, clientNom: 'Test', role: state.role, mode: 'supabase' });
mock.module(new URL('../src/lib/auth.ts', import.meta.url).href, { namedExports: { getSessionContext: async () => ctx(), canReadCosts: () => true } });
mock.module(new URL('../src/lib/modules-access.ts', import.meta.url).href, { namedExports: { lireModulesDesactives: async () => state.disabled } });
mock.module(new URL('../src/lib/supabase/server.ts', import.meta.url).href, { namedExports: { createClient: async () => fake } });
mock.module(new URL('../src/lib/permissions.ts', import.meta.url).href, { namedExports: { estProprietaireSeul: role => role === 'proprietaire' } });
mock.module(new URL('../src/lib/rate-limit-server.ts', import.meta.url).href, { namedExports: { getRequestClientIp: async () => '127.0.0.1', consumePersistentRateLimit: async () => ({ allowed: true, remaining: 8, retryAfterMs: 0 }) } });
mock.module(new URL('../src/lib/supabase/admin.ts', import.meta.url).href, { namedExports: { createAdminClient: () => state.admin ? { rpc: async (name, args) => { state.calls.push({ name, args }); return { data: { insere: { articles: 1 }, ignore: {} }, error: null }; } } : null } });
const { POST } = await import('../src/app/api/sauvegarde/restaurer/route.ts');
const { GET } = await import('../src/app/api/sauvegarde/route.ts');
const { analyserSauvegarde, confirmerRestauration } = await import('../src/lib/actions-restauration.ts');
const dump = () => signerSauvegardeHmac(construireSauvegarde(client, 'Test', [{ table: 'articles', lignes: [] }]), secret, 76);
const fd = (data = dump(), confirmation = 'RESTAURER') => { const f = new FormData(); f.set('fichier', new File([JSON.stringify(data)], 'backup.json', { type: 'application/json' })); f.set('mode', 'confirmer'); f.set('confirmation', confirmation); return f; };
const request = (data, confirmation = 'RESTAURER') => { const text = JSON.stringify(data); return new Request('https://app.test/api/sauvegarde/restaurer', { method: 'POST', headers: { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(text)), 'x-patisgest-restore-confirmation': confirmation }, body: text }); };
const multipart = (data, confirmation = 'RESTAURER') => { const form = fd(data, confirmation); const text = new Request('https://app.test', { method: 'POST', body: form }); return text.blob().then(async blob => new Request('https://app.test/api/sauvegarde/restaurer', { method: 'POST', headers: { 'content-type': text.headers.get('content-type'), 'content-length': String(blob.size) }, body: blob })); };

function setup() { state.role = 'proprietaire'; state.calls = []; state.admin = true; state.disabled = new Set(); state.reads = []; process.env.BACKUP_HMAC_SECRET = secret; }

test('HMAC sauvegarde : lié au tenant, schéma et tables, jamais au nom ou à la date', () => {
  setup(); const d = dump();
  assert.equal(verifierSignatureHmacSauvegarde(d, client, secret).ok, true);
  assert.equal(verifierSignatureHmacSauvegarde({ ...d, client_id: owner }, client, secret).ok, false);
  assert.equal(verifierSignatureHmacSauvegarde({ ...d, schema_version: 75 }, client, secret).ok, false);
  assert.equal(verifierSignatureHmacSauvegarde({ ...d, tables: [] }, client, secret).ok, false);
  assert.equal(verifierSignatureHmacSauvegarde({ ...d, client_nom: 'Autre', genere_le: '2026-01-01T00:00:00Z' }, client, secret).ok, true);
});

test('HMAC sauvegarde : 32 caractères minimum en production, y compris Vercel promu', () => {
  const savedNode = process.env.NODE_ENV;
  const savedVercel = process.env.VERCEL_ENV;
  const short = 'a'.repeat(31);
  const sufficient = 'a'.repeat(32);
  try {
    process.env.NODE_ENV = 'test'; delete process.env.VERCEL_ENV;
    assert.equal(resoudreSecretHmacSauvegarde(secret), secret);
    assert.equal(resoudreSecretHmacSauvegarde('a'.repeat(16)), 'a'.repeat(16));
    assert.equal(resoudreSecretHmacSauvegarde('a'.repeat(15)), null);
    process.env.NODE_ENV = 'production';
    assert.equal(resoudreSecretHmacSauvegarde(short), null);
    assert.equal(resoudreSecretHmacSauvegarde(sufficient), sufficient);
    assert.equal(verifierSignatureHmacSauvegarde(dump(), client, short).ok, false);
    assert.throws(() => signerSauvegardeHmac(construireSauvegarde(client, 'Test', []), short), /32 caractères minimum/);
    process.env.NODE_ENV = 'test'; process.env.VERCEL_ENV = 'production';
    assert.equal(resoudreSecretHmacSauvegarde(short), null);
    assert.equal(resoudreSecretHmacSauvegarde(sufficient), sufficient);
  } finally {
    if (savedNode === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = savedNode;
    if (savedVercel === undefined) delete process.env.VERCEL_ENV; else process.env.VERCEL_ENV = savedVercel;
  }
});

test('route restauration : refus sans confirmation, signature ou rôle ; analyse sans RPC', async () => {
  setup();
  assert.equal((await POST(request(dump(), ''))).status, 400);
  assert.equal((await POST(request({ ...dump(), signature_hmac: 'hmac-sha256:' + '0'.repeat(64) }))).status, 403);
  state.role = 'vendeur'; assert.equal((await POST(request(dump()))).status, 403); state.role = 'proprietaire';
  const data = fd(dump(), ''); data.set('mode', 'analyser');
  assert.equal((await analyserSauvegarde({}, data)).total, 0);
  assert.equal(state.calls.length, 0);
  const r = await POST(await multipart(dump(), ''));
  assert.equal(r.status, 400); assert.equal(state.calls.length, 0);
});

test('route et action : service_role seulement, acteur et fiscal override false, aucune façade publique', async () => {
  setup();
  const r = await POST(request(dump())); assert.equal(r.status, 200); assert.equal((await r.json()).total, 1);
  assert.deepEqual(state.calls.map(x => [x.name, x.args.p_actor_auth_id, x.args.p_allow_fiscal_override]), [['patisgest_restaurer_sauvegarde_admin', owner, false]]);
  assert.match((await confirmerRestauration({}, fd())).succes, /1 ligne/);
  assert.deepEqual(state.calls.map(x => x.name), ['patisgest_restaurer_sauvegarde_admin', 'patisgest_restaurer_sauvegarde_admin']);
  state.admin = false; assert.equal((await POST(request(dump()))).status, 503);
});

test('export sauvegarde : garde modules fail-closed, signature et plafond distinct de la Server Action', async () => {
  setup();
  assert.equal(MAX_OCTETS_SAUVEGARDE, 16 * 1024 * 1024);
  assert.equal(MAX_OCTETS_RESTAURATION, 16 * 1024 * 1024);
  assert.equal(MAX_OCTETS_ACTION_SAUVEGARDE, 4 * 1024 * 1024);
  state.disabled = new Set(['cake-design']);
  assert.equal((await GET()).status, 403); assert.equal(state.reads.length, 0);
  state.disabled = null; assert.equal((await GET()).status, 403); assert.equal(state.reads.length, 0);
  state.disabled = new Set(); delete process.env.BACKUP_HMAC_SECRET;
  assert.equal((await GET()).status, 503);
  process.env.BACKUP_HMAC_SECRET = secret;
  const result = await GET(); assert.equal(result.status, 200);
  assert.ok(state.reads.includes('clients')); assert.ok(state.reads.includes('cakes'));
  const d = await result.json(); assert.equal(verifierSignatureHmacSauvegarde(d, client, secret).ok, true);
});
