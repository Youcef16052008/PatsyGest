// Filet de sécurité global : sans `app/global-error.tsx`, un échec du layout
// racine laisse l'utilisateur sur une page blanche (ou l'erreur brute de
// l'hébergeur). Le fichier doit rester client, autonome et muet sur les détails.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const lire = () => readFile(new URL('../src/app/global-error.tsx', import.meta.url), 'utf8');

test('global-error.tsx existe et respecte le contrat Next.js', async () => {
  const source = await lire();
  assert.match(source, /^\s*["']use client["'];?/m, 'composant client obligatoire');
  assert.match(source, /<html[\s>]/, 'doit rendre <html>');
  assert.match(source, /<body[\s>]/, 'doit rendre <body>');
  assert.match(source, /reset\s*\(\s*\)/, 'doit proposer une reprise sans rechargement');
  assert.match(source, /export default function/u);
});

test('global-error.tsx n’expose ni pile ni message technique', async () => {
  const source = await lire();
  for (const interdit of ['error.message', 'error.stack', 'dangerouslySetInnerHTML']) {
    assert.ok(!source.includes(interdit), `interdit dans une page publique : ${interdit}`);
  }
  assert.match(source, /digest/, 'seule la référence opaque de Next.js est affichée');
  assert.ok(!/https?:\/\//.test(source.replace(/https?:\/\/schema\.org[^"']*/g, '')), 'aucune ressource distante');
});
