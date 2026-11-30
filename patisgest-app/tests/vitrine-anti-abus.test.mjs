// Revue B-008 : identifiant de source. Aucune IP ne doit sortir en clair.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sourceVisiteur } from '../src/lib/vitrine-anti-abus.ts';

const SECRET = 'un-secret-de-test-de-plus-de-trente-deux-caracteres';
const enTetes = (h) => ({ get: (n) => h[n.toLowerCase()] ?? null });

test('B-008 : même IP, même source ; IP différente, source différente', () => {
  const vercel = { vercel: true };
  const a = sourceVisiteur(enTetes({ 'x-forwarded-for': '198.51.100.7' }), SECRET, vercel);
  const b = sourceVisiteur(enTetes({ 'x-forwarded-for': '198.51.100.7' }), SECRET, vercel);
  const c = sourceVisiteur(enTetes({ 'x-forwarded-for': '198.51.100.8' }), SECRET, vercel);
  assert.equal(a, b);
  assert.notEqual(a, c);
  assert.match(a, /^[0-9a-f]{64}$/, 'format accepté par la migration 38');
});

test('B-008 : l’IP n’apparaît jamais dans l’identifiant', () => {
  const s = sourceVisiteur(enTetes({ 'x-forwarded-for': '198.51.100.7' }), SECRET);
  assert.ok(!s.includes('198.51.100.7'));
});

test('B-008 : IP de plateforme (Vercel), repli sur x-real-ip derrière un proxy déclaré, puis bac commun', () => {
  const vercel = { vercel: true };
  const chaine = sourceVisiteur(enTetes({ 'x-forwarded-for': '198.51.100.7, 10.0.0.1' }), SECRET, vercel);
  const seule = sourceVisiteur(enTetes({ 'x-forwarded-for': '198.51.100.7' }), SECRET, vercel);
  assert.equal(chaine, seule);
  assert.equal(
    sourceVisiteur(enTetes({ 'x-real-ip': '198.51.100.7' }), SECRET, { proxyDeConfiance: true }),
    seule,
  );
  assert.equal(sourceVisiteur(enTetes({}), SECRET), sourceVisiteur(enTetes({}), SECRET));
});

test('H04-02 : sans confiance déclarée, changer x-forwarded-for ne change pas la source', () => {
  const forgee = sourceVisiteur(enTetes({ 'x-forwarded-for': '198.51.100.7' }), SECRET, {});
  const autre = sourceVisiteur(enTetes({ 'x-forwarded-for': '203.0.113.9' }), SECRET, {});
  assert.equal(forgee, autre, 'le bac commun ne doit pas dépendre de l’en-tête client');
});

test('B-008 : sans secret suffisant, pas de vérification par source', () => {
  assert.equal(sourceVisiteur(enTetes({ 'x-forwarded-for': '1.2.3.4' }), undefined), null);
  assert.equal(sourceVisiteur(enTetes({ 'x-forwarded-for': '1.2.3.4' }), 'court'), null);
});
