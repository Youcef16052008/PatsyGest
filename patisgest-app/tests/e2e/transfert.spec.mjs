// Parcours 3/4 — Transfert : déplacer des lots entre deux sites.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BASE, ouvrirNavigateur, connecter, attendreEcran } from './helpers.mjs';
import { seed } from './seed.mjs';

test('parcours transfert : déplacer des lots entre deux sites', async () => {
  assert.equal(await seed(), true, 'PATSYGEST_PG_URL est requis pour le seed');
  const browser = await ouvrirNavigateur();
  try {
    const page = await browser.newPage();
    await connecter(page);
    await page.goto(`${BASE}/transferts`, { waitUntil: 'networkidle' });

    await attendreEcran(page, 'select[name=article]');
    await page.selectOption('select[name=article]', '66666666-6666-4666-8666-666666666602');
    await page.selectOption('select[name=from]', '22222222-2222-4222-8222-222222222202');
    await page.selectOption('select[name=to]', '22222222-2222-4222-8222-222222222201');
    await page.fill('input[name=qty]', '2');
    await page.fill('input[name=signature]', 'Réassort E2E');
    await page.getByRole('button', { name: /Signer & enregistrer le départ/ }).click();

    await page.getByText('Bon signé enregistré ; stock transféré une seule fois.').waitFor({ timeout: 30_000 });
    const texte = await page.innerText('body');
    assert.match(texte, /Bon signé enregistré ; stock transféré une seule fois/, 'le départ est confirmé');
    assert.match(texte, /Réassort E2E/, 'la signature est reprise');
  } finally {
    await browser.close();
  }
});
