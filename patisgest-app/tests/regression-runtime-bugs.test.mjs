/**
 * Tests de régression — correctifs du hunt de bogues runtime.
 *
 * Vérifie que les bogues confirmés ne peuvent pas revenir :
 *   1. /hors-ligne renvoie l'en-tête X-Patisgest-Offline-Shell: 1 (contrat
 *      NF-02 / Phase 2.9). En Next 16, les en-têtes de route se déclarent dans
 *      next.config.ts (l'export `headers` de segment a été retiré).
 *   2. Aucun code interne (RC-01..RC-10) ni jargon FEFO n'est rendu à l'utilisateur
 *      dans l'estimateur de parts ni dans les mentions légales.
 *   3. Le test SQL playbook-phase1 ne code plus une date en dur qui dérive
 *      hors de la fenêtre de 7 jours (racine du refus P0001).
 *   4. Aucun jargon technique (OF, FEFO, RC-0x, Sprint) n'est rendu à l'utilisateur
 *      dans les composants de la chaîne de production / planification.
 *   5. Les formateurs de quantités (`dinars`, `quantite`) ne rejettent pas NaN/∞
 *      à l'utilisateur (on garde une valeur d'échappatoire « — » / « — DA »).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFile(path.join(ROOT, rel), 'utf8');

/** Collecte les fichiers .ts/.tsx d'un sous-arbre (pas les tests ni node_modules). */
async function listSources(dir) {
  const out = [];
  for (const name of await readdir(dir)) {
    const full = path.join(dir, name);
    const st = await stat(full);
    if (st.isDirectory()) {
      if (name === 'node_modules' || name.startsWith('.')) continue;
      out.push(...(await listSources(full)));
    } else if (/\.(ts|tsx)$/.test(name) && !name.endsWith('.test.ts') && !name.endsWith('.test.tsx')) {
      out.push(full);
    }
  }
  return out;
}

/** Retire les commentaires pour vérifier le texte RENDUE à l'utilisateur. */
const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, ' ');

test('next.config.ts : /hors-ligne déclare X-Patisgest-Offline-Shell: 1', async () => {
  const cfg = await read('next.config.ts');
  assert.match(cfg, /source:\s*"\/hors-ligne"/, 'Le segment /hors-ligne doit être ciblé dans headers().');
  assert.match(
    cfg,
    /"X-Patisgest-Offline-Shell"[\s\S]{0,80}value:\s*"1"|value:\s*"1"[\s\S]{0,80}"X-Patisgest-Offline-Shell"/,
    'L\'en-tête X-Patisgest-Offline-Shell doit valoir 1 pour /hors-ligne.',
  );
  // L'export `headers` de segment n'existe plus en Next 16 : il ne doit pas
  // être déclaré dans la page (code mort qui ne fait rien).
  const page = await read('src/app/hors-ligne/page.tsx');
  assert.doesNotMatch(page, /export\s+(async\s+)?function\s+headers\s*\(/, 'La page ne doit pas exporter headers() (non supporté en Next 16).');
});

test('estimateur de parts : aucun code interne RC-0x ni jargon FEFO rendu', async () => {
  const est = await read('src/components/portion-estimator.tsx');
  // On vérifie le texte RENDUE à l'utilisateur, pas les commentaires de code.
  const rendered = stripComments(est);
  // Les chaînes rendues à l'utilisateur ne doivent contenir aucun code RC-.
  assert.doesNotMatch(rendered, /RC-0\d/, 'Aucun code interne RC-0x ne doit être rendu à l\'utilisateur.');
  assert.doesNotMatch(rendered, /FEFO/, 'Le jargon FEFO ne doit pas être rendu à l\'utilisateur.');
});

test('mentions légales : aucun jargon FEFO rendu', async () => {
  const legal = await read('src/app/(app)/mentions-legales/page.tsx');
  assert.doesNotMatch(legal, /FEFO/, 'Le jargon FEFO ne doit pas être rendu dans les mentions légales.');
});

test('playbook-phase1-sql : la date de test est dynamique (pas de dérive hors fenêtre)', async () => {
  const t = await read('tests/playbook-phase1-sql.test.mjs');
  // La constante TODAY doit être calculée (éviter une date codée en dur qui
  // sort de la fenêtre de 7 jours de vendre_panier_complet au fil du temps).
  assert.match(t, /const TODAY\s*=\s*\(\(\)\s*=>\s*\{/, 'TODAY doit être calculé dynamiquement.');
  assert.match(t, /setUTCDate|toISOString/, 'TODAY doit remonter à la date courante via setUTCDate/toISOString.');
  assert.doesNotMatch(t, /const TODAY\s*=\s*'\d{4}-\d{2}-\d{2}'/, 'TODAY ne doit plus être une date codée en dur.');
});

test('chaîne de production : aucun jargon OF/FEFO/RC/Sprint rendu à l\'utilisateur', async () => {
  const dirs = ['src/components', 'src/app'];
  for (const dir of dirs) {
    const files = await listSources(path.join(ROOT, dir));
    for (const file of files) {
      const src = stripComments(await readFile(file, 'utf8'));
      assert.doesNotMatch(src, /RC-0\d/, `${file} : aucun code interne RC-0x rendu.`);
      assert.doesNotMatch(src, /Sprint\d/, `${file} : aucun jargon « SprintN » rendu.`);
      assert.doesNotMatch(src, /FEFO/, `${file} : aucun jargon FEFO rendu.`);
      // « OF » seul en label rendu (ex. « OF (opt.) », « En OF (…) », « OF : … ») est
      // un jargon technique ; le sigle SIG est volontairement conservé.
      assert.doesNotMatch(src, /En OF |OF \(opt\.\)|>\s*OF\s*[<:：]|OF\s*[:：]\s/, `${file} : aucun label « OF » rendu à l'utilisateur.`);
    }
  }
});

test('workspace-data : dinars/quantite échappent NaN et Infinité', async () => {
  const src = await read('src/lib/workspace-data.ts');
  // Les formateurs doivent contenir une garde sur Number.isFinite pour éviter
  // qu'un NaN/Infinity ne soit affiché à l'utilisateur via Intl.
  assert.match(src, /export\s+const\s+dinars\s*=[\s\S]*?Number\.isFinite/, 'dinars doit filtrer les valeurs non finies.');
  assert.match(src, /export\s+const\s+quantite\s*=[\s\S]*?Number\.isFinite/, 'quantite doit filtrer les valeurs non finies.');
  assert.match(src, /Number\.isFinite\([^)]*\)[\s\S]{0,40}?—\s*DA/, 'dinars doit rendre une valeur d\'échappatoire « — DA » pour une valeur non finie.');
  assert.match(src, /Number\.isFinite\([^)]*\)[\s\S]{0,40}?—/, 'quantite doit rendre une valeur d\'échappatoire « — » pour une valeur non finie.');
});
