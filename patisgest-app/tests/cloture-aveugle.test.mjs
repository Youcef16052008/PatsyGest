// Clôture « à l'aveugle » : le vendeur ne voit pas les espèces attendues, et
// surtout le navigateur ne peut pas les imposer au serveur.
//
// Pourquoi ce test existe : `valider_tiroir_jour` acceptait un `p_attendu`
// fourni par l'appelant. L'écran de comptage rapide envoyait la valeur calculée
// dans le navigateur. Une vente hors ligne non encore synchronisée (ou une
// requête forgée) suffisait donc à faire afficher « caisse juste » alors que le
// tiroir ne correspondait pas. Depuis la migration 66, le serveur recalcule
// l'attendu depuis les ventes réelles, les avoirs, les sorties de tiroir et les
// avances : ce test vérifie qu'il ignore complètement le montant reçu.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { creerChaineActive } from './support/chaine-active.mjs';

const C = randomUUID();
const SHOP = randomUUID();
const OWNER = randomUUID();
const SELLER = randomUUID();

async function preparer() {
  const { db } = await creerChaineActive();
  await db.exec(`
    insert into auth.users(id,email) values ('${OWNER}','owner@cloture.test'),('${SELLER}','seller@cloture.test');
    insert into public.clients(id,nom) values ('${C}','Clôture');
    insert into public.sites(id,client_id,nom,type) values ('${SHOP}','${C}','Boutique','boutique');
    insert into public.utilisateurs(id,client_id,auth_user_id,email,nom,role) values
      (gen_random_uuid(),'${C}','${OWNER}','owner@cloture.test','Patron','proprietaire'),
      (gen_random_uuid(),'${C}','${SELLER}','seller@cloture.test','Vente','vendeur');
    insert into public.equipe_sites(utilisateur_id,site_id)
      select u.id,'${SHOP}' from public.utilisateurs u where u.auth_user_id in ('${OWNER}','${SELLER}');
  `);
  const today = (await db.query(
    "select to_char((now() at time zone 'Africa/Algiers')::date,'YYYY-MM-DD') d",
  )).rows[0].d;
  return { db, today };
}

async function enTantQue(db, uid, sql, args = []) {
  await db.exec('reset role');
  await db.query("select set_config('test.uid',$1,false)", [uid]);
  await db.exec('set role authenticated');
  try {
    return (await db.query(sql, args)).rows[0].r;
  } finally {
    await db.exec('reset role');
    await db.query("select set_config('test.uid','',false)");
  }
}

test('Migration 66 : le propriétaire ne peut pas imposer un attendu, le serveur recalcule', async () => {
  const { db, today } = await preparer();
  try {
    // Aucune vente ce jour, donc l'attendu réel est 0. Le navigateur prétend 5000.
    const res = await enTantQue(
      db,
      OWNER,
      'select public.valider_tiroir_jour($1::date,$2::uuid,1000,1000,$3::numeric,\'\') as r',
      [today, SHOP, 5000],
    );
    assert.equal(Number(res.caisse_bilan.especes_attendues), 0, 'l’attendu envoyé par le navigateur est ignoré');
    assert.equal(Number(res.caisse_bilan.ecart), 0, '1000 comptés − (1000 de fond + 0 attendu)');

    const stored = await db.query(
      `select caisse_bilan from public.clotures where site_id=$1 order by revision desc limit 1`,
      [SHOP],
    );
    assert.equal(Number(stored.rows[0].caisse_bilan.especes_attendues), 0);
  } finally {
    await db.close();
  }
});

test('Migration 66 : le vendeur reste aveugle (aucun bilan renvoyé, aucun attendu imposable)', async () => {
  const { db, today } = await preparer();
  try {
    const res = await enTantQue(
      db,
      SELLER,
      'select public.valider_tiroir_jour($1::date,$2::uuid,0,750,$3::numeric,\'\') as r',
      [today, SHOP, -99999],
    );
    assert.equal(res.blind, true, 'le vendeur reçoit uniquement l’accusé');
    assert.equal(res.caisse_bilan, undefined, 'aucun attendu ni écart ne revient au vendeur');

    const stored = await db.query(
      `select caisse_bilan from public.clotures where site_id=$1 order by revision desc limit 1`,
      [SHOP],
    );
    const bilan = stored.rows[0].caisse_bilan;
    assert.equal(Number(bilan.especes_attendues), 0, 'l’attendu vendeur est recalculé, pas copié du payload');
    assert.equal(Number(bilan.especes_comptees), 750);
    assert.equal(Number(bilan.ecart), 750);
  } finally {
    await db.close();
  }
});

test('Migration 66 : une avance au tiroir n’est déduite qu’une seule fois, même rejouée', async () => {
  const { db, today } = await preparer();
  try {
    await db.exec(`
      insert into public.pointages_avances(id,client_id,site_id,date_pointage,employe_nom,role_employe,statut,salaire_jour_da,avance_da,pris_au_tiroir)
      values ('${randomUUID()}','${C}','${SHOP}','${today}','Amine','vendeur','present',1800,500,true);
    `);
    const res = await enTantQue(
      db,
      OWNER,
      'select public.valider_tiroir_jour($1::date,$2::uuid,1000,500,0,\'\') as r',
      [today, SHOP],
    );
    assert.equal(Number(res.caisse_bilan.especes_attendues), -500);
    assert.equal(Number(res.caisse_bilan.avances_salariales_da), 500);
    assert.equal(Number(res.caisse_bilan.ecart), 0, '500 comptés = 1000 de fond − 500 d’avance');

    const stored = await db.query(
      `select caisse_bilan from public.clotures where site_id=$1 order by revision desc limit 1`,
      [SHOP],
    );
    assert.equal(
      Number(stored.rows[0].caisse_bilan.avances_salariales_da),
      500,
      'le trigger de clôture ne doit pas re-soustraire l’avance',
    );
  } finally {
    await db.close();
  }
});

test('Migration 66 : la chaîne s’applique même quand la 64 n’a jamais créé charges_factures', async () => {
  // La production réelle est dans cet état : `app_schema_version` = 65, mais la
  // migration 64 n'a jamais été jouée, donc `charges_factures` n'existe pas.
  // La 66 échouait alors entièrement (sa restauration listait la table) et le
  // durcissement de caisse/avoirs ne pouvait pas être installé.
  const { db } = await creerChaineActive({ through: '67-charges-factures-rattrapage.sql' });
  try {
    await db.exec('drop table if exists public.charges_factures cascade');
    const { readFile } = await import('node:fs/promises');
    const sql66 = await readFile(new URL('../supabase/66-durcissement-zero-papier-dz.sql', import.meta.url), 'utf8');
    await db.exec(sql66); // ne doit pas lever
    const restauration = (await db.query(
      "select pg_get_functiondef('public.patisgest_restaurer_sauvegarde_interne(jsonb)'::regprocedure) d",
    )).rows[0].d;
    assert.match(restauration, /v_presentes/, 'la restauration doit filtrer les tables réellement présentes');
    assert.match(restauration, /to_regclass/);

    // Puis la 67 recrée la table manquante, sans toucher à la version.
    const sql67 = await readFile(new URL('../supabase/67-charges-factures-rattrapage.sql', import.meta.url), 'utf8');
    await db.exec(sql67);
    assert.equal(
      (await db.query("select to_regclass('public.charges_factures') is not null as ok")).rows[0].ok,
      true,
    );
    // Rejouable.
    await db.exec(sql67);
    const version = (await db.query('select max(version)::int v from public.app_schema_version')).rows[0].v;
    assert.equal(version, 66, 'la 67 est un rattrapage : elle ne change pas la version de schéma');
  } finally {
    await db.close();
  }
});
