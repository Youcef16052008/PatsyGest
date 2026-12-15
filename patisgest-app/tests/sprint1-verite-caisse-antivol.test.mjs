import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { creerChaineActive } from './support/chaine-active.mjs';
import {
  computeDailyCashTruth,
  extractSalePaymentBreakdown,
  parseSyntheseJourCaisse,
} from '../src/lib/daily-cash-truth.ts';
import { computeCashReconciliation } from '../src/lib/reconciliation.ts';
import { buildDzEveningZTicket } from '../src/lib/dz-terrain-engine.ts';
import { buildMultiBoutiqueAnalytics } from '../src/lib/multi-boutique-analytics.ts';
import {
  buildMonthlySigReport,
  createDefaultMonthlyFinanceConfig,
} from '../src/lib/monthly-finance.ts';
import {
  computeCartNetWithMixedBoxes,
  computeMixedBoxesSummary,
  createMixedBoxEntry,
} from '../src/lib/mixed-box-cart.ts';
import { calculerTimbreFiscalDz } from '../src/lib/fiscalite-dz.ts';
import {
  controleEquilibre,
  ecrituresComptables,
  entetesComptables,
} from '../src/lib/export-comptable.ts';
import {
  purgeSensitiveStorage,
  scopedStorageKey,
  stripOwnerSecretsForLocalCache,
} from '../src/lib/client-storage-isolation.ts';
import { essaiActif, modeGratuit, paiementActif } from '../src/lib/licence-mode.ts';

/*
 * SPRINT 1 — PREUVES AUTOMATISÉES : VÉRITÉ COMPTABLE UNIQUE (ML-09..16)
 *            & ANTI-VOL CAISSIER / LICENCE (RT-01..07)
 *
 * Reproduit à l'identique la journée test du Track 1.3 sur la chaîne SQL
 * PGlite 01→71 ET sur tous les moteurs TypeScript (daily-cash-truth,
 * reconciliation, dz-terrain-engine, multi-boutique-analytics, monthly-finance),
 * prouvant la convergence exacte vers :
 *   - 17 300 DA tiroir attendu (hors timbre) / 17 438 DA (avec timbre LF 2026 = 138 DA)
 *   - 16 800 DA CA Net TTC
 */

const CLIENT = '10101010-1010-4010-8010-101010101071';
const SHOP = '20202020-2020-4020-8020-202020202001';
const LABO = '20202020-2020-4020-8020-202020202002';

const U_OWNER = '30303030-3030-4030-8030-303030303001';
const A_OWNER = '40404040-4040-4040-8040-404040404001';
const U_SELLER = '30303030-3030-4030-8030-303030303002';
const A_SELLER = '40404040-4040-4040-8040-404040404002';

const ART_1000 = '50505050-5050-4050-8050-505050505001';
const ART_2400 = '50505050-5050-4050-8050-505050505002';
const ART_3000 = '50505050-5050-4050-8050-505050505003';

const LOT_1000 = '60606060-6060-4060-8060-606060606001';
const LOT_2400 = '60606060-6060-4060-8060-606060606002';
const LOT_3000 = '60606060-6060-4060-8060-606060606003';

let etat;
let todayIso;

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

function isoDateOnly(val) {
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  return String(val).slice(0, 10);
}

before(async () => {
  etat = await creerChaineActive();
  const { db } = etat;
  const d = await db.query(
    `select to_char((now() at time zone 'Africa/Algiers')::date, 'YYYY-MM-DD') as d`,
  );
  todayIso = d.rows[0].d;

  await db.exec(`
    insert into auth.users (id, email) values
      ('${A_OWNER}', 'patron-s1@test.dz'),
      ('${A_SELLER}', 'vendeur-s1@test.dz');
    insert into public.clients (id, nom) values
      ('${CLIENT}', 'Pâtisserie Sprint 1');
    insert into public.sites (id, client_id, nom, type) values
      ('${SHOP}', '${CLIENT}', 'Boutique Hydra', 'boutique'),
      ('${LABO}', '${CLIENT}', 'Labo Central', 'laboratoire');
    insert into public.utilisateurs (id, client_id, auth_user_id, email, nom, role) values
      ('${U_OWNER}', '${CLIENT}', '${A_OWNER}', 'patron-s1@test.dz', 'Patron S1', 'proprietaire'),
      ('${U_SELLER}', '${CLIENT}', '${A_SELLER}', 'vendeur-s1@test.dz', 'Vendeur S1', 'vendeur');
    insert into public.equipe_sites (utilisateur_id, site_id) values
      ('${U_OWNER}', '${SHOP}'), ('${U_OWNER}', '${LABO}'),
      ('${U_SELLER}', '${SHOP}');
    insert into public.articles (id, client_id, code, nom, niveau, unite, pv_ht, tva) values
      ('${ART_1000}', '${CLIENT}', 'GAT-1000', 'Gâteau Individuel', 'produit', 'piece', 1000, 0),
      ('${ART_2400}', '${CLIENT}', 'BOITE-2400', 'Boîte Pâtisserie 2400', 'produit', 'boite', 2400, 0),
      ('${ART_3000}', '${CLIENT}', 'PLAT-3000', 'Plateau Café 3000', 'produit', 'plateau', 3000, 0);
    insert into public.lots (id, client_id, article_id, site_id, numero, qte_init, qte_rest, pu, date_reception) values
      ('${LOT_1000}', '${CLIENT}', '${ART_1000}', '${SHOP}', 'L-S1-1', 100, 100, 350, '${todayIso}'),
      ('${LOT_2400}', '${CLIENT}', '${ART_2400}', '${SHOP}', 'L-S1-2', 50, 50, 900, '${todayIso}'),
      ('${LOT_3000}', '${CLIENT}', '${ART_3000}', '${SHOP}', 'L-S1-3', 50, 50, 1100, '${todayIso}');
  `);
});

after(async () => {
  if (etat?.db) await etat.db.close();
});

test('TRACK 1.3 (ML-09, ML-10, ML-12, ML-13, ML-14, ML-15) : convergence 17 300 DA tiroir (17 438 DA avec timbre 138 DA) & 16 800 DA CA Net TTC en SQL et sur toute la pile TS', async () => {
  const { db, version } = etat;
  assert.ok(version >= 71, 'la chaîne active doit être au moins en version 71');

  const FOND = 5000;
  let firstCashSaleId = null;

  // Patch 75 (RT-02 / RT-03) : les plafonds vendeur démarrent à 0 DA par défaut.
  // On configure ici explicitement les plafonds du scénario Track 1.3 (2 000 DA/op, 5 000 DA/jour, crédit 5 000 DA)
  // et on enregistre le client habituel 'Café Track 1.3' dans crm_clients.
  await asRole(db, A_OWNER, async () => {
    await db.query(`select public.configurer_securite_caisse(null, 0, 2000, 5000, true, 5000)`);
  });
  await db.query(
    `insert into public.crm_clients (client_id, nom, telephone) values ($1, 'Café Track 1.3', '213550123456') on conflict do nothing`,
    [CLIENT],
  );

  // 1) 10 ventes de 1 000 DA cash (10 × 1 000 = 10 000 DA ; timbre = 10 × 10 = 100 DA)
  for (let i = 1; i <= 10; i++) {
    const res = await asRole(db, A_SELLER, async () => {
      const r = await db.query(
        `select public.vendre_panier_complet($1::uuid, $2::jsonb, $3::text, 'especes', 0, 0, null, null, null, null, null) as res`,
        [SHOP, JSON.stringify([{ articleId: ART_1000, qte: 1 }]), `T13-CASH-${i}`],
      );
      return r.rows[0].res;
    });
    assert.equal(Number(res.totalTTC), 1000);
    assert.equal(Number(res.timbreFiscalDa), 10);
    if (i === 1) firstCashSaleId = res.sale_id;
  }

  // 2) Boîte 1 : 2 400 DA cash (timbre = 24 DA)
  const box1 = await asRole(db, A_SELLER, async () => {
    const r = await db.query(
      `select public.vendre_panier_complet($1::uuid, $2::jsonb, 'T13-BOITE-1', 'especes', 0, 0, null, null, null, null, null) as res`,
      [SHOP, JSON.stringify([{ articleId: ART_2400, qte: 1 }])],
    );
    return r.rows[0].res;
  });
  assert.equal(Number(box1.totalTTC), 2400);
  assert.equal(Number(box1.timbreFiscalDa), 24);

  // 3) Boîte 2 mixte : 1 400 DA cash + 1 000 DA BaridiMob (mobile) — timbre uniquement sur 1 400 DA cash = 14 DA
  const box2Split = [
    { mode: 'especes', amountDa: 1400 },
    { mode: 'mobile', amountDa: 1000 },
  ];
  const box2 = await asRole(db, A_SELLER, async () => {
    const r = await db.query(
      `select public.vendre_panier_complet($1::uuid, $2::jsonb, 'T13-BOITE-2-MIX', 'especes', 0, 0, null, $3::jsonb, null, null, null) as res`,
      [SHOP, JSON.stringify([{ articleId: ART_2400, qte: 1 }]), JSON.stringify(box2Split)],
    );
    return r.rows[0].res;
  });
  assert.equal(Number(box2.totalTTC), 2400);
  assert.equal(Number(box2.timbreFiscalDa), 14, 'timbre LF 2026 uniquement sur la part espèces (1 400 DA => 14 DA)');

  // 4) 1 vente à crédit 3 000 DA (0 DA encaissé en caisse, 0 DA timbre)
  const creditSale = await asRole(db, A_SELLER, async () => {
    const r = await db.query(
      `select public.vendre_panier_complet($1::uuid, $2::jsonb, 'T13-CREDIT-1', 'cheque_virement', 0, 0, null, null, $3::jsonb, null, null) as res`,
      [
        SHOP,
        JSON.stringify([{ articleId: ART_3000, qte: 1 }]),
        JSON.stringify({ nomDebiteur: 'Café Track 1.3', telephone: '0550123456', typeCompte: 'cafe_entreprise' }),
      ],
    );
    return r.rows[0].res;
  });
  assert.equal(Number(creditSale.totalTTC), 3000);
  assert.equal(Number(creditSale.timbreFiscalDa), 0);
  assert.ok(creditSale.creditId, 'le crédit doit être créé atomiquement');

  // ML-09 : refuser p_site_id = null sur enregistrer_reglement_credit
  await assert.rejects(
    asRole(db, A_SELLER, () =>
      db.query(
        `select public.enregistrer_reglement_credit($1::uuid, 1000, 'Sans site', 'especes', null)`,
        [creditSale.creditId],
      ),
    ),
    /Site obligatoire/i,
  );

  // 5) Règlement partiel crédit : 1 000 DA cash rattaché à SHOP (ML-09)
  const reglement = await asRole(db, A_SELLER, async () => {
    const r = await db.query(
      `select public.enregistrer_reglement_credit($1::uuid, 1000, 'Acompte espece', 'especes', $2::uuid) as res`,
      [creditSale.creditId, SHOP],
    );
    return r.rows[0].res;
  });
  assert.equal(Number(reglement.montant_regle_da), 1000);
  assert.equal(reglement.site_id, SHOP);

  // 6) 1 sortie tiroir : 1 500 DA (achat_marche, sous le plafond vendeur 2 000 DA)
  await asRole(db, A_SELLER, async () => {
    await db.query(
      `insert into public.sorties_tiroir (id, client_id, site_id, date_sortie, categorie, libelle, montant_da)
       values ('sortie-t13-1', $1, $2, $3::date, 'achat_marche', 'Achat oeufs marche', 1500)`,
      [CLIENT, SHOP, todayIso],
    );
  });

  // 7) 1 avoir : 1 000 DA sur la 1ère vente cash (RT-04 : vendeur bloqué, patron autorisé)
  await assert.rejects(
    asRole(db, A_SELLER, () =>
      db.query(
        `select public.enregistrer_avoir_article($1::uuid, 'destruction', 'Tentative vendeur', 1, $2::uuid)`,
        [firstCashSaleId, ART_1000],
      ),
    ),
    /reservee au proprietaire/i,
  );
  const avoir = await asRole(db, A_OWNER, async () => {
    const r = await db.query(
      `select public.enregistrer_avoir_article($1::uuid, 'destruction', 'Gateau abime', 1, $2::uuid) as res`,
      [firstCashSaleId, ART_1000],
    );
    return r.rows[0].res;
  });
  assert.equal(Number(avoir.total_ttc), 1000);

  // --- VÉRIFICATION 1 : Fonction SQL canonique hors timbre (Track 1.3 strict) ---
  const sqlHorsTimbre = (
    await db.query(
      `select public.patisgest_synthese_jour_caisse($1::uuid, $2::uuid, $3::date, $4::numeric, false) as res`,
      [CLIENT, SHOP, todayIso, FOND],
    )
  ).rows[0].res;

  assert.equal(Number(sqlHorsTimbre.ventes_brut_ttc_da), 17800);
  assert.equal(Number(sqlHorsTimbre.avoirs_ttc_da), 1000);
  assert.equal(Number(sqlHorsTimbre.ca_net_ttc_da), 16800, 'CA Net TTC SQL doit être 16 800 DA');
  assert.equal(Number(sqlHorsTimbre.ventes_especes_da), 13800);
  assert.equal(Number(sqlHorsTimbre.ventes_mobile_da), 1000);
  assert.equal(Number(sqlHorsTimbre.ventes_credit_da), 3000);
  assert.equal(Number(sqlHorsTimbre.reglements_credits_especes_da), 1000);
  assert.equal(Number(sqlHorsTimbre.sorties_tiroir_da), 1500);
  assert.equal(Number(sqlHorsTimbre.avoirs_especes_da), 1000);
  assert.equal(Number(sqlHorsTimbre.attendu_tiroir_hors_timbre_da), 17300, 'Tiroir attendu hors timbre doit être 17 300 DA');
  assert.equal(Number(sqlHorsTimbre.attendu_tiroir_da), 17300);

  // --- VÉRIFICATION 2 : RPC propriétaire synthese_jour_caisse (avec timbre LF 2026 = 138 DA) ---
  // RT-01 : le vendeur ne peut pas lire la synthèse journalière !
  await assert.rejects(
    asRole(db, A_SELLER, () =>
      db.query(`select public.synthese_jour_caisse($1::uuid, $2::date, $3::numeric)`, [SHOP, todayIso, FOND]),
    ),
    /reservee au proprietaire/i,
  );
  const sqlAvecTimbre = await asRole(db, A_OWNER, async () => {
    const r = await db.query(
      `select public.synthese_jour_caisse($1::uuid, $2::date, $3::numeric) as res`,
      [SHOP, todayIso, FOND],
    );
    return r.rows[0].res;
  });
  assert.equal(Number(sqlAvecTimbre.timbre_fiscal_da), 138, 'Timbre LF 2026 = 10*10 + 24 + 14 = 138 DA');
  assert.equal(Number(sqlAvecTimbre.ca_net_ttc_da), 16800, 'Le timbre fiscal ne gonfle pas le CA Net TTC');
  assert.equal(Number(sqlAvecTimbre.attendu_tiroir_hors_timbre_da), 17300);
  assert.equal(Number(sqlAvecTimbre.attendu_tiroir_da), 17438, 'Tiroir attendu avec timbre LF 2026 = 17 300 + 138 = 17 438 DA');

  // --- VÉRIFICATION 3 : valider_tiroir_jour (patron) ---
  const valPatron = await asRole(db, A_OWNER, async () => {
    const r = await db.query(
      `select public.valider_tiroir_jour($1::date, $2::uuid, $3::numeric, 17438, 0, 'Cloture Track 1.3') as res`,
      [todayIso, SHOP, FOND],
    );
    return r.rows[0].res;
  });
  assert.equal(Number(valPatron.caisse_bilan.attendu_tiroir_hors_timbre_da), 17300);
  assert.equal(Number(valPatron.caisse_bilan.attendu_tiroir_da), 17438);
  assert.equal(Number(valPatron.caisse_bilan.ca_net_ttc_da), 16800);
  assert.equal(Number(valPatron.caisse_bilan.ecart), 0);

  // --- VÉRIFICATION 4 : ML-10 trigger suite_cloture_avances (même si sortiesEspeces=1500 passé dans caisse_bilan) ---
  const clotureTrigger = await db.query(
    `insert into public.clotures (client_id, date_cloture, site_id, revision, lignes, caisse_bilan)
     values ($1, $2::date, $3, 99, '[]'::jsonb, $4::jsonb)
     returning caisse_bilan`,
    [
      CLIENT,
      todayIso,
      SHOP,
      JSON.stringify({ fondInitial: FOND, sortiesEspeces: 1500, especesComptees: 17438 }),
    ],
  );
  const bilanTrig = clotureTrigger.rows[0].caisse_bilan;
  assert.equal(Number(bilanTrig.sorties_tiroir_da), 1500);
  assert.equal(Number(bilanTrig.attendu_tiroir_hors_timbre_da), 17300, 'ML-10 : zéro double déduction des sorties_tiroir');
  assert.equal(Number(bilanTrig.attendu_tiroir_da), 17438);
  assert.equal(Number(bilanTrig.ecart), 0);

  // --- VÉRIFICATION 5 : Convergence 100 % sur TOUTE la pile TypeScript ---
  const dbVentes = (
    await db.query(
      `select id, total_ttc, mode_paiement, paiements_detail, vente_a_credit, timbre_fiscal_da, date_vente, lignes
         from public.ventes
        where client_id = $1 and site_id = $2 and date_vente = $3::date`,
      [CLIENT, SHOP, todayIso],
    )
  ).rows;

  const tsCanonical = computeDailyCashTruth({
    fondInitialDa: FOND,
    ventes: dbVentes.map((v) => ({
      id: v.id,
      totalTtc: Number(v.total_ttc),
      modePaiement: v.mode_paiement,
      paiementsDetail: v.paiements_detail,
      venteACredit: Boolean(v.vente_a_credit),
      timbreFiscalDa: Number(v.timbre_fiscal_da ?? 0),
    })),
    avoirs: [{ totalTtc: 1000, modeRetour: 'destruction', modeRemboursement: 'especes' }],
    reglementsCredits: [{ montantDa: 1000, modeReglement: 'especes' }],
    sortiesTiroir: [{ amountDa: 1500, category: 'achat_marche' }],
  });
  const parsedFromSql = parseSyntheseJourCaisse(sqlAvecTimbre);
  assert.deepEqual(tsCanonical, parsedFromSql, 'computeDailyCashTruth et parseSyntheseJourCaisse(SQL) doivent être rigoureusement identiques champ pour champ');

  // Reconciliation TS (avec et sans synthèse serveur pré-remplie)
  const recon = computeCashReconciliation(
    [
      {
        id: 'clot-t13',
        date: todayIso,
        siteId: SHOP,
        revision: 1,
        lignes: [],
        caisseBilan: {
          fondInitial: FOND,
          sortiesEspeces: 1500, // même si fourni en double, sorties_tiroir_da prime (ML-10)
          especesComptees: 17438,
          sorties_tiroir_da: 1500,
          reglements_credits_especes_da: 1000,
          remboursements_especes_da: 1000,
          timbre_fiscal_da: 138,
        },
      },
    ],
    dbVentes.map((v) => ({
      siteId: SHOP,
      date: todayIso,
      lignes: [],
      totalTTC: Number(v.total_ttc),
      source: 'caisse',
      modePaiement: v.mode_paiement,
      paiementsDetail: v.paiements_detail,
      venteACredit: Boolean(v.vente_a_credit),
      timbreFiscalDa: Number(v.timbre_fiscal_da ?? 0),
    })),
  );
  assert.equal(recon.length, 1);
  assert.equal(recon[0].ventesEspecesTTC, 13800);
  assert.equal(recon[0].ventesMobileTTC, 1000);
  assert.equal(recon[0].ventesCreditTTC, 3000);
  assert.equal(recon[0].timbreFiscalDa, 138);
  assert.equal(recon[0].attenduTiroir, 17438);
  assert.equal(recon[0].ecartEspeces, 0);

  // Ticket Z du soir TS (hors timbre => 17 300 ; avec timbre => 17 438)
  const zHorsTimbre = buildDzEveningZTicket({
    shopName: 'Boutique Hydra',
    todayIso,
    revenueTodayDa: tsCanonical.caNetTtcDa,
    cashSalesDa: tsCanonical.ventesEspecesDa,
    cardOrBaridiSalesDa: tsCanonical.ventesCarteDa + tsCanonical.ventesMobileDa,
    mobileSalesDa: tsCanonical.ventesMobileDa,
    creditSalesDa: tsCanonical.ventesCreditDa,
    fondInitialDa: FOND,
    creditsReglesEspecesDa: 1000,
    avoirsEspecesDa: 1000,
    timbreFiscalDa: 0,
    drawerMarketDa: 1500,
    drawerAdvancesDa: 0,
    drawerOwnerDa: 0,
    cashExpectedDa: tsCanonical.ventesEspecesDa,
    cashCountedDa: 17300,
    cashVarianceDa: 0,
    tomorrowCakesCount: 0,
    tomorrowCakesBalanceDa: 0,
    openB2bCreditsDa: 2000,
    openWholesalerDebtsDa: 0,
    todayPresentCount: 0,
    todayHalfCount: 0,
    todayAbsentCount: 0,
    lang: 'fr',
  });
  assert.equal(zHorsTimbre.netCashAfterOutsDa, 17300, 'Ticket Z hors timbre = 17 300 DA');

  const zAvecTimbre = buildDzEveningZTicket({
    shopName: 'Boutique Hydra',
    todayIso,
    revenueTodayDa: tsCanonical.caNetTtcDa,
    cashSalesDa: tsCanonical.ventesEspecesDa,
    cardOrBaridiSalesDa: tsCanonical.ventesCarteDa + tsCanonical.ventesMobileDa,
    mobileSalesDa: tsCanonical.ventesMobileDa,
    creditSalesDa: tsCanonical.ventesCreditDa,
    timbreFiscalDa: 138,
    drawerMarketDa: 1500,
    drawerAdvancesDa: 0,
    drawerOwnerDa: 0,
    cashExpectedDa: tsCanonical.attenduTiroirDa,
    cashExpectedAlreadyNet: true,
    cashCountedDa: 17438,
    cashVarianceDa: 0,
    tomorrowCakesCount: 0,
    tomorrowCakesBalanceDa: 0,
    openB2bCreditsDa: 2000,
    openWholesalerDebtsDa: 0,
    todayPresentCount: 0,
    todayHalfCount: 0,
    todayAbsentCount: 0,
    lang: 'fr',
  });
  assert.equal(zAvecTimbre.netCashAfterOutsDa, 17438, 'Ticket Z avec vérité serveur = 17 438 DA sans double déduction');

  // Multi-boutique Analytics + Monthly SIG (ML-14)
  const sites = [{ id: SHOP, label: 'Boutique Hydra', type: 'boutique' }];
  const analytics = buildMultiBoutiqueAnalytics({
    sites,
    sales: dbVentes.map((v) => ({
      siteId: SHOP,
      date: isoDateOnly(v.date_vente),
      totalTTC: Number(v.total_ttc),
      modePaiement: v.mode_paiement,
      paiementsDetail: v.paiements_detail,
      venteACredit: Boolean(v.vente_a_credit),
      lignes: [],
    })),
    articles: [],
    lots: [],
    closings: [],
    transfers: [],
    cakes: [],
    avoirs: [{ siteId: SHOP, date: todayIso, totalTTC: 1000, modeRetour: 'destruction' }],
    drawerCashOuts: [
      { siteId: SHOP, date: todayIso, amountDa: 1500, category: 'achat_marche' },
      { siteId: SHOP, date: todayIso, amountDa: 4000, category: 'retrait_patron' },
    ],
    losses: [{ siteId: SHOP, date: todayIso, amountDa: 300 }],
    today: todayIso,
    periodDays: 7,
    mode: 'all',
    selectedSiteIds: [SHOP],
  });
  assert.equal(analytics.consolidated.revenueTodayDa, 16800, 'ML-14 : CA net analytique déduit les avoirs (16 800 DA)');
  assert.equal(analytics.consolidated.avoirsPeriodDa, 1000);
  assert.equal(analytics.consolidated.drawerExpensesDa, 1500, 'ML-14 : sorties tiroir hors retrait_patron = 1 500 DA');
  assert.equal(analytics.consolidated.lossesDa, 300);
  assert.equal(analytics.consolidated.cashDa, 13800);
  assert.equal(analytics.consolidated.mobileDa, 1000);
  assert.equal(analytics.consolidated.creditDa, 3000);

  const cfg = createDefaultMonthlyFinanceConfig(sites);
  cfg.daysOpenPerMonth = 1;
  const sig = buildMonthlySigReport({
    sites,
    allSnapshots: [
      {
        siteId: SHOP,
        label: 'Boutique Hydra',
        revenuePeriodDa: 17800,
        avoirsPeriodDa: 1000,
        drawerCashOutsExclOwnerDa: 1500,
        lossesDa: 300,
      },
    ],
    selectedSnapshots: [
      {
        siteId: SHOP,
        label: 'Boutique Hydra',
        revenuePeriodDa: 17800,
        avoirsPeriodDa: 1000,
        drawerCashOutsExclOwnerDa: 1500,
        lossesDa: 300,
      },
    ],
    periodDays: 1,
    config: cfg,
  });
  assert.equal(sig.consolidated.monthlyRevenueDa, 16800, 'ML-14 : SIG mensuel déduit les avoirs (16 800 DA)');
  assert.equal(sig.consolidated.avoirsDeductedDa, 1000);
  assert.equal(sig.consolidated.drawerExpensesMonthlyDa, 1500);
  assert.equal(sig.consolidated.lossesMonthlyDa, 300);
  assert.ok(sig.consolidated.externalChargesDa >= 1500, 'ML-14 : les sorties tiroir exploitation entrent dans les charges externes SIG');
});

test('ML-11 : boîtes mixtes autonomes — majoration forfaitaire (fixedBoxPriceDa > componentsTotalDa) et emballages cumulatifs', () => {
  const b1 = createMixedBoxEntry({
    id: 'box-1',
    boxLabel: 'Boîte Prestige 12p',
    fixedBoxPriceDa: 2400,
    packagingDa: 150,
    components: [
      { productId: 'p1', productName: 'Baklawa', quantity: 6, unitPriceDa: 200 },
      { productId: 'p2', productName: 'Makrout', quantity: 6, unitPriceDa: 150 },
    ],
  });
  // Composants = 1200 + 900 = 2100 ; prix boîte = 2400 => majoration = 300 DA
  assert.equal(b1.componentsTotalDa, 2100);
  assert.equal(b1.markupDa, 300);
  assert.equal(b1.discountDa, 0);

  const b2 = createMixedBoxEntry({
    id: 'box-2',
    boxLabel: 'Boîte Découverte 6p',
    fixedBoxPriceDa: 1200,
    packagingDa: 100,
    components: [{ productId: 'p1', productName: 'Baklawa', quantity: 6, unitPriceDa: 200 }],
  });
  assert.equal(b2.markupDa, 0);
  assert.equal(b2.discountDa, 0);

  const summary = computeMixedBoxesSummary([b1, b2]);
  assert.equal(summary.totalPackagingOnlyDa, 250, 'emballages cumulés sur 2 boîtes (150 + 100)');
  assert.equal(summary.totalMarkupDa, 300, 'majoration forfaitaire préservée');
  assert.equal(summary.effectivePackagingSupplementDa, 550);
  assert.equal(summary.grandTotalBoxesDa, 3850);

  const net = computeCartNetWithMixedBoxes({
    regularItemsTotalDa: 500,
    mixedBoxes: [b1, b2],
    manualPackagingDa: 0,
    manualDiscountDa: 0,
  });
  assert.equal(net.netTotalTtcDa, 4350, '500 libre + 2400 + 150 + 1200 + 100 = 4 350 DA');
});

test('ML-12 & RT-04 : prorata avoir sur ticket remisé + motif echange neutre (0 DA) + blocage vendeur SQL', async () => {
  const { db } = etat;

  // Vente patron : 2 × 1 000 DA = 2 000 DA avec remise 200 DA => net payé = 1 800 DA (900 DA/unité)
  const sale = await asRole(db, A_OWNER, async () => {
    const r = await db.query(
      `select public.vendre_panier_complet($1::uuid, $2::jsonb, 'T-ML12-REM', 'especes', 200, 0, null, null, null, null, null) as res`,
      [SHOP, JSON.stringify([{ articleId: ART_1000, qte: 2 }])],
    );
    return r.rows[0].res;
  });
  assert.equal(Number(sale.totalTTC), 1800);

  // RT-04 : vendeur rejeté sur enregistrer_avoir_article ET enregistrer_avoir
  await assert.rejects(
    asRole(db, A_SELLER, () =>
      db.query(
        `select public.enregistrer_avoir($1::uuid, 'remise_en_stock', 'Refus vendeur', 1)`,
        [sale.sale_id],
      ),
    ),
    /reservee au proprietaire/i,
  );

  // ML-12 : remboursement 1 pièce sur 2 => proratisé à 900 DA (et non 1 000 DA)
  const avProrata = await asRole(db, A_OWNER, async () => {
    const r = await db.query(
      `select public.enregistrer_avoir_article($1::uuid, 'remise_en_stock', 'Retour 1 piece remisee', 1, $2::uuid) as res`,
      [sale.sale_id, ART_1000],
    );
    return r.rows[0].res;
  });
  assert.equal(Number(avProrata.total_ttc), 900, 'ML-12 : le remboursement doit être proratisé après remise (900 DA)');
  assert.equal(Number(avProrata.prorata_remise), 0.9);

  // ML-12 : échange sur la 2e pièce => montant_rembourse = 0 DA (neutre en trésorerie)
  const beforeSyn = await asRole(db, A_OWNER, async () => {
    const r = await db.query(
      `select public.synthese_jour_caisse($1::uuid, $2::date, 0) as res`,
      [SHOP, todayIso],
    );
    return r.rows[0].res;
  });
  const avEchange = await asRole(db, A_OWNER, async () => {
    const r = await db.query(
      `select public.enregistrer_avoir_article($1::uuid, 'echange', 'Echange gout vanille', 1, $2::uuid) as res`,
      [sale.sale_id, ART_1000],
    );
    return r.rows[0].res;
  });
  assert.equal(avEchange.mode, 'echange');
  assert.equal(Number(avEchange.total_ttc), 0, 'ML-12 : un échange est neutre en trésorerie (0 DA)');

  const afterSyn = await asRole(db, A_OWNER, async () => {
    const r = await db.query(
      `select public.synthese_jour_caisse($1::uuid, $2::date, 0) as res`,
      [SHOP, todayIso],
    );
    return r.rows[0].res;
  });
  assert.equal(Number(afterSyn.avoirs_especes_da), Number(beforeSyn.avoirs_especes_da));
  assert.equal(Number(afterSyn.ca_net_ttc_da), Number(beforeSyn.ca_net_ttc_da));
});

test('ML-13, ML-15 & ML-16 : paiements_detail mixte, timbre fiscal LF 2026 espèces seules & tolérance arrondi TVA multi-lignes', () => {
  // ML-13 : lecture stricte de paiements_detail JSONB
  const split = extractSalePaymentBreakdown({
    totalTtc: 3900,
    modePaiement: 'mixte',
    paiementsDetail: [
      { mode: 'especes', amountDa: 1400 },
      { mode: 'mobile', amountDa: 1000 },
      { mode: 'carte', amountDa: 1500 },
    ],
  });
  assert.equal(split.especes, 1400);
  assert.equal(split.mobile, 1000);
  assert.equal(split.carte, 1500);
  assert.equal(split.credit, 0);

  // ML-15 : timbre fiscal LF 2026 uniquement sur espèces (>= 300 DA)
  assert.equal(calculerTimbreFiscalDz(299, 'especes').montantDa, 0);
  assert.equal(calculerTimbreFiscalDz(1000, 'especes').montantDa, 10);
  assert.equal(calculerTimbreFiscalDz(1400, 'especes').montantDa, 14);
  assert.equal(calculerTimbreFiscalDz(2400, 'especes').montantDa, 24);
  assert.equal(calculerTimbreFiscalDz(2400, 'mobile').montantDa, 0);
  assert.equal(calculerTimbreFiscalDz(2400, 'carte').montantDa, 0);

  // ML-15 & ML-16 : export comptable inclut timbre_fiscal et tolère l'écart d'arrondi multi-lignes sans bloquer 409
  assert.ok(entetesComptables.includes('timbre_fiscal'));
  const lignes6 = Array.from({ length: 6 }, () => ({ ht: 10.09, ttc: 12.01, tva: 19 }));
  // Σ HT = 60.54 ; round(60.54 * 1.19, 2) = 72.04 ; Σ TTC lignes = 6 × 12.01 = 72.06 (écart 0.02 DA <= 0.06 DA)
  const ecritures = ecrituresComptables({
    ventes: [
      {
        id: 'v-ml16',
        numero: 'V-ML16-1',
        date: '2026-06-01',
        site: 'Boutique Hydra',
        totalHT: 60.54,
        totalTTC: 72.06,
        tva: 19,
        timbreFiscal: 14,
        lignes: lignes6,
      },
    ],
    avoirs: [],
  });
  const ctrl = controleEquilibre(ecritures);
  assert.equal(ctrl.anomalies, 0, 'ML-16 : 6 lignes arrondies ne doivent pas déclencher une fausse anomalie 409');
  assert.equal(ctrl.verse, true);
  assert.equal(ctrl.totalTimbreFiscal, 14);

  // Une vraie erreur TVA reste détectée et bloquée
  const bad = controleEquilibre(
    ecrituresComptables({
      ventes: [
        {
          id: 'v-bad',
          numero: 'V-BAD-1',
          date: '2026-06-01',
          site: 'Boutique Hydra',
          totalHT: 100,
          totalTTC: 150,
          tva: 19,
          lignes: [{ ht: 100, ttc: 150, tva: 19 }],
        },
      ],
      avoirs: [],
    }),
  );
  assert.equal(bad.anomalies, 1);
  assert.equal(bad.verse, false);
});

test('RT-01 : vue vendeur_ventes plafonnée aux 3 derniers tickets pour le vendeur (totaux masqués côté serveur)', async () => {
  const { db } = etat;
  const sellerView = await asRole(db, A_SELLER, async () => {
    const r = await db.query(`select id from public.vendeur_ventes where site_id = $1`, [SHOP]);
    return r.rows;
  });
  assert.equal(sellerView.length, 3, 'RT-01 : le vendeur ne doit voir que les 3 derniers tickets même après > 13 ventes');

  const ownerView = await asRole(db, A_OWNER, async () => {
    const r = await db.query(`select id from public.vendeur_ventes where site_id = $1`, [SHOP]);
    return r.rows;
  });
  assert.ok(ownerView.length >= 13, 'le propriétaire voit l historique complet');
});

test('RT-02 : plafonds sorties_tiroir vendeur (2 000 DA/op, 5 000 DA/jour, motif >= 3 car., pas de retrait_patron) + audit patron', async () => {
  const { db } = etat;
  // Supprimer les clôtures créées précédemment pour tester sorties_tiroir sur la journée ouverte
  await db.exec(`delete from public.clotures where client_id = '${CLIENT}'`);

  // Motif trop court rejeté
  await assert.rejects(
    asRole(db, A_SELLER, () =>
      db.query(
        `insert into public.sorties_tiroir (id, client_id, site_id, date_sortie, categorie, libelle, montant_da)
         values ('s-rt02-short', $1, $2, $3::date, 'achat_marche', 'ok', 200)`,
        [CLIENT, SHOP, todayIso],
      ),
    ),
    /Motif obligatoire/i,
  );

  // Catégorie retrait_patron rejetée pour vendeur
  await assert.rejects(
    asRole(db, A_SELLER, () =>
      db.query(
        `insert into public.sorties_tiroir (id, client_id, site_id, date_sortie, categorie, libelle, montant_da)
         values ('s-rt02-patron', $1, $2, $3::date, 'retrait_patron', 'Prise caisse', 500)`,
        [CLIENT, SHOP, todayIso],
      ),
    ),
    /retrait_patron reservee au proprietaire/i,
  );

  // Dépassement plafond unitaire (> 2 000 DA) rejeté
  await assert.rejects(
    asRole(db, A_SELLER, () =>
      db.query(
        `insert into public.sorties_tiroir (id, client_id, site_id, date_sortie, categorie, libelle, montant_da)
         values ('s-rt02-unit', $1, $2, $3::date, 'achat_marche', 'Gros achat sucre', 2500)`,
        [CLIENT, SHOP, todayIso],
      ),
    ),
    /plafonnee a 2000/i,
  );

  // Cumul journalier : déjà 1 500 DA -> +2 000 DA (3 500 DA OK) -> +1 600 DA (5 100 DA > 5 000 DA REJETÉ)
  await asRole(db, A_SELLER, () =>
    db.query(
      `insert into public.sorties_tiroir (id, client_id, site_id, date_sortie, categorie, libelle, montant_da)
       values ('s-rt02-ok2', $1, $2, $3::date, 'achat_marche', 'Achat beurre frais', 2000)`,
      [CLIENT, SHOP, todayIso],
    ),
  );
  await assert.rejects(
    asRole(db, A_SELLER, () =>
      db.query(
        `insert into public.sorties_tiroir (id, client_id, site_id, date_sortie, categorie, libelle, montant_da)
         values ('s-rt02-day', $1, $2, $3::date, 'achat_marche', 'Achat lait depassement', 1600)`,
        [CLIENT, SHOP, todayIso],
      ),
    ),
    /Plafond journalier/i,
  );

  // Audit patron créé dans notifications_patron
  const notifs = await db.query(
    `select count(*)::int as n from public.notifications_patron where client_id = $1 and type = 'sortie_tiroir_vendeur'`,
    [CLIENT],
  );
  assert.ok(notifs.rows[0].n >= 2, 'RT-02 : les sorties tiroir vendeur doivent être journalisées pour le patron');
});

test('RT-03 : plafond remise vendeur en SQL + déblocage par PIN patron vérifié côté serveur', async () => {
  const { db } = etat;

  // Par défaut plafond = 0 % : vendeur ne peut pas appliquer une remise sans PIN patron
  await assert.rejects(
    asRole(db, A_SELLER, () =>
      db.query(
        `select public.vendre_panier_complet($1::uuid, $2::jsonb, 'T-RT03-NOPIN', 'especes', 100, 0, null, null, null, null, null)`,
        [SHOP, JSON.stringify([{ articleId: ART_1000, qte: 1 }])],
      ),
    ),
    /Code PIN patron requis/i,
  );

  // Seul le propriétaire peut configurer la sécurité caisse / le PIN patron
  await assert.rejects(
    asRole(db, A_SELLER, () =>
      db.query(`select public.configurer_securite_caisse('4829', 5, null, null, null)`),
    ),
    /reservee au proprietaire/i,
  );

  // Propriétaire configure PIN = '4829' et plafond remise vendeur = 5 %
  const conf = await asRole(db, A_OWNER, async () => {
    const r = await db.query(
      `select public.configurer_securite_caisse('4829', 5, 2000, 5000, true) as res`,
    );
    return r.rows[0].res;
  });
  assert.equal(conf.pin_configure, true);
  assert.equal(Number(conf.plafond_remise_vendeur_pct), 5);

  // Remise 5 % (50 DA sur 1 000 DA) : autorisée sans PIN
  const okUnderCap = await asRole(db, A_SELLER, async () => {
    const r = await db.query(
      `select public.vendre_panier_complet($1::uuid, $2::jsonb, 'T-RT03-5PCT', 'especes', 50, 0, null, null, null, null, null) as res`,
      [SHOP, JSON.stringify([{ articleId: ART_1000, qte: 1 }])],
    );
    return r.rows[0].res;
  });
  assert.equal(Number(okUnderCap.totalTTC), 950);

  // Remise 20 % (200 DA sur 1 000 DA) avec mauvais PIN : REJETÉE
  await assert.rejects(
    asRole(db, A_SELLER, () =>
      db.query(
        `select public.vendre_panier_complet($1::uuid, $2::jsonb, 'T-RT03-BADPIN', 'especes', 200, 0, null, null, null, null, '0000')`,
        [SHOP, JSON.stringify([{ articleId: ART_1000, qte: 1 }])],
      ),
    ),
    /Code PIN patron requis/i,
  );

  // Remise 20 % avec bon PIN patron '4829' : ACCEPTÉE + alerte patron créée
  const okWithPin = await asRole(db, A_SELLER, async () => {
    const r = await db.query(
      `select public.vendre_panier_complet($1::uuid, $2::jsonb, 'T-RT03-GOODPIN', 'especes', 200, 0, null, null, null, null, '4829') as res`,
      [SHOP, JSON.stringify([{ articleId: ART_1000, qte: 1 }])],
    );
    return r.rows[0].res;
  });
  assert.equal(Number(okWithPin.totalTTC), 800);

  const remNotif = await db.query(
    `select message from public.notifications_patron where client_id = $1 and type = 'remise_vendeur' order by created_at desc limit 1`,
    [CLIENT],
  );
  assert.match(remNotif.rows[0]?.message ?? '', /PIN patron/i);
});

test('RT-05, RT-06, RT-07 & Lot A (suppression doublons/actions mortes) : sécurité session, localStorage isolé, licence fail-closed', async () => {
  // RT-05 : plus aucun cookie patisgest_owner_act_as / actingAsOwner / returnToOwnerAccount
  const authSrc = await readFile(new URL('../src/lib/auth.ts', import.meta.url), 'utf8');
  const actionsAuthSrc = await readFile(new URL('../src/lib/actions-auth.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(authSrc, /patisgest_owner_act_as|OWNER_SWITCH_COOKIE/);
  assert.doesNotMatch(actionsAuthSrc, /patisgest_owner_act_as|returnToOwnerAccount/);
  assert.match(actionsAuthSrc, /signOut\(/);
  assert.match(actionsAuthSrc, /redirect\("\/connexion"\)/);

  // RT-06 : isolation localStorage par clientId:authUserId:role + purge + masquage secrets patron
  const kOwner = scopedStorageKey('patisgest_pati_history_v1', {
    clientId: 'cli-1',
    authUserId: 'usr-owner',
    role: 'proprietaire',
  });
  const kSeller = scopedStorageKey('patisgest_pati_history_v1', {
    clientId: 'cli-1',
    authUserId: 'usr-seller',
    role: 'vendeur',
  });
  assert.notEqual(kOwner, kSeller);
  assert.equal(kOwner, 'patisgest_pati_history_v1:~cli-1:~usr-owner:~proprietaire', 'Encodage local actif : le préfixe ~ distingue les valeurs réelles des replis anonymes');

  const backing = new Map([
    [kOwner, '[{"q":"SIG"}]'],
    ['patisgest-monthly-finance-v1-cli-1', '{"rent":50000}'],
    ['patisgest-theme', 'warm'],
  ]);
  const fakeStorage = {
    get length() {
      return backing.size;
    },
    key(i) {
      return Array.from(backing.keys())[i] ?? null;
    },
    removeItem(k) {
      backing.delete(k);
    },
  };
  const removed = purgeSensitiveStorage(fakeStorage);
  assert.equal(removed.length, 2);
  assert.equal(backing.has(kOwner), false);
  assert.equal(backing.has('patisgest-theme'), true, 'les préférences non sensibles sont préservées');

  const sanitized = stripOwnerSecretsForLocalCache({
    bankBalanceDa: 950000,
    monthlySalariesDa: 240000,
    employees: [{ name: 'Ali', baseSalaryDa: 45000, salaireBaseDa: 45000 }],
    shopName: 'Hydra',
  });
  assert.equal(sanitized.bankBalanceDa, 0);
  assert.equal(sanitized.monthlySalariesDa, 0);
  assert.equal(sanitized.employees[0].baseSalaryDa, 0);
  assert.equal(sanitized.employees[0].salaireBaseDa, 0);
  assert.equal(sanitized.shopName, 'Hydra');

  // RT-07 : modeGratuit() === false par défaut (fail-closed)
  const prev = process.env.NEXT_PUBLIC_PATISGEST_MODE_GRATUIT;
  try {
    delete process.env.NEXT_PUBLIC_PATISGEST_MODE_GRATUIT;
    assert.equal(modeGratuit(), false, 'RT-07 : fail-closed par défaut');
    assert.equal(paiementActif(), true);
    assert.equal(essaiActif(), true);
    process.env.NEXT_PUBLIC_PATISGEST_MODE_GRATUIT = 'false';
    assert.equal(modeGratuit(), false);
    process.env.NEXT_PUBLIC_PATISGEST_MODE_GRATUIT = '1';
    assert.equal(modeGratuit(), true);
    process.env.NEXT_PUBLIC_PATISGEST_MODE_GRATUIT = 'true';
    assert.equal(modeGratuit(), true);
  } finally {
    if (prev === undefined) delete process.env.NEXT_PUBLIC_PATISGEST_MODE_GRATUIT;
    else process.env.NEXT_PUBLIC_PATISGEST_MODE_GRATUIT = prev;
  }

  // Lot A : doublons et 6 Server Actions mortes supprimés
  assert.equal(
    existsSync(fileURLToPath(new URL('../src/components/cash-closing-quick.tsx', import.meta.url))),
    false,
    'cash-closing-quick.tsx doit être supprimé',
  );
  assert.equal(
    existsSync(fileURLToPath(new URL('../src/lib/actions-clotures.ts', import.meta.url))),
    false,
    'actions-clotures.ts doit être supprimé',
  );
  assert.equal(
    existsSync(fileURLToPath(new URL('../src/lib/actions-restauration.ts', import.meta.url))),
    true,
    'actions-restauration.ts doit rester disponible (restauration admin service-role)',
  );
  const achatsSrc = await readFile(new URL('../src/lib/actions-achats.ts', import.meta.url), 'utf8');
  const recettesSrc = await readFile(new URL('../src/lib/actions-recettes.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(achatsSrc, /export\s+async\s+function\s+receiveCommandeReal/);
  assert.doesNotMatch(recettesSrc, /export\s+async\s+function\s+activateVersionReal/);
});
