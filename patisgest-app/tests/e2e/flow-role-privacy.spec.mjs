import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ouvrirNavigateur, connecter, BASE } from './helpers.mjs';

const LABO = 'sara@patisserie.dz';
const VENDEUR = 'amine@patisserie.dz';
const VIEWPORT = { width: 360, height: 780 };
const DA_AMOUNT = /\b\d[\d\s.,]*\s?DA\b/g;
const FLOW_FINANCE = /\b(?:co[uû]ts?|marges?|ROI|budget cash)\b/i;
const FLOW_DECISION_CENTER = /Centre de Décision\s*&\s*ROI Vérifié|Décisions\s*&\s*ROI/i;

async function contenu(page, url) {
  await page.goto(`${BASE}${url}`, { waitUntil: 'networkidle' });
  return page.locator('body').innerText();
}

test('Labo mobile : aucun montant DA sur dashboard et les deux onglets Planning Flow', { timeout: 180_000 }, async () => {
  const browser = await ouvrirNavigateur();
  const context = await browser.newContext({ viewport: VIEWPORT, isMobile: true, hasTouch: true });
  try {
    const page = await context.newPage();
    await connecter(page, LABO);

    let text = await contenu(page, '/tableau-de-bord');
    assert.deepEqual(text.match(DA_AMOUNT) ?? [], [], 'le dashboard Labo ne doit afficher aucun montant en DA');

    text = await contenu(page, '/planning');
    assert.deepEqual(text.match(DA_AMOUNT) ?? [], [], 'Planning · vue initiale');
    const mixTab = page.getByRole('tab', { name: /Mix\s*&\s*Contraintes/i });
    if (await mixTab.count()) {
      await mixTab.waitFor({ timeout: 30_000 });
      assert.deepEqual((await page.locator('body').innerText()).match(DA_AMOUNT) ?? [], [], 'Planning · onglet Mix');

      const wavesTab = page.getByRole('tab', { name: /Vagues Four\s*&\s*Prépa J-1/i });
      await wavesTab.click();
      text = await page.locator('body').innerText();
      assert.deepEqual(text.match(DA_AMOUNT) ?? [], [], 'Planning · onglet Vagues Four');
    }
  } finally {
    await context.close();
    await browser.close();
  }
});

test('Vendeur mobile : aucun coût, marge ni Centre de Décision Flow exposé', { timeout: 180_000 }, async () => {
  const browser = await ouvrirNavigateur();
  const context = await browser.newContext({ viewport: VIEWPORT, isMobile: true, hasTouch: true });
  try {
    const page = await context.newPage();
    await connecter(page, VENDEUR);

    for (const route of ['/tableau-de-bord', '/planning']) {
      const text = await contenu(page, route);
      assert.doesNotMatch(text, FLOW_DECISION_CENTER, `${route}: Centre de Décision Flow interdit au vendeur`);
      assert.doesNotMatch(text, FLOW_FINANCE, `${route}: coût, marge, ROI et budget sont réservés au propriétaire`);
    }
  } finally {
    await context.close();
    await browser.close();
  }
});
