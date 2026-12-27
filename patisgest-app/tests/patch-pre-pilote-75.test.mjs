import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { webcrypto } from 'node:crypto';
import { creerChaineActive } from './support/chaine-active.mjs';
import { guardVendorFrozenPrices } from '../src/lib/pos-cart.ts';
import { resolveTrialSessionAccess } from '../src/lib/auth.ts';
import {
  createInitialAnchor,
  evaluateTrialAnchor,
  hasVerifiableSignedPaidAnchor,
  mergeAnchorsStrictest,
  verifyAndSanitizeAnchorCrypto,
} from '../src/lib/trial-lock-client.ts';
import {
  isCashSecurityAlertType,
  normalizeOwnerAlertType,
} from '../src/lib/owner-price-guard.ts';
import { cakeConnectedTotals } from '../src/lib/cake-money.ts';
import {
  computeDailyCashTruth,
  parseSyntheseJourCaisse,
} from '../src/lib/daily-cash-truth.ts';
import {
  normalizeAnalyzedDocument,
  parseOcrTextToAnalyzedDocument,
  retargetStockItemToArticle,
} from '../src/lib/document-photo-normalizer.ts';
import {
  computeActiveCumpByArticle,
  computeConnectedRecipeUnitCosts,
} from '../src/lib/connected-recipe-costs.ts';
import {
  buildMonthlySigReport,
  createDefaultMonthlyFinanceConfig,
} from '../src/lib/monthly-finance.ts';
import {
  extraireEcrituresPaiementsCakes,
} from '../src/lib/export-comptable.ts';
import {
  buildEscPosRasterCommand,
  buildThermalKitchenLines,
  buildThermalReceiptLines,
  hasArabicOrNonAscii,
} from '../src/lib/suite-pro-dz.ts';
import {
  enqueueOfflineOp,
  isAuthExpiredFailure,
  OFFLINE_OPS_STORAGE_KEY,
  parseOfflineOps,
  resumeAuthPausedOps,
  syncOfflineOps,
} from '../src/lib/offline-outbox.ts';

/*
 * PATCH PRÉ-PILOTE CHIRURGICAL (Migration 75) — PREUVES AUTOMATISÉES COMPLÈTES
 *
 * Couvre et prouve la fermeture de CHAQUE point des Lots 1, 2 et 3 :
 *   LOT 1 :
 *     - RT-01 / ML-01 : backdoor prixTtcFige / puFige vendeur fermée (SQL + TS + alerte patron)
 *     - RT-04         : REVOKE EXECUTE restaurer_sauvegarde pour authenticated/anon/public
 *                       + protection tables fiscales scellées sur tenant actif
 *     - RT-05         : fail-closed production dans resolveTrialSessionAccess + rejet ancre
 *                       payée non signée ECDSA P-256 côté client
 *     - RT-02         : plafond sorties_tiroir vendeur à 0 DA par défaut + PIN patron SQL
 *                       + routage sortie_tiroir_vendeur en alerte caisse (jamais "Valider ce prix")
 *     - RT-03         : vente POS crédit vendeur bloquée sans client enregistré ou > plafond
 *                       sans PIN patron + alerte notifications_patron 'credit_vendeur'
 *     - RT-06         : suppression express-attendance-panel.tsx + révocation labo sur pointages_express
 *     - RT-07         : prop role obligatoire sur CashPanel + garde lireModulesDesactives
 *   LOT 2 :
 *     - ML-09 / ML-10 / ML-11 : frais_livraison_da dans cakeConnectedTotals + caution_presentoir_da
 *                       comme mouvement tiroir non-CA dans synthese_jour_caisse & daily-cash-truth
 *                       + cake.siteId + briefSummary / limit(500) labo
 *     - ML-02         : OCR g -> kg et ml -> L sans inflation ×1 000 + retargetStockItemToArticle
 *     - ML-04         : stock de départ pack DZ produits finis valorisé à 50 % PV HT
 *     - ML-05         : coût unitaire standard OF divisé par qte_prevue (59 DA vs 73.75 DA)
 *     - ML-06         : CUMP actif pondéré multi-lots + repli dernier PU à stock 0 + revalidations
 *     - ML-07         : SIG mensuel reçoit avoirsPeriodDa, drawerCashOutsExclOwnerDa, lossesDa
 *     - ML-03         : actions-credits résout siteId via resolveDefaultSiteId
 *     - ML-08         : timbre fiscal LF 2026 sur paiements gâteaux espèces + pagination cakes
 *                       dans /api/export/dgi & /api/export/comptable + mixedBoxes sur tickets en attente
 *   LOT 3 :
 *     - Impression thermique arabe : détection RTL/arabe + lignes UTF-8 intactes + trame GS v 0
 *     - File hors-ligne paused_auth : pause sans dead-letter ni perte sur session expirée + reprise
 */

const CLIENT = '75757575-7575-4575-8575-757575757501';
const CLIENT_PACK = '75757575-7575-4575-8575-757575757502';
const SHOP = '75757575-7575-4575-8575-757575750001';
const LABO = '75757575-7575-4575-8575-757575750002';
const SHOP_PACK = '75757575-7575-4575-8575-757575750003';

const U_OWNER = '75757575-7575-4575-8575-757575751001';
const A_OWNER = '75757575-7575-4575-8575-757575752001';
const U_SELLER = '75757575-7575-4575-8575-757575751002';
const A_SELLER = '75757575-7575-4575-8575-757575752002';
const U_LABO = '75757575-7575-4575-8575-757575751003';
const A_LABO = '75757575-7575-4575-8575-757575752003';
const U_OWNER_PACK = '75757575-7575-4575-8575-757575751004';
const A_OWNER_PACK = '75757575-7575-4575-8575-757575752004';

const ART_ECLAIR = '75757575-7575-4575-8575-757575753001';
const ART_FARINE = '75757575-7575-4575-8575-757575753002';
const ART_BEURRE = '75757575-7575-4575-8575-757575753003';
const ART_CROISSANT = '75757575-7575-4575-8575-757575753004';
const FAM_CROISSANT = '75757575-7575-4575-8575-757575754001';
const VER_CROISSANT = '75757575-7575-4575-8575-757575754002';

let etat;
let todayIso;
let futureDateIso;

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

function bytesToBase64Url(bytes) {
  return Buffer.from(bytes)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

async function signTrialPayloadEcdsaP256(payload) {
  const kp = await webcrypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify'],
  );
  const publicJwk = await webcrypto.subtle.exportKey('jwk', kp.publicKey);
  const body = bytesToBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
  const sigBuf = await webcrypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    kp.privateKey,
    new TextEncoder().encode(body),
  );
  const token = `${body}.${bytesToBase64Url(new Uint8Array(sigBuf))}`;
  return { token, publicJwk };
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

async function asService(db, fn) {
  await db.exec('begin');
  try {
    await db.exec('set local role service_role');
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
       to_char(((now() at time zone 'Africa/Algiers')::date + 10), 'YYYY-MM-DD') as fut`,
  );
  todayIso = d.rows[0].today;
  futureDateIso = d.rows[0].fut;

  // L'idempotence de 76 se vérifie dans SA position (après 75) — voir le test
  // LOT 0 dédié plus bas. Un rejeu de 76 APRÈS la chaîne complète rétrograderait
  // des fonctions redéfinies par 84 (configurer_securite_caisse écrit le PIN dans
  // caisse_secrets depuis la 84, et 84 porte un garde d'ordre « schema 83/84
  // requis ») : les migrations se rejouent dans l'ordre, jamais hors ordre
  // (chaîne actuelle : 86 fichiers, version 88).

  await db.exec(`
    insert into auth.users (id, email) values
      ('${A_OWNER}', 'patron-75@test.dz'),
      ('${A_SELLER}', 'vendeur-75@test.dz'),
      ('${A_LABO}', 'labo-75@test.dz'),
      ('${A_OWNER_PACK}', 'pack-75@test.dz');

    insert into public.clients (id, nom) values
      ('${CLIENT}', 'Pâtisserie Pilote 75'),
      ('${CLIENT_PACK}', 'Boulangerie Pack 75');

    insert into public.sites (id, client_id, nom, type) values
      ('${SHOP}', '${CLIENT}', 'Boutique Hydra 75', 'boutique'),
      ('${LABO}', '${CLIENT}', 'Labo Central 75', 'laboratoire'),
      ('${SHOP_PACK}', '${CLIENT_PACK}', 'Boutique Pack 75', 'boutique');

    insert into public.utilisateurs (id, client_id, auth_user_id, email, nom, role) values
      ('${U_OWNER}', '${CLIENT}', '${A_OWNER}', 'patron-75@test.dz', 'Patron 75', 'proprietaire'),
      ('${U_SELLER}', '${CLIENT}', '${A_SELLER}', 'vendeur-75@test.dz', 'Vendeuse 75', 'vendeur'),
      ('${U_LABO}', '${CLIENT}', '${A_LABO}', 'labo-75@test.dz', 'Chef Labo 75', 'labo'),
      ('${U_OWNER_PACK}', '${CLIENT_PACK}', '${A_OWNER_PACK}', 'pack-75@test.dz', 'Patron Pack 75', 'proprietaire');

    insert into public.equipe_sites (utilisateur_id, site_id) values
      ('${U_OWNER}', '${SHOP}'), ('${U_OWNER}', '${LABO}'),
      ('${U_SELLER}', '${SHOP}'),
      ('${U_LABO}', '${LABO}'), ('${U_LABO}', '${SHOP}'),
      ('${U_OWNER_PACK}', '${SHOP_PACK}');

    insert into public.articles (id, client_id, code, nom, niveau, unite, seuil, pv_ht, tva) values
      ('${ART_ECLAIR}', '${CLIENT}', 'PF-ECL75', 'Éclair Chocolat 75', 'produit', 'pcs', 10, 200, 0),
      ('${ART_FARINE}', '${CLIENT}', 'MP-FAR75', 'Farine T45', 'matiere', 'kg', 10, 0, 9),
      ('${ART_BEURRE}', '${CLIENT}', 'MP-BEU75', 'Beurre Doux', 'matiere', 'kg', 5, 0, 9),
      ('${ART_CROISSANT}', '${CLIENT}', 'PF-CRO75', 'Croissant Beurre 75', 'produit', 'pcs', 20, 120, 0);

    insert into public.lots (client_id, article_id, site_id, numero, qte_init, qte_rest, pu, date_reception, dlc) values
      ('${CLIENT}', '${ART_ECLAIR}', '${SHOP}', 'LOT-ECL-75', 50, 50, 80, '${todayIso}', '${futureDateIso}'),
      ('${CLIENT}', '${ART_FARINE}', '${LABO}', 'LOT-FAR-75', 20, 20, 90, '${todayIso}', '${futureDateIso}'),
      ('${CLIENT}', '${ART_BEURRE}', '${LABO}', 'LOT-BEU-75', 3, 3, 950, '${todayIso}', '${futureDateIso}');

    insert into public.parametres_couts (client_id, taux_horaire, charges_pct) values
      ('${CLIENT}', 500, 20);

    insert into public.recette_familles (id, client_id, code, nom, produit_id, visible_vitrine) values
      ('${FAM_CROISSANT}', '${CLIENT}', 'REC-CRO75', 'Croissant Beurre 75', '${ART_CROISSANT}', false);

    insert into public.recette_versions (
      id, client_id, famille_id, version, active, rendement_qte, rendement_unite,
      mo_min, energie, emballage, frais_generaux, ingredients
    ) values (
      '${VER_CROISSANT}', '${CLIENT}', '${FAM_CROISSANT}', 1, true, 100, 'pcs',
      120, 0, 0, 0,
      jsonb_build_array(
        jsonb_build_object('articleId', '${ART_FARINE}', 'q', 10, 'u', 'kg'),
        jsonb_build_object('articleId', '${ART_BEURRE}', 'q', 4, 'u', 'kg')
      )
    );
  `);
});

after(async () => {
  await etat?.fermer?.();
});

// =============================================================================
// LOT 1 — RT-01 / ML-01 : Backdoor prixTtcFige / puFige vendeur fermée
// =============================================================================
test('LOT 1 — RT-01 / ML-01 : prixTtcFige vendeur bloqué en TS et en SQL sans PIN patron, autorisé avec PIN + alerte notifications_patron', async () => {
  const { db, version } = etat;
  assert.equal(version, 88, 'app_schema_version doit atteindre 88');

  // 1) Garde TS : vendeur en ligne avec prixTtcFige sans PIN patron => refusé
  const blockedTs = guardVendorFrozenPrices(
    {
      siteId: SHOP,
      ticket: 'T-TS-RT01',
      modePaiement: 'especes',
      lignes: [{ articleId: ART_ECLAIR, qte: 5, prixTtcFige: 1 }],
    },
    { role: 'vendeur', hasOwnerPin: false },
  );
  assert.equal(blockedTs.ok, false);
  assert.match(blockedTs.erreur, /PIN patron/i);

  // Vendeur avec PIN patron ou patron seul => passe vers vérification SQL
  assert.equal(
    guardVendorFrozenPrices(
      {
        siteId: SHOP,
        ticket: 'T-TS-RT01-PIN',
        modePaiement: 'especes',
        lignes: [{ articleId: ART_ECLAIR, qte: 5, prixTtcFige: 150 }],
      },
      { role: 'vendeur', hasOwnerPin: true },
    ).ok,
    true,
  );

  // Configurer PIN patron = '7531'
  await asRole(db, A_OWNER, () =>
    db.query(`select public.configurer_securite_caisse('7531', 0, 0, 0, true, 0)`),
  );
  const secretRows = await db.query(`select client_id, pin_patron_hash from public.caisse_secrets where client_id=$1`, [CLIENT]);
  assert.ok(secretRows.rows[0]?.pin_patron_hash?.startsWith('$2'), 'PIN bcrypt doit être écrit dans caisse_secrets');
  const pinCheck = await asRole(db, A_SELLER, () =>
    db.query(`select auth.uid() as uid, public.patisgest_verifier_pin_patron($1::uuid, '7531') as ok`, [CLIENT]),
  );
  assert.equal(pinCheck.rows[0].ok, true, 'Le vendeur du même tenant doit pouvoir confirmer le PIN patron');

  // 2) SQL : vendeur tente d'injecter prixTtcFige = 1 DA (catalogue = 200 DA) sans PIN => 42501
  await assert.rejects(
    () =>
      asRole(db, A_SELLER, () =>
        db.query(
          `select public.vendre_panier_complet($1::uuid, $2::jsonb, 'T75-RT01-HACK', 'especes', 0, 0, null, null, null, null, null, null)`,
          [SHOP, JSON.stringify([{ articleId: ART_ECLAIR, qte: 10, prixTtcFige: 1 }])],
        ),
      ),
    /Prix fige vendeur.*PIN patron requis/i,
  );

  // 3) SQL : même avec un prix supérieur de +5 % (> 1 %) sans PIN => 42501
  await assert.rejects(
    () =>
      asRole(db, A_SELLER, () =>
        db.query(
          `select public.vendre_panier_complet($1::uuid, $2::jsonb, 'T75-RT01-HIGH', 'especes', 0, 0, null, null, null, null, null, null)`,
          [SHOP, JSON.stringify([{ articleId: ART_ECLAIR, qte: 1, prixTtcFige: 215 }])],
        ),
      ),
    /Prix fige vendeur.*PIN patron requis/i,
  );

  // 4) SQL : vendeur avec PIN patron valide '7531' => accepté + alerte 'ecart_prix_vendeur' écrite
  const okSale = await asRole(db, A_SELLER, async () => {
    const r = await db.query(
      `select public.vendre_panier_complet($1::uuid, $2::jsonb, 'T75-RT01-OK', 'especes', 0, 0, null, null, null, null, '7531', null) res`,
      [SHOP, JSON.stringify([{ articleId: ART_ECLAIR, qte: 2, prixTtcFige: 180 }])],
    );
    return r.rows[0].res;
  });
  assert.equal(Number(okSale.totalTTC), 360);

  const alertRow = await db.query(
    `select type, severite, message from public.notifications_patron where client_id = $1 and type = 'ecart_prix_vendeur' order by created_at desc limit 1`,
    [CLIENT],
  );
  assert.equal(alertRow.rows.length, 1, 'Une alerte ecart_prix_vendeur doit être tracée');
  assert.equal(alertRow.rows[0].severite, 'critical');
  assert.match(alertRow.rows[0].message, /PIN patron/i);
});

// =============================================================================
// LOT 1 — RT-04 : Révocation PostgREST restaurer_sauvegarde + protection tables fiscales
// =============================================================================
test('LOT 1 — RT-04 : restaurer_sauvegarde révoquée pour authenticated/anon/public et protection des tables fiscales scellées sur tenant actif', async () => {
  const { db } = etat;

  const privs = await db.query(`
    select
      has_function_privilege('authenticated', 'public.restaurer_sauvegarde(jsonb)', 'EXECUTE') as auth_pub,
      has_function_privilege('anon', 'public.restaurer_sauvegarde(jsonb)', 'EXECUTE') as anon_pub,
      has_function_privilege('public', 'public.restaurer_sauvegarde(jsonb)', 'EXECUTE') as pub_pub,
      has_function_privilege('service_role', 'public.restaurer_sauvegarde(jsonb)', 'EXECUTE') as svc_pub,
      has_function_privilege('authenticated', 'public.patisgest_restaurer_sauvegarde_admin(jsonb,uuid,boolean)', 'EXECUTE') as auth_adm,
      has_function_privilege('service_role', 'public.patisgest_restaurer_sauvegarde_admin(jsonb,uuid,boolean)', 'EXECUTE') as svc_adm
  `);
  assert.equal(privs.rows[0].auth_pub, false, 'authenticated ne doit PLUS pouvoir exécuter restaurer_sauvegarde');
  assert.equal(privs.rows[0].anon_pub, false);
  assert.equal(privs.rows[0].pub_pub, false);
  assert.equal(privs.rows[0].svc_pub, true);
  assert.equal(privs.rows[0].auth_adm, false);
  assert.equal(privs.rows[0].svc_adm, true);

  const dumpWithFiscal = {
    version: '1',
    client_id: CLIENT,
    tables: [
      {
        table: 'ventes',
        lignes: [
          {
            id: '75757575-7575-4575-8575-757575759999',
            client_id: CLIENT,
            site_id: SHOP,
            numero: 'V-FAKE-75',
            ticket: 'T-FAKE-75',
            date_vente: todayIso,
            source: 'caisse',
            mode_paiement: 'especes',
            total_ht: 100,
            total_ttc: 100,
            lignes: [],
            manquants: [],
          },
        ],
      },
    ],
  };

  // Appel direct authenticated rejeté (permission denied)
  await assert.rejects(
    () =>
      asRole(db, A_OWNER, () =>
        db.query(`select public.restaurer_sauvegarde($1::jsonb)`, [JSON.stringify(dumpWithFiscal)]),
      ),
    /permission denied|denied/i,
  );

  // Appel service_role sur un tenant déjà actif (qui possède une vente) avec table fiscale 'ventes' => refusé
  await assert.rejects(
    () =>
      asService(db, () =>
        db.query(
          `select public.patisgest_restaurer_sauvegarde_admin($1::jsonb, $2::uuid, false)`,
          [JSON.stringify(dumpWithFiscal), A_OWNER],
        ),
      ),
    /tables fiscales scellees/i,
  );

  // Appel service_role pour restaurer une table non fiscale (ex: fournisseurs) => accepté
  const safeDump = {
    version: '1',
    client_id: CLIENT,
    tables: [
      {
        table: 'fournisseurs',
        lignes: [
          {
            id: '75757575-7575-4575-8575-757575758888',
            client_id: CLIENT,
            nom: 'Minoterie Restaurée 75',
            telephone: '0550998877',
            score: 5,
            delai_jours: 2,
            created_at: '2026-12-01T10:00:00Z',
          },
        ],
      },
    ],
  };
  const okRestore = await asService(db, async () => {
    const r = await db.query(
      `select public.patisgest_restaurer_sauvegarde_admin($1::jsonb, $2::uuid, false) res`,
      [JSON.stringify(safeDump), A_OWNER],
    );
    return r.rows[0].res;
  });
  assert.equal(okRestore.ok, true);
  assert.equal(Number(okRestore.insere.fournisseurs), 1);
});

// =============================================================================
// LOT 1 — RT-05 : Fail-closed essai en production + rejet ancre payée non signée
// =============================================================================
test('LOT 1 — RT-05 : resolveTrialSessionAccess fail-closed en prod et verrou local rejette toute ancre payée non signée ECDSA P-256', async () => {
  // 1) Fail-closed en production si lireStatutEssaiPartage() renvoie null en mode payant
  const prodNull = resolveTrialSessionAccess(null, { isProduction: true, modeGratuit: false });
  assert.equal(prodNull.allowed, false);
  assert.equal(prodNull.raison, 'essai-verrouille');
  assert.equal(prodNull.configError, true);

  // Mode gratuit explicitement actif => autorisé
  assert.equal(
    resolveTrialSessionAccess(null, { isProduction: true, modeGratuit: true }).allowed,
    true,
  );
  // Essai verrouillé => refusé
  assert.equal(
    resolveTrialSessionAccess({ verrouille: true }, { isProduction: true, modeGratuit: false }).allowed,
    false,
  );

  // 2) Ancre locale falsifiée en localStorage (`statut: "paye"`, `lockedPermanent: false`, sans signature)
  const t0 = Date.UTC(2026, 0, 1, 10, 0, 0);
  const initial = createInitialAnchor(CLIENT, t0, 90, 'Pâtisserie Pilote 75');
  const expired = evaluateTrialAnchor(initial, t0 + 91 * 86_400_000);
  assert.equal(expired.locked, true);

  const forgedPaid = {
    ...expired.anchor,
    statut: 'paye',
    licenseVersion: 99,
    lockedPermanent: false,
    lockReason: null,
    token: null,
    publicJwk: null,
    signatureVerified: true, // drapeau forgé côté DevTools !
  };
  assert.equal(hasVerifiableSignedPaidAnchor(forgedPaid), false);

  const mergedForged = mergeAnchorsStrictest([expired.anchor, forgedPaid]);
  assert.equal(mergedForged?.lockedPermanent, true, 'Une ancre payée non signée ne doit JAMAIS débloquer le verrou');
  assert.notEqual(mergedForged?.statut, 'paye');

  const sanitizedForged = await verifyAndSanitizeAnchorCrypto(forgedPaid);
  assert.equal(sanitizedForged?.statut, 'essai');
  assert.equal(sanitizedForged?.lockedPermanent, true);
  assert.equal(sanitizedForged?.signatureVerified, false);

  // 3) Vraie ancre signée ECDSA P-256 => vérifiée et acceptée
  const signedPayload = {
    clientId: CLIENT,
    statut: 'paye',
    licenseVersion: 2,
    trialDays: 90,
    startedAtMs: t0,
    expiresAtMs: t0 + 90 * 86_400_000,
    issuedAtMs: t0 + 91 * 86_400_000,
    clientNom: 'Pâtisserie Pilote 75',
  };
  const { token, publicJwk } = await signTrialPayloadEcdsaP256(signedPayload);
  const legitimatePaid = {
    ...expired.anchor,
    statut: 'paye',
    licenseVersion: 2,
    lockedPermanent: false,
    lockReason: null,
    token,
    publicJwk,
  };
  const sanitizedLegit = await verifyAndSanitizeAnchorCrypto(legitimatePaid, publicJwk);
  assert.equal(sanitizedLegit?.statut, 'paye');
  assert.equal(sanitizedLegit?.signatureVerified, true);
  assert.equal(hasVerifiableSignedPaidAnchor(sanitizedLegit, publicJwk), true);

  const mergedLegit = mergeAnchorsStrictest([expired.anchor, sanitizedLegit]);
  assert.equal(mergedLegit?.statut, 'paye');
  assert.equal(mergedLegit?.lockedPermanent, false);
});

// =============================================================================
// LOT 1 — RT-02 & RT-03 : Sorties tiroir 0 DA + routage alerte + crédits POS vendeur
// =============================================================================
test('LOT 1 — RT-02 & RT-03 : sorties_tiroir vendeur à 0 DA par défaut (+ PIN SQL + alerte caisse) & blocage faux crédits POS vendeur', async () => {
  const { db } = etat;

  // Vérifier que les plafonds par défaut sont à 0 DA
  const cli = (
    await db.query(
      `select plafond_sortie_vendeur_da, plafond_sorties_jour_vendeur_da, plafond_credit_vendeur_da
         from public.clients where id = $1`,
      [CLIENT],
    )
  ).rows[0];
  assert.equal(Number(cli.plafond_sortie_vendeur_da), 0);
  assert.equal(Number(cli.plafond_sorties_jour_vendeur_da), 0);
  assert.equal(Number(cli.plafond_credit_vendeur_da), 0);

  // RT-02 : sortie tiroir vendeur même de 200 DA rejetée sans PIN patron
  await assert.rejects(
    () =>
      asRole(db, A_SELLER, () =>
        db.query(
          `select public.enregistrer_sortie_tiroir_securisee('s75-nop', $1::uuid, $2::date, 'achat_marche', 'Achat lait', 200, null, null, null)`,
          [SHOP, todayIso],
        ),
      ),
    /Code PIN patron requis/i,
  );

  // RT-02 : sortie tiroir vendeur avec PIN patron valide '7531' => acceptée + alerte sortie_tiroir_vendeur
  const okOut = await asRole(db, A_SELLER, async () => {
    const r = await db.query(
      `select public.enregistrer_sortie_tiroir_securisee('s75-pin', $1::uuid, $2::date, 'achat_marche', 'Achat lait urgent', 500, null, null, '7531') res`,
      [SHOP, todayIso],
    );
    return r.rows[0].res;
  });
  assert.equal(okOut.ok, true);

  // RT-02 : routage UI des alertes caisse (jamais classé comme alerte prix)
  assert.equal(normalizeOwnerAlertType('sortie_tiroir_vendeur'), 'sortie_tiroir_vendeur');
  assert.equal(normalizeOwnerAlertType('ecart_prix_vendeur'), 'ecart_prix_vendeur');
  assert.equal(normalizeOwnerAlertType('credit_vendeur'), 'credit_vendeur');
  assert.equal(isCashSecurityAlertType('sortie_tiroir_vendeur'), true);
  assert.equal(isCashSecurityAlertType('credit_vendeur'), true);
  assert.equal(isCashSecurityAlertType('nouveau_prix_employe'), false);

  // RT-03 : vente à crédit vendeur avec nom générique / téléphone manquant => refusée
  await assert.rejects(
    () =>
      asRole(db, A_SELLER, () =>
        db.query(
          `select public.vendre_panier_complet($1::uuid, $2::jsonb, 'T75-CR-BAD', 'cheque_virement', 0, 0, null, null, $3::jsonb, null, null, null)`,
          [
            SHOP,
            JSON.stringify([{ articleId: ART_ECLAIR, qte: 5 }]),
            JSON.stringify({ nomDebiteur: 'Client', telephone: '', typeCompte: 'particulier' }),
          ],
        ),
      ),
    /nom complet et telephone valide requis/i,
  );

  // RT-03 : vente à crédit vendeur pour client non enregistré sans PIN patron => refusée
  await assert.rejects(
    () =>
      asRole(db, A_SELLER, () =>
        db.query(
          `select public.vendre_panier_complet($1::uuid, $2::jsonb, 'T75-CR-UNREG', 'cheque_virement', 0, 0, null, null, $3::jsonb, null, null, null)`,
          [
            SHOP,
            JSON.stringify([{ articleId: ART_ECLAIR, qte: 5 }]),
            JSON.stringify({ nomDebiteur: 'Karim Inconnu', telephone: '0551999999', typeCompte: 'particulier' }),
          ],
        ),
      ),
    /Code PIN patron requis/i,
  );

  // RT-03 : vente à crédit vendeur avec PIN patron valide '7531' => acceptée + alerte 'credit_vendeur'
  const okCredit = await asRole(db, A_SELLER, async () => {
    const r = await db.query(
      `select public.vendre_panier_complet($1::uuid, $2::jsonb, 'T75-CR-PIN', 'cheque_virement', 0, 0, null, null, $3::jsonb, null, '7531', null) res`,
      [
        SHOP,
        JSON.stringify([{ articleId: ART_ECLAIR, qte: 5 }]),
        JSON.stringify({ nomDebiteur: 'Café Hydra Fidèle', telephone: '0551888777', typeCompte: 'cafe_entreprise' }),
      ],
    );
    return r.rows[0].res;
  });
  assert.ok(okCredit.creditId);

  const crNotif = await db.query(
    `select type, message from public.notifications_patron where client_id = $1 and type = 'credit_vendeur' order by created_at desc limit 1`,
    [CLIENT],
  );
  assert.equal(crNotif.rows.length, 1);
  assert.match(crNotif.rows[0].message, /PIN patron/i);
});

// =============================================================================
// LOT 1 — RT-06 & RT-07 : Pointage labo bloqué, express-attendance supprimé, role requis, acces_modules
// =============================================================================
test('LOT 1 — RT-06 & RT-07 : express-attendance-panel supprimé, labo bloqué sur pointages_express, CashPanel role obligatoire, acces_modules sur actions-dz-terrain & actions-suite-pro', async () => {
  const { db } = etat;

  // RT-06 : composant orphelin supprimé
  assert.equal(
    existsSync(fileURLToPath(new URL('../src/components/express-attendance-panel.tsx', import.meta.url))),
    false,
    'express-attendance-panel.tsx doit être supprimé',
  );

  // RT-06 : labo ne peut pas insérer dans pointages_express (réservé propriétaire)
  await assert.rejects(
    () =>
      asRole(db, A_LABO, () =>
        db.query(
          `insert into public.pointages_express (id, client_id, date_pointage, worker_key, worker_name, statut)
           values ('ptg-labo-75', $1, $2::date, 'emp-1', 'Chef Labo 75', 'present')`,
          [CLIENT, todayIso],
        ),
      ),
    /row-level security|violates|permission denied/i,
  );

  // Propriétaire peut insérer dans pointages_express
  await asRole(db, A_OWNER, () =>
    db.query(
      `insert into public.pointages_express (id, client_id, date_pointage, worker_key, worker_name, statut)
       values ('ptg-owner-75', $1, $2::date, 'emp-1', 'Chef Labo 75', 'present')`,
      [CLIENT, todayIso],
    ),
  );

  // RT-07 : CashPanel n'a plus de valeur par défaut role = "proprietaire" et tableau-de-bord passe role={ctx.role}
  const cashWsSrc = await readFile(new URL('../src/components/cash-workspace.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(cashWsSrc, /role\s*=\s*"proprietaire"/, 'CashPanel ne doit plus définir role = "proprietaire" par défaut');
  assert.match(cashWsSrc, /role:\s*SessionContext\["role"\]/);

  const dashSrc = await readFile(new URL('../src/app/(app)/tableau-de-bord/page.tsx', import.meta.url), 'utf8');
  assert.match(dashSrc, /<CashPanel[\s\S]*role=\{ctx\.role\}/);
  assert.match(dashSrc, /maxVendorDiscountPct=\{/);

  // RT-07 : lireModulesDesactives vérifié dans actions-dz-terrain.ts et actions-suite-pro.ts
  const dzTerrainSrc = await readFile(new URL('../src/lib/actions-dz-terrain.ts', import.meta.url), 'utf8');
  const suiteProSrc = await readFile(new URL('../src/lib/actions-suite-pro.ts', import.meta.url), 'utf8');
  assert.match(dzTerrainSrc, /lireModulesDesactives/);
  assert.match(suiteProSrc, /lireModulesDesactives/);
});

// =============================================================================
// LOT 2 — ML-09, ML-10, ML-11 : Livraison cake, caution présentoir tiroir non-CA, siteId & brief labo
// =============================================================================
test('LOT 2 — ML-09, ML-10 & ML-11 : frais_livraison_da dans cakeConnectedTotals, caution présentoir (+5000 / -5000) dans synthese_jour_caisse hors CA, siteId & labo briefSummary', async () => {
  const { db } = etat;

  // ML-09 : 10 000 HT + 0 % TVA + 1 500 livraison = 11 500 TTC ; payé 3 000 => solde 8 500 DA
  const totals = cakeConnectedTotals(10000, 0, 3000, 1500);
  assert.equal(totals.ttc, 11500);
  assert.equal(totals.balance, 8500);

  // ML-10 (SQL) : créer un gâteau avec site SHOP, encaisser caution +5 000 DA puis la restituer -5 000 DA
  const cakeId = await asRole(db, A_OWNER, async () => {
    const r = await db.query(
      `select public.creer_cake('Mme Salima', '0553112233', $1::date, 30, 10000, '[]'::jsonb, 'Fraise pistache', true) res`,
      [futureDateIso],
    );
    return r.rows[0].res.cake_id;
  });

  const beforeSyn = (
    await db.query(
      `select public.patisgest_synthese_jour_caisse($1::uuid, $2::uuid, $3::date, 5000, false) s`,
      [CLIENT, SHOP, todayIso],
    )
  ).rows[0].s;

  // Encaissement caution 5 000 DA espèces sur SHOP
  await asRole(db, A_OWNER, () =>
    db.query(
      `select public.maj_cake_frais_caution($1::uuid, 1500, 5000, 'recue', 'especes', $2::uuid)`,
      [cakeId, SHOP],
    ),
  );

  const afterRecue = (
    await db.query(
      `select public.patisgest_synthese_jour_caisse($1::uuid, $2::uuid, $3::date, 5000, false) s`,
      [CLIENT, SHOP, todayIso],
    )
  ).rows[0].s;
  assert.equal(Number(afterRecue.cautions_encaissees_especes_da), 5000);
  assert.equal(Number(afterRecue.cautions_restituees_especes_da), 0);
  assert.equal(Number(afterRecue.cautions_net_especes_da), 5000);
  assert.equal(
    Number(afterRecue.ca_net_ttc_da),
    Number(beforeSyn.ca_net_ttc_da),
    'ML-10 : la caution ne doit JAMAIS gonfler le CA Net TTC',
  );
  assert.equal(
    Number(afterRecue.attendu_tiroir_hors_timbre_da),
    Number(beforeSyn.attendu_tiroir_hors_timbre_da) + 5000,
    'ML-10 : la caution reçue en espèces augmente le tiroir attendu de +5 000 DA',
  );

  // Parité TS daily-cash-truth & parseSyntheseJourCaisse
  const parsedSql = parseSyntheseJourCaisse(afterRecue);
  assert.equal(parsedSql.cautionsNetEspecesDa, 5000);
  const tsTruth = computeDailyCashTruth({
    fondInitialDa: 5000,
    ventes: [],
    avoirs: [],
    reglementsCredits: [],
    sortiesTiroir: [],
    cautionMovements: [{ montantDa: 5000, type: 'encaissement', modePaiement: 'especes', dateDz: todayIso }],
    targetDateDz: todayIso,
  });
  assert.equal(tsTruth.caNetTtcDa, 0);
  assert.equal(tsTruth.cautionsNetEspecesDa, 5000);
  assert.equal(tsTruth.attenduTiroirHorsTimbreDa, 10000);

  // Restitution caution 5 000 DA espèces -> retour exact à 0 net et au tiroir initial
  await asRole(db, A_OWNER, () =>
    db.query(
      `select public.maj_cake_frais_caution($1::uuid, 1500, 5000, 'rendue', 'especes', $2::uuid)`,
      [cakeId, SHOP],
    ),
  );
  const afterRendue = (
    await db.query(
      `select public.patisgest_synthese_jour_caisse($1::uuid, $2::uuid, $3::date, 5000, false) s`,
      [CLIENT, SHOP, todayIso],
    )
  ).rows[0].s;
  assert.equal(Number(afterRendue.cautions_encaissees_especes_da), 5000);
  assert.equal(Number(afterRendue.cautions_restituees_especes_da), 5000);
  assert.equal(Number(afterRendue.cautions_net_especes_da), 0);
  assert.equal(
    Number(afterRendue.attendu_tiroir_hors_timbre_da),
    Number(beforeSyn.attendu_tiroir_hors_timbre_da),
  );

  // ML-11 : cake-forms.tsx utilise cake.siteId et production-workspace.tsx monte à .limit(500) + briefSummary
  const cakeFormsSrc = await readFile(new URL('../src/components/cake-forms.tsx', import.meta.url), 'utf8');
  assert.match(cakeFormsSrc, /c\.siteId\s*\?\?\s*sites\[0\]\?\.id/);
  assert.match(cakeFormsSrc, /targetCake\?\.siteId\s*\?\?\s*sites\[0\]\?\.id/);
  const prodWsSrc = await readFile(new URL('../src/components/production-workspace.tsx', import.meta.url), 'utf8');
  assert.match(prodWsSrc, /\.limit\(500\)/);
  assert.match(prodWsSrc, /briefSummary/);
});

// =============================================================================
// LOT 2 — ML-02 : OCR g -> kg / ml -> L sans inflation ×1 000
// =============================================================================
test('LOT 2 — ML-02 : OCR g -> kg et ml -> L sans multiplication ×1 000 + retargetStockItemToArticle', () => {
  const articles = [
    { id: 'art-beurre', nom: 'Beurre Doux', unite: 'kg' },
    { id: 'art-vanille', nom: 'Arôme Vanille', unite: 'L' },
  ];

  // 1) Texte OCR brut : "Beurre Doux 500 g 600 DA" -> 0.5 kg à 1 200 DA/kg (total 600 DA, PAS 500 kg !)
  const ocrDoc = parseOcrTextToAnalyzedDocument(
    'Fournisseur Atlas\nBeurre Doux 500 g 600 DA\nArôme Vanille 250 ml 500 DA',
    articles,
    todayIso,
  );
  const beurreLine = ocrDoc.items.find((i) => i.matchedArticleId === 'art-beurre');
  const vanilleLine = ocrDoc.items.find((i) => i.matchedArticleId === 'art-vanille');
  assert.ok(beurreLine, 'Ligne beurre doit être reconnue');
  assert.equal(beurreLine.unit, 'kg');
  assert.equal(beurreLine.quantity, 0.5, '500 g doit être converti en 0.5 kg (et non 500 kg)');
  assert.equal(beurreLine.unitPriceDa, 1200);
  assert.equal(beurreLine.lineTotalDa, 600);

  assert.ok(vanilleLine, 'Ligne arôme vanille doit être reconnue');
  assert.equal(vanilleLine.unit, 'L');
  assert.equal(vanilleLine.quantity, 0.25, '250 ml doit être converti en 0.25 L (et non 250 L)');
  assert.equal(vanilleLine.unitPriceDa, 2000);
  assert.equal(vanilleLine.lineTotalDa, 500);

  // 2) normalizeAnalyzedDocument quand l'IA renvoie 500 g sur un article stocké en kg
  const aiDoc = normalizeAnalyzedDocument(
    {
      documentType: 'fournisseur',
      supplierOrProvider: 'Grossiste Beurre',
      reference: 'FAC-ML02',
      date: todayIso,
      totalDa: 600,
      items: [{ designation: 'Beurre Doux', quantity: 500, unit: 'g', unitPriceDa: 1.2, lineTotalDa: 600 }],
    },
    articles,
    todayIso,
  );
  assert.equal(aiDoc.items[0].unit, 'kg');
  assert.equal(aiDoc.items[0].quantity, 0.5);
  assert.equal(aiDoc.items[0].unitPriceDa, 1200);

  // 3) retargetStockItemToArticle convertit proprement si l'opérateur lie une ligne en g à un article kg
  const retargeted = retargetStockItemToArticle(
    {
      designation: 'Beurre Doux',
      quantity: 500,
      unit: 'g',
      unitPriceDa: 1.2,
      lineTotalDa: 600,
      matchedArticleId: null,
      matchedArticleName: null,
    },
    articles[0],
  );
  assert.equal(retargeted.unit, 'kg');
  assert.equal(retargeted.quantity, 0.5);
  assert.equal(retargeted.unitPriceDa, 1200);
});

// =============================================================================
// LOT 2 — ML-04 & ML-05 : Stock départ pack DZ 50 % PV HT & coût unitaire OF sur qte_prevue
// =============================================================================
test('LOT 2 — ML-04 & ML-05 (PGlite) : stock départ pack DZ PF valorisé à 50 % PV HT & clôture OF sans double comptage +25 %', async () => {
  const { db } = etat;

  // ML-04 : importer_pack_patisserie_dz avec p_stock_depart = true
  const packRes = await asRole(db, A_OWNER_PACK, async () => {
    const r = await db.query(`select public.importer_pack_patisserie_dz('mixte', 'ifu_0', true) res`);
    return r.rows[0].res;
  });
  assert.equal(Number(packRes.imported), 35);
  assert.ok(Number(packRes.lots_initiaux) >= 35);

  const pfLot = (
    await db.query(
      `select a.pv_ht, l.pu from public.lots l join public.articles a on a.id = l.article_id
        where l.client_id = $1 and a.code = 'PF-ECL'`,
      [CLIENT_PACK],
    )
  ).rows[0];
  assert.equal(Number(pfLot.pv_ht), 200);
  assert.equal(Number(pfLot.pu), 100, 'ML-04 : stock initial PF doit être valorisé à 50 % du PV HT (100 DA et non 200 DA)');

  const mpLot = (
    await db.query(
      `select a.pv_ht, l.pu from public.lots l join public.articles a on a.id = l.article_id
        where l.client_id = $1 and a.code = 'MP-FAR'`,
      [CLIENT_PACK],
    )
  ).rows[0];
  assert.equal(Number(mpLot.pu), Number(mpLot.pv_ht), 'Matière première reste valorisée à son prix d achat');

  // ML-05 : OF de 100 croissants, coût batch = 5 900 DA, 80 réalisés + 20 perdus => coût unitaire = 59 DA/pc (et PAS 73.75 DA/pc !)
  const ofCreated = await asRole(db, A_OWNER, async () => {
    const r = await db.query(
      `select public.creer_of($1::uuid, $2::uuid, 100, $3::date, 'of-ml05-75') res`,
      [VER_CROISSANT, LABO, todayIso],
    );
    return r.rows[0].res;
  });
  const ofId = ofCreated.of_id ?? ofCreated.id;
  await asRole(db, A_OWNER, () => db.query(`select public.demarrer_of($1::uuid)`, [ofId]));

  const term = await asRole(db, A_OWNER, async () => {
    const r = await db.query(
      `select public.terminer_of_final($1::uuid, 80, 'LOT-CRO-ML05', $2::date, true) res`,
      [ofId, futureDateIso],
    );
    return r.rows[0].res;
  });
  assert.equal(Number(term.cout_total_batch), 5900);
  assert.equal(Number(term.qte_realisee_totale), 80);
  assert.equal(Number(term.perte_qte), 20);
  assert.equal(Number(term.cout_unitaire), 59, 'ML-05 : coût unitaire standard = 5 900 / 100 = 59 DA/pc');

  // 80 × 59 + 20 × 59 = 5 900 DA exacts (zéro double comptage de la perte)
  const perteMvt = (
    await db.query(
      `select qte, pu from public.mouvements where client_id = $1 and ref = $2 and type = 'perte'`,
      [CLIENT, term.numero],
    )
  ).rows[0];
  assert.equal(Number(perteMvt.qte), -20);
  assert.equal(Number(perteMvt.pu), 59);
  assert.equal(80 * Number(term.cout_unitaire) + Math.abs(Number(perteMvt.qte)) * Number(perteMvt.pu), 5900);
});

// =============================================================================
// LOT 2 — ML-06, ML-07, ML-03, ML-08 : CUMP, SIG mensuel, siteId crédit, timbre gâteaux, pagination & tickets garés
// =============================================================================
test('LOT 2 — ML-06, ML-07, ML-03 & ML-08 : CUMP pondéré + repli stock 0, SIG avec avoirs/sorties/pertes, siteId crédits, timbre LF 2026 gâteaux & pagination exports', async () => {
  // ML-06 : CUMP actif pondéré multi-lots + repli à stock 0
  const cump = computeActiveCumpByArticle(
    [
      { article_id: 'a1', qte_rest: 10, pu: 100 },
      { article_id: 'a1', qte_rest: 30, pu: 140 },
      { article_id: 'a2', qte_rest: 0, pu: 500 },
    ],
    new Map([['a2', 950], ['a3', 1200]]),
  );
  // (10*100 + 30*140) / 40 = 5200 / 40 = 130
  assert.equal(cump.get('a1'), 130);
  assert.equal(cump.get('a2'), 950, 'Stock 0 doit basculer sur le dernier prix d achat connu');
  assert.equal(cump.get('a3'), 1200);

  // computeConnectedRecipeUnitCosts avec fallbackUnitCostByArticle évite null à stock 0
  const costs = computeConnectedRecipeUnitCosts({
    today: todayIso,
    articles: [
      { id: 'mp-1', code: 'MP1', unite: 'kg' },
      { id: 'pf-1', code: 'PF1', unite: 'pcs' },
    ],
    families: [{ id: 'f-1', produit_id: 'pf-1' }],
    versions: [
      {
        id: 'v-1',
        famille_id: 'f-1',
        version: 1,
        active: true,
        rendement_qte: 10,
        cuisson_perte_pct: 0,
        mo_min: 0,
        energie: 0,
        emballage: 0,
        frais_generaux: 0,
        ingredients: [{ articleId: 'mp-1', q: 2, u: 'kg' }],
      },
    ],
    lotsByArticle: new Map(), // stock 0 !
    hourlyRate: 0,
    chargesPct: 0,
    fallbackUnitCostByArticle: new Map([['mp-1', 150]]),
  });
  assert.equal(costs['pf-1'], 30, '2 kg × 150 DA / 10 pcs = 30 DA/pc même à stock 0');

  // ML-07 : monthly-finance-panel.tsx transmet avoirsPeriodDa, drawerCashOutsExclOwnerDa et lossesDa
  const monthlyPanelSrc = await readFile(new URL('../src/components/monthly-finance-panel.tsx', import.meta.url), 'utf8');
  assert.match(monthlyPanelSrc, /avoirsPeriodDa:\s*s\.avoirsPeriodDa/);
  assert.match(monthlyPanelSrc, /drawerCashOutsExclOwnerDa:\s*s\.drawerExpensesDa/);
  assert.match(monthlyPanelSrc, /lossesDa:\s*s\.lossesDa/);

  const sigSites = [{ id: SHOP, label: 'Boutique Hydra', type: 'boutique' }];
  const sigCfg = createDefaultMonthlyFinanceConfig(sigSites);
  sigCfg.daysOpenPerMonth = 1;
  const sig = buildMonthlySigReport({
    sites: sigSites,
    allSnapshots: [{ siteId: SHOP, label: 'Boutique Hydra', revenuePeriodDa: 20000, avoirsPeriodDa: 2000, drawerCashOutsExclOwnerDa: 1500, lossesDa: 500 }],
    selectedSnapshots: [{ siteId: SHOP, label: 'Boutique Hydra', revenuePeriodDa: 20000, avoirsPeriodDa: 2000, drawerCashOutsExclOwnerDa: 1500, lossesDa: 500 }],
    periodDays: 1,
    config: sigCfg,
  });
  assert.equal(sig.consolidated.monthlyRevenueDa, 18000);
  assert.equal(sig.consolidated.avoirsDeductedDa, 2000);
  assert.equal(sig.consolidated.drawerExpensesMonthlyDa, 1500);
  assert.equal(sig.consolidated.lossesMonthlyDa, 500);

  // ML-03 : actions-credits.ts résout siteId via resolveDefaultSiteId
  const creditsSrc = await readFile(new URL('../src/lib/actions-credits.ts', import.meta.url), 'utf8');
  assert.match(creditsSrc, /resolveDefaultSiteId/);

  // ML-08 : timbre fiscal LF 2026 calculé sur paiements gâteaux espèces (0 sur carte/mobile/remboursement)
  const cakeExports = extraireEcrituresPaiementsCakes([
    {
      id: 'ck-1',
      numero: 'G-75',
      site: 'Boutique Hydra',
      tvaPct: 0,
      paiements: [
        { montant: 10000, mode: 'especes', type: 'acompte', date_dz: todayIso },
        { montant: 10000, mode: 'mobile', type: 'solde', date_dz: todayIso },
        { montant: -2000, mode: 'especes', type: 'remboursement', date_dz: todayIso },
      ],
    },
  ]);
  assert.equal(cakeExports.ventes.length, 2);
  assert.equal(cakeExports.ventes[0].timbreFiscal, 100, '10 000 DA espèces => timbre LF 2026 = 100 DA (1 %)');
  assert.equal(cakeExports.ventes[1].timbreFiscal, 0, 'Paiement mobile => 0 DA timbre');
  assert.equal(cakeExports.paiementsDgi[0].timbre_fiscal_da, 100);
  assert.equal(cakeExports.paiementsDgi[1].timbre_fiscal_da, 0);
  assert.equal(cakeExports.avoirs.length, 1);

  // ML-08 : pagination cakes dans /api/export/dgi & /api/export/comptable + mixedBoxes dans sale-composer.tsx
  const dgiSrc = await readFile(new URL('../src/app/api/export/dgi/route.ts', import.meta.url), 'utf8');
  const compSrc = await readFile(new URL('../src/app/api/export/comptable/route.ts', import.meta.url), 'utf8');
  const composerSrc = await readFile(new URL('../src/components/sale-composer.tsx', import.meta.url), 'utf8');
  assert.match(dgiSrc, /lirePages[\s\S]*from\("cakes"\)/);
  assert.match(compSrc, /lirePages[\s\S]*from\("cakes"\)/);
  assert.match(composerSrc, /mixedBoxes\?:\s*MixedBoxCartEntry\[\]/);
});

// =============================================================================
// LOT 3 — Impression thermique arabe (raster GS v 0) & File hors-ligne paused_auth
// =============================================================================
test('LOT 3 — Impression thermique arabe (détection RTL, lignes UTF-8 intactes, trame ESC/POS GS v 0) & pause/reprise offline-outbox sur session expirée', async () => {
  // 1) Impression thermique arabe
  assert.equal(hasArabicOrNonAscii('بقلاوة · قلب اللوز'), true);
  assert.equal(hasArabicOrNonAscii('Croissant Beurre'), false);

  const receiptLines = buildThermalReceiptLines({
    shopName: 'حلويات الياسمين',
    numero: 'V-75-AR',
    dateStr: todayIso,
    timeStr: '14:30',
    lines: [
      { label: 'بقلاوة باللوز', qty: 2, totalDa: 3200 },
      { label: 'قلب اللوز', qty: 4, totalDa: 480 },
    ],
    totalDa: 3680,
    modePaiement: 'Espèces',
    widthMm: 80,
  });
  const joinedReceipt = receiptLines.join('\n');
  assert.match(joinedReceipt, /حلويات الياسمين/, 'Le nom arabe du magasin doit rester intact en UTF-8');
  assert.match(joinedReceipt, /بقلاوة باللوز/, 'Le libellé arabe doit rester intact pour le rendu raster');
  assert.match(joinedReceipt, /قلب اللوز/);

  const kitchenLines = buildThermalKitchenLines({
    shopName: 'حلويات الياسمين',
    numero: 'G-75-AR',
    clientNom: 'أمينة',
    eventDate: futureDateIso,
    nbParts: 20,
    statut: 'confirme',
    notes: 'كيكة عيد ميلاد · حساسية: فول سوداني',
    widthMm: 58,
  });
  assert.match(kitchenLines.join('\n'), /كيكة عيد ميلاد/);
  assert.match(kitchenLines.join('\n'), /فول سوداني/);

  // Trame ESC/POS GS v 0 (0x1D 0x76 0x30 0x00) valide
  const raster = buildEscPosRasterCommand({
    widthPx: 384,
    heightPx: 16,
    monoBytes: new Uint8Array(48 * 16).fill(0xaa),
  });
  // ESC @ (0x1b 0x40), ESC a 1 (0x1b 0x61 0x01), GS v 0 0 (0x1d 0x76 0x30 0x00), xL=48 xH=0 yL=16 yH=0
  assert.equal(raster[0], 0x1b);
  assert.equal(raster[1], 0x40);
  assert.equal(raster[5], 0x1d);
  assert.equal(raster[6], 0x76);
  assert.equal(raster[7], 0x30);
  assert.equal(raster[8], 0x00);
  assert.equal(raster[9], 48); // 384 / 8
  assert.equal(raster[11], 16); // heightPx

  // 2) File hors-ligne paused_auth (aucune dead-letter ni perte sur session expirée)
  assert.equal(isAuthExpiredFailure({ ok: false, erreur: 'Session expirée — reconnectez le compte' }), true);
  assert.equal(isAuthExpiredFailure({ ok: false, authExpired: true }), true);
  assert.equal(isAuthExpiredFailure({ ok: false, erreur: 'Stock insuffisant' }), false);

  const storage = makeMemoryStorage();
  const identity = { clientId: CLIENT, authUserId: A_OWNER };
  await enqueueOfflineOp(
    { kind: 'pointage', label: 'Pointage matin', payload: { date: todayIso }, scopeKey: CLIENT, authUserId: A_OWNER },
    storage,
  );
  await enqueueOfflineOp(
    { kind: 'crm', label: 'Client fidèle', payload: { nom: 'Nadia' }, scopeKey: CLIENT, authUserId: A_OWNER },
    storage,
  );

  // Sync échoue pour session expirée -> toutes les opérations passent en 'paused_auth' (0 failed, 0 perdues)
  const pausedRun = await syncOfflineOps(
    identity,
    async () => ({ ok: false, erreur: 'Session expirée — reconnectez le compte' }),
    storage,
  );
  assert.equal(pausedRun.synced, 0);
  assert.equal(pausedRun.failed, 0, 'Une session expirée ne doit JAMAIS marquer les opérations en dead-letter');
  assert.equal(pausedRun.pausedAuth, 2);
  assert.equal(pausedRun.remaining, 2);

  // Persistance après rechargement (parseOfflineOps)
  const reloaded = parseOfflineOps(storage.getItem(OFFLINE_OPS_STORAGE_KEY));
  assert.equal(reloaded.total, 2);
  assert.ok(reloaded.items.every((it) => it.status === 'paused_auth'));

  // Reprise après reconnexion -> rejoue et vide proprement la file
  const resumedCount = await resumeAuthPausedOps(identity, storage);
  assert.equal(resumedCount, 2);
  const replayRun = await syncOfflineOps(
    identity,
    async (op) => ({ ok: true, operationId: op.id }),
    storage,
  );
  assert.equal(replayRun.synced, 2);
  assert.equal(replayRun.failed, 0);
  assert.equal(replayRun.remaining, 0);
});

test('LOT 0 — la migration 76 se rejoue dans sa position (idempotence, sans hors-ordre)', { timeout: 180000 }, async () => {
  // Rejeu de 76 après 75 UNIQUEMENT : après la chaîne complète, 76 rétrograderait
  // des fonctions redéfinies par 84 (drop + create de configurer_securite_caisse,
  // version « clients.pin_patron_hash » d'avant caisse_secrets). La vérification
  // historique « rejeu sans erreur » reste assurée, dans l'ordre légal.
  const base = await creerChaineActive({ through: '75-hotfix-pilote-securite-caisse.sql' });
  try {
    assert.equal(base.version, 75, 'la base d’essai s’arrête à la 75');
    const brut = await readFile(new URL('../supabase/76-patch-pre-pilote.sql', import.meta.url), 'utf8');
    const sql76 = brut.replace(/create extension[^;]*pgcrypto[^;]*;/gi, '');
    await base.db.exec(sql76); // 1er rejeu (la 76 vient d'être appliquée par la chaîne)
    await base.db.exec(sql76); // 2e rejeu : idempotence absolue
  } finally {
    await base.db.close();
  }
});
