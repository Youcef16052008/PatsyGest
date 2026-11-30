// H04-02 : un en-tête écrit par le client ne doit jamais devenir une clé de
// plafond. On ne croit `x-forwarded-for` que si l'on sait qui l'écrit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extraireIpCliente, ipValide, optionsConfianceDepuisEnv } from '../src/lib/client-ip.ts';
import { sourceVisiteur } from '../src/lib/vitrine-anti-abus.ts';

const enTetes = (h) => ({ get: (n) => h[n.toLowerCase()] ?? null });
const SECRET = 'un-secret-de-test-de-plus-de-trente-deux-caracteres';

test('ipValide : IPv4, IPv6, IPv4:port et valeurs hostiles', () => {
  assert.equal(ipValide('197.200.1.5'), '197.200.1.5');
  assert.equal(ipValide(' 10.0.0.1 '), '10.0.0.1');
  assert.equal(ipValide('::1'), '::1');
  assert.equal(ipValide('2001:DB8::1'), '2001:db8::1');
  assert.equal(ipValide('[2001:db8::1]:443'), '2001:db8::1');
  assert.equal(ipValide('197.200.1.5:51934'), '197.200.1.5');
  for (const faux of ['', 'inconnu', '999.1.1.1', '1.2.3', '1.2.3.4.5', ':::', '2001:db8::1::2', 'a'.repeat(70), 'drop table']) {
    assert.equal(ipValide(faux), null, `doit être refusé : ${faux}`);
  }
});

test('H04-02 : sans confiance déclarée, x-forwarded-for est ignoré (bac commun)', () => {
  const sans = {};
  const a = extraireIpCliente(enTetes({ 'x-forwarded-for': '198.51.100.7' }), sans);
  const b = extraireIpCliente(enTetes({ 'x-forwarded-for': '203.0.113.99, 198.51.100.7' }), sans);
  assert.equal(a, 'unknown', 'aucun en-tête cru par défaut');
  assert.equal(b, 'unknown', 'une IP forgée ne change pas la clé');
});

test('Vercel : l’entrée de gauche est celle réécrite par la plateforme', () => {
  const options = { vercel: true };
  assert.equal(extraireIpCliente(enTetes({ 'x-vercel-forwarded-for': '198.51.100.7' }), options), '198.51.100.7');
  assert.equal(extraireIpCliente(enTetes({ 'x-forwarded-for': '198.51.100.7, 10.0.0.1' }), options), '198.51.100.7');
  // Une valeur non-IP en tête ne doit pas devenir la clé.
  assert.equal(extraireIpCliente(enTetes({ 'x-forwarded-for': 'pirate, 198.51.100.7' }), options), '198.51.100.7');
});

test('Proxy déclaré : x-real-ip prioritaire, sinon dernier saut de x-forwarded-for', () => {
  const options = { proxyDeConfiance: true };
  assert.equal(extraireIpCliente(enTetes({ 'x-real-ip': '198.51.100.7', 'x-forwarded-for': '1.1.1.1' }), options), '198.51.100.7');
  assert.equal(
    extraireIpCliente(enTetes({ 'x-forwarded-for': '203.0.113.99, 198.51.100.7' }), options),
    '198.51.100.7',
    'le dernier saut est celui du proxy, pas du client',
  );
  assert.equal(extraireIpCliente(enTetes({ 'cf-connecting-ip': '198.51.100.7' }), options), '198.51.100.7');
});

test('optionsConfianceDepuisEnv : VERCEL et PATISGEST_TRUST_XFF pilotent la confiance', () => {
  assert.deepEqual(optionsConfianceDepuisEnv({}), { vercel: false, proxyDeConfiance: false });
  assert.deepEqual(optionsConfianceDepuisEnv({ VERCEL: '1' }), { vercel: true, proxyDeConfiance: false });
  assert.deepEqual(optionsConfianceDepuisEnv({ PATISGEST_TRUST_XFF: '1' }), { vercel: false, proxyDeConfiance: true });
});

test('B-008 : la source reste un HMAC stable, et une IP forgée ne crée pas de nouvelle source', () => {
  const vercel = { vercel: true };
  const a = sourceVisiteur(enTetes({ 'x-forwarded-for': '198.51.100.7' }), SECRET, vercel);
  const b = sourceVisiteur(enTetes({ 'x-forwarded-for': '198.51.100.7' }), SECRET, vercel);
  const c = sourceVisiteur(enTetes({ 'x-forwarded-for': '198.51.100.8' }), SECRET, vercel);
  assert.equal(a, b);
  assert.notEqual(a, c);
  assert.match(a, /^[0-9a-f]{64}$/);

  const forgee = sourceVisiteur(enTetes({ 'x-forwarded-for': '1.2.3.4' }), SECRET, {});
  assert.equal(forgee, sourceVisiteur(enTetes({}), SECRET, {}), 'même bac commun, donc même source');
  assert.equal(sourceVisiteur(enTetes({ 'x-forwarded-for': '1.2.3.4' }), 'court', vercel), null);
});
