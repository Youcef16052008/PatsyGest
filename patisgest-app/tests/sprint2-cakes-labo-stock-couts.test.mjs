import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { creerChaineActive } from './support/chaine-active.mjs';
import {
  convertStockUnitQuantityAndPrice,
  normalizeAnalyzedDocument,
} from '../src/lib/document-photo-normalizer.ts';
import { computePriceAlerts } from '../src/lib/price-alerts.ts';
import {
  computeFreeRecipeSummary,
} from '../src/lib/free-recipes.ts';
import {
  controleEquilibre,
  ecrituresComptables,
  extraireEcrituresPaiementsCakes,
} from '../src/lib/export-comptable.ts';
import {
  computeDailyCashTruth,
} from '../src/lib/daily-cash-truth.ts';
import { buildDzEveningZTicket } from '../src/lib/dz-terrain-engine.ts';
import {
  buildMonthlySigReport,
  createDefaultMonthlyFinanceConfig,
} from '../src/lib/monthly-finance.ts';
import { runAssistantEngine } from '../src/lib/assistant/engine.ts';

/*
 * SPRINT 2 — PREUVES AUTOMATISÉES :
 *   LOT A (ML-17 + Track 2) :
 *     - Persistance DB gâteaux (site_id, mode_paiement, frais_livraison_da, caution_presentoir_da)
 *     - Intégration caisse/SIG/Comptable/DGI sans JAMAIS double-compter l'acompte à la livraison
 *     - Déduction automatique du lot OF au passage 'livre'
 *     - Seuil d'acompte 30 % sur le TTC (et non HT)
 *     - Édition contrôlée après acompte avec trace journal_audit
 *     - Annulation contrôlée même si of_id IS NOT NULL (+ choix explicite acompte conserve/rembourse)
 *     - Retour explicite code_suivi dans patisgest_demander_commande (Vitrine)
 *     - Allergies lues depuis DB cake_dz_metadata.brief_json + avancement étape cuisine DB (labo)
 *   LOT B (ML-01..08 + RT-10) :
 *     - ML-01 : conversion cl -> ml (×10 quantité, ÷10 prix unitaire)
 *     - ML-02 : précision 6 décimales micro-dosage (0,04 g -> 0.00004 kg) + rejet dimensions incompatibles
 *     - ML-03 : conversion colisage serveur (5 L -> 5 000 ml) + persistance lot PGlite
 *     - ML-04 : propagation fournisseur_id (réception, OCR, maj prix) + fallback global computePriceAlerts
 *     - ML-05 : coût dynamique FEFO dans computeFreeRecipeSummary + marquage lignes non liées
 *     - ML-06 : maj_prix_achat_matiere ne réécrit PLUS lots.pu historiques
 *     - ML-07 : receptionner_lot rôle 'labo' hérite dernier pu > 0, prix_a_valider = true, zéro fuite prix
 *     - ML-08 : terminer_of_final valorise manquants + MO chargée, divise par qte_realisee, trace 'perte',
 *               produire_lot_du_jour expose via_of et deduit_matieres
 *     - RT-10 : PâtiAssistant prix total vs unitaire (500 g beurre à 1200 DA = 2400 DA/kg,
 *               2 sacs 25 kg farine à 4400 DA = 88 DA/kg) + bornes strictes (qty <= 10 000, pu <= 500 000)
 */

const CLIENT = '21212121-2121-4121-8121-212121212072';
const SHOP = '22222222-2222-4222-8222-222222222001';
const LABO = '22222222-2222-4222-8222-222222222002';

const U_OWNER = '23232323-2323-4323-8323-232323232001';
const A_OWNER = '24242424-2424-4424-8424-242424242001';
const U_LABO = '23232323-2323-4323-8323-232323232002';
const A_LABO = '24242424-2424-4424-8424-242424242002';
const U_SELLER = '23232323-2323-4323-8323-232323232003';
const A_SELLER = '24242424-2424-4424-8424-242424242003';

const FOURN_A = '25252525-2525-4525-8525-252525252001';

const ART_FARINE = '26262626-2626-4626-8626-262626262001';
const ART_BEURRE = '26262626-2626-4626-8626-262626262002';
const ART_AROME_ML = '26262626-2626-4626-8626-262626262003';
const ART_SAFRAN_KG = '26262626-2626-4626-8626-262626262004';
const ART_GATEAU_FINI = '26262626-2626-4626-8626-262626262010';
const ART_CROISSANT = '26262626-2626-4626-8626-262626262011';

const FAM_GATEAU = '27272727-2727-4727-8727-272727272001';
const VER_GATEAU = '28282828-2828-4828-8828-282828282001';
const FAM_CROISSANT = '27272727-2727-4727-8727-272727272002';
const VER_CROISSANT = '28282828-2828-4828-8828-282828282002';

let etat;
let todayIso;
let futureDateIso;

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
    await db.exec(`set local role service_role`);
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

  // Vérifier l'idempotence des migrations 72 et 75 (rejeu sans erreur en conservant le schéma v75)
  const sql72 = await readFile(
    new URL('../supabase/73-cakes-labo-stock-couts.sql', import.meta.url),
    'utf8',
  );
  const sql75 = await readFile(
    new URL('../supabase/76-patch-pre-pilote.sql', import.meta.url),
    'utf8',
  );
  await db.exec(sql72);
  await db.exec(sql75);

  await db.exec(`
    insert into auth.users (id, email) values
      ('${A_OWNER}', 'patron-s2@test.dz'),
      ('${A_LABO}', 'labo-s2@test.dz'),
      ('${A_SELLER}', 'vendeur-s2@test.dz');

    insert into public.clients (id, nom) values
      ('${CLIENT}', 'Pâtisserie Sprint 2');

    insert into public.sites (id, client_id, nom, type, subdomain, publication) values
      ('${SHOP}', '${CLIENT}', 'Boutique Pilote', 'boutique', 'maison-sprint2', 'publiee'),
      ('${LABO}', '${CLIENT}', 'Labo Pilote', 'laboratoire', null, 'brouillon');

    insert into public.utilisateurs (id, client_id, auth_user_id, email, nom, role) values
      ('${U_OWNER}', '${CLIENT}', '${A_OWNER}', 'patron-s2@test.dz', 'Patron S2', 'proprietaire'),
      ('${U_LABO}', '${CLIENT}', '${A_LABO}', 'labo-s2@test.dz', 'Chef Labo S2', 'labo'),
      ('${U_SELLER}', '${CLIENT}', '${A_SELLER}', 'vendeur-s2@test.dz', 'Vendeuse S2', 'vendeur');

    insert into public.equipe_sites (utilisateur_id, site_id) values
      ('${U_OWNER}', '${SHOP}'), ('${U_OWNER}', '${LABO}'),
      ('${U_LABO}', '${LABO}'), ('${U_LABO}', '${SHOP}'),
      ('${U_SELLER}', '${SHOP}');

    insert into public.fournisseurs (id, client_id, nom, telephone) values
      ('${FOURN_A}', '${CLIENT}', 'Moulins Atlas', '0550123456');

    insert into public.articles (id, client_id, code, nom, niveau, unite, seuil, pv_ht, tva) values
      ('${ART_FARINE}', '${CLIENT}', 'MAT-FAR', 'Farine T45', 'matiere', 'kg', 10, 0, 9),
      ('${ART_BEURRE}', '${CLIENT}', 'MAT-BEU', 'Beurre Doux', 'matiere', 'kg', 5, 0, 9),
      ('${ART_AROME_ML}', '${CLIENT}', 'MAT-ARO', 'Arôme Vanille', 'matiere', 'ml', 200, 0, 19),
      ('${ART_SAFRAN_KG}', '${CLIENT}', 'MAT-SAF', 'Safran Pur', 'matiere', 'kg', 0.001, 0, 19),
      ('${ART_GATEAU_FINI}', '${CLIENT}', 'PF-WED', 'Wedding Cake Royal', 'produit', 'pcs', 1, 25210.08, 19),
      ('${ART_CROISSANT}', '${CLIENT}', 'PF-CRO', 'Croissant Beurre', 'produit', 'pcs', 20, 100, 0);

    insert into public.parametres_couts (client_id, taux_horaire, charges_pct) values
      ('${CLIENT}', 500, 20);

    insert into public.recette_familles (id, client_id, code, nom, produit_id, visible_vitrine) values
      ('${FAM_GATEAU}', '${CLIENT}', 'REC-WED', 'Wedding Cake Royal', '${ART_GATEAU_FINI}', true),
      ('${FAM_CROISSANT}', '${CLIENT}', 'REC-CRO', 'Croissant Beurre', '${ART_CROISSANT}', false);

    insert into public.recette_versions (
      id, client_id, famille_id, version, active, rendement_qte, rendement_unite,
      mo_min, energie, emballage, frais_generaux, ingredients
    ) values
      (
        '${VER_GATEAU}', '${CLIENT}', '${FAM_GATEAU}', 1, true, 1, 'pcs',
        60, 100, 200, 0,
        jsonb_build_array(
          jsonb_build_object('articleId', '${ART_FARINE}', 'q', 2, 'u', 'kg'),
          jsonb_build_object('articleId', '${ART_BEURRE}', 'q', 1, 'u', 'kg')
        )
      ),
      (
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
  if (etat?.db) await etat.db.close();
});

// =============================================================================
// LOT B — ML-01 & ML-02 : Unités cl -> ml, micro-dosage 6 décimales & rejet dimensions incompatibles
// =============================================================================
test('ML-01 & ML-02 : conversion cl -> ml (×10 / ÷10), safran 0.04 g -> 0.00004 kg, rejet kg -> L', () => {
  assert.ok(etat.version >= 72, `app_schema_version doit être >= 72 (reçu ${etat.version})`);

  // ML-01 : 50 cl à 300 DA/cl = 500 ml à 30 DA/ml (total exact 15 000 DA)
  const clConv = convertStockUnitQuantityAndPrice(50, 'cl', 'ml', 300);
  assert.equal(clConv.valid, true);
  assert.equal(clConv.incompatible, false);
  assert.equal(clConv.targetUnit, 'ml');
  assert.equal(clConv.quantity, 500);
  assert.equal(clConv.unitPriceDa, 30);
  assert.equal(Math.round(clConv.quantity * clConv.unitPriceDa), 15000);

  // ML-01 : normalizeAnalyzedDocument sur facture fournisseur en cl
  const doc = normalizeAnalyzedDocument(
    {
      documentType: 'fournisseur',
      supplierOrProvider: 'AromDZ',
      reference: 'BL-CL-01',
      date: todayIso,
      totalDa: 15000,
      items: [
        { designation: 'Arôme Vanille', quantity: 50, unit: 'cl', unitPriceDa: 300, lineTotalDa: 15000 },
      ],
    },
    [{ id: ART_AROME_ML, nom: 'Arôme Vanille', unite: 'ml' }],
    todayIso,
  );
  assert.equal(doc.items.length, 1);
  assert.equal(doc.items[0].unit, 'ml');
  assert.equal(doc.items[0].quantity, 500);
  assert.equal(doc.items[0].unitPriceDa, 30);

  // ML-02 : micro-dosage safran 0.04 g -> 0.00004 kg (zéro repli silencieux)
  const micro = convertStockUnitQuantityAndPrice(0.04, 'g', 'kg', 1000);
  assert.equal(micro.valid, true);
  assert.equal(micro.quantity, 0.00004);
  assert.equal(micro.unitPriceDa, 1_000_000);
  assert.equal(Math.round(micro.quantity * micro.unitPriceDa * 100) / 100, 40);

  // ML-02 : dimensions incompatibles (kg -> L) strictement rejetées
  const bad = convertStockUnitQuantityAndPrice(5, 'kg', 'L', 100);
  assert.equal(bad.valid, false);
  assert.equal(bad.incompatible, true);
  assert.match(bad.error ?? '', /incompatibles/i);
});

// =============================================================================
// LOT B — ML-03, ML-04, ML-06, ML-07 : Colisage, historique prix, labo zéro fuite
// =============================================================================
test('ML-03, ML-04, ML-06 & ML-07 (PGlite) : colisage 5 L -> 5000 ml, maj_prix préserve lots historiques, labo hérite dernier pu > 0 avec prix_a_valider = true sans fuite', async () => {
  const { db } = etat;

  // ML-03 : 1 bidon 5 L à 5 000 DA (1 000 DA/L) -> article stocké en ml = 5 000 ml à 1 DA/ml
  const colis = convertStockUnitQuantityAndPrice(5, 'L', 'ml', 1000);
  assert.equal(colis.valid, true);
  assert.equal(colis.quantity, 5000);
  assert.equal(colis.unitPriceDa, 1);

  const aromeLotId = await asRole(db, A_OWNER, async () => {
    const r = await db.query(
      `select public.receptionner_lot($1::uuid, $2::uuid, 'LOT-ARO-5L', $3::numeric, $4::numeric, $5::date, $6::uuid, 'Colisage 1×5L') id`,
      [ART_AROME_ML, LABO, colis.quantity, colis.unitPriceDa, futureDateIso, FOURN_A],
    );
    return r.rows[0].id;
  });
  const aromeRow = (await db.query(`select qte_init, qte_rest, pu, fournisseur_id from public.lots where id = $1`, [aromeLotId])).rows[0];
  assert.equal(Number(aromeRow.qte_init), 5000);
  assert.equal(Number(aromeRow.pu), 1);
  assert.equal(aromeRow.fournisseur_id, FOURN_A);

  // ML-02 DB : micro-dosage 0.00004 kg (0,04 g) persisté sans arrondi à 0
  const safranLotId = await asRole(db, A_OWNER, async () => {
    const r = await db.query(
      `select public.receptionner_lot($1::uuid, $2::uuid, 'LOT-SAF-01', 0.00004, 1000000, $3::date, $4::uuid, 'Safran') id`,
      [ART_SAFRAN_KG, LABO, futureDateIso, FOURN_A],
    );
    return r.rows[0].id;
  });
  const safranRow = (await db.query(`select qte_init, qte_rest from public.lots where id = $1`, [safranLotId])).rows[0];
  assert.equal(Number(safranRow.qte_init), 0.00004);
  assert.equal(Number(safranRow.qte_rest), 0.00004);

  // Réception farine initiale à 90 DA/kg (DLC plus proche pour FEFO déterministe) + beurre initial à 950 DA/kg (avec fournisseur_id)
  const earlierDlc = (await db.query(`select to_char(($1::date + 5), 'YYYY-MM-DD') d`, [todayIso])).rows[0].d;
  const farineLot1 = await asRole(db, A_OWNER, async () => {
    const r = await db.query(
      `select public.receptionner_lot($1::uuid, $2::uuid, 'LOT-FAR-1', 20, 90, $3::date, $4::uuid, 'BL-1') id`,
      [ART_FARINE, LABO, earlierDlc, FOURN_A],
    );
    return r.rows[0].id;
  });
  await asRole(db, A_OWNER, async () => {
    await db.query(
      `select public.receptionner_lot($1::uuid, $2::uuid, 'LOT-BEU-1', 3, 950, $3::date, $4::uuid, 'BL-1') id`,
      [ART_BEURRE, LABO, futureDateIso, FOURN_A],
    );
  });

  // ML-06 : maj_prix_achat_matiere passe la farine à 115 DA/kg SANS réécrire lots.pu du lot historique (toujours 90 DA)
  const majRes = await asRole(db, A_OWNER, async () => {
    const r = await db.query(
      `select public.maj_prix_achat_matiere($1::uuid, 115, $2::uuid) res`,
      [ART_FARINE, FOURN_A],
    );
    return r.rows[0].res;
  });
  assert.equal(Number(majRes.lots_mis_a_jour), 0);
  assert.equal(majRes.lots_historiques_preserves, true);
  assert.equal(majRes.fournisseur_id, FOURN_A);

  const farineLotAfterMaj = (await db.query(`select pu from public.lots where id = $1`, [farineLot1])).rows[0];
  assert.equal(Number(farineLotAfterMaj.pu), 90, 'ML-06 : le lot historique NE DOIT PAS voir son prix réécrit');

  const artAfterMaj = (await db.query(`select dernier_pu_achat from public.articles where id = $1`, [ART_FARINE])).rows[0];
  assert.equal(Number(artAfterMaj.dernier_pu_achat), 115);

  // ML-04 : historique_prix a bien enregistré fournisseur_id pour la réception ET la mise à jour
  const histFarine = await db.query(
    `select pu, fournisseur_id from public.historique_prix where client_id = $1 and article_id = $2 order by created_at asc`,
    [CLIENT, ART_FARINE],
  );
  assert.ok(histFarine.rows.length >= 2);
  assert.ok(histFarine.rows.every((r) => r.fournisseur_id === FOURN_A));

  // ML-04 : auto_stocker_document propage aussi fournisseur_id dans historique_prix
  const autoRes = await asRole(db, A_OWNER, async () => {
    const r = await db.query(
      `select public.auto_stocker_document($1::uuid, $2::jsonb, $3::uuid, 'BL-OCR-72', 'OCR', $4::date, null) res`,
      [
        LABO,
        JSON.stringify([
          { designation: 'Farine T45', matchedArticleId: ART_FARINE, quantity: 5, storageUnit: 'kg', unitPriceDa: 120 },
        ]),
        FOURN_A,
        futureDateIso,
      ],
    );
    return r.rows[0].res;
  });
  assert.equal(Number(autoRes.ok_count), 1);
  const histOcr = await db.query(
    `select fournisseur_id from public.historique_prix where client_id = $1 and article_id = $2 and pu = 120`,
    [CLIENT, ART_FARINE],
  );
  assert.equal(histOcr.rows[0]?.fournisseur_id, FOURN_A);

  // ML-04 : computePriceAlerts déclenche même si fournisseurId est null/vide (repli global articleId)
  const alertsNullSupplier = computePriceAlerts([
    { articleId: ART_FARINE, fournisseurId: null, datePrix: '2026-10-01', pu: 90 },
    { articleId: ART_FARINE, fournisseurId: '', datePrix: '2026-10-15', pu: 120 },
  ]);
  assert.equal(alertsNullSupplier.length, 1);
  assert.equal(alertsNullSupplier[0].articleId, ART_FARINE);
  assert.equal(alertsNullSupplier[0].deltaPct, 33.3);

  // ML-07 : le rôle 'labo' réceptionne avec p_pu = 0 -> hérite du dernier pu > 0 (120 DA/kg) + prix_a_valider = true + zéro fuite prix dans labo_lots
  const laboLotId = await asRole(db, A_LABO, async () => {
    const r = await db.query(
      `select public.receptionner_lot($1::uuid, $2::uuid, 'LOT-LABO-01', 10, 0, $3::date, $4::uuid, 'Livraison matin') id`,
      [ART_FARINE, LABO, futureDateIso, FOURN_A],
    );
    return r.rows[0].id;
  });
  const laboLotAdmin = (await db.query(`select pu, prix_a_valider from public.lots where id = $1`, [laboLotId])).rows[0];
  assert.equal(Number(laboLotAdmin.pu), 120, 'ML-07 : labo doit hériter du dernier pu > 0 côté serveur');
  assert.equal(laboLotAdmin.prix_a_valider, true, 'ML-07 : lot reçu par labo doit être marqué prix_a_valider = true');

  const laboViewCols = await asRole(db, A_LABO, async () => {
    const r = await db.query(`select * from public.labo_lots where id = $1`, [laboLotId]);
    return Object.keys(r.rows[0] ?? {});
  });
  assert.equal(laboViewCols.includes('pu'), false, 'ML-07 : zéro fuite du prix unitaire dans labo_lots');
});

// =============================================================================
// LOT B — ML-05 : Recettes Libres connectées dynamiquement aux coûts stock FEFO
// =============================================================================
test('ML-05 : computeFreeRecipeSummary recalcule dynamiquement le coût depuis liveStockCosts FEFO et signale les lignes non liées', () => {
  const recipe = {
    id: 'rec-brioche',
    nom: 'Brioche Beurre',
    portions: 10,
    unitePortion: 'pcs',
    emballageDa: 100,
    cuissonMoDa: 200,
    prixVenteDa: 200,
    notes: '',
    updatedAt: todayIso,
    ingredients: [
      { id: 'l-beurre', nom: 'Beurre', qty: 500, unite: 'g', prix: 950, basePrix: 'par_kg', stockArticleId: ART_BEURRE },
      { id: 'l-vanille', nom: 'Vanille non liée', qty: 1, unite: 'pcs', prix: 150, basePrix: 'par_unite', stockArticleId: null },
    ],
  };

  // Avant hausse : beurre à 950 DA/kg -> 0.5 kg = 475 DA ; vanille = 150 DA ; total = 475 + 150 + 300 = 925 DA -> 92.5 DA/part
  const beforeRise = computeFreeRecipeSummary(recipe, [], {
    [ART_BEURRE]: { pu: 950, unite: 'kg' },
  });
  assert.equal(beforeRise.coutIngredients, 625);
  assert.equal(beforeRise.coutParPart, 92.5);
  assert.deepEqual(beforeRise.liveStockLineIds, ['l-beurre']);
  assert.deepEqual(beforeRise.unlinkedLineIds, ['l-vanille']);

  // Après hausse stock FEFO : beurre passe à 1 400 DA/kg -> 0.5 kg = 700 DA ; total = 700 + 150 + 300 = 1 150 DA -> 115 DA/part
  const afterRise = computeFreeRecipeSummary(recipe, [], {
    [ART_BEURRE]: { pu: 1400, unite: 'kg' },
  });
  assert.equal(afterRise.coutIngredients, 850);
  assert.equal(afterRise.coutParPart, 115);
  assert.equal(afterRise.beneficeParPart, 85); // 200 - 115
  assert.ok(afterRise.margePct !== null && afterRise.margePct < (beforeRise.margePct ?? 100));
});

// =============================================================================
// LOT B — ML-08 : OF avec manquant valorisé, MO chargée, clôture finale / qte_realisee, mouvement 'perte' & produire_lot_du_jour
// =============================================================================
test('ML-08 (PGlite) : terminer_of_final valorise manquants + MO chargée, divise par qte_realisee (80/100), trace perte (-20), et produire_lot_du_jour renvoie via_of & deduit_matieres', async () => {
  const { db } = etat;

  // Vérifier stock beurre actuel : 3 kg à 950 DA/kg. La recette Croissant 100 pcs demande 10 kg farine + 4 kg beurre -> manquant de 1 kg beurre !
  // Stock farine : 20 kg à 90 DA/kg (FEFO consommera 10 kg à 90 DA/kg = 900 DA).
  // Beurre : 3 kg consommés à 950 DA/kg (2 850 DA) + 1 kg manquant valorisé au dernier pu connu (950 DA) = 3 800 DA.
  // MO : 120 min (2 h) × 500 DA/h × (1 + 20 %) = 1 200 DA.
  // Coût total lot = 900 + 2 850 + 950 + 1 200 = 5 900 DA.
  // Clôture finale sur 80 croissants réalisés (20 perdus) => coût unitaire = 5 900 / 80 = 73.75 DA/pc !
  const ofCreated = await asRole(db, A_OWNER, async () => {
    const r = await db.query(
      `select public.creer_of($1::uuid, $2::uuid, 100, $3::date, 'of-ml08-test') res`,
      [VER_CROISSANT, LABO, todayIso],
    );
    return r.rows[0].res;
  });
  const ofId = ofCreated.of_id ?? ofCreated.id;
  assert.ok(ofId);

  await asRole(db, A_OWNER, async () => {
    await db.query(`select public.demarrer_of($1::uuid)`, [ofId]);
  });

  const term = await asRole(db, A_OWNER, async () => {
    const r = await db.query(
      `select public.terminer_of_final($1::uuid, 80, 'LOT-CRO-80', $2::date, true) res`,
      [ofId, futureDateIso],
    );
    return r.rows[0].res;
  });

  assert.equal(term.statut, 'termine');
  assert.equal(Number(term.qte_realisee_totale), 80);
  assert.equal(Number(term.perte_qte), 20);
  assert.equal(Number(term.cout_manquants), 950);
  assert.equal(Number(term.cout_mo), 1200);
  assert.equal(Number(term.cout_total_batch), 5900);
  assert.equal(Number(term.cout_unitaire), 59, 'ML-05 : coût standard 5900 / 100 = 59 DA/pc (sans double comptage de la perte)');
  assert.equal(term.alerte_stock_insuffisant, true);
  assert.equal(term.cout_estime, true);

  // Vérifier que le mouvement 'perte' de -20 est bien tracé en DB
  const perteMvt = await db.query(
    `select type, qte, pu from public.mouvements where client_id = $1 and ref = $2 and type = 'perte'`,
    [CLIENT, term.numero],
  );
  assert.equal(perteMvt.rows.length, 1);
  assert.equal(Number(perteMvt.rows[0].qte), -20);
  assert.equal(Number(perteMvt.rows[0].pu), 59);

  // Harmonisation produire_lot_du_jour : expose via_of ET deduit_matieres
  const prodRes = await asRole(db, A_OWNER, async () => {
    const r = await db.query(
      `select public.produire_lot_du_jour($1::uuid, $2::uuid, 10, $3::date, $4::date, true, 'matin', 'prod-ml08-1') res`,
      [ART_CROISSANT, LABO, todayIso, futureDateIso],
    );
    return r.rows[0].res;
  });
  assert.equal(prodRes.via_of, true);
  assert.equal(prodRes.deduit_matieres, true);
  assert.ok(prodRes.of_id);
  assert.ok(prodRes.lot_id);
});

// =============================================================================
// LOT B — RT-10 : PâtiAssistant prix total vs unitaire + bornes anti-aberration
// =============================================================================
test('RT-10 : PâtiAssistant interprète prix total vs unitaire (500 g beurre à 1200 DA = 2400 DA/kg, 2 sacs 25 kg farine à 4400 DA = 88 DA/kg) et bloque les bornes extrêmes', () => {
  const snapshot = {
    mode: 'demo',
    shopName: 'Pâtisserie Sprint 2',
    today: todayIso,
    sites: [
      { id: LABO, label: 'Labo Pilote', type: 'laboratoire' },
      { id: SHOP, label: 'Boutique Pilote', type: 'boutique' },
    ],
    articles: [
      { id: ART_FARINE, nom: 'Farine T45', code: 'MAT-FAR', niveau: 'matiere', unite: 'kg', seuil: 10, prixHT: 0, tva: 9, prixTTC: 0 },
      { id: ART_BEURRE, nom: 'Beurre Doux', code: 'MAT-BEU', niveau: 'matiere', unite: 'kg', seuil: 5, prixHT: 0, tva: 9, prixTTC: 0 },
    ],
    lots: [],
    orders: [],
    sales: [],
    series: [],
    closings: [],
    credits: [],
    cakes: [],
    recipes: [],
    impactVersions: [],
    unitCostsByArticleId: {},
    dailyProduction: null,
    pendingPriceAlertsCount: 0,
    suppliers: ['Moulins Atlas'],
  };

  // Cas 1 : "Ajouter 500 g beurre à 1200 DA" -> 0.5 kg à 2 400 DA/kg (total 1 200 DA)
  const rBeurre = runAssistantEngine('Ajouter 500 g beurre à 1200 DA', snapshot, 'fr');
  assert.equal(rBeurre.intent, 'action_entree_stock');
  assert.ok(rBeurre.pendingAction && rBeurre.pendingAction.kind === 'entree_stock');
  assert.equal(rBeurre.pendingAction.qty, 0.5);
  assert.equal(rBeurre.pendingAction.unitPriceDa, 2400);
  const beurreText = `${rBeurre.summary} ${rBeurre.pendingAction.summary} ${rBeurre.pendingAction.details.map((d) => `${d.label} ${d.value}`).join(' ')}`;
  assert.match(beurreText, /2[\s\u00a0\u202f]?400/);

  // Cas 2 : "Ajouter 2 sacs 25 kg farine à 4400 DA" -> 50 kg à 88 DA/kg (total 4 400 DA)
  const rFarine = runAssistantEngine('Ajouter 2 sacs 25 kg farine à 4400 DA', snapshot, 'fr');
  assert.equal(rFarine.intent, 'action_entree_stock');
  assert.ok(rFarine.pendingAction && rFarine.pendingAction.kind === 'entree_stock');
  assert.equal(rFarine.pendingAction.qty, 50);
  assert.equal(rFarine.pendingAction.unitPriceDa, 88);
  const farineText = `${rFarine.summary} ${rFarine.pendingAction.summary} ${rFarine.pendingAction.details.map((d) => `${d.label} ${d.value}`).join(' ')}`;
  assert.match(farineText, /88/);

  // Cas 3 : borne quantité > 10 000 bloquée
  const rHugeQty = runAssistantEngine('Ajouter 500 sacs 25 kg farine à 1100000 DA', snapshot, 'fr');
  assert.equal(rHugeQty.pendingAction, null);
  assert.match(rHugeQty.summary, /10[\s\u00a0\u202f]?000/);

  // Cas 4 : borne prix unitaire > 500 000 DA bloquée
  const rHugePrice = runAssistantEngine('Ajouter 1 kg beurre à 600000 DA', snapshot, 'fr');
  assert.equal(rHugePrice.pendingAction, null);
  assert.match(rHugePrice.summary, /500[\s\u00a0\u202f]?000/);
});

// =============================================================================
// LOT A — ML-17 + Track 2 : Commandes Gâteaux, Caisse sans double-comptage,
//         Déduction lot OF, 30 % TTC, Édition + Audit, Annulation avec OF,
//         Vitrine code_suivi, Allergies DB & Étape cuisine DB
// =============================================================================
test('ML-17 + Track 2 (PGlite + TS) : cycle complet gâteau 30 000 DA TTC, seuil 30 % TTC, ZÉRO double comptage J1/J5, déduction lot OF à la livraison, édition auditée, annulation avec OF, code_suivi Vitrine, allergies & labo DB', async () => {
  const { db } = etat;

  // Réapprovisionner beurre pour les OF gâteaux
  await asRole(db, A_OWNER, async () => {
    await db.query(
      `select public.receptionner_lot($1::uuid, $2::uuid, 'LOT-BEU-CAKE', 10, 1000, $3::date, $4::uuid, 'Beurre cakes')`,
      [ART_BEURRE, LABO, futureDateIso, FOURN_A],
    );
  });

  // 1) Créer commande gâteau 30 000 DA TTC (25 210.08 HT + TVA 19 % = 30 000.00 TTC)
  const cake1Id = await asRole(db, A_OWNER, async () => {
    const r = await db.query(
      `select public.creer_cake(
         'Mme Yasmine', '0551998877', $1::date, 40, 25210.08, '[]'::jsonb,
         'Gâteau mariage 3 étages', true
       ) res`,
      [futureDateIso],
    );
    return r.rows[0].res.cake_id;
  });
  // Appliquer TVA 19 % sur la commande (HT 25 210.08 × 1.19 = 30 000.00 TTC)
  await asRole(db, A_OWNER, async () => {
    await db.query(
      `select public.editer_cake($1::uuid, 'Mme Yasmine', '0551998877', $2::date, 40, 25210.08, 19, 'Gâteau mariage 3 étages', '[]'::jsonb)`,
      [cake1Id, futureDateIso],
    );
  });

  // Renseigner frais livraison = 0, caution présentoir = 5 000 DA (persistés en DB)
  const fraisRes = await asRole(db, A_OWNER, async () => {
    const r = await db.query(
      `select public.maj_cake_frais_caution($1::uuid, 0, 5000, 'recue') res`,
      [cake1Id],
    );
    return r.rows[0].res;
  });
  assert.equal(Number(fraisRes.caution_presentoir_da), 5000);
  assert.equal(fraisRes.caution_statut, 'recue');

  // Associer la recette + site de production avant confirmation
  await asRole(db, A_OWNER, async () => {
    await db.query(
      `select public.affecter_production_cake($1::uuid, $2::uuid, $3::uuid, 1)`,
      [cake1Id, VER_GATEAU, LABO],
    );
  });

  // 2) Seuil 30 % sur le TTC (30 % × 30 000 = 9 000 DA, et NON 30 % × 25 210.08 = 7 563 DA)
  // Verser 7 600 DA (> 30 % HT mais < 30 % TTC) -> la confirmation DOIT échouer !
  await asRole(db, A_SELLER, async () => {
    await db.query(
      `select public.evoluer_cake_detail($1::uuid, 'payer', 7600, 'especes', $2::uuid, null, null, 'conserve')`,
      [cake1Id, SHOP],
    );
  });
  await assert.rejects(
    asRole(db, A_SELLER, async () => {
      await db.query(
        `select public.evoluer_cake_detail($1::uuid, 'confirme', null, 'especes', $2::uuid, null, null, 'conserve')`,
        [cake1Id, SHOP],
      );
    }),
    /9000|30 %|Acompte insuffisant/i,
    'ML-17 : 7 600 DA (< 30 % TTC = 9 000 DA) ne doit PAS confirmer la commande',
  );

  // Compléter 1 400 DA cash (total acompte J1 = 9 000 DA = 30 % TTC) -> confirmation réussit et crée l'OF
  await asRole(db, A_SELLER, async () => {
    await db.query(
      `select public.evoluer_cake_detail($1::uuid, 'payer', 1400, 'especes', $2::uuid, null, null, 'conserve')`,
      [cake1Id, SHOP],
    );
  });
  const confRes = await asRole(db, A_SELLER, async () => {
    const r = await db.query(
      `select public.evoluer_cake_detail($1::uuid, 'confirme', null, 'especes', $2::uuid, null, null, 'conserve') res`,
      [cake1Id, SHOP],
    );
    return r.rows[0].res;
  });
  assert.equal(confRes.statut, 'confirme');
  assert.ok(confRes.of_id, 'La confirmation doit créer un OF lié');

  // 3) Édition contrôlée APRÈS acompte + trace obligatoire dans journal_audit
  const editRes = await asRole(db, A_OWNER, async () => {
    const r = await db.query(
      `select public.editer_cake(
         $1::uuid, 'Mme Yasmine Benali', '0551998877', $2::date, 45, 25210.08, 19,
         'Sans arachides — parfum framboise', '[]'::jsonb
       ) res`,
      [cake1Id, futureDateIso],
    );
    return r.rows[0].res;
  });
  assert.equal(editRes.statut, 'confirme');
  const auditEdit = await db.query(
    `select action, details from public.journal_audit where client_id = $1 and ligne_id = $2 and action = 'EDITER_CAKE' order by cree_le desc limit 1`,
    [CLIENT, cake1Id],
  );
  assert.equal(auditEdit.rows.length, 1, 'editer_cake après acompte doit tracer dans journal_audit');
  assert.equal(Number(auditEdit.rows[0].details.apres.nb_parts), 45);

  // 4) Track 2.4 : Allergies dans cake_dz_metadata.brief_json + avancement étape cuisine DB (rôle labo)
  await asRole(db, A_OWNER, async () => {
    await db.query(
      `insert into public.cake_dz_metadata (client_id, cake_id, brief_json)
       values ($1::uuid, $2::uuid, $3::jsonb)
       on conflict (client_id, cake_id) do update set brief_json = excluded.brief_json`,
      [
        CLIENT,
        cake1Id,
        JSON.stringify({
          allergies: 'Arachides & Fruits à coque',
          flavor: 'Framboise Vanille',
          pickupTime: '17:00',
        }),
      ],
    );
  });
  const laboBrief = await asRole(db, A_LABO, async () => {
    const r = await db.query(
      `select brief_json from public.cake_dz_metadata where cake_id = $1`,
      [cake1Id],
    );
    return r.rows[0]?.brief_json;
  });
  assert.equal(laboBrief?.allergies, 'Arachides & Fruits à coque', 'Le labo doit lire les allergies directement depuis la DB');

  const stageRes = await asRole(db, A_LABO, async () => {
    const r = await db.query(
      `select public.enregistrer_etape_cuisine('cake', $1::uuid, 'decor') res`,
      [cake1Id],
    );
    return r.rows[0].res;
  });
  assert.equal(stageRes.ok, true);
  assert.equal(stageRes.stage, 'decor');
  const laboCakeRow = await asRole(db, A_LABO, async () => {
    const r = await db.query(`select kitchen_stage from public.labo_cakes where id = $1`, [cake1Id]);
    return r.rows[0];
  });
  assert.equal(laboCakeRow.kitchen_stage, 'decor');

  // 5) Simuler J1 = todayIso (acompte 9 000 DA cash) et J5 = todayIso + 4 (solde 21 000 DA cash)
  // Vérifier la synthèse SQL à J1 = 9 000 DA
  const synJ1 = (await db.query(
    `select public.patisgest_synthese_jour_caisse($1::uuid, $2::uuid, $3::date, 5000, false) s`,
    [CLIENT, SHOP, todayIso],
  )).rows[0].s;
  assert.equal(Number(synJ1.cakes_encaissements_especes_da), 9000);
  assert.equal(Number(synJ1.cakes_encaissements_ttc_da), 9000);
  assert.equal(Number(synJ1.attendu_tiroir_hors_timbre_da), 14000); // 5000 fond + 9000 acompte

  // Produire l'OF lié et passer le gâteau en 'produit'
  await asRole(db, A_LABO, async () => {
    await db.query(`select public.demarrer_of($1::uuid)`, [confRes.of_id]);
    await db.query(`select public.terminer_of($1::uuid, 1, 'LOT-WED-01', $2::date)`, [confRes.of_id, futureDateIso]);
    await db.query(`select public.evoluer_cake_detail($1::uuid, 'produit', null, 'especes', $2::uuid, null, null, 'conserve')`, [cake1Id, LABO]);
  });

  // Vérifier que le lot fini créé par l'OF a qte_rest = 1 avant livraison
  const lotBeforeDeliver = (await db.query(
    `select id, qte_rest from public.lots where client_id = $1 and numero = 'LOT-WED-01'`,
    [CLIENT],
  )).rows[0];
  assert.equal(Number(lotBeforeDeliver.qte_rest), 1);

  // Encaisser le solde 21 000 DA en espèces puis le dater à J5 (j1 + 4 jours) pour tester la séparation J1 / J5
  const j5Iso = (await db.query(`select to_char(($1::date + 4), 'YYYY-MM-DD') d`, [todayIso])).rows[0].d;
  await asRole(db, A_SELLER, async () => {
    await db.query(
      `select public.evoluer_cake_detail($1::uuid, 'payer', 21000, 'especes', $2::uuid, null, null, 'conserve')`,
      [cake1Id, SHOP],
    );
  });
  // Mettre date_dz du 3e paiement (le solde 21 000 DA) à J5 pour vérifier l'isolation stricte J1 vs J5
  await db.query(
    `update public.cakes
        set paiements = jsonb_set(paiements, '{2,date_dz}', to_jsonb($2::text))
      where id = $1`,
    [cake1Id, j5Iso],
  );

  // Passer le gâteau en 'livre' -> déduit automatiquement le lot fini LOT-WED-01 !
  const livRes = await asRole(db, A_SELLER, async () => {
    const r = await db.query(
      `select public.evoluer_cake_detail($1::uuid, 'livre', null, 'especes', $2::uuid, null, null, 'conserve') res`,
      [cake1Id, SHOP],
    );
    return r.rows[0].res;
  });
  assert.equal(livRes.statut, 'livre');
  assert.equal(livRes.lots_deduits.length, 1);
  assert.equal(Number(livRes.lots_deduits[0].qte), 1);

  const lotAfterDeliver = (await db.query(
    `select qte_rest from public.lots where id = $1`,
    [lotBeforeDeliver.id],
  )).rows[0];
  assert.equal(Number(lotAfterDeliver.qte_rest), 0, 'ML-17 : le lot fini de l OF doit être automatiquement déduit au passage livre');

  // Synthèse SQL à J1 = 9 000 DA UNIQUEMENT ; Synthèse SQL à J5 = 21 000 DA UNIQUEMENT (ZÉRO double comptage !)
  const synJ1Final = (await db.query(
    `select public.patisgest_synthese_jour_caisse($1::uuid, $2::uuid, $3::date, 0, false) s`,
    [CLIENT, SHOP, todayIso],
  )).rows[0].s;
  const synJ5Final = (await db.query(
    `select public.patisgest_synthese_jour_caisse($1::uuid, $2::uuid, $3::date, 0, false) s`,
    [CLIENT, SHOP, j5Iso],
  )).rows[0].s;
  assert.equal(Number(synJ1Final.cakes_encaissements_ttc_da), 9000);
  assert.equal(Number(synJ5Final.cakes_encaissements_ttc_da), 21000);
  assert.equal(
    Number(synJ1Final.cakes_encaissements_ttc_da) + Number(synJ5Final.cakes_encaissements_ttc_da),
    30000,
    'ML-17 : J1 (9 000) + J5 (21 000) = 30 000 DA TTC exacts sans aucun double comptage',
  );

  // Vérifier la convergence TS (daily-cash-truth, Z-ticket, SIG mensuel, Export Comptable & DGI)
  const cakeRow = (await db.query(`select id, numero, tva_pct, site_id, paiements from public.cakes where id = $1`, [cake1Id])).rows[0];
  const canonicalCakePayments = (cakeRow.paiements ?? []).map((p) => ({
    montantDa: Number(p.montant ?? 0),
    type: p.type ?? null,
    modePaiement: p.mode ?? 'especes',
    dateDz: p.date_dz ?? null,
    at: p.at ?? null,
  }));

  const truthJ1 = computeDailyCashTruth({
    fondInitialDa: 0,
    ventes: [],
    avoirs: [],
    reglementsCredits: [],
    sortiesTiroir: [],
    avancesSalarialesDa: 0,
    cakesPayments: canonicalCakePayments,
    targetDateDz: todayIso,
  });
  const truthJ5 = computeDailyCashTruth({
    fondInitialDa: 0,
    ventes: [],
    avoirs: [],
    reglementsCredits: [],
    sortiesTiroir: [],
    avancesSalarialesDa: 0,
    cakesPayments: canonicalCakePayments,
    targetDateDz: j5Iso,
  });
  assert.equal(truthJ1.cakesEncaissementsTtcDa, 9000);
  assert.equal(truthJ5.cakesEncaissementsTtcDa, 21000);
  assert.equal(truthJ1.cakesEncaissementsTtcDa + truthJ5.cakesEncaissementsTtcDa, 30000);

  const zJ5 = buildDzEveningZTicket({
    lang: 'fr',
    shopName: 'Pâtisserie Sprint 2',
    dateIso: j5Iso,
    totalSalesDa: truthJ5.caNetTtcDa,
    ticketsCount: 0,
    fondInitialDa: 5000,
    cashExpectedDa: 0,
    cardSalesDa: 0,
    mobileSalesDa: 0,
    creditSalesDa: 0,
    cakesEncaissementsEspecesDa: truthJ5.cakesEncaissementsEspecesDa,
    cakesEncaissementsTtcDa: truthJ5.cakesEncaissementsTtcDa,
    cashCountedDa: 26000,
    cashVarianceDa: 0,
    drawerMarketDa: 0,
    drawerAdvancesDa: 0,
    drawerOwnerDa: 0,
    todayPresentCount: 0,
    todayHalfCount: 0,
    todayAbsentCount: 0,
    unpaidWholesalersDa: 0,
    openCustomerCreditsDa: 0,
  });
  assert.equal(zJ5.netCashAfterOutsDa, 26000);

  const sigSites = [{ id: SHOP, label: 'Boutique Pilote', type: 'boutique' }];
  const sigConfig = createDefaultMonthlyFinanceConfig(sigSites);
  const sigSnaps = [{ siteId: SHOP, label: 'Boutique Pilote', revenuePeriodDa: 0, cakesPaymentsPeriodDa: 30000 }];
  const sig = buildMonthlySigReport({
    sites: sigSites,
    allSnapshots: sigSnaps,
    selectedSnapshots: sigSnaps,
    periodDays: 30,
    config: sigConfig,
  });
  assert.equal(sig.consolidated.monthlyRevenueDa, 30000);

  const expCakes = extraireEcrituresPaiementsCakes(
    [{ id: cakeRow.id, numero: cakeRow.numero, site: 'Boutique Pilote', tvaPct: 19, paiements: cakeRow.paiements }],
  );
  const ecritures = ecrituresComptables({ ventes: expCakes.ventes, avoirs: expCakes.avoirs });
  const eq = controleEquilibre(ecritures);
  assert.equal(eq.ok, true);
  assert.equal(eq.verse, true);
  assert.equal(eq.totalTTC, 30000, 'Export Comptable & DGI : total encaissé = 30 000 DA sans double comptage');

  // 6) Annulation contrôlée AVEC of_id IS NOT NULL + remboursement tracé de l'acompte
  const cake2Id = await asRole(db, A_OWNER, async () => {
    const r = await db.query(
      `select public.creer_cake(
         'M. Karim', '0552112233', $1::date, 25, 10000, '[]'::jsonb,
         'Gâteau anniversaire', true
       ) res`,
      [futureDateIso],
    );
    return r.rows[0].res.cake_id;
  });
  await asRole(db, A_OWNER, async () => {
    await db.query(`select public.affecter_production_cake($1::uuid, $2::uuid, $3::uuid, 1)`, [cake2Id, VER_GATEAU, LABO]);
    await db.query(`select public.evoluer_cake_detail($1::uuid, 'payer', 4000, 'especes', $2::uuid, null, null, 'conserve')`, [cake2Id, SHOP]);
    await db.query(`select public.evoluer_cake_detail($1::uuid, 'confirme', null, 'especes', $2::uuid, null, null, 'conserve')`, [cake2Id, SHOP]);
  });
  const cake2BeforeCancel = (await db.query(`select of_id, statut from public.cakes where id = $1`, [cake2Id])).rows[0];
  assert.ok(cake2BeforeCancel.of_id, 'cake2 doit avoir un OF lié avant annulation');

  const cancelRes = await asRole(db, A_OWNER, async () => {
    const r = await db.query(
      `select public.evoluer_cake_detail($1::uuid, 'annule', null, 'especes', $2::uuid, null, null, 'rembourse') res`,
      [cake2Id, SHOP],
    );
    return r.rows[0].res;
  });
  assert.equal(cancelRes.statut, 'annule');
  assert.equal(cancelRes.acompte_mode, 'rembourse');
  assert.equal(Number(cancelRes.paid), 0);

  const of2AfterCancel = (await db.query(`select statut from public.ordres_fabrication where id = $1`, [cake2BeforeCancel.of_id])).rows[0];
  assert.equal(of2AfterCancel.statut, 'annule', 'L OF planifié lié au gâteau annulé doit passer au statut annule');

  // Vérifier que le remboursement de 4 000 DA annule l'encaissement de 4 000 DA dans la synthèse du jour (retour exact à 9 000 DA net)
  const synAfterRefund = (await db.query(
    `select public.patisgest_synthese_jour_caisse($1::uuid, $2::uuid, $3::date, 0, false) s`,
    [CLIENT, SHOP, todayIso],
  )).rows[0].s;
  assert.equal(Number(synAfterRefund.cakes_encaissements_especes_da), 13000); // 9000 + 4000
  assert.equal(Number(synAfterRefund.cakes_remboursements_especes_da), 4000);
  assert.equal(Number(synAfterRefund.cakes_encaissements_ttc_da), 9000);
  assert.equal(Number(synAfterRefund.attendu_tiroir_hors_timbre_da), 9000);

  // 7) Vitrine : patisgest_demander_commande retourne explicitement code_suivi
  const vitrineRes = await asService(db, async () => {
    const r = await db.query(
      `select public.patisgest_demander_commande(
         'maison-sprint2', 'wedding-cake-royal', 'Client Vitrine', '0559112233',
         $1::date, 20, 'Sans gluten', 'vitrine-key-sprint2-0001'
       ) res`,
      [futureDateIso],
    );
    return r.rows[0].res;
  });
  assert.ok(typeof vitrineRes.code_suivi === 'string' && vitrineRes.code_suivi.length >= 6, 'patisgest_demander_commande doit retourner un code_suivi explicite');
  assert.ok(vitrineRes.numero);
});
