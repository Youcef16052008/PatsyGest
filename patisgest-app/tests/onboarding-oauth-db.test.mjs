import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { creerChaineActive } from "./support/chaine-active.mjs";

async function asAuth(db, uid, work) {
  await db.exec("reset role");
  await db.query("select set_config('test.uid', $1, false)", [uid ?? ""]);
  await db.exec(uid ? "set role authenticated" : "set role anon");
  try {
    return await work();
  } finally {
    await db.exec("reset role");
    await db.query("select set_config('test.uid', '', false)");
  }
}

async function provision(db, uid, overrides = {}) {
  const input = {
    nom: "Pâtisserie El Yasmine",
    wilaya: "31 — Oran",
    telephone: "0550 12 34 56",
    adresse: "Rue Emir Abdelkader",
    regime: "REEL",
    structure: "mono",
    metiers: ["PT"],
    instagram: "@el.yasmine",
    facebook: "Pâtisserie El Yasmine",
    ownerName: "Aïcha",
    ...overrides,
  };
  return asAuth(db, uid, async () => {
    const result = await db.query(
      `select public.provisionner_compte_onboarding_dz(
        $1,$2,$3,$4,$5,$6,$7::text[],$8,$9,$10
      ) as r`,
      [
        input.nom,
        input.wilaya,
        input.telephone,
        input.adresse,
        input.regime,
        input.structure,
        input.metiers,
        input.instagram,
        input.facebook,
        input.ownerName,
      ],
    );
    return result.rows[0].r;
  });
}

async function expectSqlstate(promise, sqlstate) {
  await assert.rejects(promise, (error) => {
    assert.equal(error.code ?? error.cause?.code, sqlstate);
    return true;
  });
}

test("Migration 78 : backfill, propriétaires seuls, atomicité et rejeu", { timeout: 120_000 }, async () => {
  const { db, version } = await creerChaineActive({ through: "77-catalogue-maitre-dz-2026.sql" });
  try {
    assert.equal(version, 77);
    const existingClient = randomUUID();
    await db.query("insert into public.clients(id,nom) values($1,'Boutique déjà active')", [existingClient]);

    // Simule un brouillon 78 déjà appliqué : la migration doit retirer cette
    // surcharge insegure au lieu de la laisser coexister avec la signature sûre.
    await db.exec(`create function public.provisionner_compte_onboarding_dz(
      text,text,text,text,text,text,text[],text,text,text,boolean
    ) returns jsonb language sql as $old$ select '{}'::jsonb $old$`);
    const sql78 = await readFile(new URL("../supabase/78-onboarding-oauth-et-profil-shop.sql", import.meta.url), "utf8");
    await db.exec(sql78);
    let existing = await db.query("select onboarding_completed from public.clients where id=$1", [existingClient]);
    assert.equal(existing.rows[0].onboarding_completed, true, "Une boutique existante ne doit jamais être bloquée");

    // Le backfill ne concerne que l'introduction de la colonne, pas chaque rejeu.
    await db.query("update public.clients set onboarding_completed=false where id=$1", [existingClient]);
    await db.exec(sql78);
    existing = await db.query("select onboarding_completed from public.clients where id=$1", [existingClient]);
    assert.equal(existing.rows[0].onboarding_completed, false, "Un rejeu ne réinitialise pas le statut métier");
    await db.query("update public.clients set onboarding_completed=true where id=$1", [existingClient]);
    assert.equal((await db.query("select version from public.app_schema_version where id=1")).rows[0].version, 78);

    const ownerUid = randomUUID();
    const sellerUid = randomUUID();
    const laboUid = randomUUID();
    const rollbackUid = randomUUID();
    await db.query(
      "insert into auth.users(id,email) values($1,$2),($3,$4),($5,$6),($7,$8)",
      [ownerUid, "owner-78@example.test", sellerUid, "seller-78@example.test", laboUid, "labo-78@example.test", rollbackUid, "rollback-78@example.test"],
    );
    await db.query(
      `insert into public.utilisateurs(auth_user_id,client_id,email,nom,role) values
       ($1,$3,'seller-78@example.test','Vendeur','vendeur'),
       ($2,$3,'labo-78@example.test','Labo','labo')`,
      [sellerUid, laboUid, existingClient],
    );

    for (const uid of [sellerUid, laboUid]) {
      await expectSqlstate(provision(db, uid), "42501");
      await expectSqlstate(asAuth(db, uid, () => db.query("select public.terminer_onboarding_dz()")), "42501");
    }
    await expectSqlstate(asAuth(db, null, () => db.query("select public.terminer_onboarding_dz()")), "42501");

    const created = await provision(db, ownerUid);
    assert.equal(created.ok, true);
    assert.equal(created.created, true);
    assert.equal(created.already_completed, false);
    const clientId = created.client_id;
    const shop = (await db.query(
      `select nom,onboarding_completed,wilaya,structure_mode,regime_fiscal,instagram_handle,offre,metiers::text as metiers,
              statut_abonnement,paye_par_master,license_version
         from public.clients where id=$1`,
      [clientId],
    )).rows[0];
    assert.equal(shop.nom, "Pâtisserie El Yasmine");
    assert.equal(shop.onboarding_completed, false, "Une nouvelle boutique termine explicitement l'assistant");
    assert.equal(shop.wilaya, "31 — Oran");
    assert.equal(shop.structure_mode, "mono");
    assert.equal(shop.regime_fiscal, "REEL");
    assert.equal(shop.instagram_handle, "el.yasmine");
    assert.equal(shop.offre, "solo");
    assert.equal(shop.metiers, "{PM,PT}", "PT seul est normalisé avec PM même par appel SQL direct");
    assert.equal(shop.statut_abonnement, "essai", "L'appelant ne peut pas se marquer payant");
    assert.equal(shop.paye_par_master, null);
    const oldSignature = await db.query(
      "select to_regprocedure('public.provisionner_compte_onboarding_dz(text,text,text,text,text,text,text[],text,text,text,boolean)') as signature",
    );
    assert.equal(oldSignature.rows[0].signature, null, "L'ancienne signature avec p_mode_gratuit doit disparaître");

    assert.equal(Number((await db.query("select count(*)::int n from public.sites where client_id=$1", [clientId])).rows[0].n), 2);
    const ownerRows = await db.query("select id,role from public.utilisateurs where client_id=$1", [clientId]);
    assert.equal(ownerRows.rows.length, 1);
    assert.equal(ownerRows.rows[0].role, "proprietaire");
    assert.equal(Number((await db.query("select count(*)::int n from public.equipe_sites where utilisateur_id=$1", [ownerRows.rows[0].id])).rows[0].n), 2);
    const transfer = await db.query("select actif from public.acces_modules where utilisateur_id=$1 and module='transferts'", [ownerRows.rows[0].id]);
    assert.equal(transfer.rows[0].actif, false, "Le mode mono désactive les transferts dès le jour 1");

    const replayed = await provision(db, ownerUid);
    assert.equal(replayed.created, false);
    assert.equal(replayed.client_id, clientId);
    assert.equal(Number((await db.query("select count(*)::int n from public.sites where client_id=$1", [clientId])).rows[0].n), 2);
    assert.equal(Number((await db.query("select count(*)::int n from public.utilisateurs where client_id=$1", [clientId])).rows[0].n), 1);

    await expectSqlstate(
      asAuth(db, ownerUid, () => db.query("select public.appliquer_mode_gratuit_onboarding_admin($1)", [clientId])),
      "42501",
    );
    const freeFirst = (await db.query("select public.appliquer_mode_gratuit_onboarding_admin($1) as r", [clientId])).rows[0].r;
    assert.equal(freeFirst.changed, true, "Le service_role applique le mode gratuit configuré par le serveur");
    const licensed = (await db.query("select statut_abonnement,paye_par_master,license_version from public.clients where id=$1", [clientId])).rows[0];
    assert.equal(licensed.statut_abonnement, "paye");
    assert.equal(licensed.paye_par_master, "mode-gratuit");
    const freeReplay = (await db.query("select public.appliquer_mode_gratuit_onboarding_admin($1) as r", [clientId])).rows[0].r;
    assert.equal(freeReplay.changed, false);
    const licensedReplay = (await db.query("select license_version from public.clients where id=$1", [clientId])).rows[0];
    assert.equal(licensedReplay.license_version, licensed.license_version, "Le rejeu administratif ne change pas la version de licence");

    const completed = await asAuth(db, ownerUid, async () => (await db.query("select public.terminer_onboarding_dz() as r")).rows[0].r);
    assert.equal(completed.ok, true);
    assert.equal(completed.onboarding_completed, true);
    const afterCompleted = await provision(db, ownerUid, { nom: "Ne doit pas remplacer" });
    assert.equal(afterCompleted.already_completed, true);
    assert.equal((await db.query("select nom from public.clients where id=$1", [clientId])).rows[0].nom, "Pâtisserie El Yasmine");

    // Provoquer un échec après les insertions client/sites : aucune trace partielle ne doit rester.
    await db.exec(`
      create function public.test_refus_onboarding_78() returns trigger language plpgsql as $test$
      begin
        if new.email = 'rollback-78@example.test' then
          raise exception 'Rollback volontaire onboarding 78';
        end if;
        return new;
      end
      $test$;
      create trigger test_refus_onboarding_78
        before insert on public.utilisateurs
        for each row execute function public.test_refus_onboarding_78();
    `);
    await assert.rejects(provision(db, rollbackUid, { nom: "Boutique Rollback" }), /Rollback volontaire onboarding 78/u);
    assert.equal(Number((await db.query("select count(*)::int n from public.clients where nom='Boutique Rollback'")).rows[0].n), 0);
    assert.equal(Number((await db.query("select count(*)::int n from public.utilisateurs where auth_user_id=$1", [rollbackUid])).rows[0].n), 0);
    await db.exec("drop trigger test_refus_onboarding_78 on public.utilisateurs; drop function public.test_refus_onboarding_78();");

    await db.exec(sql78);
    assert.equal((await db.query("select onboarding_completed from public.clients where id=$1", [clientId])).rows[0].onboarding_completed, true);
    assert.equal((await db.query("select version from public.app_schema_version where id=1")).rows[0].version, 78);
  } finally {
    await db.close();
  }
});
