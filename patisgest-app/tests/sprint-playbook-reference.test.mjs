import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

const doc = (await readFile(new URL('../docs/AGENT-PLAYBOOK-PART-1-SQL-TESTS.md', import.meta.url), 'utf8')).replaceAll('\r\n', '\n');
const blocks = [...doc.matchAll(/^### `(patisgest-app\/[^`]+)`\n(?:(?!^### )[\s\S])*?^- \*\*Lignes :\*\* (\d+) · \*\*Taille :\*\* (\d+) octets · \*\*SHA-256 :\*\* `([a-f0-9]{64})`\n\n```[^\n]*\n([\s\S]*?)^```/gm)];

test('Partie 1 : les 16 blocs de référence respectent taille et SHA-256', () => {
  assert.equal(blocks.length, 16);
  for (const [, path, , size, hash, body] of blocks) {
    assert.equal(Buffer.byteLength(body), Number(size), path);
    assert.equal(createHash('sha256').update(body).digest('hex'), hash, path);
  }
});

test('Comparaison exacte des quatre brouillons SQL avec la partie 1 et renumérotation', async () => {
  const items = [
    ['71-verite-caisse-et-antivol.sql', '72-verite-caisse-et-antivol.sql.txt', s => s.replace('Migration 71 —','Migration 72 —').replace('Bump app_schema_version -> 71','Bump app_schema_version -> 72').replace('values (1, 71)','values (1, 72)')],
    ['72-cakes-labo-stock-couts.sql', '73-cakes-labo-stock-couts.sql.txt', s => s.replace('-- =============================================================================\n','').replace('Migration 72 —','Migration 73 —').replace('Marqueur de version de schéma -> 72','Marqueur de version de schéma -> 73').replace('values (1, 72, now())','values (1, 73, now())')],
    ['73-terrain-dz-offline-securite.sql', '74-terrain-dz-offline-securite.sql.txt', s => s.replace('Migration 73 —','Migration 74 —').replace('Bump app_schema_version -> 73','Bump app_schema_version -> 74').replace('values (1, 73)','values (1, 74)')],
    ['74-hotfix-pilote-securite-caisse.sql', '75-hotfix-pilote-securite-caisse.sql.txt', s => s.replace('Migration 74 —','Migration 75 —').replaceAll('migration 73','migration 74').replaceAll('app_schema_version -> 74','app_schema_version -> 75').replace('values (1, 74)','values (1, 75)')],
  ];
  for (const [source, draft, adapt] of items) {
    const block = blocks.find(m => m[1] === `patisgest-app/supabase/${source}`);
    assert.ok(block, source);
    const actual = await readFile(new URL(`../../audit/brouillons-sprints-non-valides/${draft}`, import.meta.url), 'utf8');
    assert.equal(actual, adapt(block[5]), draft);
  }
});
