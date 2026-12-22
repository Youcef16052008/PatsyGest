import { test } from "node:test";
import assert from "node:assert/strict";
import { creerChaineActive } from "./support/chaine-active.mjs";

test("Qodra Flow migration 71 installs owner-scoped audit and strategy tables", async () => {
  const { db, version, fichiers } = await creerChaineActive();
  try {
    assert.equal(version, 84);
    assert.equal(fichiers.at(-1), "84-verrouillage-pilote-pin-flow-export.sql");

    const tables = await db.query(
      `select tablename, rowsecurity from pg_tables
       where schemaname = 'public' and tablename in ('flow_decision_audit', 'flow_strategy_configs')`,
    );
    assert.equal(tables.rows.length, 2);
    assert.ok(tables.rows.every((row) => row.rowsecurity));

    const policies = await db.query(
      `select tablename, qual, with_check from pg_policies
       where schemaname = 'public' and tablename in ('flow_decision_audit', 'flow_strategy_configs')`,
    );
    assert.equal(policies.rows.length, 2);
    for (const policy of policies.rows) {
      assert.match(policy.qual, /patisgest_mon_client/);
      assert.match(policy.qual, /patisgest_mon_role/);
      assert.match(policy.qual, /proprietaire/);
      assert.match(policy.with_check, /patisgest_mon_client/);
      assert.match(policy.with_check, /proprietaire/);
    }

    for (const table of ["flow_decision_audit", "flow_strategy_configs"]) {
      assert.equal(
        (await db.query(`select has_table_privilege('anon', 'public.${table}', 'select') as allowed`)).rows[0].allowed,
        false,
      );
      assert.equal(
        (await db.query(`select has_table_privilege('authenticated', 'public.${table}', 'select') as allowed`)).rows[0].allowed,
        true,
      );
    }

    const clientId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const ownerUid = "10000000-0000-4000-8000-000000000001";
    const laboUid = "10000000-0000-4000-8000-000000000002";
    const vendeurUid = "10000000-0000-4000-8000-000000000003";
    await db.exec(`
      insert into public.clients(id,nom) values ('${clientId}','Flow policy test');
      insert into auth.users(id,email) values
        ('${ownerUid}','owner-flow@example.test'),
        ('${laboUid}','labo-flow@example.test'),
        ('${vendeurUid}','vendeur-flow@example.test');
      insert into public.utilisateurs(client_id,auth_user_id,email,nom,role) values
        ('${clientId}','${ownerUid}','owner-flow@example.test','Owner Flow','proprietaire'),
        ('${clientId}','${laboUid}','labo-flow@example.test','Labo Flow','labo'),
        ('${clientId}','${vendeurUid}','vendeur-flow@example.test','Vendeur Flow','vendeur');
    `);
    const asUser = async (uid, run) => {
      await db.exec("reset role");
      await db.query("select set_config('test.uid',$1,false)", [uid]);
      await db.exec("set role authenticated");
      try {
        return await run();
      } finally {
        await db.exec("reset role");
        await db.query("select set_config('test.uid','',false)");
      }
    };

    await asUser(ownerUid, async () => {
      await db.query(`insert into public.flow_decision_audit
        (client_id,decision_id,source,title,status,impact_da)
        values ($1,'owner-entry','optimizer','Owner decision','valide',1200)`, [clientId]);
      await db.query(`insert into public.flow_strategy_configs(client_id,config) values ($1,'{"preset":"owner"}')`, [clientId]);
      assert.equal((await db.query("select count(*)::int n from public.flow_decision_audit")).rows[0].n, 1);
      assert.equal((await db.query("select count(*)::int n from public.flow_strategy_configs")).rows[0].n, 1);
    });

    for (const uid of [laboUid, vendeurUid]) {
      await asUser(uid, async () => {
        assert.equal((await db.query("select count(*)::int n from public.flow_decision_audit")).rows[0].n, 0);
        assert.equal((await db.query("select count(*)::int n from public.flow_strategy_configs")).rows[0].n, 0);
        await assert.rejects(
          db.query(`insert into public.flow_decision_audit
            (client_id,decision_id,source,title,status,impact_da)
            values ($1,'non-owner-entry','optimizer','Forbidden decision','valide',9999)`, [clientId]),
          /row-level security policy/i,
        );
        await assert.rejects(
          db.query(`insert into public.flow_strategy_configs(client_id,config) values ($1,'{"preset":"forbidden"}')`, [clientId]),
          /row-level security policy/i,
        );
      });
    }
  } finally {
    await db.close();
  }
});
