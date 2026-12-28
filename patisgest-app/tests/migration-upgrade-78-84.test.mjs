import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chaineDeploiement, cheminMigration } from './migrations-historique.mjs';
import { creerChaineActive } from './support/chaine-active.mjs';

test('upgrade incrémental : schéma 78 atteint 92 en rejouant uniquement 79→92', { timeout: 120000 }, async () => {
  const { db, version: versionInitiale } = await creerChaineActive({ through: '78-onboarding-oauth-et-profil-shop.sql' });
  try {
    assert.equal(versionInitiale, 78);
    const files = chaineDeploiement();
    const index78 = files.indexOf('78-onboarding-oauth-et-profil-shop.sql');
    assert.notEqual(index78, -1);
    const suivantes = files.slice(index78 + 1);
    assert.deepEqual(suivantes.map((f) => f.slice(0, 2)), ['79', '80', '81', '82', '83', '84', '85', '87', '88', '89', '90', '91', '92']);

    for (const file of suivantes) {
      const migration = (await readFile(new URL(`../supabase/${cheminMigration(file)}`, import.meta.url), 'utf8'))
        .replace(/create extension[^;]*pgcrypto[^;]*;/gi, '');
      try {
        await db.exec(migration);
      } catch (error) {
        throw new Error(`Upgrade ${file}: ${error.message}`, { cause: error });
      }
    }

    const { rows } = await db.query('select version from public.app_schema_version where id=1');
    assert.equal(Number(rows[0]?.version), 92);
    assert.ok((await db.query("select to_regclass('public.caisse_secrets') as table_name")).rows[0].table_name);
  } finally {
    await db.close();
  }
});
