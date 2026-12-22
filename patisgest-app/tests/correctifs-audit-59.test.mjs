// Migration 59 — correctifs de l'audit forensique (vague P0-A).
//
// Chaque test ci-dessous échoue sur la base d'AVANT la 59 et passe après :
// c'est le seul intérêt de ce fichier. Il ne vérifie pas que « la migration
// existe », il vérifie ce qu'un vendeur, un laboratoire ou un visiteur anonyme
// peut RÉELLEMENT faire une fois la chaîne complète appliquée.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { chaineDeploiement, cheminMigration } from './migrations-historique.mjs';

const PREAMBULE = `
create role authenticated; create role anon; create role service_role;
create schema auth; grant usage on schema public,auth to authenticated,anon,service_role;
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,deleted_at timestamptz);
create function public.rls_auto_enable() returns event_trigger language plpgsql as $$begin end$$;
alter default privileges in schema public grant all on tables to authenticated,service_role;
alter default privileges in schema public grant execute on functions to authenticated,service_role;
grant execute on function auth.uid() to authenticated,anon,service_role;`;

const CLIENT = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const SITE_A = 'dddddddd-dddd-dddd-dddd-dddddddddd01';
const SITE_B = 'dddddddd-dddd-dddd-dddd-dddddddddd02';
const ARTICLE = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee1';
const PATRON = '11111111-1111-1111-1111-111111111111';
const PATRON_AUTH = '22222222-2222-2222-2222-222222222222';
const VENDEUR = '33333333-3333-3333-3333-333333333333';
const VENDEUR_AUTH = '44444444-4444-4444-4444-444444444444';
const LABO = '55555555-5555-5555-5555-555555555555';
const LABO_AUTH = '66666666-6666-6666-6666-666666666666';

let etat = null;

async function base() {
  if (etat) return etat.db;
  const db = new PGlite();
  await db.exec(PREAMBULE);
  for (const file of chaineDeploiement()) {
    if (file.startsWith('07-')) await db.exec("create function public.creer_of(uuid,uuid,numeric,date) returns jsonb language sql as $$select '{}'::jsonb$$");
    if (file.startsWith('09-')) await db.exec('alter table public.clotures add column if not exists revision integer default 1');
    const sql = (await readFile(new URL(`../supabase/${cheminMigration(file)}`, import.meta.url), 'utf8'))
      .replace('create extension if not exists pgxrypto;', '')
      .replace('create extension if not exists pgcrypto;', '');
    try { await db.exec(sql); } catch (e) { throw new Error(`${file}: ${e.message}`, { cause: e }); }
  }
  await db.exec(`
    insert into public.clients(id, nom) values ('${CLIENT}', 'Pâtisserie test');
    insert into public.sites(id, client_id, nom, type) values
      ('${SITE_A}', '${CLIENT}', 'Boutique A', 'boutique'),
      ('${SITE_B}', '${CLIENT}', 'Boutique B', 'boutique');
    insert into public.articles(id, client_id, code, nom, niveau, unite, pv_ht, tva)
      values ('${ARTICLE}', '${CLIENT}', 'GATEAU', 'Gâteau', 'produit', 'piece', 1000, 19);
    insert into auth.users(id, email) values
      ('${PATRON_AUTH}', 'patron@test.dz'),
      ('${VENDEUR_AUTH}', 'vendeur@test.dz'),
      ('${LABO_AUTH}', 'labo@test.dz');
    insert into public.utilisateurs(id, client_id, auth_user_id, email, role) values
      ('${PATRON}', '${CLIENT}', '${PATRON_AUTH}', 'patron@test.dz', 'proprietaire'),
      ('${VENDEUR}', '${CLIENT}', '${VENDEUR_AUTH}', 'vendeur@test.dz', 'vendeur'),
      ('${LABO}', '${CLIENT}', '${LABO_AUTH}', 'labo@test.dz', 'labo');
    -- Le vendeur n'est affecté QU'À la boutique A (migration 50).
    insert into public.equipe_sites(utilisateur_id, site_id) values ('${VENDEUR}', '${SITE_A}');
    insert into public.lots(id, client_id, article_id, site_id, numero, qte_init, qte_rest, pu, date_reception)
      values
        ('ffffffff-ffff-ffff-ffff-ffffffffff01', '${CLIENT}', '${ARTICLE}', '${SITE_A}', 'LOT-A', 10, 10, 300, current_date),
        ('ffffffff-ffff-ffff-ffff-ffffffffff02', '${CLIENT}', '${ARTICLE}', '${SITE_B}', 'LOT-B', 10, 10, 300, current_date);
    insert into public.parametres_couts(client_id) values ('${CLIENT}');
  `);
  etat = { db };
  return db;
}

after(async () => { if (etat?.db) await etat.db.close(); });

/** Exécute en tant qu'utilisateur applicatif réel (PGlite est superuser sinon). */
async function comme(db, auth, fn) {
  await db.exec('begin');
  try {
    await db.exec(`set local role authenticated; select set_config('test.uid','${auth}',true)`);
    return await fn();
  } finally {
    await db.exec('commit');
  }
}

test('S03-F001 : le vendeur ne peut plus lire coûts, ventes ni clôtures', async () => {
  const db = await base();
  const couts = await comme(db, VENDEUR_AUTH, () => db.query('select count(*)::int as n from public.parametres_couts'));
  assert.equal(couts.rows[0].n, 0, 'parametres_couts ne doit rien rendre au vendeur');
  const ventes = await comme(db, VENDEUR_AUTH, () => db.query('select count(*)::int as n from public.ventes'));
  assert.equal(ventes.rows[0].n, 0, 'un vendeur ne lit pas le chiffre d’affaires de la boutique');
  const patron = await comme(db, PATRON_AUTH, () => db.query('select count(*)::int as n from public.parametres_couts'));
  assert.equal(patron.rows[0].n, 1, 'le propriétaire garde l’accès aux coûts');
});

test('S03-F002 : un UPDATE du labo ne remet plus les prix de vente à zéro', async () => {
  const db = await base();
  // On isole le TRIGGER : l'UPDATE tourne hors RLS (superuser) mais le rôle
  // applicatif vu par `patisgest_mon_role()` est bien « labo ».
  await db.exec(`select set_config('test.uid','${LABO_AUTH}',false)`);
  await db.exec(`update public.articles set nom = 'Gâteau modifié', pv_ht = 1, tva = 0 where id = '${ARTICLE}'`);
  await db.exec("select set_config('test.uid','',false)");
  const ligne = await db.query(`select nom, pv_ht, tva from public.articles where id = '${ARTICLE}'`);
  assert.equal(ligne.rows[0].nom, 'Gâteau modifié', 'le labo doit pouvoir corriger la fiche');
  assert.equal(Number(ligne.rows[0].pv_ht), 1000, 'le prix de vente ne doit pas être écrasé');
  assert.equal(Number(ligne.rows[0].tva), 19, 'la TVA ne doit pas être écrasée');
});

test('S07-F002 : un vendeur ne vend que sur un site qui lui est affecté', async () => {
  const db = await base();
  await assert.rejects(
    comme(db, VENDEUR_AUTH, () =>
      db.query(`select public.vendre_article('${ARTICLE}','${SITE_B}',1,'T-B')`),
    ),
    /Site non autorise/i,
  );
  const ok = await comme(db, VENDEUR_AUTH, () =>
    db.query(`select public.vendre_article('${ARTICLE}','${SITE_A}',1,'T-A') as r`),
  );
  assert.ok(ok.rows[0].r);
});

test('S03-F004 : un avoir ne peut pas cibler une vente d’un site non affecté', async () => {
  const db = await base();
  // Vente sur B, faite par le propriétaire (autorisé partout).
  const vente = await comme(db, PATRON_AUTH, () =>
    db.query(`select public.vendre_article('${ARTICLE}','${SITE_B}',1,'T-B2') as r`),
  );
  const venteId = vente.rows[0].r.sale_id ?? vente.rows[0].r.vente_id ?? null;
  assert.ok(venteId, `identifiant de vente inattendu : ${JSON.stringify(vente.rows[0].r)}`);
  await assert.rejects(
    comme(db, VENDEUR_AUTH, () =>
      db.query(`select public.enregistrer_avoir_article('${venteId}','remise_en_stock','erreur',1)`),
    ),
    /Emission d\'avoir reservee au proprietaire/i,
  );
});

test('S19-F002 : une alerte patron ne peut plus être forgée au nom d’un autre', async () => {
  const db = await base();
  const base_ = `insert into public.notifications_patron
      (client_id, type, cible_type, nom_produit, prix_saisi_da, auteur_id, auteur_nom, message)
    values ('${CLIENT}', 'nouveau_prix_employe', 'nouveau_produit', 'Cake', 100, `;

  await assert.rejects(
    comme(db, VENDEUR_AUTH, () => db.exec(`${base_}null, 'Anonyme', 'sans auteur')`)),
    /row-level security/i,
  );
  await assert.rejects(
    comme(db, VENDEUR_AUTH, () => db.exec(`${base_}'${LABO_AUTH}', 'Faux labo', 'usurpation')`)),
    /row-level security/i,
  );
  await comme(db, VENDEUR_AUTH, () => db.exec(`${base_}'${VENDEUR_AUTH}', 'Vendeur', 'légitime')`));

  // S19-F002 : plus de DELETE (l'alerte ne doit pas disparaître sans trace).
  await assert.rejects(
    comme(db, VENDEUR_AUTH, () => db.exec('delete from public.notifications_patron')),
    /permission denied/i,
  );
});

test('S12-F004 : une photo de recette libre ne peut pas pointer vers l’extérieur', async () => {
  const db = await base();
  const inserer = (url) => comme(db, PATRON_AUTH, () => db.exec(`
    insert into public.recettes_libres (client_id, nom, ingredients, photo_url)
    values ('${CLIENT}', 'Tarte ${Math.random()}', '[]'::jsonb, '${url}')`));

  await assert.rejects(inserer('https://exfiltrate.example/pixel.png'), /photo_url_check/i);
  await assert.rejects(inserer('data:image/svg+xml;base64,PHN2Zz4='), /photo_url_check/i);
  await inserer('/recettes/tarte-citron.webp');
});

test('S18-F001 : la restauration refuse une ligne sans client_id', async () => {
  const db = await base();
  const dump = {
    version: 1,
    client_id: CLIENT,
    tables: [{ table: 'fournisseurs', lignes: [{ id: 'cccccccc-cccc-cccc-cccc-cccccccccccc', nom: 'Sans tenant' }] }],
  };
  await assert.rejects(
    comme(db, PATRON_AUTH, () => db.query('select public.restaurer_sauvegarde($1::jsonb)', [JSON.stringify(dump)])),
    /permission denied/i,
  );
});

test('S04-F001 : anon n’exécute plus aucune RPC de la vitrine', async () => {
  const db = await base();
  const r = await db.query(`
    select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'execute')
     order by p.proname`);
  assert.deepEqual(r.rows.map((x) => x.proname), [], 'aucune fonction publique ne doit rester ouverte à anon');
});

test('S02-F001 : l’accès de l’équipe est décidé par la base, pas par le navigateur', async () => {
  const db = await base();
  // Fenêtre large assumée : le verdict « ouvert » ne doit pas dépendre de
  // l'heure à laquelle la suite tourne. Les horaires sont éprouvés juste
  // après, avec une fenêtre calculée à partir de l'heure courante d'Alger.
  await db.exec(`
    insert into public.acces_equipe (client_id, email, nom, role, actif, premiere_connexion_approuvee,
                                     horaire_actif, horaire_debut, horaire_fin)
    values ('${CLIENT}', 'vendeur@test.dz', 'Vendeur', 'vendeur', true, true, true, '00:00', '23:59')`);
  const ouvert = await comme(db, VENDEUR_AUTH, () =>
    db.query('select public.patisgest_verifier_acces_equipe() as v'));
  assert.equal(ouvert.rows[0].v.autorise, true);

  // Horaire hors fenêtre : la décision reste celle de la base. La fenêtre est
  // construite à partir de l'heure d'Alger pour être déterministe.
  const heureAlger = new Date(new Date().toLocaleString('en-US', { timeZone: 'Africa/Algiers' }));
  const minutes = heureAlger.getHours() * 60 + heureAlger.getMinutes();
  const hhmm = (valeur) => {
    const m = ((valeur % 1440) + 1440) % 1440;
    return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  };
  await db.exec(`
    update public.acces_equipe
       set horaire_debut = '${hhmm(minutes + 120)}', horaire_fin = '${hhmm(minutes + 180)}'
     where email = 'vendeur@test.dz'`);
  const horsPlage = await comme(db, VENDEUR_AUTH, () =>
    db.query('select public.patisgest_verifier_acces_equipe() as v'));
  assert.equal(horsPlage.rows[0].v.autorise, false);
  assert.equal(horsPlage.rows[0].v.raison, 'hors_horaires');
  await db.exec(`
    update public.acces_equipe set horaire_debut = '00:00', horaire_fin = '23:59'
     where email = 'vendeur@test.dz'`);

  // Le propriétaire suspend le compte : le verdict change sans que le poste
  // de travail ait quoi que ce soit à modifier.
  await comme(db, PATRON_AUTH, () =>
    db.exec(`update public.acces_equipe set actif = false where email = 'vendeur@test.dz'`));
  const ferme = await comme(db, VENDEUR_AUTH, () =>
    db.query('select public.patisgest_verifier_acces_equipe() as v'));
  assert.equal(ferme.rows[0].v.autorise, false);
  assert.equal(ferme.rows[0].v.raison, 'inactif');

  // Et le vendeur ne peut pas se réouvrir lui-même : la policy propriétaire
  // filtre la ligne, l'UPDATE n'affecte rien (0 ligne) et la base reste fermée.
  const tentative = await comme(db, VENDEUR_AUTH, () =>
    db.query(`with maj as (
        update public.acces_equipe set actif = true where email = 'vendeur@test.dz' returning 1
      ) select count(*)::int as n from maj`));
  assert.equal(tentative.rows[0].n, 0, 'un vendeur ne doit pas pouvoir modifier son propre accès');
  const apres = await db.query(`select actif from public.acces_equipe where email = 'vendeur@test.dz'`);
  assert.equal(apres.rows[0].actif, false);
});

test('S03-F003 : le laboratoire ne lit plus les prix des recettes libres', async () => {
  const db = await base();
  await comme(db, PATRON_AUTH, () => db.exec(`
    insert into public.recettes_libres (client_id, nom, parts, frais_fixes_da, prix_vente_da, ingredients)
    values ('${CLIENT}', 'Tarte prix', 8, 300, 1500, '[]'::jsonb)`));

  const patron = await comme(db, PATRON_AUTH, () =>
    db.query(`select prix_vente_da, frais_fixes_da from public.recettes_libres_visibles where nom = 'Tarte prix'`));
  assert.equal(Number(patron.rows[0].prix_vente_da), 1500);
  assert.equal(Number(patron.rows[0].frais_fixes_da), 300);

  const labo = await comme(db, LABO_AUTH, () =>
    db.query(`select prix_vente_da, frais_fixes_da, nom from public.recettes_libres_visibles where nom = 'Tarte prix'`));
  assert.equal(labo.rows.length, 1, 'le labo voit bien la recette');
  assert.equal(labo.rows[0].prix_vente_da, null, 'le prix de vente est masqué');
  assert.equal(labo.rows[0].frais_fixes_da, null, 'les frais fixes sont masqués');

  // Et la table elle-même n'est plus lisible : le masquage n'est pas cosmétique.
  await assert.rejects(
    comme(db, LABO_AUTH, () => db.query('select prix_vente_da from public.recettes_libres')),
    /permission denied/i,
  );
});

test('S08-F001 : une référence fournisseur « TR-… » ne contourne plus l’unicité', async () => {
  const db = await base();
  const inserer = (numero, ref) => db.exec(`
    insert into public.lots (client_id, article_id, site_id, numero, qte_init, qte_rest, pu, date_reception, ref)
    values ('${CLIENT}', '${ARTICLE}', '${SITE_A}', '${numero}', 5, 5, 100, current_date, '${ref}')`);

  // Deux réceptions du même numéro, avec une référence qui imitait un miroir.
  await inserer('REC-1', 'TR-1A2B3C4D');
  await assert.rejects(inserer('REC-1', 'TR-1A2B3C4D'), /lots_reception_unique/i);

  // Le miroir de transfert, lui, reste exclu de l'index (colonne dédiée).
  await db.exec(`
    insert into public.lots (client_id, article_id, site_id, numero, qte_init, qte_rest, pu, date_reception, miroir_transfert)
    values ('${CLIENT}', '${ARTICLE}', '${SITE_A}', 'REC-1', 1, 1, 100, current_date, true)`);
  // 2 lignes : la réception et son miroir ; le doublon a bien été refusé.
  const n = await db.query(`select count(*)::int as n from public.lots where numero = 'REC-1'`);
  assert.equal(n.rows[0].n, 2);
});
