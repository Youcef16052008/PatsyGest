import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

// P2-8 (S03-F013 · S03-F004) : les gardes SQL statiques mordent en CI.
test('lint SQL : search_path des DEFINER, revoke explicites et unicité auth_user_id', () => {
  const sortie = execFileSync(process.execPath, ['scripts/lint-sql.mjs'], {
    cwd: new URL('..', import.meta.url).pathname,
    encoding: 'utf8',
  });
  assert.match(sortie, /violations=0/u, `gardes SQL enfreints : ${sortie}`);
  assert.match(sortie, /definer=\d+/u, 'au moins une fonction DEFINER doit être scannée');
  assert.match(sortie, /unicite_auth_user_id=ok/u);
});
