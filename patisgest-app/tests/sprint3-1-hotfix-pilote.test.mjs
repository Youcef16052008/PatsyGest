import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { creerChaineActive } from './support/chaine-active.mjs';

const CLIENT = '11111111-7401-4111-8111-111111111111';
const SITE = '22222222-7401-4222-8222-222222222222';
const OWNER_AUTH = '33333333-7401-4333-8333-333333333333';
const SELLER_AUTH = '44444444-7401-4444-8444-444444444444';
const OWNER_USER = '55555555-7401-4555-8555-555555555555';
const SELLER_USER = '66666666-7401-4666-8666-666666666666';

let etat;

async function asAuth(db, uid, fn) {
  await db.exec('reset role');
  await db.query(`select set_config('test.uid', $1, false)`, [uid ?? '']);
  await db.exec(uid ? 'set role authenticated' : 'set role anon');
  try {
    return await fn();
  } finally {
    await db.exec('reset role');
    await db.query(`select set_config('test.uid', '', false)`);
  }
}

before(async () => {
  etat = await creerChaineActive();
  const { db } = etat;

  // Idempotence : rejouer la migration 74 deux fois ne doit produire aucune erreur.
  const sql74 = await readFile(
    new URL('../supabase/75-hotfix-pilote-securite-caisse.sql', import.meta.url),
    'utf8',
  );
  await db.exec(sql74);

  await db.exec(`
    insert into auth.users(id, email) values
      ('${OWNER_AUTH}', 'owner-74@example.test'),
      ('${SELLER_AUTH}', 'seller-74@example.test');
    insert into public.clients(id, nom) values ('${CLIENT}', 'Maison Pilote 74');
    insert into public.sites(id, client_id, nom, type) values
      ('${SITE}', '${CLIENT}', 'Boutique Pilote', 'boutique');
    insert into public.utilisateurs(id, client_id, auth_user_id, email, nom, role) values
      ('${OWNER_USER}', '${CLIENT}', '${OWNER_AUTH}', 'owner-74@example.test', 'Patron 74', 'proprietaire'),
      ('${SELLER_USER}', '${CLIENT}', '${SELLER_AUTH}', 'seller-74@example.test', 'Vendeur 74', 'vendeur');
    insert into public.equipe_sites(utilisateur_id, site_id) values ('${SELLER_USER}', '${SITE}');
  `);
});

after(async () => {
  if (etat?.db) await etat.db.close();
});

test('Hotfix 3.1 SQL : migration 76 préservée, version courante 83 et zéro surcharge ambiguë sur importer_pack_patisserie_dz', async () => {
  const { db, version } = etat;
  assert.equal(version, 83);

  const procs = await db.query(`
    select pg_get_function_identity_arguments(p.oid) as args
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname = 'importer_pack_patisserie_dz'
  `);
  assert.equal(procs.rows.length, 1, 'Une seule signature active doit exister pour importer_pack_patisserie_dz');
  assert.equal(procs.rows[0].args, 'p_activite text, p_tva text, p_stock_depart boolean');

  // Appel 2 arguments sans ambiguïté PostgreSQL
  const res2Args = await asAuth(db, OWNER_AUTH, async () => {
    const r = await db.query(`select public.importer_pack_patisserie_dz('mixte', 'reel_dz') as res`);
    return r.rows[0].res;
  });
  assert.equal(res2Args.ok, true);
  assert.equal(res2Args.total, 35);
  assert.equal(res2Args.regime_fiscal, 'REEL');

  // Appel 3 arguments également fonctionnel et idempotent
  const res3Args = await asAuth(db, OWNER_AUTH, async () => {
    const r = await db.query(`select public.importer_pack_patisserie_dz('mixte', 'ifu_0', true) as res`);
    return r.rows[0].res;
  });
  assert.equal(res3Args.ok, true);
  assert.equal(res3Args.regime_fiscal, 'IFU');
  assert.equal(res3Args.stock_initialise, true);
});

test('Hotfix 3.1 SQL : valider_tiroir_jour ne double-déduit jamais les avances même après rejeu de 62-suite-pro-dz.sql', async () => {
  const { db } = etat;
  const sql62 = await readFile(
    new URL('../supabase/62-suite-pro-dz.sql', import.meta.url),
    'utf8',
  );
  await db.exec(sql62);

  const today = (
    await db.query(`select to_char((now() at time zone 'Africa/Algiers')::date, 'YYYY-MM-DD') as d`)
  ).rows[0].d;

  const advanceId = randomUUID();
  await asAuth(db, OWNER_AUTH, () =>
    db.query(
      `select public.suite_pro_appliquer_operation($1, 'pointage', $2::jsonb, $3, $4)`,
      [
        randomUUID(),
        JSON.stringify({
          id: advanceId,
          siteId: SITE,
          date: today,
          employeNom: 'Amine',
          role: 'vendeur',
          statut: 'present',
          salaireJourDa: 1800,
          avanceDa: 500,
          prisAuTiroir: true,
        }),
        CLIENT,
        OWNER_AUTH,
      ],
    ),
  );

  const res = await asAuth(db, OWNER_AUTH, async () => {
    const r = await db.query(
      `select public.valider_tiroir_jour($1::date, $2::uuid, 1000, 500, 0, 'Test Hotfix 3.1') as res`,
      [today, SITE],
    );
    return r.rows[0].res;
  });

  assert.equal(Number(res.caisse_bilan.avances_salariales_da), 500);
  assert.equal(Number(res.caisse_bilan.especes_attendues), -500, '500 DA d’avance doivent être déduits une seule fois');
  assert.equal(Number(res.caisse_bilan.ecart), 0);
});

test('Hotfix 3.1 SQL : configurer_securite_caisse réservé au propriétaire et persiste PIN + plafonds + timbre', async () => {
  const { db } = etat;

  await assert.rejects(
    asAuth(db, SELLER_AUTH, () =>
      db.query(`select public.configurer_securite_caisse('1234', 5, 1500, 3000, false) as res`),
    ),
    /proprietaire/i,
  );

  const updated = await asAuth(db, OWNER_AUTH, async () => {
    const r = await db.query(
      `select public.configurer_securite_caisse('4829', 5, 1500, 3000, false) as res`,
    );
    return r.rows[0].res;
  });

  assert.equal(updated.pin_configure, true);
  assert.equal(Number(updated.plafond_remise_vendeur_pct), 5);
  assert.equal(Number(updated.plafond_sortie_vendeur_da), 1500);
  assert.equal(Number(updated.plafond_sorties_jour_vendeur_da), 3000);
  assert.equal(updated.encaisser_timbre_fiscal, false);
  assert.equal('pin_patron_hash' in updated, false, 'Le hash du PIN ne doit jamais être renvoyé par la RPC');
});

test('Hotfix 3.1 UI : B2B masqué quand transferts désactivé et écran Sécurité caisse câblé dans /parametres', async () => {
  const modulePage = await readFile(new URL('../src/app/(app)/[module]/page.tsx', import.meta.url), 'utf8');
  const cashWorkspace = await readFile(new URL('../src/components/cash-workspace.tsx', import.meta.url), 'utf8');
  const pilotDashboard = await readFile(new URL('../src/components/pilot-dashboard.tsx', import.meta.url), 'utf8');
  const paramsPage = await readFile(new URL('../src/app/(app)/parametres/page.tsx', import.meta.url), 'utf8');
  const securityComponent = await readFile(
    new URL('../src/components/cash-security-settings.tsx', import.meta.url),
    'utf8',
  );
  const actionsCaisse = await readFile(new URL('../src/lib/actions-caisse.ts', import.meta.url), 'utf8');

  // Masquage B2B (ML-19) piloté par disabledModules ("transferts")
  assert.match(modulePage, /<CashWorkspace[^>]*disabledModules=\{modulesDesactives\}/);
  assert.match(cashWorkspace, /const transfertsOn = !disabledModules\?\.has\("transferts"\)/);
  assert.match(cashWorkspace, /\{transfertsOn && \([\s\S]*?<B2bQuickDeliveryComposer[\s\S]*?<SignedTransferSlipsPanel/);
  assert.match(pilotDashboard, /\{transfertsOn \? \([\s\S]*?<B2bWholesalerLedger[\s\S]*?\) : \([\s\S]*?<CreditsWorkspace/);

  // UI Sécurité caisse câblée dans /parametres sans exposer le hash du PIN
  assert.match(paramsPage, /import CashSecuritySettings/);
  assert.match(paramsPage, /pinConfigure:\s*typeof row\.pin_patron_hash === "string"/);
  assert.match(paramsPage, /<CashSecuritySettings\s+initial=\{cashSecurity\}/);
  assert.doesNotMatch(paramsPage, /pin_patron_hash:\s*/);
  assert.match(securityComponent, /configurerSecuriteCaisseAction/);
  assert.match(actionsCaisse, /export async function configurerSecuriteCaisseAction/);
  assert.match(actionsCaisse, /supabase\.rpc\("configurer_securite_caisse"/);
});
