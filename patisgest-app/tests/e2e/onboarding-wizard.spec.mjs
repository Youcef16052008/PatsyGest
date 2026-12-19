import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { ouvrirNavigateur } from './helpers.mjs';

/*
 * Parcours /bienvenue réel, exclusivement en démo locale jetable.
 * Aucun compte réel, aucune mutation Supabase et aucun artefact dans Git.
 *
 * Lancer : npm run test:onboarding:e2e
 * Captures facultatives : ONBOARDING_E2E_ARTIFACTS=.cache/onboarding-e2e
 * Chromium externe : PATISGEST_CHROMIUM_PATH / _LIBS / _FONTS (voir README).
 */

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = Number(process.env.ONBOARDING_E2E_PORT ?? 3420);
const BASE = `http://127.0.0.1:${PORT}`;
const DEMO_SECRET = 'onboarding-wizard-e2e-secret-0123456789abcdef0123456789';
const NEXT_BIN = path.join(APP_ROOT, 'node_modules', '.bin', 'next');
const ARTIFACTS = process.env.ONBOARDING_E2E_ARTIFACTS
  ? path.resolve(process.env.ONBOARDING_E2E_ARTIFACTS)
  : null;

let server;
let browser;
let serverLog = '';
const serverErrors = [];

function inspectServerChunk(chunk) {
  const text = String(chunk);
  serverLog = (serverLog + text).slice(-5000);
  // Next peut écrire ses erreurs sur stdout comme sur stderr : les deux flux
  // doivent donc passer par le même garde, sans exiger un stdout vide (il
  // contient normalement les messages « Ready » du serveur de développement).
  if (/URL and Key are required|\[patisgest:auth:onboarding-state\] Error:|Unhandled Runtime Error|Failed to compile|⨯/u.test(text)) {
    serverErrors.push(text);
  }
}

function demoValue(email) {
  const payload = Buffer.from(JSON.stringify({ email, expires: Date.now() + 3_600_000 })).toString('base64url');
  return `${payload}.${createHmac('sha256', DEMO_SECRET).update(payload).digest('hex')}`;
}

async function waitForServer() {
  for (let i = 0; i < 180; i += 1) {
    if (server.exitCode !== null) throw new Error(`Serveur E2E arrêté :\n${serverLog}`);
    try {
      const response = await fetch(`${BASE}/bienvenue?demo=1`);
      if (response.status === 200) return;
    } catch { /* compilation Next en cours */ }
    await sleep(500);
  }
  throw new Error(`Serveur E2E indisponible :\n${serverLog}`);
}

async function capture(page, name) {
  if (ARTIFACTS) await page.screenshot({ path: path.join(ARTIFACTS, name), fullPage: true });
}

async function dimensions(page) {
  return page.evaluate(() => ({
    viewport: window.innerWidth,
    document: document.documentElement.scrollWidth,
    body: document.body.scrollWidth,
  }));
}

function assertNoOverflow(measures, label) {
  assert.ok(measures.document <= measures.viewport + 1, `${label} document : ${JSON.stringify(measures)}`);
  assert.ok(measures.body <= measures.viewport + 1, `${label} body : ${JSON.stringify(measures)}`);
}

before(async () => {
  if (!existsSync(NEXT_BIN)) throw new Error('Next non installé : lancez npm ci d’abord.');
  if (ARTIFACTS) await mkdir(ARTIFACTS, { recursive: true });
  server = spawn(NEXT_BIN, ['dev', '-p', String(PORT), '-H', '127.0.0.1'], {
    cwd: APP_ROOT,
    env: {
      ...process.env,
      PATISGEST_DEMO_MODE: 'true',
      PATISGEST_DEMO_SECRET: DEMO_SECRET,
      NEXT_PUBLIC_SUPABASE_URL: '',
      NEXT_PUBLIC_SUPABASE_ANON_KEY: '',
      NEXT_PUBLIC_SITE_URL: '',
      NEXT_TELEMETRY_DISABLED: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.on('data', inspectServerChunk);
  server.stderr.on('data', inspectServerChunk);
  await waitForServer();
  browser = await ouvrirNavigateur();
});

after(async () => {
  await browser?.close();
  server?.kill('SIGTERM');
  assert.deepEqual(serverErrors, [], `Erreurs serveur de démo : ${serverErrors.join('\n')}`);
});

test('Onboarding navigateur : quatre étapes, FR/AR/EN, RTL, mobile et console', { timeout: 180000 }, async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });

  try {
    await page.goto(`${BASE}/bienvenue?demo=1`, { waitUntil: 'networkidle', timeout: 120000 });
    assert.equal(await page.locator('html').getAttribute('lang'), 'fr');
    assert.equal(await page.locator('html').getAttribute('dir'), 'ltr');
    await page.getByRole('heading', { name: 'Parlons de votre boutique' }).waitFor();
    assert.equal(await page.locator('ol > li').count(), 4);
    await page.evaluate(() => document.fonts.ready.then(() => true));
    const arabicSelectorFont = await page.getByRole('button', { name: 'عربي', exact: true })
      .evaluate((element) => getComputedStyle(element).fontFamily);
    assert.match(arabicSelectorFont, /IBM Plex Sans Arabic/u);

    const alert = page.locator('main [role="alert"]');
    const status = page.locator('main [role="status"]');
    await page.getByRole('button', { name: 'Continuer' }).click();
    await alert.waitFor();
    assert.match(await alert.innerText(), /nom de votre boutique/i);
    await page.getByLabel('Nom de la boutique *').fill('Pâtisserie El Yasmine');
    await page.getByLabel('Wilaya *').selectOption('31');
    await page.getByLabel('Téléphone', { exact: true }).fill('0550 12 34 56');
    await page.getByRole('button', { name: 'Continuer' }).click();

    await page.getByRole('heading', { name: 'Votre métier au quotidien' }).waitFor();
    await page.getByText('+ Gâteaux Traditionnels Algériens', { exact: true }).click();
    await page.getByRole('button', { name: 'Continuer' }).click();
    await page.getByRole('heading', { name: 'Votre catalogue de départ' }).waitFor();
    const counter = await page.getByTestId('catalog-live-counter').innerText();
    assert.match(counter, /77 ingrédients \+ 51 recettes/u);
    await capture(page, 'onboarding-fr-catalogue.png');
    await page.getByRole('button', { name: 'Continuer' }).click();

    await page.getByRole('heading', { name: 'Tout est prêt pour ouvrir' }).waitFor();
    await page.getByLabel(/Code PIN Patron/).fill('12ab');
    await page.getByRole('button', { name: 'Ouvrir ma boutique' }).click();
    assert.match(await alert.innerText(), /entre 4 et 8 chiffres/u);
    await page.getByLabel(/Code PIN Patron/).fill('1234');
    await page.getByRole('button', { name: 'Ouvrir ma boutique' }).click();
    await status.waitFor();
    assert.match(await status.innerText(), /Aperçu validé/u);

    await page.getByRole('button', { name: 'عربي', exact: true }).click();
    await page.waitForFunction(() => document.documentElement.lang === 'ar' && document.documentElement.dir === 'rtl');
    assert.match(await status.innerText(), /اكتملت معاينة/u);
    assert.doesNotMatch(await status.innerText(), /Aperçu validé/u);
    await page.locator('ol > li > button').first().click();
    await page.getByRole('heading', { name: 'عرّفنا على محلك' }).waitFor();
    assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).direction), 'rtl');
    await page.locator('ol > li > button').nth(2).click();
    assert.match(await page.getByText(/أسعار الجملة في الجزائر/u).innerText(), /دج/u);
    await capture(page, 'onboarding-ar-catalogue.png');

    await page.getByRole('button', { name: 'EN', exact: true }).click();
    await page.waitForFunction(() => document.documentElement.lang === 'en' && document.documentElement.dir === 'ltr');
    assert.match(await status.innerText(), /Preview complete/u);
    await page.locator('ol > li > button').first().click();
    await page.getByRole('heading', { name: 'Tell us about your shop' }).waitFor();
    await page.locator('ol > li > button').nth(2).click();
    assert.match(await page.getByText(/Estimated Algeria 2026 wholesale prices/u).innerText(), /\bDA\b/u);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator('ol > li > button').first().click();
    const overflowEn = await dimensions(page);
    assertNoOverflow(overflowEn, 'EN mobile');
    assert.ok(await page.locator('header').getByText('PâtisGest', { exact: true }).isVisible());
    await capture(page, 'onboarding-en-mobile.png');

    await page.getByRole('button', { name: 'عربي', exact: true }).click();
    await page.waitForFunction(() => document.documentElement.lang === 'ar' && document.documentElement.dir === 'rtl');
    const overflowAr = await dimensions(page);
    assertNoOverflow(overflowAr, 'AR mobile');
    assert.match(await status.innerText(), /اكتملت معاينة/u);
    await capture(page, 'onboarding-ar-mobile.png');

    assert.deepEqual(errors, [], `Erreurs navigateur : ${errors.join('\n')}`);
    console.log(JSON.stringify({ ok: true, counter, overflowEn, overflowAr, arabicSelectorFont, errors }));
  } finally {
    await page.close();
  }
});

test('Onboarding navigateur : gardes de session et cleanup du callback OAuth', { timeout: 120000 }, async () => {
  const anonymous = await browser.newContext();
  try {
    const page = await anonymous.newPage();
    await page.goto(`${BASE}/bienvenue`, { waitUntil: 'networkidle' });
    assert.equal(new URL(page.url()).pathname, '/connexion');
    await page.goto(`${BASE}/tableau-de-bord`, { waitUntil: 'networkidle' });
    assert.equal(new URL(page.url()).pathname, '/connexion');

    const callback = await anonymous.request.get(`${BASE}/auth/callback?error=access_denied`, { maxRedirects: 0 });
    assert.equal(callback.status(), 307);
    const location = callback.headers().location;
    assert.ok(location, 'Location OAuth absente');
    const destination = new URL(location, BASE);
    // Next Dev peut normaliser l’URL interne en localhost même lorsqu’il écoute
    // sur 127.0.0.1. Les deux alias locaux sont sûrs ; 0.0.0.0 et un Host tiers non.
    assert.equal(destination.protocol, 'http:');
    assert.ok(['127.0.0.1', 'localhost'].includes(destination.hostname), location);
    assert.equal(destination.port, String(PORT));
    assert.equal(destination.pathname, '/connexion');
    assert.equal(destination.searchParams.get('auth_error'), 'oauth_cancelled');
    const cookies = callback.headers()['set-cookie'] ?? '';
    assert.match(cookies, /patisgest_pilot_session=;/u);
    assert.match(cookies, /patisgest_owner_act_as=;/u);
  } finally {
    await anonymous.close();
  }

  for (const [email, expected] of [
    ['amine@patisserie.dz', '/caisse'],
    ['sara@patisserie.dz', '/production'],
    ['amina@patisserie.dz', '/tableau-de-bord'],
  ]) {
    const context = await browser.newContext();
    await context.addCookies([{ name: 'patisgest_pilot_session', value: demoValue(email), url: BASE, sameSite: 'Lax' }]);
    try {
      const page = await context.newPage();
      await page.goto(`${BASE}/bienvenue`, { waitUntil: 'networkidle' });
      assert.equal(new URL(page.url()).pathname, expected, email);
    } finally {
      await context.close();
    }
  }
});
