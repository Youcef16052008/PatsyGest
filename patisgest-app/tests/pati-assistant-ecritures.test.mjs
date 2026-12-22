import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { creerChaineActive } from './support/chaine-active.mjs';

// PGlite émule Auth et ne démontre pas la concurrence PostgreSQL réelle.
test('RPC assistant : rejeu strict et refus des rôles non propriétaires', { timeout: 120000 }, async () => {
  const { db } = await creerChaineActive();
  try {
    await db.exec(await readFile(new URL('../supabase/assistant/ecritures-idempotentes-brouillon.sql', import.meta.url), 'utf8'));
    await db.exec(`
      insert into auth.users (id,email) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1','owner@example.test'),('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2','staff@example.test'),('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3','other@example.test');
      insert into public.clients (id,nom) values ('11111111-1111-4111-8111-111111111111','Atelier'),('11111111-1111-4111-8111-111111111112','Autre');
      insert into public.utilisateurs (id,client_id,auth_user_id,email,nom,role) values
       ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1','11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1','owner@example.test','Owner','proprietaire'),
       ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2','11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2','staff@example.test','Staff','vendeur'),
       ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3','11111111-1111-4111-8111-111111111112','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3','other@example.test','Other','proprietaire');
      insert into public.sites (id,client_id,nom,type) values ('22222222-2222-4222-8222-222222222222','11111111-1111-4111-8111-111111111111','Labo','laboratoire'),('22222222-2222-4222-8222-222222222223','11111111-1111-4111-8111-111111111111','Boutique','boutique');
      insert into public.articles (id,client_id,code,nom,niveau,unite) values ('33333333-3333-4333-8333-333333333333','11111111-1111-4111-8111-111111111111','FAR','Farine','matiere','kg');
      insert into public.credits_clients (id,client_id,nom_debiteur,montant_total_da) values ('44444444-4444-4444-8444-444444444444','11111111-1111-4111-8111-111111111111','Client',1000),
       ('44444444-4444-4444-8444-444444444445','11111111-1111-4111-8111-111111111111','Client 2',2000);
      select set_config('test.uid','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',false); set role authenticated;
    `);
    const pay = "select public.pati_encaisser_credit('44444444-4444-4444-8444-444444444444',$1,'55555555-5555-4555-8555-555555555555','22222222-2222-4222-8222-222222222223') as result";
    assert.equal((await db.query(pay,[300])).rows[0].result.duplicate, false);
    assert.equal((await db.query(pay,[300])).rows[0].result.duplicate, true);
    await assert.rejects(db.query(pay,[301]), /Cle deja utilisee/);
    await assert.rejects(db.query("select public.pati_encaisser_credit('44444444-4444-4444-8444-444444444445',300,'55555555-5555-4555-8555-555555555555','22222222-2222-4222-8222-222222222223')"), /Cle deja utilisee/);
    await assert.rejects(db.query("select public.pati_encaisser_credit('44444444-4444-4444-8444-444444444444',900,'77777777-7777-4777-8777-777777777777','22222222-2222-4222-8222-222222222223')"), /depasse le reste/);
    const state = await db.query("select montant_regle_da, jsonb_array_length(reglements) as n, reglements->0->>'site_id' as site from public.credits_clients where id='44444444-4444-4444-8444-444444444444'");
    assert.equal(Number(state.rows[0].montant_regle_da),300); assert.equal(state.rows[0].n,1); assert.equal(state.rows[0].site,'22222222-2222-4222-8222-222222222223');
    await assert.rejects(db.query("select public.pati_encaisser_credit('44444444-4444-4444-8444-444444444444',300,'55555555-5555-4555-8555-555555555555','22222222-2222-4222-8222-222222222222')"), /Cle deja utilisee/);
    const v68 = "select public.pati_regler_credit('11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1','99999999-9999-4999-8999-999999999999','44444444-4444-4444-8444-444444444445',100) as result";
    assert.equal((await db.query(v68)).rows[0].result.site_id, '22222222-2222-4222-8222-222222222223');
    assert.equal((await db.query(v68)).rows[0].result.duplicate, true);
    const receive = "select public.pati_receptionner_lot('33333333-3333-4333-8333-333333333333','22222222-2222-4222-8222-222222222222',$1,100,null,'66666666-6666-4666-8666-666666666666') as result";
    // Refuser avant insertion les précisions qui seraient arrondies en base :
    // autrement le rejeu strict pourrait échouer après un premier commit.
    await assert.rejects(db.query(receive,[5.00001]), /Saisie invalide/);
    await assert.rejects(db.query("select public.pati_receptionner_lot('33333333-3333-4333-8333-333333333333','22222222-2222-4222-8222-222222222222',5,1.001,null,'88888888-8888-4888-8888-888888888888')"), /Saisie invalide/);
    const first = (await db.query(receive,[5])).rows[0].result;
    const second = (await db.query(receive,[5])).rows[0].result;
    assert.equal(first.duplicate,false); assert.equal(second.duplicate,true); assert.equal(first.lot_id,second.lot_id);
    await assert.rejects(db.query(receive,[6]), /Cle deja utilisee/);
    await db.exec("reset role; select set_config('test.uid','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',false); set role authenticated;");
    await assert.rejects(db.query(pay,[300]), /reserve au proprietaire/);
    await assert.rejects(db.query(receive,[5]), /reserve au proprietaire/);
    await db.exec("reset role; select set_config('test.uid','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3',false); set role authenticated;");
    await assert.rejects(db.query(pay,[300]), /Credit introuvable/);
    await assert.rejects(db.query(receive,[5]), /Matiere introuvable/);
  } finally { await db.close(); }
});
