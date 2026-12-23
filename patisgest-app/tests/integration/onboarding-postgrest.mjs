import { chaineDeploiement, cheminMigration } from '../migrations-historique.mjs';
// Uniquement dans une pile Supabase CLI jetable. Ne jamais viser un projet distant.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import postgres from 'postgres';
import { createClient } from '@supabase/supabase-js';

const { API_URL, ANON_KEY, SERVICE_ROLE_KEY, DB_URL, PATSYGEST_DISPOSABLE } = process.env;
function assertLocal(value, port) {
  const url = new URL(value);
  assert.ok(['127.0.0.1', 'localhost', '::1'].includes(url.hostname), 'Refus : hôte non local');
  assert.equal(url.port, port, 'Refus : port inattendu');
}
assert.equal(PATSYGEST_DISPOSABLE, 'yes', 'Environnement jetable requis');
assertLocal(API_URL, '54321');
assertLocal(DB_URL, '54322');
assert.ok(ANON_KEY && SERVICE_ROLE_KEY, 'Clés Supabase locales requises');

const sql = postgres(DB_URL, { max: 1, onnotice: () => {} });
const admin = createClient(API_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const client = () => createClient(API_URL, ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const ok = ({ data, error }, context) => {
  assert.ifError(error && new Error(`${context}: ${error.message}`));
  return data;
};
const denied = (result, message) => {
  assert.ok(result.error, `Rejet attendu : ${message}`);
  assert.ok(new RegExp(message, 'i').test(result.error.message), `Refus inattendu : attendu « ${message} », reçu « ${result.error.message} »`);
};

const A = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const SITE = 'dddddddd-dddd-dddd-dddd-dddddddddddd';
const OWNER = '11111111-1111-1111-1111-111111111111';
const LAB = '22222222-2222-2222-2222-222222222222';
const OTHER = '33333333-3333-3333-3333-333333333333';
const PASSWORD = 'Test-only-password-12345!';

async function createSession(email) {
  const created = ok(await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true }), `Création Auth ${email}`);
  const session = client();
  ok(await session.auth.signInWithPassword({ email, password: PASSWORD }), `Connexion Auth ${email}`);
  return { session, authId: created.user.id };
}

test('Onboarding réel : chaîne 01→84, Auth, PostgREST, catalogue et licence', { timeout: 240000 }, async () => {
  try {
    const existing = await sql`select to_regclass('public.clients') as table_name`;
    assert.equal(existing[0].table_name, null, 'La base doit être vierge');

    // Adaptateurs explicitement limités à la pile CLI jetable, comme bootstrap-ci.
    await sql.unsafe(`
      do $$ begin
        if to_regprocedure('public.rls_auto_enable()') is null then
          create function public.rls_auto_enable() returns event_trigger language plpgsql as $f$begin end$f$;
        end if;
      end $$;
      alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
      alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
      alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
    `);

    const files = chaineDeploiement();
    assert.equal(files.length, 83, '83 fichiers de schéma, seed exclu');
    assert.equal(files.at(-1), '84-verrouillage-pilote-pin-flow-export.sql');
    assert.ok(files.includes('78-onboarding-oauth-et-profil-shop.sql'));
    for (const file of files) {
      if (file.startsWith('07-')) await sql.unsafe("create function public.creer_of(uuid,uuid,numeric,date) returns jsonb language sql as $$select '{}'::jsonb$$");
      if (file.startsWith('09-')) await sql.unsafe('alter table public.clotures add column if not exists revision integer default 1');
      try {
        await sql.unsafe(await readFile(new URL(`../../supabase/${cheminMigration(file)}`, import.meta.url), 'utf8'));
      } catch (error) {
        throw new Error(`Migration ${file}: ${error.message}`, { cause: error });
      }
    }

    const sourceVersion = await readFile(new URL('../../src/lib/schema-version.ts', import.meta.url), 'utf8');
    const requiredVersion = Number(sourceVersion.match(/VERSION_SCHEMA_REQUISE\s*=\s*(\d+)/)?.[1]);
    assert.equal(requiredVersion, 84);
    assert.equal((await sql`select version from public.app_schema_version where id=1`)[0]?.version, requiredVersion);
    assert.equal((await sql`select to_regprocedure('public.provisionner_compte_onboarding_dz(text,text,text,text,text,text,text[],text,text,text,boolean)') as signature`)[0].signature, null, 'Ancienne surcharge avec mode gratuit supprimée');

    const owner = await createSession('owner-78@example.test');
    const lab = await createSession('lab-78@example.test');
    const other = await createSession('other-78@example.test');
    await sql`insert into public.clients(id,nom,onboarding_completed) values (${A},'Atelier A',true),(${B},'Atelier B',true)`;
    await sql`insert into public.utilisateurs(id,client_id,auth_user_id,email,nom,role) values
      (${OWNER},${A},${owner.authId},'owner-78@example.test','Propriétaire A','proprietaire'),
      (${LAB},${A},${lab.authId},'lab-78@example.test','Labo A','labo'),
      (${OTHER},${B},${other.authId},'other-78@example.test','Propriétaire B','proprietaire')`;
    await sql`insert into public.sites(id,client_id,nom,type) values (${SITE},${A},'Boutique A','boutique')`;
    await sql`insert into public.equipe_sites(utilisateur_id,site_id) values (${LAB},${SITE})`;
    await sql`notify pgrst, 'reload schema'`;

    // Le rechargement du cache PostgREST est asynchrone.
    for (let attempt = 0; attempt < 30; attempt += 1) {
      const probe = await owner.session.from('articles').select('id');
      if (!probe.error) break;
      if (attempt === 29) throw new Error(`Cache PostgREST : ${probe.error.message}`);
      await new Promise(resolve => setTimeout(resolve, 1000));
    }

    const onboardingArgs = {
      p_nom_boutique: 'Pâtisserie PostgREST 78', p_wilaya: '31 — Oran',
      p_telephone: '0550 78 78 78', p_adresse: 'Rue du test isolé',
      p_regime_fiscal: 'REEL', p_structure_mode: 'mono', p_metiers: ['PT'],
      p_instagram_handle: '@postgrest78', p_facebook_page: 'PostgREST 78',
      p_nom_proprietaire: 'Propriétaire fictif 78',
    };
    denied(await lab.session.rpc('provisionner_compte_onboarding_dz', onboardingArgs), 'reservee au proprietaire');
    denied(await lab.session.rpc('terminer_onboarding_dz'), 'reservee au proprietaire');
    assert.ok((await client().rpc('provisionner_compte_onboarding_dz', onboardingArgs)).error, 'Provisionnement anon refusé');
    assert.ok((await client().rpc('terminer_onboarding_dz')).error, 'Clôture anon refusée');

    const social = await createSession('social-78@example.test');
    const created = ok(await social.session.rpc('provisionner_compte_onboarding_dz', onboardingArgs), 'Provisionnement PostgREST 78');
    assert.equal(created.created, true);
    assert.equal(created.already_completed, false);
    assert.ok(created.client_id && created.site_labo_id && created.site_boutique_id);

    // Le REVOKE SQL peut être renvoyé par PostgREST avant le corps PL/pgSQL.
    const freeModeRefusal = 'Mode gratuit reserve au service_role|permission denied for function appliquer_mode_gratuit_onboarding_admin';
    denied(await social.session.rpc('appliquer_mode_gratuit_onboarding_admin', { p_client_id: created.client_id }), freeModeRefusal);
    denied(await client().rpc('appliquer_mode_gratuit_onboarding_admin', { p_client_id: created.client_id }), freeModeRefusal);
    assert.equal((await sql`select statut_abonnement from public.clients where id=${created.client_id}`)[0].statut_abonnement, 'essai');

    const freeFirst = ok(await admin.rpc('appliquer_mode_gratuit_onboarding_admin', { p_client_id: created.client_id }), 'Mode gratuit service_role');
    assert.equal(freeFirst.changed, true);
    const licensed = await sql`select statut_abonnement,license_version from public.clients where id=${created.client_id}`;
    assert.equal(licensed[0].statut_abonnement, 'paye');
    const freeReplay = ok(await admin.rpc('appliquer_mode_gratuit_onboarding_admin', { p_client_id: created.client_id }), 'Rejeu mode gratuit service_role');
    assert.equal(freeReplay.changed, false);
    assert.equal((await sql`select license_version from public.clients where id=${created.client_id}`)[0].license_version, licensed[0].license_version);

    const replayed = ok(await social.session.rpc('provisionner_compte_onboarding_dz', onboardingArgs), 'Rejeu provisionnement 78');
    assert.equal(replayed.created, false);
    assert.equal(replayed.client_id, created.client_id);
    assert.equal(replayed.already_completed, false);
    const profile = ok(await social.session.from('clients').select('id,nom,onboarding_completed,wilaya,metiers,structure_mode,regime_fiscal,instagram_handle').eq('id', created.client_id).single(), 'Profil 78 du propriétaire');
    assert.equal(profile.onboarding_completed, false);
    assert.equal(profile.wilaya, '31 — Oran');
    assert.deepEqual(profile.metiers, ['PM', 'PT']);
    assert.equal(profile.structure_mode, 'mono');
    assert.equal(profile.regime_fiscal, 'REEL');
    assert.equal(profile.instagram_handle, 'postgrest78');
    assert.equal(ok(await social.session.from('sites').select('id').eq('client_id', created.client_id), 'Deux sites provisionnés').length, 2);
    assert.equal(ok(await owner.session.from('clients').select('id').eq('id', created.client_id), 'Isolement inter-tenant').length, 0);

    const catalogue = {
      tva: 'reel_dz',
      materials: [{ code: 'ONB78-FAR', nom: 'Farine fictive 78', unite: 'kg', seuil: 2, tva: 9, unitPriceDa: 125.5, packs: ['PM'] }],
      baseRecipes: [],
      products: [{ code: 'ONB78-PM', nom: 'Produit fictif 78', sellUnit: 'u', seuil: 4, pvHt: 500, tva: 19, yieldQty: 1, estimatedUnitCostDa: 100, pack: 'PM', family: 'test_78', ingredients: [{ code: 'ONB78-FAR', qty: 0.2, unit: 'kg' }] }],
    };
    const imported = ok(await social.session.rpc('importer_catalogue_maitre_dz', { p_payload: catalogue, p_init_stock: true }), 'Catalogue et stock PostgREST');
    assert.equal(imported.insertedMaterials, 1);
    assert.equal(imported.insertedProducts, 1);
    assert.equal(imported.insertedRecipes, 1);
    assert.equal(imported.lotsCreated, 2);
    const importedReplay = ok(await social.session.rpc('importer_catalogue_maitre_dz', { p_payload: catalogue, p_init_stock: true }), 'Rejeu catalogue et stock');
    assert.equal(importedReplay.insertedMaterials, 0);
    assert.equal(importedReplay.insertedProducts, 0);
    assert.equal(importedReplay.insertedRecipes, 0);
    assert.equal(importedReplay.lotsCreated, 0);
    assert.equal(importedReplay.skippedExisting, 2);
    assert.equal((await sql`select count(*)::int n from public.lots where client_id=${created.client_id} and ref='stock-depart-catalogue-dz'`)[0].n, 2);
    assert.equal((await sql`select stock_initialise from public.clients where id=${created.client_id}`)[0].stock_initialise, true);

    const pin = ok(await social.session.rpc('configurer_securite_caisse', { p_pin_patron: '4829' }), 'PIN patron PostgREST');
    assert.equal(pin.pin_configure, true);
    const completed = ok(await social.session.rpc('terminer_onboarding_dz'), 'Clôture onboarding PostgREST');
    assert.equal(completed.onboarding_completed, true);
    assert.equal((await sql`select onboarding_completed from public.clients where id=${created.client_id}`)[0].onboarding_completed, true);
    const afterCompleted = ok(await social.session.rpc('provisionner_compte_onboarding_dz', { ...onboardingArgs, p_nom_boutique: 'Ne doit pas remplacer' }), 'Rejeu après clôture');
    assert.equal(afterCompleted.already_completed, true);
    assert.equal((await sql`select nom from public.clients where id=${created.client_id}`)[0].nom, 'Pâtisserie PostgREST 78');
  } finally {
    await sql.end();
  }
});
