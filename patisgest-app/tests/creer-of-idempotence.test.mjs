import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { creerChaineActive } from './support/chaine-active.mjs';

/*
 * Migration 90 — P2-1 (S07-F001/S07-F003) : le VRAI `creer_of` (plus aucun
 * stub dans le harnais) doit :
 *   1. dédupliquer par client_ref (réel depuis 16) ;
 *   2. REFUSER une divergence de payload (`OF409`) au lieu de renvoyer
 *      silencieusement le premier OF ;
 *   3. figer l'empreinte du payload (payload_hash) ;
 *   4. et `saisir_cloture` sérialiser les clôtures concurrentes du même
 *      tenant/site/jour (advisory lock) — la seconde suit le chemin propre.
 */

const CLIENT = '11111111-90a0-4c11-8111-111111111111';
const LABO = '22222222-90a0-4c11-8222-222222222222';
const A_OWNER = '33333333-90a0-4c11-8333-333333333333';
const U_OWNER = '44444444-90a0-4c11-8444-444444444444';
const FAM = '55555555-90a0-4c11-8555-555555555555';
const VER = '66666666-90a0-4c11-8666-666666666666';
const ART_PF = '77777777-90a0-4c11-8777-777777777777';
const ART_FARINE = '88888888-90a0-4c11-8888-888888888888';
const JOUR = '2026-12-27';

let etat;

async function asRole(db, uid, fn) {
  await db.exec('begin');
  try {
    await db.exec(`set local role authenticated; select set_config('test.uid','${uid}',true)`);
    const res = await fn();
    await db.exec('commit');
    return res;
  } catch (err) {
    await db.exec('rollback');
    throw err;
  }
}

before(async () => {
  etat = await creerChaineActive();
  const { db } = etat;
  assert.equal(etat.version, 91, 'la chaîne active atteint la version 91');
  await db.exec(`
    insert into auth.users (id, email) values ('${A_OWNER}', 'patron-90@test.dz');
    insert into public.clients (id, nom) values ('${CLIENT}', 'Pâtisserie OF 90');
    insert into public.sites (id, client_id, nom, type) values ('${LABO}', '${CLIENT}', 'Labo 90', 'laboratoire');
    insert into public.utilisateurs (id, client_id, auth_user_id, email, nom, role) values
      ('${U_OWNER}', '${CLIENT}', '${A_OWNER}', 'patron-90@test.dz', 'Patron 90', 'proprietaire');
    insert into public.articles (id, client_id, code, nom, niveau, unite, seuil, pv_ht, tva) values
      ('${ART_PF}', '${CLIENT}', 'PF-G90', 'Gateau 90', 'produit', 'pcs', 5, 300, 0),
      ('${ART_FARINE}', '${CLIENT}', 'MP-F90', 'Farine 90', 'matiere', 'kg', 10, 0, 9);
    insert into public.lots (client_id, article_id, site_id, numero, qte_init, qte_rest, pu, date_reception, dlc) values
      ('${CLIENT}', '${ART_FARINE}', '${LABO}', 'LOT-F90', 100, 100, 90, '${JOUR}', '2027-06-30');
    insert into public.parametres_couts (client_id, taux_horaire, charges_pct) values ('${CLIENT}', 400, 20);
    insert into public.recette_familles (id, client_id, code, nom, produit_id, visible_vitrine) values
      ('${FAM}', '${CLIENT}', 'REC-G90', 'Gateau 90', '${ART_PF}', false);
    insert into public.recette_versions (
      id, client_id, famille_id, version, active, rendement_qte, rendement_unite,
      mo_min, energie, emballage, frais_generaux, ingredients
    ) values (
      '${VER}', '${CLIENT}', '${FAM}', 1, true, 50, 'pcs', 60, 0, 0, 0,
      jsonb_build_array(jsonb_build_object('articleId', '${ART_FARINE}', 'q', 5, 'u', 'kg'))
    );
  `);
});

test('S07-F001 : création initiale + replay identique → duplicate:true, même OF', async () => {
  const { db } = etat;
  const premier = await asRole(db, A_OWNER, () =>
    db.query(`select public.creer_of($1::uuid, $2::uuid, 100, $3::date, 'ref-90-a') res`, [VER, LABO, JOUR]),
  );
  const p = premier.rows[0].res;
  assert.equal(p.duplicate, false, 'première création');

  const hash = await db.query(`select payload_hash from public.ordres_fabrication where id = $1`, [p.of_id]);
  assert.match(hash.rows[0].payload_hash, /^[0-9a-f]{32}$/, 'empreinte du payload figée');

  const replay = await asRole(db, A_OWNER, () =>
    db.query(`select public.creer_of($1::uuid, $2::uuid, 100, $3::date, 'ref-90-a') res`, [VER, LABO, JOUR]),
  );
  const r = replay.rows[0].res;
  assert.equal(r.duplicate, true, 'replay identique');
  assert.equal(r.of_id, p.of_id, 'même OF renvoyé');
});

test('S07-F001 (le cœur du gap) : replay même client_ref avec payload DIFFÉRENT → OF409', async () => {
  const { db } = etat;
  // Quantité différente : l ancien code renvoyait duplicate:true en silence.
  await assert.rejects(
    () => asRole(db, A_OWNER, () =>
      db.query(`select public.creer_of($1::uuid, $2::uuid, 50, $3::date, 'ref-90-a') res`, [VER, LABO, JOUR]),
    ),
    (err) => err.code === 'OF409' || /divergence 409/i.test(err.message),
    'divergence de payload doit lever OF409 (avant : duplicate silencieux)',
  );
  // Date différente : même garde.
  await assert.rejects(
    () => asRole(db, A_OWNER, () =>
      db.query(`select public.creer_of($1::uuid, $2::uuid, 100, $3::date, 'ref-90-a') res`, [VER, LABO, '2026-12-28']),
    ),
    /divergence 409|OF409/i,
  );
});

test('S07-F001 : une NOUVELLE référence avec le même payload crée bien un NOUVEL OF', async () => {
  const { db } = etat;
  const r = await asRole(db, A_OWNER, () =>
    db.query(`select public.creer_of($1::uuid, $2::uuid, 100, $3::date, 'ref-90-b') res`, [VER, LABO, JOUR]),
  );
  assert.equal(r.rows[0].res.duplicate, false);
  const n = await db.query(`select count(*)::int n from public.ordres_fabrication where client_id = $1`, [CLIENT]);
  assert.equal(n.rows[0].n, 2);
});

test('S07-F003 : seconde clôture même site/jour — refus propre sans revise, révision 2 avec', async () => {
  const { db } = etat;
  const lignes = JSON.stringify([{ articleId: ART_PF, produit: 10, vendu: 8, reporte: 2, jete: 0, casse: 0, offert: 0 }]);

  const c1 = await asRole(db, A_OWNER, () =>
    db.query(`select public.saisir_cloture($1::date, $2::uuid, $3::jsonb, false) res`, [JOUR, LABO, lignes]),
  );
  assert.equal(c1.rows[0].res.revision, 1);

  await assert.rejects(
    () => asRole(db, A_OWNER, () =>
      db.query(`select public.saisir_cloture($1::date, $2::uuid, $3::jsonb, false) res`, [JOUR, LABO, lignes]),
    ),
    /cloture existe deja/i,
    'la course est sérialisée par le verrou advisory : la seconde suit le chemin de refus propre',
  );

  const c2 = await asRole(db, A_OWNER, () =>
    db.query(`select public.saisir_cloture($1::date, $2::uuid, $3::jsonb, true) res`, [JOUR, LABO, lignes]),
  );
  assert.equal(c2.rows[0].res.revision, 2, 'révision n+1 avec p_revise');
});
