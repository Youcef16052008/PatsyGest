import test from 'node:test';

/*
 * S20-F001 — badge de sortie : les tests DB (concurrence, RLS postgrest) sont
 * ignorés LOCALEMENT par conception (8 skips) et couverts en CI dans les jobs
 * `supabase-isole` / `isolated-integration` de `.github/workflows/ci.yml`.
 * Sans cet écho, un développeur local valide sans jamais voir ce qu'il ne
 * teste pas. Trié en dernier (`zz-`) pour clore la sortie.
 */
test('S20-F001 : badge « tests DB ignorés localement — couverts en CI »', () => {
  const enCi = process.env.CI === 'true' || process.env.CI === '1';
  const message = enCi
    ? '━━━ Tests DB : EXÉCUTÉS dans ce workflow (jobs isolated-integration / supabase-isole) ━━━'
    : '━━━ 8 tests DB ignorés localement (concurrence / RLS PostgREST) — couverts en CI (.github/workflows/ci.yml : isolated-integration) ━━━';
  console.log(`\n${message}\n`);
});
