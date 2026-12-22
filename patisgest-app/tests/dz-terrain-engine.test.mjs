import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  ALGERIAN_CLASSICS_15,
  applyWholesalerPayment,
  buildDzEveningZTicket,
  buildWhatsAppPayrollSlipMessage,
  computeB2bNetDeliveryDa,
  computeClassicShock,
  computeMonthlyAttendanceSummary,
  computeMorningPickupAlert,
  computeSeasonDailyCapacity,
  computeWorkerAdvancesForMonth,
  convertGramsToArticleQty,
  DZ_PACKAGING_PRESETS,
  isSafeCompressedImageDataUrl,
  readStarterFocusMode,
  sanitizeDrawerCashOuts,
  STARTER_FOCUS_HREFS,
  summarizeDrawerCashOutsForDay,
  sumOpenWholesalerDebtsDa,
} from '../src/lib/dz-terrain-engine.ts';
import { buildWhatsAppCakeReceiptMessage, whatsappCakeReceiptUrl } from '../src/lib/whatsapp.ts';

test('DZ Terrain : 20 classiques algériens (4 métiers) + Déclic Rentabilité + emballages', () => {
  assert.equal(ALGERIAN_CLASSICS_15.length, 20);
  // Les 5 classiques boulangerie/viennoiserie ajoutés par le dossier 4-métiers.
  assert.ok(ALGERIAN_CLASSICS_15.filter((c) => c.category === 'boulangerie').length >= 5);
  assert.ok(DZ_PACKAGING_PRESETS.some((p) => p.id === 'boite_1kg' && p.costDa > 0));

  // Éclair vendu trop bas (110 DA) avec 28 % de charges fixes -> perte ou marge négative détectée
  const eclair = ALGERIAN_CLASSICS_15.find((c) => c.id === 'dz-eclair');
  assert.ok(eclair);
  const lowPrice = computeClassicShock(eclair, 28, 110);
  assert.equal(lowPrice.packagingDa, 15);
  assert.ok(lowPrice.fullCostDa > 110, `coût complet (${lowPrice.fullCostDa}) doit dépasser 110 DA`);
  assert.equal(lowPrice.status, 'perte');
  assert.ok(lowPrice.recommendedPriceDa >= 170);

  // Baklawa au kg avec boîte 1 kg incluse
  const baklawa = ALGERIAN_CLASSICS_15.find((c) => c.id === 'dz-baklawa');
  assert.ok(baklawa);
  const resBak = computeClassicShock(baklawa, 20);
  assert.equal(resBak.packagingDa, 140);
  assert.equal(resBak.recommendedPriceDa % 50, 0);
});

test('DZ Terrain : conversion rapide des grammes en Caisse (kg et g)', () => {
  assert.equal(convertGramsToArticleQty(650, 'kg'), 0.65);
  assert.equal(convertGramsToArticleQty(250, 'kg'), 0.25);
  assert.equal(convertGramsToArticleQty(650, 'g'), 650);
  assert.equal(convertGramsToArticleQty(1000, 'kg'), 1);
});

test('DZ Terrain : sorties tiroir (marché, avance ouvrier, retrait patron) + déduction paie mensuelle', () => {
  const entries = sanitizeDrawerCashOuts([
    { id: '1', date: '2026-12-03', kind: 'achat_marche', amountDa: 5000, label: 'Œufs et fraises marché' },
    { id: '2', date: '2026-12-03', kind: 'avance_ouvrier', amountDa: 2000, label: 'Avance mercredi', workerId: 'w-aide', workerName: 'Karim' },
    { id: '3', date: '2026-12-01', kind: 'avance_ouvrier', amountDa: 3000, label: 'Avance lundi', workerId: 'w-aide', workerName: 'Karim' },
    { id: '4', date: '2026-12-03', kind: 'retrait_patron', amountDa: 4000, label: 'Retrait patron' },
    { id: 'bad', date: '2026-12-03', kind: 'achat_marche', amountDa: -100, label: 'Invalide' },
  ]);
  assert.equal(entries.length, 4, 'les montants négatifs sont rejetés');

  const day = summarizeDrawerCashOutsForDay(entries, '2026-12-03');
  assert.equal(day.totalDa, 11_000);
  assert.equal(day.achatMarcheDa, 5_000);
  assert.equal(day.avanceOuvrierDa, 2_000);
  assert.equal(day.retraitPatronDa, 4_000);

  const monthAdv = computeWorkerAdvancesForMonth(entries, '2026-12');
  assert.equal(monthAdv.totalAdvancesDa, 5_000);
  assert.equal(monthAdv.byWorkerId['w-aide'], 5_000);
  assert.equal(monthAdv.byWorkerName['karim'], 5_000);
});

test('DZ Terrain : alerte retraits du matin, plafond journalier Saisons Choc et reçus WhatsApp FR/AR', () => {
  const cakes = [
    { id: 'c1', client: 'Salima', eventDate: '2026-12-03', portions: 40, totalDa: 12000, paidDa: 5000, balanceDa: 7000, status: 'confirme' },
    { id: 'c2', client: 'Nabil', eventDate: '2026-12-03', portions: 80, totalDa: 22000, paidDa: 10000, balanceDa: 12000, status: 'produit' },
    { id: 'c3', client: 'Meriem', eventDate: '2026-12-04', portions: 30, totalDa: 9000, paidDa: 4000, balanceDa: 5000, status: 'acompte' },
    { id: 'c4', client: 'Déjà livré', eventDate: '2026-12-03', portions: 20, totalDa: 5000, paidDa: 5000, balanceDa: 0, status: 'livre' },
  ];

  const morning = computeMorningPickupAlert(cakes, '2026-12-03');
  assert.equal(morning.todayCount, 2);
  assert.equal(morning.todayBalanceDa, 19_000);
  assert.equal(morning.tomorrowCount, 1);
  assert.equal(morning.tomorrowBalanceDa, 5_000);

  const season = computeSeasonDailyCapacity(cakes, 2, 150, '2026-12-03');
  assert.equal(season.totalOrders, 3);
  assert.equal(season.fullDaysCount, 1);
  assert.equal(season.days[0].isFull, true);
  assert.equal(season.days[1].isFull, false);

  const msgFr = buildWhatsAppCakeReceiptMessage({
    lang: 'fr',
    shop: 'Pâtisserie El Bahdja',
    client: 'Salima',
    numero: 'CMD-042',
    eventDate: '2026-12-03',
    pickupTime: '15h30',
    parts: 40,
    totalDa: 12000,
    paidDa: 5000,
    resteDa: 7000,
    depositMethodLabel: 'BaridiMob',
  });
  assert.match(msgFr, /BaridiMob/);
  assert.match(msgFr, /15h30/);
  assert.match(msgFr, /CMD-042/);

  const msgAr = buildWhatsAppCakeReceiptMessage({
    lang: 'ar',
    shop: 'حلويات البهجة',
    client: 'سليمة',
    numero: 'CMD-042',
    eventDate: '2026-12-03',
    parts: 40,
    totalDa: 12000,
    paidDa: 5000,
    resteDa: 7000,
    depositMethodLabel: 'BaridiMob',
  });
  assert.match(msgAr, /التسبيق المستلم/);
  assert.match(msgAr, /الباقي عند السحب/);

  const url = whatsappCakeReceiptUrl({
    phone: '0550123456',
    lang: 'fr',
    client: 'Salima',
    numero: 'CMD-042',
    eventDate: '2026-12-03',
    parts: 40,
    totalDa: 12000,
    paidDa: 5000,
    resteDa: 7000,
  });
  assert.ok(url.startsWith('https://wa.me/213550123456?text='));

  assert.ok(STARTER_FOCUS_HREFS.has('/caisse'));
  assert.ok(STARTER_FOCUS_HREFS.has('/cake-design'));
  assert.ok(STARTER_FOCUS_HREFS.has('/simulation'));
  assert.equal(readStarterFocusMode(), true, 'Mode Essentiel doit être actif par défaut hors navigateur');
});

test('DZ Terrain : pointage express (Présent / ½ journée / Absent) + reçu paie WhatsApp FR/AR', () => {
  const entries = [
    { id: 'a1', date: '2026-12-01', workerKey: 'karim', workerName: 'Karim', status: 'present', updatedAt: '2026-12-01T08:00:00Z' },
    { id: 'a2', date: '2026-12-02', workerKey: 'karim', workerName: 'Karim', status: 'demi', updatedAt: '2026-12-02T08:00:00Z' },
    { id: 'a3', date: '2026-12-03', workerKey: 'karim', workerName: 'Karim', status: 'absent', updatedAt: '2026-12-03T08:00:00Z' },
    { id: 'a4', date: '2026-12-03', workerKey: 'nadia', workerName: 'Nadia', status: 'present', updatedAt: '2026-12-03T08:00:00Z' },
  ];
  const summary = computeMonthlyAttendanceSummary(entries, '2026-12', '2026-12-03');
  assert.equal(summary.byWorkerKey.karim.workedDays, 1.5);
  assert.equal(summary.byWorkerKey.karim.presentCount, 1);
  assert.equal(summary.byWorkerKey.karim.halfCount, 1);
  assert.equal(summary.byWorkerKey.karim.absentCount, 1);
  assert.equal(summary.todayPresentCount, 1);
  assert.equal(summary.todayAbsentCount, 1);

  const slipFr = buildWhatsAppPayrollSlipMessage({
    shopName: 'Pâtisserie El Bahdja',
    workerName: 'Karim',
    monthLabel: '2026-12',
    workedDays: 24.5,
    grossDa: 61250,
    advancesDa: 5000,
    netToPayDa: 56250,
    lang: 'fr',
  });
  assert.match(slipFr, /Karim/);
  assert.match(slipFr, /24\.5 j/);
  assert.match(slipFr, /56/);

  const slipAr = buildWhatsAppPayrollSlipMessage({
    shopName: 'حلويات البهجة',
    workerName: 'كريم',
    monthLabel: '2026-12',
    workedDays: 24.5,
    grossDa: 61250,
    advancesDa: 5000,
    netToPayDa: 56250,
    lang: 'ar',
  });
  assert.match(slipAr, /وصل الأجرة/);
  assert.match(slipAr, /الصافي المستحق/);
});

test('DZ Terrain : livraisons B2B nettes, dettes grossistes et bilan du soir WhatsApp Z-Ticket FR/AR', () => {
  const b2b = computeB2bNetDeliveryDa(14500, 1500);
  assert.equal(b2b.netDueDa, 13000);
  const b2bCap = computeB2bNetDeliveryDa(5000, 9000);
  assert.equal(b2bCap.netDueDa, 0, 'retours invendus plafonnés au montant livré');

  const debt = {
    id: 'd1',
    fournisseurNom: 'Grossiste El Eulma',
    telephone: '0551 00 11 22',
    categorie: 'emballages',
    montantTotalDa: 45000,
    montantRegleDa: 15000,
    dateEcheance: '2026-12-10',
    note: 'Boîtes 1 kg',
    statut: 'ouvert',
    reglements: [],
    createdAt: '2026-12-01T09:00:00Z',
  };
  const afterPartial = applyWholesalerPayment(debt, 20000, 'baridimob', 'Tranche 1');
  assert.equal(afterPartial.montantRegleDa, 35000);
  assert.equal(afterPartial.statut, 'ouvert');
  assert.equal(sumOpenWholesalerDebtsDa([afterPartial]), 10000);

  const afterSold = applyWholesalerPayment(afterPartial, 15000, 'especes', 'Solde');
  assert.equal(afterSold.montantRegleDa, 45000);
  assert.equal(afterSold.statut, 'solde');
  assert.equal(sumOpenWholesalerDebtsDa([afterSold]), 0);

  const zFr = buildDzEveningZTicket({
    shopName: 'Pâtisserie El Bahdja',
    todayIso: '2026-12-03',
    revenueTodayDa: 84500,
    cashSalesDa: 68500,
    cardOrBaridiSalesDa: 16000,
    drawerMarketDa: 5000,
    drawerAdvancesDa: 2000,
    drawerOwnerDa: 0,
    cashExpectedDa: 68500,
    cashCountedDa: 61500,
    cashVarianceDa: 0,
    tomorrowCakesCount: 4,
    tomorrowCakesBalanceDa: 18500,
    openB2bCreditsDa: 26000,
    openWholesalerDebtsDa: 10000,
    todayPresentCount: 5,
    todayHalfCount: 1,
    todayAbsentCount: 0,
    lang: 'fr',
  });
  assert.equal(zFr.totalDrawerOutDa, 7000);
  assert.equal(zFr.netCashAfterOutsDa, 61500);
  assert.match(zFr.text, /Bilan du soir/);
  assert.match(zFr.text, /Gâteaux demain : 4/);
  assert.match(zFr.text, /Équipe du jour : 5 présent/);

  const zAr = buildDzEveningZTicket({
    shopName: 'حلويات البهجة',
    todayIso: '2026-12-03',
    revenueTodayDa: 84500,
    cashSalesDa: 68500,
    cardOrBaridiSalesDa: 16000,
    drawerMarketDa: 5000,
    drawerAdvancesDa: 2000,
    drawerOwnerDa: 0,
    cashExpectedDa: 68500,
    cashCountedDa: 61500,
    cashVarianceDa: 0,
    tomorrowCakesCount: 4,
    tomorrowCakesBalanceDa: 18500,
    openB2bCreditsDa: 26000,
    openWholesalerDebtsDa: 10000,
    todayPresentCount: 5,
    todayHalfCount: 1,
    todayAbsentCount: 0,
    lang: 'ar',
  });
  assert.match(zAr.text, /ملخص نهاية اليوم/);
  assert.match(zAr.text, /طلبات الغد: 4/);

  assert.equal(isSafeCompressedImageDataUrl('data:image/jpeg;base64,AAAA'), true);
  assert.equal(isSafeCompressedImageDataUrl('data:image/svg+xml;base64,AAAA'), false);
  assert.equal(isSafeCompressedImageDataUrl('javascript:alert(1)'), false);
});

test('Sécurité & RBAC : séparation patron/labo/vendeur dans actions-dz-terrain.ts et 65-terrain-dz-cloud-sync.sql', async () => {
  const actionsSrc = await readFile(new URL('../src/lib/actions-dz-terrain.ts', import.meta.url), 'utf8');
  const sqlSrc = await readFile(new URL('../supabase/65-terrain-dz-cloud-sync.sql', import.meta.url), 'utf8');

  // Propriétaire uniquement sur Calcul & Prix et Dettes Grossistes
  assert.match(actionsSrc, /savePricingHubConfigCloudAction[\s\S]{0,450}ctx\.role !== "proprietaire"/);
  assert.match(actionsSrc, /upsertWholesalerDebtCloudAction[\s\S]{0,450}ctx\.role !== "proprietaire"/);
  assert.match(actionsSrc, /payWholesalerDebtCloudAction[\s\S]{0,450}ctx\.role !== "proprietaire"/);

  // Pointage réservé au propriétaire depuis RT-06 (aucun salaire stocké).
  assert.match(actionsSrc, /upsertExpressAttendanceCloudAction[\s\S]{0,450}ctx\.role !== "proprietaire"/);
  assert.doesNotMatch(actionsSrc, /upsertExpressAttendanceCloudAction[\s\S]{0,450}ctx\.role !== "proprietaire" && ctx\.role !== "labo"/);
  assert.doesNotMatch(sqlSrc, /create table if not exists public\.pointages_express[\s\S]*salaire/i);

  // RLS SQL stricte sur toutes les nouvelles tables
  assert.match(sqlSrc, /alter table public\.sorties_tiroir enable row level security/);
  assert.match(sqlSrc, /alter table public\.cake_dz_metadata enable row level security/);
  assert.match(sqlSrc, /alter table public\.pricing_hub_configs enable row level security/);
  assert.match(sqlSrc, /alter table public\.pointages_express enable row level security/);
  assert.match(sqlSrc, /alter table public\.dettes_grossistes enable row level security/);
});

test('Migration 66 : la sortie de tiroir ne se retire jamais au comptoir (UI + action + RLS)', async () => {
  const actionsSrc = await readFile(new URL('../src/lib/actions-dz-terrain.ts', import.meta.url), 'utf8');
  const sqlSrc = await readFile(new URL('../supabase/66-durcissement-zero-papier-dz.sql', import.meta.url), 'utf8');
  const barSrc = await readFile(new URL('../src/components/drawer-cashouts-bar.tsx', import.meta.url), 'utf8');
  const permSrc = await readFile(new URL('../src/lib/permissions.ts', import.meta.url), 'utf8');

  // Permission pure : propriétaire uniquement.
  assert.match(permSrc, /export function canDeleteDrawerCashOut\(role: Role\): boolean \{\s*return role === "proprietaire";/);
  // Server Action : refus explicite, plus aucun `proprietaire || vendeur`.
  assert.doesNotMatch(actionsSrc, /deleteDrawerCashOutCloudAction[\s\S]{0,600}ctx\.role !== "proprietaire" && ctx\.role !== "vendeur"/);
  assert.match(actionsSrc, /deleteDrawerCashOutCloudAction[\s\S]{0,600}canDeleteDrawerCashOut\(ctx\.role\)/);
  // UI : le bouton « Retirer » dépend du rôle, pas seulement de readOnly —
  // et la règle vient de `permissions.ts`, jamais d'une comparaison locale
  // qui pourrait diverger de la RLS.
  assert.match(
    barSrc,
    /const peutRetirer = !readOnly && \(role === undefined \|\| canDeleteDrawerCashOut\(role\)\)/,
  );
  assert.match(barSrc, /import \{ canDeleteDrawerCashOut \} from "@\/lib\/permissions"/);
  assert.doesNotMatch(barSrc, /role === "proprietaire"\)/);
  assert.match(barSrc, /\{peutRetirer && \(/);
  // RLS : suppression réservée au propriétaire, et la policy vendeur est retirée.
  assert.match(sqlSrc, /drop policy if exists sorties_tiroir_delete_shop/);
  assert.match(sqlSrc, /create policy sorties_tiroir_delete_owner_only on public\.sorties_tiroir\s*for delete\s*using \(\s*client_id = public\.patisgest_mon_client\(\)\s*and public\.patisgest_mon_role\(\) = 'proprietaire'/);
});

test('Zero Papier : aucun window.confirm / alert / prompt en interface, dialogues en application', async () => {
  const { readdirSync, readFileSync } = await import('node:fs');
  const dossier = new URL('../src/components/', import.meta.url);
  const coupables = [];
  for (const fichier of readdirSync(dossier).filter((f) => f.endsWith('.tsx'))) {
    // Les deux composants de dialogue portent eux-mêmes le mot dans leur doc.
    if (fichier === 'confirm-dialog.tsx' || fichier === 'prompt-dialog.tsx') continue;
    const source = readFileSync(new URL(fichier, dossier), 'utf8');
    // On ignore les commentaires : seule l'utilisation réelle compte.
    const sansCommentaires = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    if (/window\.(confirm|alert|prompt)\s*\(/.test(sansCommentaires)) coupables.push(fichier);
  }
  assert.deepEqual(
    coupables,
    [],
    'confirmations -> <ConfirmDialog>, saisies courtes -> <PromptDialog> (iframes/PWA kiosque)',
  );
  const dialog = readFileSync(new URL('../src/components/confirm-dialog.tsx', import.meta.url), 'utf8');
  assert.match(dialog, /role="dialog"/);
  assert.match(dialog, /aria-modal="true"/);
  assert.match(dialog, /evt\.key === "Escape"/);
  const saisie = readFileSync(new URL('../src/components/prompt-dialog.tsx', import.meta.url), 'utf8');
  assert.match(saisie, /role="dialog"/);
  assert.match(saisie, /aria-modal="true"/);
  assert.match(saisie, /evt\.key === "Escape"/);
  // Un dialogue de saisie ne doit jamais rendre une valeur non validée :
  // l'appelant passe `valider` et l'erreur reste affichée dans le dialogue.
  assert.match(saisie, /const refus = valider \? valider\(brut\)/);
});
