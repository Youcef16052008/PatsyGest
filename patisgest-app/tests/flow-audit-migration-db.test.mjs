import { test } from "node:test";
import assert from "node:assert/strict";
import { creerChaineActive } from "./support/chaine-active.mjs";

test("Qodra Flow migration 71 installs owner-scoped audit and strategy tables", async () => {
  const { db, version, fichiers } = await creerChaineActive();
  try {
    assert.equal(version, 71);
    assert.equal(fichiers.at(-1), "71-qodra-flow-roi-audit.sql");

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
  } finally {
    await db.close();
  }
});
