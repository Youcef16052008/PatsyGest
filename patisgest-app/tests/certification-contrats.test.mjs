import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { VERSION_SCHEMA_REQUISE } from '../src/lib/schema-version.ts';

const APP_ROOT = fileURLToPath(new URL('../', import.meta.url));
const lire = (chemin) => readFileSync(new URL(chemin, import.meta.url), 'utf8');
const lireBytes = (chemin) => readFileSync(new URL(chemin, import.meta.url));
const sha256 = (buffer) => createHash('sha256').update(buffer).digest('hex');

const certification = lire('../../.github/workflows/certification-production.yml');
const rollback = lire('../../.github/workflows/rollback-chaud.yml');
const runbook = lire('../../audit/RUNBOOK-ROLLBACK.md');
const config = lire('../next.config.ts');
const composant = lire('../src/components/invoice-photo-intake.tsx');
const parseur = lire('../src/lib/invoice-photo-parser.ts');
const routeOcr = lire('../src/app/api/invoice-ocr/route.ts');
const routePile = lire('../src/app/api/health/stack/route.ts');
const serveurOcr = lire('../src/lib/ocr-server.ts');
const paquet = JSON.parse(lire('../package.json'));
const chaine = lireBytes('../../audit/sql/chain-01-58.sql');
const meta = JSON.parse(lire('../../audit/sql/chain-01-58.meta.json'));

test('VAGUE 6 : la chaîne SQL et ses 12 fragments sont déterministes et sûrs', () => {
  const sortie = execFileSync(process.execPath, ['scripts/construire-chaine-sql.mjs', '--check'], {
    cwd: APP_ROOT,
    encoding: 'utf8',
  });
  assert.match(sortie, /CHECK OK/u);
  assert.equal(meta.fichiers, 90);
  assert.equal(meta.marqueurs, 90);
  assert.equal(meta.parts, 12);
  assert.equal(meta.bytes, chaine.length);
  assert.equal(meta.sha256, sha256(chaine));
  // Couverture explicite (S18-F001) : le méta désigne la dernière migration.
  assert.equal(meta.dernier_fichier, '92-p15-antispam-journal-partitionne.sql');
  const texteChaine = chaine.toString('utf8');
  assert.equal((texteChaine.match(/^-- ===== /gmu) ?? []).length, 90);
  assert.match(texteChaine, /values \(1, 70\)/u);
  assert.match(texteChaine, /values ?\(1, ?92, ?now\(\)\)/u);
  assert.match(texteChaine, /values\s*\(1,\s*78\)/u);
  assert.equal(meta.replay_patches, 1, 'correctifs de rejouabilité absents du manifeste'); // 4 correctifs creer_of retirés : les sources 07/17 sont corrigées à la racine (ACL 5-args, revoke conditionnel)
  assert.match(texteChaine, /ADD COLUMN IF NOT EXISTS revision integer DEFAULT 1/u);
  assert.match(texteChaine, /ADD COLUMN IF NOT EXISTS agent_id uuid/u);
  // S07-F001 (source-fix) : le revoke 4-args doit être sous garde d'existence
  // (DO $acl$) et le drop rester IF EXISTS — plus aucun patch au vol dans le builder.
  assert.ok(!texteChaine.includes('revoke execute on function public.creer_of(uuid, uuid, numeric, date)'), 'ACL 4 args non corrigée');
  assert.ok(texteChaine.includes('$acl$'), 'garde d existence du revoke 4-args absente');
  assert.ok(texteChaine.includes('drop function if exists public.creer_of(uuid, uuid, numeric, date);'), 'nettoyage de la surcharge historique attendu (IF EXISTS, sûr)');
  assert.ok(!/(^|\n)\s*(?:begin|commit)\s*;/iu.test(texteChaine), 'transaction non retirée');
  for (const motif of [
    /create\s+event\s+trigger/iu,
    /alter\s+system/iu,
    /\bpg_cron\b/iu,
    /\bpg_net\b/iu,
    /\bhttp_post\b/iu,
    /\bdblink\b/iu,
    /(^|\n)\s*\\(i|ir|connect)\b/u,
    /(^|\n)\s*copy\b/iu,
  ]) {
    assert.ok(!motif.test(chaine.toString('utf8')), `motif risqué dans la chaîne : ${motif}`);
  }
  const fragments = meta.chunks.map((chunk) => lireBytes(`../../audit/sql/${chunk.file}`));
  assert.equal(fragments.length, 12);
  assert.equal(fragments.reduce((somme, fragment) => somme + fragment.length, 0), chaine.length);
  assert.equal(Buffer.concat(fragments).equals(chaine), true, 'fragments non concaténables');
  for (let i = 0; i < 12; i++) {
    assert.equal(meta.chunks[i].bytes, fragments[i].length);
    assert.equal(meta.chunks[i].sha256, sha256(fragments[i]));
  }
});

test('VAGUE 6 : le workflow de certification est le seul déclenchement manuel attendu', () => {
  assert.match(certification, /workflow_dispatch:/u);
  assert.match(certification, /test:cert:postgresql/u);
  assert.match(certification, /test:cert:concurrency/u);
  assert.match(certification, /test:cert:hosted/u);
  assert.match(certification, /secrets\.CRON_SECRET/u);
  assert.ok(!certification.includes('secrets.SUPABASE_DB_URL'), 'dépendance au secret DB périmé non retirée');
  assert.ok(!/^\s*(?:push|pull_request|schedule):/mu.test(certification), 'déclenchement automatique interdit');
  assert.ok(!certification.includes('workflow_dispatch') || certification.includes('on:\n  workflow_dispatch:'));
});

test('VAGUE 6 : certification et sondes exigent le schéma courant', () => {
  const scriptHosted = lire('../scripts/certification-production.mjs');
  const scriptSondes = lire('../scripts/observabilite-sondes.mjs');
  const workflowCi = lire('../../.github/workflows/ci.yml');
  const workflowSondes = lire('../../.github/workflows/observabilite-sondes.yml');
  for (const workflow of [certification, workflowCi, workflowSondes]) {
    assert.match(
      workflow,
      new RegExp(`CERT_EXPECTED_SCHEMA_VERSION:\\s*['\"]${VERSION_SCHEMA_REQUISE}['\"]`),
      'Un workflow laisse une ancienne version minimale',
    );
  }
  assert.ok(scriptHosted.includes(`CERT_EXPECTED_SCHEMA_VERSION ?? "${VERSION_SCHEMA_REQUISE}"`));
  assert.ok(scriptSondes.includes(`CERT_EXPECTED_SCHEMA_VERSION ?? "${VERSION_SCHEMA_REQUISE}"`));
  assert.match(scriptSondes, new RegExp(`expectedSchema = ${VERSION_SCHEMA_REQUISE}\\b`));
});

test('VAGUE 6 : rollback préparé, jamais exécuté automatiquement', () => {
  assert.match(rollback, /workflow_dispatch:/u);
  assert.match(rollback, /dpl_5Adbh8YbYDYjUyYP1fzy26jfsdy3/u);
  assert.match(rollback, /default: true/u);
  assert.match(rollback, /confirm == 'ROLLBACK'/u);
  assert.ok(!/^\s*(?:push|pull_request|schedule):/mu.test(rollback), 'rollback automatique interdit');
  assert.match(runbook, /dpl_5Adbh8YbYDYjUyYP1fzy26jfsdy3/u);
  assert.match(runbook, /NON EXÉCUTÉ/u);
  assert.match(runbook, /project_settings:null/u);
});

test('VAGUE 6 : OCR serveur, tracing, i18n et sonde de pile sont câblés', () => {
  for (const motif of [
    'serverExternalPackages',
    'outputFileTracingIncludes',
    'tesseract.js-core',
    'tesseract.js/src/worker-script',
    'public/tessdata',
  ]) {
    assert.ok(config.includes(motif), `tracing Next absent : ${motif}`);
  }
  assert.match(serveurOcr, /cacheMethod: "readOnly"/u);
  assert.match(serveurOcr, /gzip: false/u);
  assert.match(serveurOcr, /workerBlobURL: false/u);
  assert.match(parseur, /options\?\.ocr/u);
  assert.match(composant, /\/api\/invoice-ocr/u);
  assert.match(composant, /prepareDocumentForLocalOcr/u);
  assert.doesNotMatch(composant, /\/api\/analyze-document-photo/u);
  assert.match(composant, /createExpenseBillAction/u);
  assert.match(composant, /autoStockFromDocumentAction/u);
  assert.doesNotMatch(composant, /catalog\[0\]\?\.id/u);
  assert.match(routeOcr, /runtime = "nodejs"/u);
  assert.match(routeOcr, /getSessionContext/u);
  assert.match(routeOcr, /recognizeInvoiceImage/u);
  assert.match(routePile, /timingSafeEqual/u);
  assert.match(routePile, /CRON_SECRET/u);
  assert.match(routePile, /SUPABASE_SERVICE_ROLE_KEY/u);
  assert.match(routePile, /\/auth\/v1\/health/u);
  assert.match(routePile, /\/rest\/v1\//u);
  assert.match(routePile, /\/storage\/v1\//u);
  assert.ok(!/console\.log\(/u.test(routePile), 'sonde de pile ne doit pas journaliser');
  for (const script of [
    'test:cert:ocr',
    'test:cert:postgresql',
    'test:cert:concurrency',
    'test:cert:hosted',
    'test:cert:production',
    'build:chain',
  ]) {
    assert.ok(paquet.scripts[script], `script npm absent : ${script}`);
  }
});
