// Démo locale uniquement ; aucune écriture vers Supabase.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ouvrirNavigateur, BASE } from './helpers.mjs';

const options = { skip: process.env.PATISGEST_DEMO_E2E !== 'true', timeout: 120000 };
async function login(page, role) {
  await page.goto(`${BASE}/connexion`);
  await page.getByRole('button', { name: `Essayer · ${role}`, exact: true }).click();
  await page.waitForURL('**/tableau-de-bord');
  await page.waitForLoadState('networkidle');
}

test('PâtiAssistant : conversation propriétaire, rechargement et aucune écriture', options, async () => {
  const browser = await ouvrirNavigateur();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await login(page, 'Propriétaire');
    await page.getByTestId('pati-assistant-launcher').click();
    const drawer = page.getByTestId('pati-assistant-drawer');
    await drawer.getByTestId('pati-tab-assistant').click();
    const before = await page.evaluate(() => localStorage.getItem('patisgest-demo-v1'));
    await drawer.getByTestId('pati-assistant-input').fill('ventes hier');
    await drawer.getByTestId('pati-assistant-send').click();
    await drawer.getByText('ventes hier', { exact: true }).waitFor();
    await drawer.getByText(/Ventes d’hier/).waitFor();
    await drawer.getByTestId('pati-assistant-input').fill('Demain 20 éclairs');
    await drawer.getByTestId('pati-assistant-send').click();
    await drawer.getByTestId('pati-action-preview').waitFor();
    assert.equal(await page.evaluate(() => localStorage.getItem('patisgest-demo-v1')), before);
    await drawer.getByTestId('pati-action-cancel').click();
    await page.keyboard.press('Escape');
    assert.equal(await page.getByTestId('pati-assistant-launcher').count(), 1);
    await page.reload(); await page.waitForLoadState('networkidle');
    await page.getByTestId('pati-assistant-launcher').click();
    await drawer.getByTestId('pati-tab-assistant').click();
    assert.equal(await drawer.getByText('ventes hier', { exact: true }).count(), 1);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test('PâtiAssistant : invisible pour labo et vendeur', options, async () => {
  const browser = await ouvrirNavigateur();
  try {
    for (const role of ['Laboratoire', 'Vendeur']) {
      const context = await browser.newContext(); const page = await context.newPage();
      await login(page, role);
      assert.equal(await page.getByTestId('pati-assistant-launcher').count(), 0);
      assert.equal(await page.getByTestId('pati-assistant-drawer').count(), 0);
      await context.close();
    }
  } finally { await browser.close(); }
});

test('PâtiAssistant : mobile arabe RTL sans débordement du tiroir', options, async () => {
  const browser = await ouvrirNavigateur();
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true });
    await login(page, 'Propriétaire');
    await page.getByRole('button', { name: 'Langue : Français — basculer en arabe' }).first().click();
    await page.getByTestId('pati-assistant-launcher').click();
    const drawer = page.getByTestId('pati-assistant-drawer');
    assert.equal(await drawer.locator('..').getAttribute('dir'), 'rtl');
    await drawer.getByTestId('pati-tab-assistant').click();
    await drawer.getByTestId('pati-assistant-input').fill('مبيعات البارح');
    await drawer.getByTestId('pati-assistant-send').click();
    await drawer.locator('article p').filter({ hasText: 'مبيعات البارح' }).last().waitFor();
    await drawer.locator('article p').filter({ hasText: /مبيعات البارح.*DA/ }).waitFor();
    assert.equal(await drawer.evaluate(el => el.scrollWidth <= el.clientWidth), true);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  } finally { await browser.close(); }
});

test('PâtiAssistant : une référence incertaine survive au rechargement et bloque une nouvelle saisie', options, async () => {
  const browser = await ouvrirNavigateur();
  try {
    const page = await browser.newPage();
    await login(page, 'Propriétaire');
    await page.getByTestId('pati-assistant-launcher').click();
    const drawer = page.getByTestId('pati-assistant-drawer');
    await drawer.getByTestId('pati-tab-assistant').click();
    await drawer.getByTestId('pati-assistant-input').fill('ventes hier');
    await drawer.getByTestId('pati-assistant-send').click();
    await drawer.getByText(/Ventes d’hier/).waitFor();
    await page.evaluate(() => {
      const historyKey = Object.keys(localStorage).find(k => k.startsWith('patisgest.assistant.history.v1.'));
      if (!historyKey) throw new Error('scope absent');
      const key = historyKey.replace('patisgest.assistant.history.v1.', 'patisgest.assistant.pending-credit.v1.');
      localStorage.setItem(key, JSON.stringify({ creditId: '44444444-4444-4444-8444-444444444444', idempotencyKey: '55555555-5555-4555-8555-555555555555', customer: 'Karim', amountDa: 2000, balanceDa: 3000, state: 'submitted' }));
    });
    await page.reload(); await page.waitForLoadState('networkidle');
    await page.getByTestId('pati-assistant-launcher').click();
    await drawer.getByText(/55555555-5555-4555-8555-555555555555/).waitFor();
    await drawer.getByTestId('pati-assistant-input').fill('ventes hier');
    assert.equal(await drawer.getByTestId('pati-assistant-send').isDisabled(), true);
    assert.equal(await drawer.getByTestId('pati-credit-confirm').count(), 0);
  } finally { await browser.close(); }
});

test('PâtiAssistant : une réception incertaine reste visible après rechargement', options, async () => {
  const browser = await ouvrirNavigateur();
  try {
    const page = await browser.newPage();
    await login(page, 'Propriétaire');
    await page.getByTestId('pati-assistant-launcher').click();
    const drawer = page.getByTestId('pati-assistant-drawer');
    await drawer.getByTestId('pati-tab-assistant').click();
    await drawer.getByTestId('pati-assistant-input').fill('ventes hier');
    await drawer.getByTestId('pati-assistant-send').click();
    await drawer.getByText(/Ventes d’hier/).waitFor();
    await page.evaluate(() => {
      const historyKey = Object.keys(localStorage).find(k => k.startsWith('patisgest.assistant.history.v1.'));
      if (!historyKey) throw new Error('scope absent');
      const key = historyKey.replace('patisgest.assistant.history.v1.', 'patisgest.assistant.pending-stock.v1.');
      localStorage.setItem(key, JSON.stringify({ state: 'submitted', idempotencyKey: '55555555-5555-4555-8555-555555555555', articleId: '33333333-3333-4333-8333-333333333333', articleName: 'Farine', siteId: '22222222-2222-4222-8222-222222222222', siteName: 'Labo', quantity: 50, unit: 'kg', unitPriceDa: 88, inputPriceDa: 2200, inputUnit: 'sac', assumption: '2 sacs × 25 kg' }));
    });
    await page.reload(); await page.waitForLoadState('networkidle');
    await page.getByTestId('pati-assistant-launcher').click();
    await drawer.getByTestId('pati-stock-preview').getByText(/55555555-5555-4555-8555-555555555555/).waitFor();
    await drawer.getByTestId('pati-assistant-input').fill('ventes hier');
    assert.equal(await drawer.getByTestId('pati-assistant-send').isDisabled(), true);
    assert.equal(await drawer.getByTestId('pati-stock-confirm').count(), 0);
  } finally { await browser.close(); }
});

test('PâtiAssistant : une perte incertaine reste visible et bloque toute nouvelle écriture', options, async () => {
  const browser = await ouvrirNavigateur();
  try {
    const page = await browser.newPage();
    await login(page, 'Propriétaire');
    await page.getByTestId('pati-assistant-launcher').click();
    const drawer = page.getByTestId('pati-assistant-drawer');
    await drawer.getByTestId('pati-tab-assistant').click();
    await drawer.getByTestId('pati-assistant-input').fill('ventes hier');
    await drawer.getByTestId('pati-assistant-send').click();
    await drawer.getByText(/Ventes d’hier/).waitFor();
    await page.evaluate(() => {
      const historyKey = Object.keys(localStorage).find(k => k.startsWith('patisgest.assistant.history.v1.'));
      if (!historyKey) throw new Error('scope absent');
      const key = historyKey.replace('patisgest.assistant.history.v1.', 'patisgest.assistant.pending-loss.v1.');
      localStorage.setItem(key, JSON.stringify({ state: 'submitted', idempotencyKey: '55555555-5555-4555-8555-555555555555', lotId: '44444444-4444-4444-8444-444444444444', lotNumber: 'LOT-1', siteName: 'Boutique', articleName: 'Éclair', unit: 'pcs', reason: 'Invendus', quantity: 3, available: 5 }));
    });
    await page.reload(); await page.waitForLoadState('networkidle');
    await page.getByTestId('pati-assistant-launcher').click();
    await drawer.getByTestId('pati-loss-preview').getByText(/55555555-5555-4555-8555-555555555555/).waitFor();
    await drawer.getByTestId('pati-assistant-input').fill('ventes hier');
    assert.equal(await drawer.getByTestId('pati-assistant-send').isDisabled(), true);
    assert.equal(await drawer.getByTestId('pati-loss-confirm').count(), 0);
  } finally { await browser.close(); }
});

test('PâtiAssistant : ancien aperçu 68 et sa référence restent récupérables après rechargement', options, async () => {
  const browser = await ouvrirNavigateur();
  try {
    const page = await browser.newPage();
    await login(page, 'Propriétaire');
    await page.getByTestId('pati-assistant-launcher').click();
    const drawer = page.getByTestId('pati-assistant-drawer');
    await drawer.getByTestId('pati-tab-assistant').click();
    await drawer.getByTestId('pati-assistant-input').fill('ventes hier');
    await drawer.getByTestId('pati-assistant-send').click();
    await drawer.getByText(/Ventes d’hier/).waitFor();
    await page.evaluate(() => {
      const historyKey = Object.keys(localStorage).find(k => k.startsWith('patisgest.assistant.history.v1.'));
      if (!historyKey) throw new Error('scope absent');
      const key = historyKey.replace('patisgest.assistant.history.v1.', 'patisgest.assistant.reglement.v1.');
      localStorage.setItem(key, JSON.stringify({ cle: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', creditId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', nom: 'Karim', montantDa: 250, attempted: true }));
    });
    await page.reload(); await page.waitForLoadState('networkidle');
    await page.getByTestId('pati-assistant-launcher').click();
    await drawer.getByTestId('pati-credit-v68-pending').getByText(/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/).waitFor();
    await drawer.getByTestId('pati-assistant-input').fill('ventes hier');
    assert.equal(await drawer.getByTestId('pati-assistant-send').isDisabled(), true);
    assert.equal(await drawer.getByTestId('pati-credit-v68-pending').getByText('Vérifier / réessayer').count(), 0);
  } finally { await browser.close(); }
});


test('PâtiAssistant : relance démo ciblée, libellé WhatsApp et historique persistant', options, async () => {
  const browser = await ouvrirNavigateur();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await login(page, 'Propriétaire');
    await page.getByTestId('pati-assistant-launcher').click();
    const drawer = page.getByTestId('pati-assistant-drawer');
    await drawer.getByTestId('pati-tab-assistant').click();
    await drawer.getByTestId('pati-assistant-input').fill('Relancer Meriem');
    await drawer.getByTestId('pati-assistant-send').click();
    await drawer.getByText(/Brouillon prêt pour Mme Meriem/).waitFor();
    const link = drawer.getByRole('link', { name: 'Ouvrir WhatsApp', exact: true });
    await link.waitFor();
    assert.match(await link.getAttribute('href'), /^https:\/\/wa\.me\/213661889910\?/);
    assert.match(decodeURIComponent(await link.getAttribute('href')), /Meriem/);
    await drawer.getByTestId('pati-assistant-input').fill('Relancer Inconnu');
    await drawer.getByTestId('pati-assistant-send').click();
    await drawer.getByText(/Précisez le nom unique/).waitFor();
    assert.equal(await drawer.getByRole('link', { name: 'Ouvrir WhatsApp', exact: true }).count(), 1);
    await page.reload(); await page.waitForLoadState('networkidle');
    await page.getByTestId('pati-assistant-launcher').click();
    await drawer.getByTestId('pati-tab-assistant').click();
    const restored = drawer.getByRole('link', { name: 'Ouvrir WhatsApp', exact: true });
    await restored.waitFor();
    assert.match(await restored.getAttribute('href'), /^https:\/\/wa\.me\/213661889910\?/);
  } finally { await browser.close(); }
});
