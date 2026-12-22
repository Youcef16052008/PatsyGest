import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { creerChaineActive } from './support/chaine-active.mjs';

const CLIENT_ID = '55555555-5555-4555-8555-555555555501';
const OWNER_AUTH = '55555555-5555-4555-8555-555555555502';
const VENDEUR_AUTH = '55555555-5555-4555-8555-555555555503';
const LABO_AUTH = '55555555-5555-4555-8555-555555555504';
const OWNER_USER_ID = '55555555-5555-4555-8555-555555555505';
const VENDEUR_USER_ID = '55555555-5555-4555-8555-555555555506';
const LABO_USER_ID = '55555555-5555-4555-8555-555555555507';

const SITE_LAB = '55555555-5555-4555-8555-555555555510';
const SITE_SHOP = '55555555-5555-4555-8555-555555555511';

const ART_FARINE = '55555555-5555-4555-8555-555555555521';
const ART_BEURRE = '55555555-5555-4555-8555-555555555522';
const ART_ECLAIR = '55555555-5555-4555-8555-555555555523';

async function setAuthUid(db, uid) {
  await db.query(`select set_config('test.uid', $1, false)`, [uid ?? '']);
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [uid ?? '']);
  await db.query(`select set_config('role', 'authenticated', false)`);
}

async function setSuperuser(db) {
  await db.query(`select set_config('role', 'postgres', false)`);
  await db.query(`select set_config('test.uid', '', false)`);
}

describe('Phase 5 — SQL Migration 83 (PGlite chaîne active complète)', () => {
  let db;
  let fichiers;
  let version;

  before(async () => {
    const res = await creerChaineActive();
    db = res.db;
    fichiers = res.fichiers;
    version = res.version;

    await setSuperuser(db);
    await db.query(`insert into public.clients (id, nom) values ($1, 'Pâtisserie Phase 5')`, [CLIENT_ID]);
    await db.query(
      `insert into public.sites (id, client_id, nom, type) values
       ($1, $3, 'Labo Central', 'laboratoire'),
       ($2, $3, 'Boutique Alger', 'boutique')`,
      [SITE_LAB, SITE_SHOP, CLIENT_ID],
    );
    await db.query(
      `insert into public.utilisateurs (id, client_id, auth_user_id, email, nom, role, langue) values
       ($1, $4, $5, 'owner@p5.dz', 'Patron', 'proprietaire', 'fr'),
       ($2, $4, $6, 'vendeur@p5.dz', 'Vendeur', 'vendeur', 'fr'),
       ($3, $4, $7, 'labo@p5.dz', 'Chef Labo', 'labo', 'fr')`,
      [OWNER_USER_ID, VENDEUR_USER_ID, LABO_USER_ID, CLIENT_ID, OWNER_AUTH, VENDEUR_AUTH, LABO_AUTH],
    );

    await db.query(
      `insert into public.articles (id, client_id, code, nom, niveau, unite, seuil, pv_ht, tva) values
       ($1, $4, 'FAR-02', 'Farine T45', 'matiere', 'kg', 10, 0, 0),
       ($2, $4, 'BEU-01', 'Beurre doux', 'matiere', 'kg', 5, 0, 0),
       ($3, $4, 'ECL-01', 'Éclair chocolat', 'produit', 'pcs', 4, 200, 0)`,
      [ART_FARINE, ART_BEURRE, ART_ECLAIR, CLIENT_ID],
    );

    // 1 lot sain (10 kg) + 1 lot bloqué (99 kg) + 1 lot en_transit (50 kg) + 1 lot périmé (20 kg)
    await db.query(
      `insert into public.lots (id, client_id, article_id, site_id, numero, qte_init, qte_rest, pu, dlc, date_reception, congele, bloque, bloque_motif) values
       ('55555555-5555-4555-8555-555555555531', $1, $2, $3, 'FAR-OK', 10, 10, 90, current_date + 30, current_date, false, false, null),
       ('55555555-5555-4555-8555-555555555532', $1, $2, $3, 'FAR-BLK', 99, 99, 90, current_date + 30, current_date, false, true, 'rappel'),
       ('55555555-5555-4555-8555-555555555533', $1, $2, $3, 'FAR-TR', 50, 50, 90, current_date + 30, current_date, false, false, 'en_transit:TRF-1'),
       ('55555555-5555-4555-8555-555555555534', $1, $2, $3, 'FAR-EXP', 20, 20, 90, current_date - 2, current_date - 10, false, false, null)`,
      [CLIENT_ID, ART_FARINE, SITE_LAB],
    );

    // Fournisseur + Bon de commande ouvert : 25 kg commandés, 5 kg déjà reçus -> 20 kg on_order_qty
    await db.query(
      `insert into public.fournisseurs (id, client_id, nom) values
       ('55555555-5555-4555-8555-555555555540', $1, 'Minoterie Test')`,
      [CLIENT_ID],
    );
    await db.query(
      `insert into public.bons_commande (id, client_id, fournisseur_id, numero, statut, lignes) values
       ('55555555-5555-4555-8555-555555555541', $1, '55555555-5555-4555-8555-555555555540', 'BC-001', 'partiel', $2::jsonb)`,
      [CLIENT_ID, JSON.stringify([{ articleId: ART_FARINE, qte: 25, recu: 5 }])],
    );
  });

  after(async () => {
    if (db) await db.close();
  });

  test('chaîne active = 83 fichiers, version schéma = 84', () => {
    assert.equal(version, 84);
    assert.equal(fichiers.length, 83);
    assert.equal(fichiers.at(-1), '84-verrouillage-pilote-pin-flow-export.sql');
  });

  test('RBAC : vendeur et labo sont refusés (42501) sur les RPCs Flow', async () => {
    for (const authUid of [VENDEUR_AUTH, LABO_AUTH]) {
      await setAuthUid(db, authUid);
      await assert.rejects(
        () => db.query(`select public.patisgest_flow_context_snapshot(null)`),
        (err) => err?.code === '42501' || /proprietaire/i.test(String(err?.message)),
      );
      await assert.rejects(
        () => db.query(`select public.patisgest_flow_roi_mensuel('2026-12', null)`),
        (err) => err?.code === '42501' || /proprietaire/i.test(String(err?.message)),
      );
    }
  });

  test('patisgest_flow_context_snapshot exclut bloqués/en_transit/périmés et agrège les BC ouverts', async () => {
    await setAuthUid(db, OWNER_AUTH);
    const { rows } = await db.query(`select public.patisgest_flow_context_snapshot(null) as snap`);
    const snap = rows[0].snap;
    const farine = snap.ingredients.find((i) => i.article_id === ART_FARINE);
    assert.ok(farine, 'Farine absente du snapshot');
    assert.equal(Number(farine.usable_stock), 10, 'doit exclure lot bloqué, en_transit et périmé');
    assert.equal(Number(farine.on_order_qty), 20, 'doit sommer (25 - 5) du BC partiel ouvert');
  });

  test('une estimation non vérifiée ne devient jamais une perte évitée réalisée', async () => {
    await setSuperuser(db);
    await db.query(`insert into public.flow_decision_audit
      (client_id, decision_id, decision_date, source, title, impact_da, status)
      values ($1, 'not-realized', '2026-11-18', 'rescue_f3', 'Offre', 900, 'valide')`, [CLIENT_ID]);
    await setAuthUid(db, OWNER_AUTH);
    const { rows } = await db.query(`select public.patisgest_flow_roi_mensuel('2026-11', null) as roi`);
    assert.equal(Number(rows[0].roi.impact_estime_da), 900);
    assert.equal(Number(rows[0].roi.impact_realise_da), 0);
    assert.equal(Number(rows[0].roi.pertes_evitees_da), 0);
  });

  test('patisgest_flow_roi_mensuel sans NaN sur mois vide puis exact après décisions', async () => {
    await setAuthUid(db, OWNER_AUTH);
    const emptyRes = await db.query(`select public.patisgest_flow_roi_mensuel('2026-01', null) as roi`);
    const empty = emptyRes.rows[0].roi;
    assert.equal(Number(empty.decisions_total), 0);
    assert.equal(Number(empty.impact_estime_da), 0);
    assert.equal(Number(empty.impact_realise_da), 0);
    assert.equal(Number.isNaN(Number(empty.ca_net_mois_da)), false);
    assert.equal(empty.taux_application_pct, null);
    assert.equal(empty.taux_realisation_pct, null);

    // Enregistrer 2 décisions validées dont une en rescue_f3
    await setSuperuser(db);
    await db.query(
      `insert into public.flow_decision_audit (
         client_id, site_id, decision_id, decision_key, decision_date,
         source, title, impact_da, realized_da,
         estimated_impact_cents, realized_impact_cents, confidence_level, status
       ) values
       ($1, $2, 'd-1', 'optimizer:daily-mix', '2026-12-18', 'optimizer', 'Plan matin', 1600, 1500, 160000, 150000, 'reliable', 'valide'),
       ($1, $2, 'd-2', 'rescue-f3:ecl', '2026-12-18', 'rescue_f3', 'Promo 17h', 900, 850, 90000, 85000, 'cold_start', 'valide')`,
      [CLIENT_ID, SITE_SHOP],
    );

    // Vérifier l'unicité idempotente sur decision_key
    await assert.rejects(
      () =>
        db.query(
          `insert into public.flow_decision_audit (
             client_id, site_id, decision_id, decision_key, decision_date,
             source, title, impact_da, estimated_impact_cents, status
           ) values
           ($1, $2, 'd-dup', 'optimizer:daily-mix', '2026-12-18', 'optimizer', 'Doublon', 1600, 160000, 'valide')`,
          [CLIENT_ID, SITE_SHOP],
        ),
      /idx_flow_decision_audit_idem_key|duplicate key|unique/i,
    );

    await setAuthUid(db, OWNER_AUTH);
    const filledRes = await db.query(`select public.patisgest_flow_roi_mensuel('2026-12', $1) as roi`, [SITE_SHOP]);
    const filled = filledRes.rows[0].roi;
    assert.equal(Number(filled.decisions_appliquees), 2);
    assert.equal(Number(filled.impact_estime_da), 2500);
    assert.equal(Number(filled.impact_realise_da), 2350);
    assert.equal(Number(filled.pertes_evitees_da), 850);
    assert.equal(Number(filled.taux_application_pct), 100);
    assert.equal(Number(filled.taux_realisation_pct), 94);
  });
});
