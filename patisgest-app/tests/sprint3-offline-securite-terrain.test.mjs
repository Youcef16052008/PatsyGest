import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import { creerChaineActive } from './support/chaine-active.mjs';
import {
  countPendingSalesForClient,
  createQueuedCartSale,
  dateAlgiersIso,
  PREFIXE_FILE_V2,
} from '../src/lib/sale-queue.ts';
import {
  dismissOfflineOp,
  enqueueOfflineOp,
  retryOfflineOp,
  syncOfflineOps,
} from '../src/lib/offline-ops-queue.ts';
import {
  construireSauvegarde,
  empreinte,
} from '../src/lib/sauvegarde.ts';
import {
  calculerSignatureHmacSauvegarde,
  resoudreSecretHmacSauvegarde,
  signerSauvegardeHmac,
  verifierSignatureHmacSauvegarde,
} from '../src/lib/sauvegarde-hmac.ts';
import {
  GRACE_CACHE_ESSAI_MS,
  resoudreStatutEssaiSurTimeout,
} from '../src/lib/trial-timeout-policy.ts';
import {
  filterAssistantSnapshotByModules,
  isAssistantActionAllowed,
  isModuleHrefEnabled,
} from '../src/lib/module-filter.ts';
import { buildRawBtPrintHref } from '../src/lib/escpos-bluetooth.ts';

/*
 * SPRINT 3 — PREUVES AUTOMATISÉES :
 *   LOT A (ML-20 + Track 3.3) :
 *     - Rejeu hors-ligne vendre_panier_complet : p_date_vente_originale [J-7..J],
 *       puFige/prixTtcFige après hausse catalogue + trace VENTE_HORS_LIGNE_ECART_PRIX,
 *       préservation remise_da / emballage_da / paiements_detail
 *     - countPendingSalesForClient multi-caissiers sur même tablette
 *     - offline-ops-queue : dead-letter sans blocage Head-of-Line + retry + dismiss
 *   LOT B (RT-08 + Licence + acces_modules) :
 *     - Signature HMAC-SHA256 sauvegardes : valide, falsifiée, absente, clonage cross-tenant
 *     - Politique timeout essai/licence : zéro fail-open pour compte verrouillé/expiré, grâce 15 min
 *     - Autorité stricte acces_modules sur PâtiAssistant et navigation
 *   LOT C (Onboarding 10 min + Rush Aïd + Régime minceur) :
 *     - importer_pack_patisserie_dz : 35 articles (19 produits dont Baguette 10 DA + 16 matières),
 *       activité 'viennoiserie', persistance clients.regime_fiscal, stock_depart -> stock_initialise
 *     - configurer_quota_vitrine + patisgest_demander_commande : quota configurable Rush Aïd
 *     - Suppression confirmée des 5 composants redondants
 *   LOT D (Xprinter RawBT + Perf FR + RTL) :
 *     - buildRawBtPrintHref génère une URI rawbt:base64,... valide
 *     - locale-provider.tsx : 0 MutationObserver en français, debounce 100 ms en AR/EN
 */

const CLIENT_A = '31313131-3131-4131-8131-313131313073';
const CLIENT_B = '31313131-3131-4131-8131-313131313074';
const CLIENT_C = '31313131-3131-4131-8131-313131313075';

const SHOP_A = '32323232-3232-4232-8232-323232323001';
const SHOP_B = '32323232-3232-4232-8232-323232323002';
const SHOP_C = '32323232-3232-4232-8232-323232323003';

const U_OWNER_A = '33333333-3333-4333-8333-333333333001';
const A_OWNER_A = '34343434-3434-4434-8434-343434343001';
const U_SELLER_A = '33333333-3333-4333-8333-333333333002';
const A_SELLER_A = '34343434-3434-4434-8434-343434343002';

const U_OWNER_B = '33333333-3333-4333-8333-333333333003';
const A_OWNER_B = '34343434-3434-4434-8434-343434343003';

const U_OWNER_C = '33333333-3333-4333-8333-333333333004';
const A_OWNER_C = '34343434-3434-4434-8434-343434343004';

const ART_ECLAIR = '36363636-3636-4636-8636-363636363001';

let etat;
let todayIso;
let yesterdayIso;
let tooOldIso;
let tomorrowIso;

function makeMemoryStorage() {
  const map = new Map();
  return {
    get length() {
      return map.size;
    },
    key(index) {
      return Array.from(map.keys())[index] ?? null;
    },
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(k, String(v));
    },
    removeItem(k) {
      map.delete(k);
    },
  };
}

async function asRole(db, authUid, fn) {
  await db.exec('begin');
  try {
    await db.exec(
      `set local role authenticated; select set_config('test.uid','${authUid}',true)`,
    );
    const res = await fn();
    await db.exec('commit');
    return res;
  } catch (err) {
    await db.exec('rollback');
    throw err;
  }
}

before(async () => {
  etat = await creerChaineActive();
  const { db } = etat;

  const d = await db.query(
    `select
       to_char((now() at time zone 'Africa/Algiers')::date, 'YYYY-MM-DD') as today,
       to_char(((now() at time zone 'Africa/Algiers')::date - 1), 'YYYY-MM-DD') as yesterday,
       to_char(((now() at time zone 'Africa/Algiers')::date - 8), 'YYYY-MM-DD') as too_old,
       to_char(((now() at time zone 'Africa/Algiers')::date + 1), 'YYYY-MM-DD') as tomorrow`,
  );
  todayIso = d.rows[0].today;
  yesterdayIso = d.rows[0].yesterday;
  tooOldIso = d.rows[0].too_old;
  tomorrowIso = d.rows[0].tomorrow;

  // Vérifier l'idempotence de la migration 73 (rejeu sans erreur)
  const sql73 = await readFile(
    new URL('../supabase/74-terrain-dz-offline-securite.sql', import.meta.url),
    'utf8',
  );
  await db.exec(sql73);

  await db.exec(`
    insert into auth.users (id, email) values
      ('${A_OWNER_A}', 'patron-s3a@test.dz'),
      ('${A_SELLER_A}', 'vendeur-s3a@test.dz'),
      ('${A_OWNER_B}', 'patron-s3b@test.dz'),
      ('${A_OWNER_C}', 'patron-s3c@test.dz');

    insert into public.clients (id, nom) values
      ('${CLIENT_A}', 'Pâtisserie Sprint 3 A'),
      ('${CLIENT_B}', 'Pâtisserie Sprint 3 B'),
      ('${CLIENT_C}', 'Viennoiserie Sprint 3 C');

    insert into public.sites (id, client_id, nom, type, subdomain, publication) values
      ('${SHOP_A}', '${CLIENT_A}', 'Comptoir A', 'boutique', 'maison-sprint3-a', 'publiee'),
      ('${SHOP_B}', '${CLIENT_B}', 'Comptoir B', 'boutique', 'maison-sprint3-b', 'publiee'),
      ('${SHOP_C}', '${CLIENT_C}', 'Comptoir C', 'boutique', 'maison-sprint3-c', 'publiee');

    insert into public.utilisateurs (id, client_id, auth_user_id, email, nom, role) values
      ('${U_OWNER_A}', '${CLIENT_A}', '${A_OWNER_A}', 'patron-s3a@test.dz', 'Patron A', 'proprietaire'),
      ('${U_SELLER_A}', '${CLIENT_A}', '${A_SELLER_A}', 'vendeur-s3a@test.dz', 'Caissier A', 'vendeur'),
      ('${U_OWNER_B}', '${CLIENT_B}', '${A_OWNER_B}', 'patron-s3b@test.dz', 'Patron B', 'proprietaire'),
      ('${U_OWNER_C}', '${CLIENT_C}', '${A_OWNER_C}', 'patron-s3c@test.dz', 'Patron C', 'proprietaire');

    insert into public.equipe_sites (utilisateur_id, site_id) values
      ('${U_OWNER_A}', '${SHOP_A}'),
      ('${U_SELLER_A}', '${SHOP_A}'),
      ('${U_OWNER_B}', '${SHOP_B}'),
      ('${U_OWNER_C}', '${SHOP_C}');

    insert into public.articles (id, client_id, code, nom, niveau, unite, seuil, pv_ht, tva) values
      ('${ART_ECLAIR}', '${CLIENT_A}', 'PF-ECL', 'Éclair chocolat', 'produit', 'pcs', 10, 200, 0);

    insert into public.recette_familles (client_id, code, nom, produit_id, visible_vitrine) values
      ('${CLIENT_A}', 'REC-ECL', 'Éclair chocolat', '${ART_ECLAIR}', true);
  `);
});

after(async () => {
  await etat?.fermer?.();
});

// ============================================================================
// 1. SCHEMA & MIGRATION 73
// ============================================================================

test('Sprint 3 DB : app_schema_version >= 73 et colonnes vitrine/stock_initialise actives', async () => {
  const { db } = etat;
  const ver = await db.query('select version from public.app_schema_version');
  assert.ok(Number(ver.rows[0].version) >= 73);

  const clientRow = await db.query(
    `select vitrine_max_commandes_heure, stock_initialise from public.clients where id = $1`,
    [CLIENT_A],
  );
  assert.equal(Number(clientRow.rows[0].vitrine_max_commandes_heure), 120);
  assert.equal(clientRow.rows[0].stock_initialise, false);
});

// ============================================================================
// 2. LOT A — MODE HORS-LIGNE POS (ML-20 + QUEUES)
// ============================================================================

test('LOT A (ML-20) : vendre_panier_complet honore date_vente_originale, puFige après hausse catalogue, remise, emballage et paiement mixte', async () => {
  const { db } = etat;

  // Le patron hausse le prix de l'éclair de 200 DA à 220 DA AVANT que le ticket hors-ligne ne synchronise
  await asRole(db, A_OWNER_A, async () => {
    await db.query(
      `update public.articles set pv_ht = 220 where id = $1`,
      [ART_ECLAIR],
    );
  });

  // Rejeu d'un ticket pris HIER hors-ligne : 10 éclairs à 200 DA figé, remise 200 DA (10%),
  // emballage 100 DA -> total attendu = 2000 - 200 + 100 = 1 900 DA,
  // payé 1 000 DA espèces + 900 DA mobile (BaridiMob).
  const ticketOffline = '44444444-4444-4444-8444-444444444001';
  const res = await asRole(db, A_OWNER_A, async () => {
    const r = await db.query(
      `select public.vendre_panier_complet(
         $1::uuid,
         $2::jsonb,
         $3::text,
         'especes'::text,
         200::numeric,
         100::numeric,
         'Boîte pâtissière'::text,
         $4::jsonb,
         null::jsonb,
         null::text,
         null::text,
         $5::date
       ) as data`,
      [
        SHOP_A,
        JSON.stringify([{ article_id: ART_ECLAIR, qte: 10, puFige: 200, prixTtcFige: 200 }]),
        ticketOffline,
        JSON.stringify([
          { mode: 'especes', amountDa: 1000 },
          { mode: 'mobile', amountDa: 900 },
        ]),
        yesterdayIso,
      ],
    );
    return r.rows[0].data;
  });

  assert.equal(Number(res.totalTTC), 1900, 'Total TTC doit utiliser le prix figé 200 DA - 200 remise + 100 emballage');

  const vente = await db.query(
    `select to_char(date_vente, 'YYYY-MM-DD') as date_vente, total_ttc, remise_da, emballage_da, paiements_detail, lignes
       from public.ventes where id = $1`,
    [res.sale_id],
  );
  assert.equal(vente.rows[0].date_vente, yesterdayIso, 'La date métier doit rester celle de la vente hors-ligne (hier)');
  assert.equal(Number(vente.rows[0].total_ttc), 1900);
  assert.equal(Number(vente.rows[0].remise_da), 200);
  assert.equal(Number(vente.rows[0].emballage_da), 100);
  assert.equal(vente.rows[0].paiements_detail.length, 2);
  assert.equal(Number(vente.rows[0].lignes[0].pu), 200);
  assert.equal(Number(vente.rows[0].lignes[0].ecartPrixFigeDa), -200, 'Écart prix figé (-200 DA sur la ligne de 10) tracé');

  // Vérifier la trace dans journal_audit
  const audit = await db.query(
    `select action, details from public.journal_audit
      where client_id = $1 and action = 'VENTE_HORS_LIGNE_ECART_PRIX'`,
    [CLIENT_A],
  );
  assert.equal(audit.rows.length, 1, 'Une entrée audit VENTE_HORS_LIGNE_ECART_PRIX doit être écrite');
  assert.equal(Number(audit.rows[0].details.ecart_total_ttc_da), -200);
});

test('LOT A (ML-20) : vendre_panier_complet refuse date_vente_originale > 7 jours ou future', async () => {
  const { db } = etat;

  await assert.rejects(
    () =>
      asRole(db, A_OWNER_A, () =>
        db.query(
          `select public.vendre_panier_complet($1::uuid, $2::jsonb, $3::text, 'especes'::text, 0::numeric, 0::numeric, null::text, null::jsonb, null::jsonb, null::text, null::text, $4::date)`,
          [
            SHOP_A,
            JSON.stringify([{ article_id: ART_ECLAIR, qte: 1 }]),
            '44444444-4444-4444-8444-444444444002',
            tooOldIso,
          ],
        ),
      ),
    /hors fenetre autorisee/i,
  );

  await assert.rejects(
    () =>
      asRole(db, A_OWNER_A, () =>
        db.query(
          `select public.vendre_panier_complet($1::uuid, $2::jsonb, $3::text, 'especes'::text, 0::numeric, 0::numeric, null::text, null::jsonb, null::jsonb, null::text, null::text, $4::date)`,
          [
            SHOP_A,
            JSON.stringify([{ article_id: ART_ECLAIR, qte: 1 }]),
            '44444444-4444-4444-8444-444444444003',
            tomorrowIso,
          ],
        ),
      ),
    /hors fenetre autorisee/i,
  );
});

test('LOT A : sale-queue conserve puFige/dateVenteOriginale et countPendingSalesForClient compte multi-caissiers isolé par client', () => {
  const storage = makeMemoryStorage();

  const saleA1 = createQueuedCartSale({
    ticket: '55555555-5555-4555-8555-555555555001',
    siteId: SHOP_A,
    siteLabel: 'Comptoir A',
    lignes: [{ articleId: ART_ECLAIR, articleLabel: 'Éclair', qte: 3, puFige: 200, prixTtcFige: 200 }],
    modePaiement: 'especes',
    discountDa: 50,
    packagingDa: 100,
    dateVenteOriginale: '2026-12-10',
  });
  assert.equal(saleA1.lignes[0].puFige, 200);
  assert.equal(saleA1.lignes[0].prixTtcFige, 200);
  assert.equal(saleA1.dateVenteOriginale, '2026-12-10');
  assert.match(dateAlgiersIso(), /^\d{4}-\d{2}-\d{2}$/);

  const saleA2 = createQueuedCartSale({
    ticket: '55555555-5555-4555-8555-555555555002',
    siteId: SHOP_A,
    siteLabel: 'Comptoir A',
    lignes: [{ articleId: ART_ECLAIR, articleLabel: 'Éclair', qte: 1, puFige: 200 }],
  });
  const saleB1 = createQueuedCartSale({
    ticket: '55555555-5555-4555-8555-555555555003',
    siteId: SHOP_B,
    siteLabel: 'Comptoir B',
    lignes: [{ articleId: ART_ECLAIR, articleLabel: 'Éclair', qte: 2 }],
  });

  // Caissier 1 et Caissier 2 du CLIENT_A + Caissier du CLIENT_B sur même appareil
  storage.setItem(`${PREFIXE_FILE_V2}${JSON.stringify([CLIENT_A, A_OWNER_A])}`, JSON.stringify([saleA1]));
  storage.setItem(`${PREFIXE_FILE_V2}${JSON.stringify([CLIENT_A, A_SELLER_A])}`, JSON.stringify([saleA2]));
  storage.setItem(`${PREFIXE_FILE_V2}${JSON.stringify([CLIENT_B, A_OWNER_B])}`, JSON.stringify([saleB1]));

  const countsForOwner = countPendingSalesForClient(storage, CLIENT_A, A_OWNER_A);
  assert.deepEqual(countsForOwner, { total: 2, own: 1, otherCashiers: 1, unreadableQueues: 0 });

  const countsForOther = countPendingSalesForClient(storage, CLIENT_B, A_OWNER_B);
  assert.deepEqual(countsForOther, { total: 1, own: 1, otherCashiers: 0, unreadableQueues: 0 });
});

test('LOT A : offline-ops-queue isole les refus métier en dead-letter (zéro Head-of-Line) + retry/dismiss', async () => {
  const storage = makeMemoryStorage();
  const identity = { clientId: CLIENT_A, authUserId: A_OWNER_A };

  const opBad = await enqueueOfflineOp(
    { kind: 'pointage', label: 'Pointage invalide', payload: { x: 1 }, scopeKey: CLIENT_A, authUserId: A_OWNER_A },
    storage,
  );
  const opGood = await enqueueOfflineOp(
    { kind: 'crm', label: 'Client fidèle', payload: { nom: 'Karim' }, scopeKey: CLIENT_A, authUserId: A_OWNER_A },
    storage,
  );

  // opBad échoue de manière définitive (refus métier) -> NE doit PAS bloquer opGood !
  const firstRun = await syncOfflineOps(
    identity,
    async (op) => {
      if (op.id === opBad.id) return { ok: false, erreur: 'Doublon métier refusé' };
      return { ok: true, operationId: op.id };
    },
    storage,
  );
  assert.deepEqual(firstRun, { synced: 1, failed: 1, pausedAuth: 0, remaining: 1 });

  // Un second sync ignore opBad tant qu'il est en status 'failed'
  let called = 0;
  const secondRun = await syncOfflineOps(
    identity,
    async () => {
      called++;
      return { ok: true };
    },
    storage,
  );
  assert.equal(called, 0);
  assert.deepEqual(secondRun, { synced: 0, failed: 0, pausedAuth: 0, remaining: 1 });

  // retryOfflineOp remet opBad en 'pending'
  assert.equal(await retryOfflineOp(identity, opBad.id, storage), true);
  // dismissOfflineOp permet de l'ignorer proprement
  assert.equal(await dismissOfflineOp(identity, opBad.id, storage), true);

  // Vérifier qu'une erreur réseau transitoire arrête bien la boucle sans jeter en dead-letter
  const opNet1 = await enqueueOfflineOp(
    { kind: 'dette', label: 'Dette 1', payload: { m: 500 }, scopeKey: CLIENT_A, authUserId: A_OWNER_A },
    storage,
  );
  await enqueueOfflineOp(
    { kind: 'dette', label: 'Dette 2', payload: { m: 700 }, scopeKey: CLIENT_A, authUserId: A_OWNER_A },
    storage,
  );
  let netCalls = 0;
  const netRun = await syncOfflineOps(
    identity,
    async () => {
      netCalls++;
      return { ok: false, transient: true, erreur: 'Réseau indisponible' };
    },
    storage,
  );
  assert.equal(netCalls, 1, 'Une erreur transitoire doit interrompre la boucle');
  assert.deepEqual(netRun, { synced: 0, failed: 0, pausedAuth: 0, remaining: 2 });
  assert.ok(opGood.id && opNet1.id);
});

// ============================================================================
// 3. LOT B — ANTI-CLONAGE HMAC (RT-08), TIMEOUT ESSAI & ACCES_MODULES
// ============================================================================

test('LOT B.1 (RT-08) : sauvegarde HMAC-SHA256 accepte valide et bloque falsification, absence et clonage cross-tenant', () => {
  const secret = 'super-secret-hmac-patisgest-prod-2026';
  assert.equal(resoudreSecretHmacSauvegarde('trop-court'), null);
  assert.equal(resoudreSecretHmacSauvegarde(secret), secret);

  const tables = [
    { table: 'clients', lignes: [{ id: CLIENT_A, nom: 'Maison A' }] },
    { table: 'articles', lignes: [{ id: ART_ECLAIR, client_id: CLIENT_A, nom: 'Éclair' }] },
  ];
  const rawDump = construireSauvegarde(CLIENT_A, 'Maison A', tables);
  const signedDump = signerSauvegardeHmac(rawDump, secret, 73);

  // 1. Valide
  assert.equal(verifierSignatureHmacSauvegarde(signedDump, CLIENT_A, secret).ok, true);

  // 2. Signature absente -> refus
  const unsignedCheck = verifierSignatureHmacSauvegarde(rawDump, CLIENT_A, secret);
  assert.equal(unsignedCheck.ok, false);

  // 3. Altération d'un octet dans tables -> refus
  const tampered = structuredClone(signedDump);
  tampered.tables[1].lignes[0].nom = 'Éclair falsifié';
  const tamperedCheck = verifierSignatureHmacSauvegarde(tampered, CLIENT_A, secret);
  assert.equal(tamperedCheck.ok, false);

  // 4. Scénario RT-08 exact : clonage vers un nouveau tenant essai 90j (CLIENT_B) même en recalculant FNV-1a
  const cloned = structuredClone(signedDump);
  cloned.client_id = CLIENT_B;
  cloned.tables[0].lignes[0].id = CLIENT_B;
  cloned.tables[1].lignes[0].client_id = CLIENT_B;
  cloned.empreinte = empreinte(JSON.stringify(cloned.tables));
  const cloneCheck = verifierSignatureHmacSauvegarde(cloned, CLIENT_B, secret);
  assert.equal(cloneCheck.ok, false, 'Le clonage vers un nouvel essai 90j doit être bloqué par le HMAC');

  // 5. Mauvais secret ou secret manquant -> fail-closed
  assert.equal(verifierSignatureHmacSauvegarde(signedDump, CLIENT_A, null).ok, false);
  assert.equal(
    verifierSignatureHmacSauvegarde(signedDump, CLIENT_A, 'autre-secret-completement-different-2026').ok,
    false,
  );
  assert.match(calculerSignatureHmacSauvegarde(rawDump, secret, 73), /^hmac-sha256:[0-9a-f]{64}$/);
});

test('LOT B.2 : resoudreStatutEssaiSurTimeout empêche tout fail-open sur compte verrouillé ou expiré', () => {
  const baseMs = Date.parse('2026-12-13T10:00:00Z');
  const makeStatus = (overrides = {}) => ({
    clientId: CLIENT_A,
    clientNom: 'Maison A',
    statutAbonnement: 'essai',
    essaiDureeJours: 90,
    essaiDebutAt: '2026-09-15T00:00:00Z',
    essaiFinAt: '2026-12-20T00:00:00Z',
    payeAt: null,
    licenseVersion: 1,
    serverNow: '2026-12-13T10:00:00Z',
    verrouille: false,
    joursRestants: 7,
    utilisateurTelephone: null,
    signedBundle: { token: 't', publicJwk: {}, payload: {} },
    ...overrides,
  });

  // 1. Compte verrouillé -> reste VERROUILLÉ même sur timeout RPC (même après > 15 min)
  const lockedEntry = { status: makeStatus({ verrouille: true, joursRestants: 0 }), verifiedAtMs: baseMs };
  const resLocked = resoudreStatutEssaiSurTimeout(null, lockedEntry, baseMs + GRACE_CACHE_ESSAI_MS * 10);
  assert.equal(resLocked?.verrouille, true);

  // 2. Compte essai expiré depuis la dernière vérif -> bascule VERROUILLÉ sur timeout RPC
  const expiringEntry = {
    status: makeStatus({ essaiFinAt: '2026-12-13T10:05:00Z', verrouille: false }),
    verifiedAtMs: baseMs,
  };
  const resExpired = resoudreStatutEssaiSurTimeout(null, expiringEntry, Date.parse('2026-12-13T10:06:00Z'));
  assert.equal(resExpired?.verrouille, true);

  // 3. Compte actif dans la grâce (10 min <= 15 min) -> conservé
  const activeEntry = { status: makeStatus({ statutAbonnement: 'paye', verrouille: false }), verifiedAtMs: baseMs };
  const resWithinGrace = resoudreStatutEssaiSurTimeout(null, activeEntry, baseMs + 10 * 60_000);
  assert.equal(resWithinGrace?.verrouille, false);
  assert.equal(resWithinGrace?.statutAbonnement, 'paye');

  // 4. Grâce dépassée (> 15 min) -> retourne null (cache expiré)
  const resPastGrace = resoudreStatutEssaiSurTimeout(null, activeEntry, baseMs + GRACE_CACHE_ESSAI_MS + 1);
  assert.equal(resPastGrace, null);
});

test('LOT B.3 : module-filter applique l’autorité stricte acces_modules sur PâtiAssistant et la navigation', () => {
  const disabled = new Set(['stocks', 'cake-design', 'transferts', 'cloture']);

  // Actions assistant
  assert.equal(isAssistantActionAllowed('entree_stock', disabled), false);
  assert.equal(isAssistantActionAllowed('declarer_pertes', disabled), false);
  assert.equal(isAssistantActionAllowed('encaisser_credit', disabled), true);
  assert.equal(isAssistantActionAllowed('production_plan', disabled), true);
  // Fail-closed si lecture acces_modules a échoué (null)
  assert.equal(isAssistantActionAllowed('encaisser_credit', null), false);

  // Navigation
  assert.equal(isModuleHrefEnabled('/transferts', disabled), false);
  assert.equal(isModuleHrefEnabled('/cake-design', disabled), false);
  assert.equal(isModuleHrefEnabled('/caisse', disabled), true);
  assert.equal(isModuleHrefEnabled('/tableau-de-bord', null), true);
  assert.equal(isModuleHrefEnabled('/parametres', null), true);
  assert.equal(isModuleHrefEnabled('/caisse', null), false);

  // Filtrage du snapshot PâtiAssistant
  const snapshot = {
    source: 'supabase',
    todayIso: '2026-12-13',
    establishmentName: 'Test',
    sites: [],
    articles: [
      { id: 'p1', niveau: 'produit' },
      { id: 'm1', niveau: 'matiere' },
    ],
    lots: [{ id: 'l1' }],
    sales: [{ id: 'v1' }],
    series: [{ date: '2026-12-13', total: 1000 }],
    credits: [{ id: 'cr1' }],
    cakes: [{ id: 'ck1' }],
    orders: [{ id: 'of1' }],
    dailyProduction: { total: 5 },
    recipes: [{ id: 'r1' }],
    impactVersions: [{ id: 'iv1' }],
    unitCostsByArticleId: { p1: 120 },
    closings: [{ id: 'cl1' }],
    suppliers: [{ id: 'f1' }],
    pendingPriceAlertsCount: 3,
  };
  const filtered = filterAssistantSnapshotByModules(snapshot, disabled);
  assert.deepEqual(filtered.lots, []);
  assert.deepEqual(filtered.articles, [{ id: 'p1', niveau: 'produit' }]);
  assert.deepEqual(filtered.cakes, []);
  assert.deepEqual(filtered.closings, []);
  assert.equal(filtered.sales.length, 1);
  assert.equal(filtered.orders.length, 1);
});

// ============================================================================
// 4. LOT C — ONBOARDING 35 ARTICLES DZ, QUOTA VITRINE RUSH AÏD & RÉGIME MINCEUR
// ============================================================================

test('LOT C : importer_pack_patisserie_dz insère les 35 articles DZ (dont Baguette 10 DA), persiste regime_fiscal et stock_depart', async () => {
  const { db } = etat;

  // 1. Activité mixte + régime réel + stock de départ
  const resMixte = await asRole(db, A_OWNER_B, async () => {
    const r = await db.query(
      `select public.importer_pack_patisserie_dz('mixte', 'reel', true) as data`,
    );
    return r.rows[0].data;
  });

  assert.equal(Number(resMixte.imported), 35, 'Le pack mixte doit insérer exactement 35 articles (19 produits + 16 matières)');
  assert.equal(resMixte.regime_fiscal, 'REEL');
  assert.ok(Number(resMixte.lots_initiaux) >= 35, 'Un lot de départ doit être créé par article quand p_stock_depart = true');
  assert.equal(resMixte.stock_initialise, true);

  const counts = await db.query(
    `select niveau, count(*)::int as n from public.articles where client_id = $1 group by niveau`,
    [CLIENT_B],
  );
  const byLevel = Object.fromEntries(counts.rows.map((r) => [r.niveau, r.n]));
  assert.equal(byLevel.produit, 19);
  assert.equal(byLevel.matiere, 16);

  const baguette = await db.query(
    `select nom, pv_ht, tva from public.articles where client_id = $1 and code = 'PF-BGO'`,
    [CLIENT_B],
  );
  assert.equal(baguette.rows.length, 1, 'La baguette ordinaire subventionnée 10 DA doit être présente');
  assert.equal(Number(baguette.rows[0].pv_ht), 10);
  assert.equal(Number(baguette.rows[0].tva), 0);

  const clientB = await db.query(
    `select regime_fiscal, stock_initialise from public.clients where id = $1`,
    [CLIENT_B],
  );
  assert.equal(clientB.rows[0].regime_fiscal, 'REEL');
  assert.equal(clientB.rows[0].stock_initialise, true);

  // 2. Activité 'viennoiserie' + régime IFU (exonéré) + sans stock de départ
  const resVienn = await asRole(db, A_OWNER_C, async () => {
    const r = await db.query(
      `select public.importer_pack_patisserie_dz('viennoiserie', 'exonere', false) as data`,
    );
    return r.rows[0].data;
  });
  assert.ok(Number(resVienn.imported) >= 10, 'Le pack viennoiserie doit fonctionner sans rejet');
  assert.equal(resVienn.regime_fiscal, 'IFU');
  assert.equal(Number(resVienn.lots_initiaux), 0);
  assert.equal(resVienn.stock_initialise, false);

  const clientC = await db.query(
    `select regime_fiscal, stock_initialise from public.clients where id = $1`,
    [CLIENT_C],
  );
  assert.equal(clientC.rows[0].regime_fiscal, 'IFU');
  assert.equal(clientC.rows[0].stock_initialise, false);
});

test('LOT C : quota vitrine Rush Aïd configurable (10..2000), réservé au propriétaire et appliqué dans patisgest_demander_commande', async () => {
  const { db } = etat;

  // Non-propriétaire refusé
  await assert.rejects(
    () => asRole(db, A_SELLER_A, () => db.query(`select public.configurer_quota_vitrine(200)`)),
    /proprietaire/i,
  );

  // Valeurs hors bornes refusées
  await assert.rejects(
    () => asRole(db, A_OWNER_A, () => db.query(`select public.configurer_quota_vitrine(5)`)),
    /entre 10 et 2000/i,
  );
  await assert.rejects(
    () => asRole(db, A_OWNER_A, () => db.query(`select public.configurer_quota_vitrine(5000)`)),
    /entre 10 et 2000/i,
  );

  // Propriétaire fixe le quota à 10/h pour tester rapidement la limite
  const q10 = await asRole(db, A_OWNER_A, async () => {
    const r = await db.query(`select public.configurer_quota_vitrine(10) as data`);
    return r.rows[0].data;
  });
  assert.equal(Number(q10.vitrine_max_commandes_heure), 10);

  // Récupérer la cle_nom de la recette publiée sur la vitrine
  const cat = await db.query(
    `select cle_nom from public.vitrine_catalogue where lower(subdomain) = 'maison-sprint3-a' limit 1`,
  );
  const cleRecette = cat.rows[0].cle_nom;

  // 10 commandes vitrine passent (avec des téléphones et références UUID distincts)
  for (let i = 1; i <= 10; i++) {
    const tel = `0550100${String(i).padStart(3, '0')}`;
    const refNav = `66666666-6666-4666-8666-666666666${String(i).padStart(3, '0')}`;
    const r = await db.query(
      `select public.patisgest_demander_commande('maison-sprint3-a', $1, $2, $3, $4::date, 10, 'Gâteau test', $5) as data`,
      [cleRecette, `Client ${i}`, tel, tomorrowIso, refNav],
    );
    assert.ok(r.rows[0].data.code_suivi, 'code_suivi doit être retourné');
  }

  // La 11e commande est bloquée par le quota 10/h
  await assert.rejects(
    () =>
      db.query(
        `select public.patisgest_demander_commande('maison-sprint3-a', $1, 'Client 11', '0550100011', $2::date, 10, 'Gâteau test', '66666666-6666-4666-8666-666666666011')`,
        [cleRecette, tomorrowIso],
      ),
    /Trop de demandes/i,
  );

  // Le patron monte le quota à 250/h pour le Rush Aïd -> la 11e commande passe immédiatement !
  await asRole(db, A_OWNER_A, () => db.query(`select public.configurer_quota_vitrine(250)`));
  const order11 = await db.query(
    `select public.patisgest_demander_commande('maison-sprint3-a', $1, 'Client 11', '0550100011', $2::date, 20, 'Gâteau Aïd', '66666666-6666-4666-8666-666666666011') as data`,
    [cleRecette, tomorrowIso],
  );
  assert.ok(order11.rows[0].data.id);
});

test('LOT C : les 5 composants redondants ont bien été supprimés', async () => {
  const deleted = [
    '../src/components/guided-onboarding-card.tsx',
    '../src/components/guided-tour-overlay.tsx',
    '../src/components/demo-module-guide.tsx',
    '../src/components/shop-advisor-panel.tsx',
    '../src/components/owner-motion-control.tsx',
  ];
  for (const rel of deleted) {
    await assert.rejects(
      () => access(new URL(rel, import.meta.url)),
      `Le composant redondant ${rel} ne doit plus exister`,
    );
  }
});

// ============================================================================
// 5. LOT D — RAWBT XPRINTER, PERF FR ZÉRO CPU & BILINGUE RTL
// ============================================================================

test('LOT D : buildRawBtPrintHref produit un schéma rawbt:base64 valide et locale-provider désactive MutationObserver en français', async () => {
  const escpos = new Uint8Array([0x1b, 0x40, 0x41, 0x42, 0x0a]);
  const href = buildRawBtPrintHref(escpos);
  assert.equal(href, `rawbt:base64,${Buffer.from(escpos).toString('base64')}`);

  const localeSrc = await readFile(
    new URL('../src/components/locale-provider.tsx', import.meta.url),
    'utf8',
  );
  assert.match(
    localeSrc,
    /if\s*\(\s*locale\s*===\s*"fr"\s*&&\s*!aTraduitHorsFr\.current\s*\)\s*return;/,
    'En français, locale-provider ne doit instancier aucun MutationObserver ni TreeWalker',
  );
  assert.match(localeSrc, /setTimeout\(flush,\s*100\)/, 'Debounce 100 ms actif pour AR/EN');
});
