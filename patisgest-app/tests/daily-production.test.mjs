import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  computeDailyProductionAnalytics,
  normalizeAlertSettings,
} from '../src/lib/daily-production.ts';
import {
  recordDailyProduction,
  seed,
  sellCart,
  updateArticleAlert,
} from '../src/lib/patisgest-store.ts';
import { demoLots } from '../src/lib/demo-workspace.ts';
import { stockArticle, stockParSite } from '../src/lib/workspace-data.ts';
import {
  signOwnerSwitchToken,
  verifyOwnerSwitchToken,
} from '../src/lib/owner-switch.ts';

test('daily-production : se renouvelle chaque jour et calcule fabriqué, vendu, restant et recette DA', () => {
  const products = [
    { id: 'p1', nom: 'Tarte citron', code: 'PF-01', unite: 'pcs', seuil: 6, prixTTC: 280 },
    { id: 'p2', nom: 'Éclair chocolat', code: 'PF-02', unite: 'pcs', seuil: 8, prixTTC: 220 },
  ];
  const entries = [
    // Journée précédente : doit être ignorée pour le bilan d’aujourd’hui
    { id: 'e0', date: '2026-11-27', articleId: 'p1', qtyProduced: 50, recordedAt: '2026-11-27T06:00:00Z' },
    // Journée en cours
    { id: 'e1', date: '2026-11-28', articleId: 'p1', qtyProduced: 20, recordedAt: '2026-11-28T06:00:00Z' },
    { id: 'e2', date: '2026-11-28', articleId: 'p2', qtyProduced: 12, recordedAt: '2026-11-28T06:30:00Z' },
  ];
  const lots = [
    { id: 'l1', articleId: 'p1', siteId: 'Boutique', numero: 'P1', qte: 12, dlc: '2026-11-30', bloque: false },
    { id: 'l2', articleId: 'p2', siteId: 'Boutique', numero: 'P2', qte: 0, dlc: '2026-11-30', bloque: false },
    // Lot au Labo ne compte pas dans le stock Boutique de la caisse
    { id: 'l3', articleId: 'p2', siteId: 'Labo', numero: 'L2', qte: 30, dlc: '2026-11-30', bloque: false },
  ];
  const sales = [
    {
      date: '2026-11-27T11:00:00Z',
      totalTTC: 2800,
      lignes: [{ articleId: 'p1', qty: 10, totalTTC: 2800 }],
    },
    {
      date: '2026-11-28T10:00:00Z',
      totalTTC: 4880,
      lignes: [
        { articleId: 'p1', qty: 8, totalTTC: 2240 },
        { articleId: 'p2', qty: 12, totalTTC: 2640 },
      ],
    },
  ];

  const todaySummary = computeDailyProductionAnalytics({
    date: '2026-11-28',
    products,
    entries,
    lots,
    sales,
    boutiqueSiteIds: ['Boutique'],
  });

  assert.equal(todaySummary.totalProduced, 32);
  assert.equal(todaySummary.totalSold, 20);
  assert.equal(todaySummary.totalRemaining, 12);
  assert.equal(todaySummary.totalRevenueDa, 4880);
  assert.equal(todaySummary.totalRemainingValueDa, 12 * 280);
  assert.equal(todaySummary.outOfStockCount, 1);

  // Nouveau lendemain sans production saisie -> fabriqué et vendu repartent à 0 !
  const nextDaySummary = computeDailyProductionAnalytics({
    date: '2026-11-29',
    products,
    entries,
    lots,
    sales,
    boutiqueSiteIds: ['Boutique'],
  });
  assert.equal(nextDaySummary.totalProduced, 0);
  assert.equal(nextDaySummary.totalSold, 0);
  assert.equal(nextDaySummary.totalRevenueDa, 0);
});

test('patisgest-store : recordDailyProduction alimente immédiatement le stock Boutique de la caisse et sellCart le déduit', () => {
  const initial = structuredClone(seed);
  const product = initial.articles.find((a) => a.niveau === 'produit');
  assert.ok(product, 'Produit fini présent dans le seed');

  const today = '2026-11-28';
  const beforeStock = stockParSite(demoLots(initial), today).Boutique?.[product.id] ?? 0;

  const afterProd = recordDailyProduction(initial, {
    articleId: product.id,
    qty: 15,
    date: today,
    recordedBy: 'Laboratoire',
    dlcDays: 2,
  });
  const afterProdStock = stockParSite(demoLots(afterProd), today).Boutique?.[product.id] ?? 0;
  assert.equal(afterProdStock, beforeStock + 15);
  assert.equal(afterProd.dailyProductions?.length, 1);
  assert.equal(afterProd.dailyProductions?.[0]?.qtyProduced, 15);

  const afterSale = sellCart(afterProd, [{ articleId: product.id, qty: 4 }]);
  const afterSaleStock = stockParSite(demoLots(afterSale), today).Boutique?.[product.id] ?? 0;
  assert.equal(afterSaleStock, beforeStock + 11);
});

test('patisgest-store & workspace-data : updateArticleAlert modifie seuil minimum et délai DLC', () => {
  const initial = structuredClone(seed);
  const farine = initial.articles.find((a) => a.niveau === 'matiere');
  assert.ok(farine);

  const updated = updateArticleAlert(initial, farine.id, 100, 14);
  const art = updated.articles.find((a) => a.id === farine.id);
  assert.equal(art?.seuil, 100);
  assert.equal(art?.alerteJours, 14);

  const st = stockArticle(
    art,
    [{ id: 'lot-1', articleId: farine.id, siteId: 'Labo', numero: 'L1', qte: 50, dlc: '2026-12-08', bloque: false }],
    '2026-11-28',
  );
  assert.ok(st.signals.some((s) => s.label === 'Stock bas'));
  assert.ok(st.signals.some((s) => s.label === 'DLC proche'));

  // Validation des bornes
  assert.throws(() => normalizeAlertSettings(-1, 7));
  assert.throws(() => normalizeAlertSettings(5, 400));
});

test('owner-switch : jeton HMAC signé valide, refuse altération, mauvais propriétaire ou expiration', () => {
  const payload = {
    ownerAuthUserId: 'owner-1',
    clientId: 'client-1',
    targetRole: 'vendeur',
    targetEmail: 'vendeur@maison-amande.dz',
    targetNom: 'Vendeur',
    targetUtilisateurId: 'u-vendeur',
    expires: Date.now() + 60_000,
  };
  const token = signOwnerSwitchToken(payload);
  const verified = verifyOwnerSwitchToken(token, 'owner-1', 'client-1');
  assert.ok(verified);
  assert.equal(verified.targetRole, 'vendeur');

  // Mauvais propriétaire ou mauvais tenant -> refusé
  assert.equal(verifyOwnerSwitchToken(token, 'owner-2', 'client-1'), null);
  assert.equal(verifyOwnerSwitchToken(token, 'owner-1', 'client-2'), null);

  // Jeton altéré -> refusé
  assert.equal(verifyOwnerSwitchToken(`${token}x`, 'owner-1', 'client-1'), null);

  // Jeton expiré -> refusé
  const expiredToken = signOwnerSwitchToken({ ...payload, expires: Date.now() - 1000 });
  assert.equal(verifyOwnerSwitchToken(expiredToken, 'owner-1', 'client-1'), null);
});
