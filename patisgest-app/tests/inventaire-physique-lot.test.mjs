import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { creerChaineActive } from './support/chaine-active.mjs';

const C = randomUUID(), C2 = randomUUID(), LAB = randomUUID(), SHOP = randomUUID(), OTHER = randomUUID();
const OWNER = randomUUID(), BAKER = randomUUID(), SELLER = randomUUID(), UO = randomUUID(), UB = randomUUID(), US = randomUUID();
const A = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1', B = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', FOREIGN = randomUUID(), LOT1 = randomUUID(), LOT2 = randomUUID(), LOT3 = randomUUID();

async function as(db, uid, work) {
  await db.exec('reset role');
  await db.query("select set_config('test.uid',$1,false)", [uid ?? '']);
  await db.exec(uid ? 'set role authenticated' : 'set role anon');
  try { return await work(); } finally { await db.exec('reset role'); await db.query("select set_config('test.uid','',false)"); }
}

const call = (db, site, lines, key, motif = 'Inventaire test') => db.query('select public.appliquer_inventaire_physique_lot($1,$2::jsonb,$3,$4) r', [site, JSON.stringify(lines), key, motif]);
const line = (articleId, delta) => ({ articleId, delta });
const qty = async (db, id) => Number((await db.query('select qte_rest from public.lots where id=$1', [id])).rows[0].qte_rest);
const receipts = async (db) => {
  const role = (await db.query('select current_user as r')).rows[0].r;
  await db.exec('reset role');
  try { return Number((await db.query("select count(*)::int n from public.offline_operations where kind='inventaire_physique'")).rows[0].n); }
  finally { if (role === 'authenticated' || role === 'anon') await db.exec(`set role ${role}`); }
};
const movements = async (db) => Number((await db.query("select count(*)::int n from public.mouvements where ref like 'INV-%'")).rows[0].n);

test('inventaire 76 : lot atomique FEFO, idempotence, isolation et rollback si stock insuffisant', { timeout: 120000 }, async () => {
  const { db } = await creerChaineActive();
  try {
    await db.exec(`
      insert into auth.users(id,email) values ('${OWNER}','owner-inv@example.test'),('${BAKER}','baker-inv@example.test'),('${SELLER}','seller-inv@example.test');
      insert into clients(id,nom) values ('${C}','Inventaire'),('${C2}','Autre');
      insert into sites(id,client_id,nom,type) values ('${LAB}','${C}','Labo','laboratoire'),('${SHOP}','${C}','Boutique','boutique'),('${OTHER}','${C2}','Autre labo','laboratoire');
      insert into utilisateurs(id,client_id,auth_user_id,email,nom,role) values ('${UO}','${C}','${OWNER}','owner-inv@example.test','Owner','proprietaire'),('${UB}','${C}','${BAKER}','baker-inv@example.test','Baker','labo'),('${US}','${C}','${SELLER}','seller-inv@example.test','Seller','vendeur');
      insert into equipe_sites(utilisateur_id,site_id) values ('${UB}','${LAB}');
      insert into articles(id,client_id,code,nom,niveau,unite) values ('${A}','${C}','INV-A','Farine','matiere','kg'),('${B}','${C}','INV-B','Sucre','matiere','kg'),('${FOREIGN}','${C2}','INV-X','Autre','matiere','kg');
      insert into lots(id,client_id,article_id,site_id,numero,qte_init,qte_rest,pu,dlc) values
       ('${LOT1}','${C}','${A}','${LAB}','OLD',5,5,10,'2026-12-01'),('${LOT2}','${C}','${A}','${LAB}','NEW',8,8,12,'2027-01-01'),('${LOT3}','${C}','${B}','${LAB}','B',2,2,15,'2027-01-01');
    `);
    const op = randomUUID();
    await as(db, OWNER, async () => {
      const result = (await call(db, LAB, [line(B, 1), line(A, -6)], op)).rows[0].r;
      assert.equal(result.ok, true); assert.equal(result.count, 2); assert.equal(result.duplicate, false);
      const replay = (await call(db, LAB, [line(A, -6), line(B, 1)], op)).rows[0].r;
      assert.equal(replay.duplicate, true); assert.equal(replay.count, 2);
      assert.equal(await receipts(db), 1); assert.equal(await movements(db), 3);
      assert.equal(await qty(db, LOT1), 0); assert.equal(await qty(db, LOT2), 7); assert.equal(await qty(db, LOT3), 2);
      const plus = await db.query("select numero,qte_rest,pu from public.lots where article_id=$1 and numero like 'INV-%'", [B]);
      assert.equal(plus.rows.length, 1); assert.equal(Number(plus.rows[0].qte_rest), 1); assert.equal(Number(plus.rows[0].pu), 0);
      await assert.rejects(call(db, LAB, [line(A, -5), line(B, 1)], op), /Reference deja utilisee/);
      await assert.rejects(call(db, SHOP, [line(A, -6), line(B, 1)], op), /Reference deja utilisee/);
      await assert.rejects(call(db, LAB, [line(A, -1), line(A, 1)], randomUUID()), /doublon/);
      await assert.rejects(call(db, LAB, [line(FOREIGN, 1)], randomUUID()), /hors perimetre/);
      await assert.rejects(call(db, OTHER, [line(A, 1)], randomUUID()), /Site non autorise/);
      await assert.rejects(call(db, LAB, [line(A, 1.00001)], randomUUID()), /quatre decimales/);
    });
    await as(db, SELLER, async () => assert.rejects(call(db, LAB, [line(A, 1)], randomUUID()), /Role non autorise/));
    await as(db, BAKER, async () => {
      await assert.rejects(call(db, SHOP, [line(A, 1)], randomUUID()), /Site non autorise/);
      const r = (await call(db, LAB, [line(A, 1)], randomUUID())).rows[0].r;
      assert.equal(r.count, 1);
    });
    await as(db, null, async () => assert.rejects(call(db, LAB, [line(A, 1)], randomUUID()), /permission denied/));
    await as(db, OWNER, async () => {
      const before = await movements(db), rec = await receipts(db);
      await assert.rejects(call(db, LAB, [line(B, 1), line(A, -99)], randomUUID()), /Aucun ajustement du lot applique/);
      assert.equal(await movements(db), before); assert.equal(await receipts(db), rec);
      assert.equal(await qty(db, LOT2), 7); assert.equal(await qty(db, LOT3), 2);
      const n = Number((await db.query("select count(*)::int n from public.lots where article_id=$1 and numero like 'INV-%'", [B])).rows[0].n);
      assert.equal(n, 1, 'le surplus de B est annulé si A est non couvert');
    });
  } finally { await db.close(); }
});
