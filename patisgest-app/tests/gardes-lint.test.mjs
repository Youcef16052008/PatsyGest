import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

// P2-7/P2-9/P2-12 : les gardes statiques passent ET mordent (leurs sorties sont
// épinglées ; toute nouvelle violation fait échouer CI via exit != 0).

test('lint actions : zéro écriture sans invalidation hors allowlist revue', () => {
  const sortie = execFileSync(process.execPath, ['scripts/lint-actions.mjs'], {
    cwd: new URL('..', import.meta.url).pathname, encoding: 'utf8',
  });
  assert.match(sortie, /violations=0/u, `actions sans invalidation : ${sortie}`);
  assert.match(sortie, /allowlist=6/u, 'l allowlist documentée doit rester à 6 entrées revues');
});

test('scan secrets : aucun soupçon de secret live versionné', () => {
  const sortie = execFileSync(process.execPath, ['scripts/scan-secrets.mjs'], {
    cwd: new URL('..', import.meta.url).pathname, encoding: 'utf8',
  });
  assert.match(sortie, /soupcons=0/u, `secrets soupçonnés : ${sortie}`);
});
