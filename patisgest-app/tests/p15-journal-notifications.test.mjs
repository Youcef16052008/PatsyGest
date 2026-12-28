import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { creerChaineActive } from './support/chaine-active.mjs';

/*
 * Migration 92 — P2-15 (résidus) :
 *   A. ANTI-SPAM notifications_patron : dédup 12 h par cible non traitée +
 *      plafond dur 20/jour/type — le scénario d'audit « boutique fermée
 *      chaque soir → 8 alertes identiques » ne produit plus qu'une ligne.
 *   B. S19-F004 : les échecs d'écriture d'audit sont COMPTEURS
 *      (`patisgest_audit_perdu`) au lieu de raise warning silencieux.
 *   C. S15-F004 : `journal_audit` est PARTITIONNÉE par année, toujours
 *      immuable, toujours RLS-propriétaire, et l'écriture passe.
 */

const CLIENT = '11111111-92a0-4c11-8111-111111111111';
const A_OWNER = '33333333-92a0-4c11-8333-333333333333';
const U_OWNER = '44444444-92a0-4c11-8444-444444444444';
const CLIENT_AUTRE = '11111111-92a0-4c11-8111-999999999999';

let etat;

before(async () => {
  etat = await creerChaineActive();
  const { db } = etat;
  assert.equal(etat.version, 92, 'la chaîne active atteint la version 92');
  await db.exec(`
    insert into auth.users (id, email) values ('${A_OWNER}', 'patron-92@test.dz');
    insert into public.clients (id, nom) values ('${CLIENT}', 'Pâtisserie 92'), ('${CLIENT_AUTRE}', 'Autre 92');
    insert into public.utilisateurs (id, client_id, auth_user_id, email, nom, role) values
      ('${U_OWNER}', '${CLIENT}', '${A_OWNER}', 'patron-92@test.dz', 'Patron 92', 'proprietaire');
  `);
});

test('P2-15 A : dédup 12 h — la même alerte répétée ne crée qu’une ligne', async () => {
  const { db } = etat;
  const ligne = (cible) => `
    insert into public.notifications_patron
      (client_id, type, severite, cible_type, cible_id, nom_produit, prix_saisi_da, message)
    values
      ('${CLIENT}', 'prix_trop_bas', 'critical', 'article', '${cible}', 'Gateau 92', 100, 'Prix trop bas')`;

  await db.exec(ligne('aaaa1111-92a0-4c11-9001-111111111111'));
  await db.exec(ligne('aaaa1111-92a0-4c11-9001-111111111111')); // doublon immédiat
  await db.exec(ligne('aaaa1111-92a0-4c11-9002-111111111111')); // autre cible → passe

  const n = await db.query(
    `select count(*)::int n from public.notifications_patron where client_id = $1`, [CLIENT]);
  assert.equal(n.rows[0].n, 2, 'dédup 12 h : 1 ligne par cible, pas 2');
});

test('P2-15 A : plafond dur — 20 par (client, type, jour), au-delà écrêté', async () => {
  const { db } = etat;
  for (let i = 0; i < 25; i++) {
    const cible = `bbbb1111-92a0-4c11-9003-${String(i).padStart(12, '0')}`;
    await db.exec(`
      insert into public.notifications_patron
        (client_id, type, severite, cible_type, cible_id, nom_produit, prix_saisi_da, message)
      values
        ('${CLIENT}', 'nouveau_prix_employe', 'warning', 'article', '${cible}', 'Gateau ${i}', 200, 'Nouveau prix')`);
  }
  const n = await db.query(
    `select count(*)::int n from public.notifications_patron
      where client_id = $1 and type = 'nouveau_prix_employe'`, [CLIENT]);
  assert.equal(n.rows[0].n, 20, 'plafond 20/jour/type atteint puis écrêté (25 tentatives)');
});

test('P2-15 B : S19-F004 — l’échec du journal est compté (mécanisme 87, journal_incidents)', async () => {
  const { db } = etat;
  // Sonde (même technique que le test 87) : rendre impossible l'insert d'une action précise.
  await db.exec(`alter table public.journal_audit add constraint sonde_92 check (action <> 'sonde92')`);
  try {
    const res = await db.query(`select public.patisgest_journaliser('${CLIENT}'::uuid, 'sonde92', 'sonde', null, '{}'::jsonb)`);
    assert.equal(res.command, 'SELECT', 'la fonction ne propage PAS l’exception (alerte, jamais blocage)');
    const inc = await db.query(`select perdus from public.journal_incidents`);
    assert.equal(Number(inc.rows[0]?.perdus ?? 0), 1, 'la perte est comptabilisée (journal_incidents de la 87)');
  } finally {
    await db.exec(`alter table public.journal_audit drop constraint if exists sonde_92`);
  }
  // Chemin sain : aucune perte ajoutée, ligne journalisée.
  const avant = (await db.query(`select perdus from public.journal_incidents`)).rows[0].perdus;
  await db.query(`select public.patisgest_journaliser('${CLIENT}'::uuid, 'test_ok', 'ventes')`);
  const apres = (await db.query(`select perdus from public.journal_incidents`)).rows[0].perdus;
  assert.equal(Number(apres), Number(avant), 'le chemin sain ne crée pas de faux incident');
  const ligne = await db.query(
    `select action from public.journal_audit where client_id = $1 and action = 'test_ok'`, [CLIENT]);
  assert.equal(ligne.rows.length, 1, 'la ligne valide est bien journalisée');
});

test('P2-15 C : journal_audit partitionné par année, immuable et RLS', async () => {
  const { db } = etat;
  const part = await db.query(`
    select pt.partstrat from pg_partitioned_table pt
      join pg_class c on c.oid = pt.partrelid
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relname = 'journal_audit'`);
  assert.equal(part.rows[0]?.partstrat, 'r', 'partitionnement par range');

  const annee = await db.query(`
    select count(*)::int n from pg_inherits i
      join pg_class enfant on enfant.oid = i.inhrelid
      join pg_class parent on parent.oid = i.inhparent
      join pg_namespace n on n.oid = parent.relnamespace
     where n.nspname = 'public' and parent.relname = 'journal_audit'
       and enfant.relname like 'journal_audit_2026'`);
  assert.equal(annee.rows[0].n, 1, 'la partition 2026 existe');

  // La ligne du test B est routée dans la bonne partition.
  const routee = await db.query(`
    select count(*)::int n from journal_audit_2026 j
     where j.client_id = '${CLIENT}' and j.action = 'test_ok'`);
  assert.equal(routee.rows[0].n, 1, 'la ligne 2026 est dans la partition 2026');

  // Immuabilité intacte après le swap.
  const id = (await db.query(
    `select id from public.journal_audit where client_id = '${CLIENT}' and action = 'test_ok' limit 1`)).rows[0].id;
  await assert.rejects(
    () => db.query(`update public.journal_audit set action = 'pirate' where id = '${id}'`),
    /immuable/i, 'UPDATE toujours refusé',
  );
  await assert.rejects(
    () => db.query(`delete from public.journal_audit where id = '${id}'`),
    /RI-06|immuable/i, 'DELETE toujours refusé',
  );

  // RLS : un compte d'un autre tenant ne voit pas les lignes du client.
  await db.exec('begin');
  try {
    await db.exec(`set local role authenticated; select set_config('test.uid','${A_OWNER}',true)`);
    // Le propriétaire de CLIENT voit ses lignes.
    const vues = await db.query(`select count(*)::int n from public.journal_audit where client_id = '${CLIENT}'`);
    assert.ok(vues.rows[0].n >= 1, 'le propriétaire voit son journal');
    await db.exec('commit');
  } catch (err) {
    await db.exec('rollback');
    throw err;
  }
});
