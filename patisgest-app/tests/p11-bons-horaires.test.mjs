import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { creerChaineActive } from './support/chaine-active.mjs';

/*
 * P2-11 (S06-F006) — migration 91 :
 *   A. DOUBLE SIGNATURE des bons de transfert : l'émission et la réception
 *      d'un même bon sont sérialisées par un verrou advisory `client:bon:<id>`
 *      ; un replay d'opération reste idempotent ; un même bon sous un autre
 *      id d'opération est refusé (unicité) ; une double réception est refusée.
 *   B. HORAIRES VITRINE en RPC : `patisgest_demander_commande` vérifie la
 *      fenêtre (heure d'Algérie) configurée par le propriétaire
 *      (`patisgest_configurer_horaires_vitrine`) ; NULL = 24h/24.
 */

const CLIENT = '11111111-91a0-4c11-8111-111111111111';
const A_OWNER = '33333333-91a0-4c11-8333-333333333333';
const U_OWNER = '44444444-91a0-4c11-8444-444444444444';
const BOUTIQUE = '22222222-91a0-4c11-8222-222222222222';
const LABO = '22222222-91a0-4c11-8333-222222222222';
const ART = '77777777-91a0-4c11-8777-777777777777';
const FAM = '55555555-91a0-4c11-8555-555555555555';
const BON = '88888888-91a0-4c11-8888-888888888888';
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
  assert.equal(etat.version, 92, 'la chaîne active atteint la version 92');
  await db.exec(`
    insert into auth.users (id, email) values ('${A_OWNER}', 'patron-91@test.dz');
    insert into public.clients (id, nom) values ('${CLIENT}', 'Pâtisserie P11');
    insert into public.sites (id, client_id, nom, type, publication, subdomain) values
      ('${BOUTIQUE}', '${CLIENT}', 'Boutique P11', 'boutique', 'publiee', 'vitrine-p11'),
      ('${LABO}', '${CLIENT}', 'Labo P11', 'laboratoire', 'aucune', null);
    insert into public.utilisateurs (id, client_id, auth_user_id, email, nom, role) values
      ('${U_OWNER}', '${CLIENT}', '${A_OWNER}', 'patron-91@test.dz', 'Patron P11', 'proprietaire');
    insert into public.articles (id, client_id, code, nom, niveau, unite, seuil, pv_ht, tva) values
      ('${ART}', '${CLIENT}', 'PF-P11', 'Gateau P11', 'produit', 'pcs', 2, 400, 0);
    insert into public.lots (client_id, article_id, site_id, numero, qte_init, qte_rest, pu, date_reception, dlc) values
      ('${CLIENT}', '${ART}', '${LABO}', 'LOT-P11', 20, 20, 150, '${JOUR}', '2027-06-30');
    insert into public.recette_familles (id, client_id, code, nom, produit_id, visible_vitrine, cle_nom) values
      ('${FAM}', '${CLIENT}', 'REC-P11', 'Gateau P11', '${ART}', true, 'gateau-p11');
  `);
});

const opTransfert = (opId, bonId) => ({
  opId,
  kind: 'transfert',
  payload: JSON.stringify({
    id: bonId,
    fromSiteId: LABO,
    toSiteId: BOUTIQUE,
    signedByLabo: 'Labo Test P11',
    lines: [{ articleId: ART, qtySent: 5 }],
  }),
});

test('P2-11 A : émission du bon, replay idempotent, même bon sous autre opération refusé', async () => {
  const { db } = etat;
  const op1 = opTransfert('aaaaaaaa-91a0-4c11-9111-111111111111', BON);
  const r1 = await asRole(db, A_OWNER, () =>
    db.query(`select public.suite_pro_appliquer_operation($1::uuid, $2::text, $3::jsonb, $4::uuid, $5::uuid) res`,
      [op1.opId, op1.kind, op1.payload, CLIENT, A_OWNER]),
  );
  assert.equal(r1.rows[0].res.data.statut, 'envoye_labo');

  // Replay MÊME opération : déduplication, même résultat, pas de second bon.
  const r2 = await asRole(db, A_OWNER, () =>
    db.query(`select public.suite_pro_appliquer_operation($1::uuid, $2::text, $3::jsonb, $4::uuid, $5::uuid) res`,
      [op1.opId, op1.kind, op1.payload, CLIENT, A_OWNER]),
  );
  assert.deepEqual(r2.rows[0].res, r1.rows[0].res, 'replay idempotent');

  // Même bon, AUTRE id d'opération : refusé (unicité du bon) — jamais un
  // second mouvement de stock.
  const op2 = opTransfert('aaaaaaaa-91a0-4c11-9111-222222222222', BON);
  await assert.rejects(
    () => asRole(db, A_OWNER, () =>
      db.query(`select public.suite_pro_appliquer_operation($1::uuid, $2::text, $3::jsonb, $4::uuid, $5::uuid) res`,
        [op2.opId, op2.kind, op2.payload, CLIENT, A_OWNER]),
    ),
    /duplicate key|unique|deja/i,
    'un second bon pour le même id est refusé',
  );

  const n = await db.query(`select count(*)::int n from public.bons_transfert_signes where client_id = $1`, [CLIENT]);
  assert.equal(n.rows[0].n, 1, 'un seul bon en base');
  const stock = await db.query(
    `select coalesce(sum(qte_rest),0)::numeric s from public.lots where article_id = $1 and site_id = $2`, [ART, BOUTIQUE]);
  assert.equal(Number(stock.rows[0].s), 5, 'stock déplacé UNE seule fois');
});

test('P2-11 A : réception puis double réception refusée', async () => {
  const { db } = etat;
  const payload = JSON.stringify({
    id: BON,
    signedByBoutique: 'Boutique Test P11',
    lines: [{ articleId: ART, qtyReceived: 5 }],
  });
  const r1 = await asRole(db, A_OWNER, () =>
    db.query(`select public.suite_pro_appliquer_operation($1::uuid, 'reception', $2::jsonb, $3::uuid, $4::uuid) res`,
      ['aaaaaaaa-91a0-4c11-9111-333333333333', payload, CLIENT, A_OWNER]),
  );
  assert.equal(r1.rows[0].res.data.statut, 'recu_conforme');

  await assert.rejects(
    () => asRole(db, A_OWNER, () =>
      db.query(`select public.suite_pro_appliquer_operation($1::uuid, 'reception', $2::jsonb, $3::uuid, $4::uuid) res`,
        ['aaaaaaaa-91a0-4c11-9111-444444444444', payload, CLIENT, A_OWNER]),
    ),
    /deja receptionne/i,
    'double signature de réception refusée',
  );
});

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

test('P2-11 B : la RPC de configuration est réservée au propriétaire et formatée HH:MM', async () => {
  const { db } = etat;
  // Une seule borne → refus.
  await assert.rejects(
    () => asRole(db, A_OWNER, () =>
      db.query(`select public.patisgest_configurer_horaires_vitrine($1::uuid, '09:00', null) res`, [BOUTIQUE]),
    ),
    /DEUX bornes|24h/i,
  );
  // Format invalide → refus (le CHECK table attrapera aussi les écritures directes).
  await assert.rejects(
    () => asRole(db, A_OWNER, () =>
      db.query(`select public.patisgest_configurer_horaires_vitrine($1::uuid, '9h', '18:00') res`, [BOUTIQUE]),
    ),
    /HH:MM/,
  );
});

test('P2-11 B : commande vitrine refusée hors fenêtre, acceptée dans la fenêtre', async () => {
  const { db } = etat;
  // Comme en prod (81) : la commande vitrine passe par les routes serveur.
  const demande = () => asService(db, () => db.query(
    `select public.patisgest_demander_commande('vitrine-p11', 'Gateau P11', 'Client Test', '0555223344', (current_date + 7)::date, 12, null, $1) res`,
    ['nav-' + crypto.randomUUID()],
  ));

  // Fenêtre excluant l'heure d'Algérie actuelle (now+2h → now+3h).
  const hors = (await db.query(
    `select to_char(((now() at time zone 'Africa/Algiers')::time + interval '2 hours')::time,'HH24:MI') a,
            to_char(((now() at time zone 'Africa/Algiers')::time + interval '3 hours')::time,'HH24:MI') b`,
  )).rows[0];
  await asRole(db, A_OWNER, () =>
    db.query(`select public.patisgest_configurer_horaires_vitrine($1::uuid, $2::text, $3::text) res`, [BOUTIQUE, hors.a, hors.b]),
  );
  await assert.rejects(
    () => demande(),
    /n'accepte les commandes qu'entre/i,
    'garde horaire EN RPC (le front ne décide plus)',
  );

  // Fenêtre englobant l'heure actuelle (now-1h → now+1h) → acceptée.
  const dans = (await db.query(
    `select to_char(((now() at time zone 'Africa/Algiers')::time - interval '1 hours')::time,'HH24:MI') a,
            to_char(((now() at time zone 'Africa/Algiers')::time + interval '1 hours')::time,'HH24:MI') b`,
  )).rows[0];
  await asRole(db, A_OWNER, () =>
    db.query(`select public.patisgest_configurer_horaires_vitrine($1::uuid, $2::text, $3::text) res`, [BOUTIQUE, dans.a, dans.b]),
  );
  const ok = await demande();
  assert.match(String(ok.rows[0].res.numero), /^VIT-/, 'commande acceptée dans la fenêtre');

  // Retour à 24h/24 (fenêtre NULL).
  await asRole(db, A_OWNER, () =>
    db.query(`select public.patisgest_configurer_horaires_vitrine($1::uuid, null, null) res`, [BOUTIQUE]),
  );
  const ok24 = await demande();
  assert.match(String(ok24.rows[0].res.numero), /^VIT-/, 'NULL = commandes 24h/24 (rétrocompatible)');
});
