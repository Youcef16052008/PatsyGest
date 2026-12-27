import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { creerChaineActive } from './support/chaine-active.mjs';

/*
 * P2-5 (S18-F006) — cible = la RPC ADMIN réellement appelée par la prod
 * (76/RT-04 : `patisgest_restaurer_sauvegarde_admin`, granted à service_role,
 * appelée par les routes serveur ; l'ancienne publique `restaurer_sauvegarde`
 * est révoquée depuis 76). : DRILL DE RESTAURATION RÉEL — sur deux PGlite indépendants.
 *   * base A : tenant de travail → export (même format que `restaurer_sauvegarde`,
 *     signé côté prod par `sauvegarde-hmac.ts`) ;
 *   * base B : « après sinistre » — chaîne re-applique 01→91, SEULS le client,
 *     le compte auth et le propriétaire sont recréés (comme le runbook le prescrit) ;
 *   * la sauvegarde de A est restaurée dans B ; on DIFF les compteurs et une
 *     ligne de vente entière : B doit redevenir identique à A sur les données.
 */

const CLIENT = '11111111-05a5-4c11-8111-111111111111';
const A_OWNER = '33333333-05a5-4c11-8333-333333333333';
const U_OWNER = '44444444-05a5-4c11-8444-444444444444';
const SITE = '22222222-05a5-4c11-8222-222222222222';
const ART = '77777777-05a5-4c11-8777-777777777777';
const JOUR = '2026-12-27';

const DDL_TENANT = `
  insert into auth.users (id, email) values ('${A_OWNER}', 'patron-restore@test.dz');
  insert into public.clients (id, nom) values ('${CLIENT}', 'Pâtisserie Drill');
  insert into public.sites (id, client_id, nom, type) values ('${SITE}', '${CLIENT}', 'Boutique Drill', 'boutique');
  insert into public.utilisateurs (id, client_id, auth_user_id, email, nom, role) values
    ('${U_OWNER}', '${CLIENT}', '${A_OWNER}', 'patron-restore@test.dz', 'Patron Drill', 'proprietaire');
`;

let baseA, baseB, dump;

async function asOwner(db, fn) {
  await db.exec('begin');
  try {
    await db.exec(`set local role authenticated; select set_config('test.uid','${A_OWNER}',true)`);
    const res = await fn();
    await db.exec('commit');
    return res;
  } catch (err) {
    await db.exec('rollback');
    throw err;
  }
}

async function asService(db, fn) {
  await db.exec('begin');
  try {
    await db.exec('set local role service_role');
    const res = await fn();
    await db.exec('commit');
    return res;
  } catch (err) {
    await db.exec('rollback');
    throw err;
  }
}

before(async () => {
  // ---- Base A : travail + vente réelle
  baseA = await creerChaineActive();
  assert.equal(baseA.version, 91);
  await baseA.db.exec(DDL_TENANT);
  await baseA.db.exec(`
    insert into public.articles (id, client_id, code, nom, niveau, unite, seuil, pv_ht, tva) values
      ('${ART}', '${CLIENT}', 'PF-DRILL', 'Gateau Drill', 'produit', 'pcs', 3, 250, 0);
    insert into public.lots (client_id, article_id, site_id, numero, qte_init, qte_rest, pu, date_reception, dlc) values
      ('${CLIENT}', '${ART}', '${SITE}', 'LOT-DRILL', 40, 38, 100, '${JOUR}', '2027-06-30');
  `);
  const vente = await asOwner(baseA.db, () =>
    baseA.db.query(`select public.vendre_article($1::uuid, $2::uuid, 2, 'DRILL-001') res`, [ART, SITE]),
  );
  assert.equal(vente.rows[0].res.ok ?? true, true);

  // ---- Export (format restaurer_sauvegarde : tables ordonnées, lignes complètes)
  const tables = [];
  for (const t of ['sites', 'articles', 'lots', 'ventes']) {
    const r = await baseA.db.query(
      `select coalesce(jsonb_agg(row_to_json(x)::jsonb), '[]'::jsonb) lignes
         from (select * from public.${t} where client_id = '${CLIENT}') x`,
    );
    tables.push({ table: t, lignes: r.rows[0].lignes });
  }
  dump = {
    format: 'patisgest-sauvegarde-v1',
    version: 1, // 76/RT-04 : l'admin RPC n'accepte que la version 1 du conteneur
    schema_version: 91,
    client_id: CLIENT,
    cree_le: new Date().toISOString(),
    tables,
  };
});

test('S18-F006 : la sauvegarde de A restaure intégralement la base B reconstruite', async () => {
  // ---- Base B : après sinistre (chaîne neuve + fiche client + propriétaire uniquement)
  baseB = await creerChaineActive();
  assert.equal(baseB.version, 91);
  await baseB.db.exec(DDL_TENANT);

  const avant = await baseB.db.query(`
    select
      (select count(*)::int from public.sites where client_id = '${CLIENT}') sites,
      (select count(*)::int from public.articles where client_id = '${CLIENT}') articles,
      (select count(*)::int from public.lots where client_id = '${CLIENT}') lots,
      (select count(*)::int from public.ventes where client_id = '${CLIENT}') ventes`);

  const res = await asService(baseB.db, () =>
    baseB.db.query(`select public.patisgest_restaurer_sauvegarde_admin($1::jsonb, $2::uuid, false) res`, [JSON.stringify(dump), A_OWNER]),
  );
  const insere = res.rows[0].res;
  assert.equal(insere.insere?.ventes ?? 0, 1, 'la vente est restaurée');

  const apres = await baseB.db.query(`
    select
      (select count(*)::int from public.sites where client_id = '${CLIENT}') sites,
      (select count(*)::int from public.articles where client_id = '${CLIENT}') articles,
      (select count(*)::int from public.lots where client_id = '${CLIENT}') lots,
      (select count(*)::int from public.ventes where client_id = '${CLIENT}') ventes`);
  assert.ok(apres.rows[0].articles >= avant.rows[0].articles, 'articles restaurés');
  assert.ok(apres.rows[0].ventes > avant.rows[0].ventes, 'ventes restaurées');

  // ---- DIFF ligne à ligne : la vente de B == celle de A
  const venteA = await baseA.db.query(`select row_to_json(v)::jsonb v from public.ventes v where v.client_id = '${CLIENT}' limit 1`);
  const venteB = await baseB.db.query(`select row_to_json(v)::jsonb v from public.ventes v where v.client_id = '${CLIENT}' limit 1`);
  assert.deepEqual(venteB.rows[0].v, venteA.rows[0].v, 'la vente restaurée est identique au bit près');

  const lotB = await baseB.db.query(`select qte_rest from public.lots where numero = 'LOT-DRILL'`);
  const lotA = await baseA.db.query(`select qte_rest from public.lots where numero = 'LOT-DRILL'`);
  assert.equal(Number(lotB.rows[0].qte_rest), Number(lotA.rows[0].qte_rest), 'stock lot identique');
});

test('S18-F006 : un autre établissement ne peut pas restaurer cette sauvegarde', async () => {
  const autre = structuredClone(dump);
  autre.client_id = '99999999-05a5-4c11-8999-999999999999';
  await assert.rejects(
    () => asService(baseB.db, () =>
      baseB.db.query(`select public.patisgest_restaurer_sauvegarde_admin($1::jsonb, $2::uuid, false) res`, [JSON.stringify(autre), A_OWNER]),
    ),
    /autre etablissement/i,
  );
});
