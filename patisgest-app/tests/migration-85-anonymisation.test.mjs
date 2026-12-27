import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { creerChaineActive } from './support/chaine-active.mjs';

/*
 * Migration 85 — continuité loi 18-07 (S19-F003) + compteur d'incidents (S19-F004).
 * Rejeu RÉEL sur PGlite : la chaîne complète est appliquée, puis on exerce
 * `anonymiser_personne` / `patisgest_compter_pii_personne` / `patisgest_journaliser`
 * sous les rôles RLS (authentifié propriétaire / anon).
 */

const CLIENT = '11111111-85a1-4c11-8111-111111111111';
const SITE = '22222222-85a1-4c11-8222-222222222222';
const A_OWNER = '33333333-85a1-4c11-8333-333333333333';
const U_OWNER = '44444444-85a1-4c11-8444-444444444444';

let etat;

async function asRole(db, role, uid, fn) {
  await db.exec('begin');
  try {
    if (role === 'authenticated') {
      await db.exec(`set local role authenticated; select set_config('test.uid','${uid}',true)`);
    } else {
      await db.exec(`set local role ${role}`);
    }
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
  assert.equal(etat.version, 86, 'la chaîne active atteint la version 86');
  await db.exec(`
    insert into auth.users (id, email) values ('${A_OWNER}', 'patron-85@test.dz');
    insert into public.clients (id, nom) values ('${CLIENT}', 'Pâtisserie Anonymisation 85');
    insert into public.sites (id, client_id, nom, type) values ('${SITE}', '${CLIENT}', 'Boutique 85', 'boutique');
    insert into public.utilisateurs (id, client_id, auth_user_id, email, nom, role) values
      ('${U_OWNER}', '${CLIENT}', '${A_OWNER}', 'patron-85@test.dz', 'Patron 85', 'proprietaire');
    insert into public.crm_clients (client_id, telephone, nom) values
      ('${CLIENT}', '213512345678', 'Ali Boulanger');
    insert into public.pointages_avances (id, client_id, site_id, date_pointage, employe_nom, role_employe, statut, salaire_jour_da) values
      (gen_random_uuid(), '${CLIENT}', '${SITE}', current_date, 'Ali Boulanger', 'autre', 'present', 2000);
    insert into public.pointages_express (id, client_id, worker_key, worker_name, statut) values
      ('px-85-1', '${CLIENT}', 'ali-boulanger', 'Ali Boulanger', 'present');
    insert into public.dettes_grossistes (id, client_id, fournisseur_nom, telephone, montant_total_da) values
      ('dg-85-1', '${CLIENT}', 'Grossiste Farine Alger', '213512345678', 15000);
  `);
});

test('S19-F003 : anonymiser_personne efface les PII des 4 tables (zéro résidu au compteur)', async () => {
  const { db } = etat;

  // Avant : 4 lignes portent la PII.
  const avant = await asRole(db, 'authenticated', A_OWNER, () =>
    db.query(`select public.patisgest_compter_pii_personne('Ali Boulanger', '213512345678') as c`),
  );
  assert.deepEqual(avant.rows[0].c, {
    crm_clients: 1, pointages_avances: 1, pointages_express: 1, dettes_grossistes: 1,
  });

  // Anonymisation (motif + référence obligatoires).
  const res = await asRole(db, 'authenticated', A_OWNER, () =>
    db.query(`select public.anonymiser_personne('Ali Boulanger', '213512345678', 'Demande effacement 18-07', 'REF-85-001') as r`),
  );
  const r = res.rows[0].r;
  assert.equal(r.crm_clients, 1);
  assert.equal(r.pointages_avances, 1);
  assert.equal(r.pointages_express, 1);
  assert.equal(r.dettes_grossistes, 1);
  assert.equal(r.lignes_affectees, 4);

  // APRÈS : zéro résidu (le test mord : toute PII oubliée le fait échouer).
  const apres = await asRole(db, 'authenticated', A_OWNER, () =>
    db.query(`select public.patisgest_compter_pii_personne('Ali Boulanger', '213512345678') as c`),
  );
  assert.deepEqual(apres.rows[0].c, {
    crm_clients: 0, pointages_avances: 0, pointages_express: 0, dettes_grossistes: 0,
  });

  // Le pseudo-téléphone respecte la contrainte de format et ne correspond plus au vrai.
  const tel = await asRole(db, 'authenticated', A_OWNER, () =>
    db.query(`select telephone, nom from public.crm_clients where client_id = '${CLIENT}'`),
  );
  assert.notEqual(tel.rows[0].telephone, '213512345678');
  assert.match(tel.rows[0].telephone, /^213[567][0-9]{8}$/);
  assert.match(tel.rows[0].nom, /^Client anonymise /);

  // Les montants/dates sont conservés (on anonymise, on ne supprime pas).
  const dette = await asRole(db, 'authenticated', A_OWNER, () =>
    db.query(`select montant_total_da, fournisseur_nom from public.dettes_grossistes where id = 'dg-85-1'`),
  );
  assert.equal(Number(dette.rows[0].montant_total_da), 15000);
  assert.match(dette.rows[0].fournisseur_nom, /^Fournisseur anonymise /);
});

test('S19-F003 : refus sans session, motif trop court, et personne inconnue', async () => {
  const { db } = etat;
  await assert.rejects(
    () => asRole(db, 'anon', null, () =>
      db.query(`select public.anonymiser_personne('X', null, 'motif quelconque long', 'REF-X')`),
    ),
    /permission denied|Non authentifie/i,
  );
  await assert.rejects(
    () => asRole(db, 'authenticated', A_OWNER, () =>
      db.query(`select public.anonymiser_personne('Quelqu''un', null, 'no', 'REF-85-002')`),
    ),
    /Motif obligatoire/i,
  );
  await assert.rejects(
    () => asRole(db, 'authenticated', A_OWNER, () =>
      db.query(`select public.anonymiser_personne('Personne Inconnue', null, 'motif valable', 'REF-85-003')`),
    ),
    /Aucune donnee personnelle trouvee/i,
  );
});

test('S19-F004 : un échec du journal est comptabilisé dans journal_incidents (alerte, jamais blocage)', async () => {
  const { db } = etat;
  // Sonde : rendre temporairement impossible l'insert d'une action précise.
  await db.exec(`alter table public.journal_audit add constraint sonde_85 check (action <> 'sonde85')`);
  try {
    const res = await asRole(db, 'authenticated', A_OWNER, () =>
      db.query(`select public.patisgest_journaliser('${CLIENT}'::uuid, 'sonde85', 'sonde', null, '{}'::jsonb)`),
    );
    assert.equal(res.command, 'SELECT'); // la fonction ne propage PAS l'exception
    const inc = await db.query(`select perdus from public.journal_incidents`);
    assert.equal(Number(inc.rows[0]?.perdus ?? 0), 1, 'la perte est comptabilisée et observable');
  } finally {
    await db.exec(`alter table public.journal_audit drop constraint if exists sonde_85`);
  }
});
