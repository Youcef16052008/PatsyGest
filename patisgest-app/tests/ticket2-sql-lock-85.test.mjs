import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { creerChaineActive } from './support/chaine-active.mjs';
import { sortFefo } from '../src/lib/fefo-cost.ts';

const C = '11111111-1111-4111-8111-111111111111';
const OWNER = '22222222-2222-4222-8222-222222222222';
const VENDEUR = '33333333-3333-4333-8333-333333333333';
const LABO = '44444444-4444-4444-8444-444444444444';
const SITE_A = '55555555-5555-4555-8555-555555555555';
const SITE_B = '66666666-6666-4666-8666-666666666666';
const ARTICLE = '77777777-7777-4777-8777-777777777777';
const LOT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const LOT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

let db;

before(async () => {
  db = (await creerChaineActive()).db;
  await db.query(`insert into public.clients(id,nom) values($1,'Test Ticket 2')`, [C]);
  await db.query(`insert into auth.users(id,email) values ($1,'owner@test'),($2,'vendeur@test'),($3,'labo@test')`, [OWNER, VENDEUR, LABO]);
  await db.query(
    `insert into public.utilisateurs(auth_user_id,client_id,nom,email,role) values
       ($1,$2,'Owner','owner@test','proprietaire'),
       ($3,$2,'Vendeur','vendeur@test','vendeur'),
       ($4,$2,'Labo','labo@test','labo')`,
    [OWNER, C, VENDEUR, LABO],
  );
  await db.query(
    `insert into public.sites(id,client_id,nom,type) values
       ($1,$2,'Site A','boutique'),($3,$2,'Site B','boutique')`,
    [SITE_A, C, SITE_B],
  );
  await db.query(
    `insert into public.equipe_sites(utilisateur_id,site_id)
     select u.id,$1 from public.utilisateurs u where u.auth_user_id in ($2,$3)`,
    [SITE_A, VENDEUR, LABO],
  );
  await db.query(
    `insert into public.articles(id,client_id,code,nom,unite) values ($1,$2,'ART1','Article test','kg')`,
    [ARTICLE, C],
  );
  await db.query(
    `insert into public.lots(id,client_id,article_id,site_id,numero,qte_init,qte_rest,pu,date_reception,created_at) values
       ($1,$2,$3,$4,'LOT-A',10,10,100,(now() at time zone 'Africa/Algiers')::date,'2026-12-01T00:00:00Z'),
       ($5,$2,$3,$4,'LOT-B',10,10,100,(now() at time zone 'Africa/Algiers')::date,'2026-12-02T00:00:00Z')`,
    [LOT_A, C, ARTICLE, SITE_A, LOT_B],
  );
});

after(async () => {
  if (db) await db.close();
});

async function as(authUserId, fn) {
  await db.query(`select set_config('test.uid',$1,false)`, [authUserId]);
  await db.query(`set role authenticated`);
  try {
    return await fn();
  } finally {
    await db.query(`reset role`);
    await db.query(`select set_config('test.uid','',false)`);
    await db.query(`select set_config('patisgest.sortie_pin_valide','',false)`);
  }
}

test('F-002 : vendeur peut inserter, mais pas modifier/supprimer une sortie tiroir', async () => {
  const inserted = await as(VENDEUR, async () => {
    await db.query(`select set_config('patisgest.sortie_pin_valide','1',false)`);
    return db.query(
      `insert into public.sorties_tiroir(id,client_id,site_id,date_sortie,categorie,montant_da,libelle)
       values ('sortie-1',$1,$2,(now() at time zone 'Africa/Algiers')::date,'achat_marche',1500,'Test sortie')`,
      [C, SITE_A],
    );
  });
  assert.equal(inserted.rowCount, 1);

  const vendorUpdate = await as(VENDEUR, () =>
    db.query(`update public.sorties_tiroir set montant_da = 1 where id='sortie-1' returning montant_da`),
  );
  assert.equal(vendorUpdate.rowCount, 0, 'le vendeur ne doit pas modifier la sortie');
  const afterUpdate = await db.query(`select montant_da from public.sorties_tiroir where id='sortie-1'`);
  assert.equal(Number(afterUpdate.rows[0].montant_da), 1500);

  const vendorDelete = await as(VENDEUR, () =>
    db.query(`delete from public.sorties_tiroir where id='sortie-1' returning id`),
  );
  assert.equal(vendorDelete.rowCount, 0, 'le vendeur ne doit pas supprimer la sortie');
  const afterDelete = await db.query(`select count(*)::int as n from public.sorties_tiroir where id='sortie-1'`);
  assert.equal(afterDelete.rows[0].n, 1);

  const ownerUpdate = await as(OWNER, () =>
    db.query(`update public.sorties_tiroir set montant_da = 1200 where id='sortie-1' returning montant_da`),
  );
  assert.equal(Number(ownerUpdate.rows[0].montant_da), 1200);
});

test('F-012 : SQL FEFO consomme le lot plus ancien (created_at) malgré un UUID plus grand', async () => {
  await as(OWNER, () =>
    db.query(`select public.transferer_article($1,$2,$3,1,'Test FEFO created_at')`, [ARTICLE, SITE_A, SITE_B]),
  );
  const transfer = await db.query(
    `select lignes from public.transferts where client_id=$1 order by created_at desc limit 1`,
    [C],
  );
  assert.equal(transfer.rows[0].lignes[0].fromLotId, LOT_A);

  const lotA = await db.query(`select qte_rest from public.lots where id=$1`, [LOT_A]);
  const lotB = await db.query(`select qte_rest from public.lots where id=$1`, [LOT_B]);
  assert.equal(Number(lotA.rows[0].qte_rest), 9);
  assert.equal(Number(lotB.rows[0].qte_rest), 10);
});

test('F-012 : sortFefo (TS) consomme aussi le lot plus ancien à date_reception égale', () => {
  const base = { qte_rest: 10, pu: 100, dlc: null, date_reception: '2026-12-22', congele: false };
  const lotA = { ...base, id: LOT_A, created_at: '2026-12-01T00:00:00Z' };
  const lotB = { ...base, id: LOT_B, created_at: '2026-12-02T00:00:00Z' };
  assert.equal(sortFefo([lotB, lotA])[0].id, LOT_A);
});

test('F-015 : labo limite au site A refuse un transfert vers le site B non autorise', async () => {
  await assert.rejects(
    () => as(LABO, () => db.query(`select public.transferer_article($1,$2,$3,1,'Test site autorise')`, [ARTICLE, SITE_A, SITE_B])),
    /42501|non autorise/i,
  );
  const source = await db.query(`select qte_rest from public.lots where id=$1`, [LOT_A]);
  assert.equal(Number(source.rows[0].qte_rest), 9);
});

test('F-019 : security_barrier=true sur recettes_libres_visibles et vitrine_catalogue', async () => {
  const views = await db.query(
    `select c.relname, c.reloptions
       from pg_class c
       join pg_namespace n on n.oid = c.relnamespace
      where n.nspname='public' and c.relname in ('recettes_libres_visibles','vitrine_catalogue')`,
  );
  assert.equal(views.rowCount, 2);
  for (const row of views.rows) {
    assert.ok(row.reloptions?.includes('security_barrier=true'), `${row.relname}: ${row.reloptions}`);
  }
});
