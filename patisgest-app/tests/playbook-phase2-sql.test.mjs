import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { creerChaineActive } from './support/chaine-active.mjs';

const OWNER_AUTH = '00000000-0000-4000-8000-000000000201';
const LABO_AUTH = '00000000-0000-4000-8000-000000000202';
const CLIENT_ID = '00000000-0000-4000-8000-000000000210';
const SITE_LAB = '00000000-0000-4000-8000-000000000220';
const SITE_SHOP = '00000000-0000-4000-8000-000000000221';
const FOUR_ID = '00000000-0000-4000-8000-000000000230';
const MAT_FARINE = '00000000-0000-4000-8000-000000000240';
const MAT_VANILLE = '00000000-0000-4000-8000-000000000241';
const MAT_BEURRE = '00000000-0000-4000-8000-000000000242';
const PROD_ECLAIR = '00000000-0000-4000-8000-000000000250';
const PROD_SURREND = '00000000-0000-4000-8000-000000000251';
const FAM_ECLAIR = '00000000-0000-4000-8000-000000000260';
const VER_ECLAIR = '00000000-0000-4000-8000-000000000261';
const FAM_SURREND = '00000000-0000-4000-8000-000000000262';
const VER_SURREND = '00000000-0000-4000-8000-000000000263';

async function asAuth(db, authUid, fn) {
  await db.exec('reset role');
  await db.query("select set_config('test.uid', $1, false)", [authUid ?? '']);
  await db.exec('set role authenticated');
  try {
    return await fn();
  } finally {
    await db.exec('reset role');
    await db.query("select set_config('test.uid', '', false)");
  }
}

describe('SQL Migration 80 — Invariants M4 / M5 / M7 en base PostgreSQL (PGlite)', () => {
  let db;
  let version;
  let fichiers;
  let today;

  before(async () => {
    const etat = await creerChaineActive({ through: '80-zzz' });
    db = etat.db;
    version = etat.version;
    fichiers = etat.fichiers;

    const d = await db.query("select (now() at time zone 'Africa/Algiers')::date::text d");
    today = d.rows[0].d;

    await db.query(
      `insert into auth.users(id, email) values ($1, 'owner-p2@test.local'), ($2, 'labo-p2@test.local')
       on conflict (id) do nothing`,
      [OWNER_AUTH, LABO_AUTH],
    );
    await db.query(
      `insert into public.clients(id, nom) values ($1, 'Patisserie Phase 2')
       on conflict (id) do nothing`,
      [CLIENT_ID],
    );
    await db.query(
      `insert into public.utilisateurs(auth_user_id, client_id, role, email, nom)
       values ($1, $3, 'proprietaire', 'owner-p2@test.local', 'Patron P2'),
              ($2, $3, 'labo', 'labo-p2@test.local', 'Labo P2')
       on conflict (auth_user_id) do nothing`,
      [OWNER_AUTH, LABO_AUTH, CLIENT_ID],
    );
    await db.query(
      `insert into public.sites(id, client_id, nom, type)
       values ($1, $3, 'Labo Central', 'laboratoire'),
              ($2, $3, 'Boutique Centre', 'boutique')
       on conflict (id) do nothing`,
      [SITE_LAB, SITE_SHOP, CLIENT_ID],
    );
    await db.query(
      `insert into public.equipe_sites(utilisateur_id, site_id)
       select id, $2 from public.utilisateurs where auth_user_id = $1
       on conflict do nothing`,
      [LABO_AUTH, SITE_LAB],
    );
    await db.query(
      `insert into public.fournisseurs(id, client_id, nom)
       values ($1, $2, 'Minoterie DZ')
       on conflict (id) do nothing`,
      [FOUR_ID, CLIENT_ID],
    );
    await db.query(
      `insert into public.articles(id, client_id, code, nom, niveau, unite, pv_ht, tva, alerte_jours)
       values
         ($1, $5, 'FAR-P2', 'Farine T45', 'matiere', 'kg', 5000, 0, 30),
         ($2, $5, 'VAN-P2', 'Vanille liquide', 'matiere', 'L', 9000, 0, 90),
         ($3, $5, 'BEU-P2', 'Beurre tourage', 'matiere', 'kg', 8000, 0, 30),
         ($4, $5, 'ECL-P2', 'Eclair chocolat', 'produit', 'pcs', 180, 9, 3),
         ($6, $5, 'SUR-P2', 'Tartelette sur-rendement', 'produit', 'pcs', 200, 9, 3)
       on conflict (id) do nothing`,
      [MAT_FARINE, MAT_VANILLE, MAT_BEURRE, PROD_ECLAIR, CLIENT_ID, PROD_SURREND],
    );
    await db.query(
      `insert into public.lots(client_id, article_id, site_id, numero, qte_init, qte_rest, pu, dlc, date_reception, bloque)
       values
         ($1, $2, $3, 'LOT-FAR-1', 100, 100, 100, ($4::date + 30), $4::date, false),
         ($1, $2, $3, 'LOT-FAR-2', 100, 100, 140, ($4::date + 60), $4::date, false),
         ($1, $2, $3, 'LOT-FAR-EXP', 50, 50, 900, ($4::date - 2), $4::date, false),
         ($1, $2, $3, 'LOT-FAR-BLK', 50, 50, 800, ($4::date + 30), $4::date, true)`,
      [CLIENT_ID, MAT_FARINE, SITE_LAB, today],
    );
    await db.query(
      `insert into public.recette_familles(id, client_id, code, nom, produit_id)
       values
         ($1, $3, 'REC-ECL', 'Recette Eclair', $4),
         ($2, $3, 'REC-SUR', 'Recette Sur-Rendement', $5)`,
      [FAM_ECLAIR, FAM_SURREND, CLIENT_ID, PROD_ECLAIR, PROD_SURREND],
    );
    // 100 pcs prévu, 100 kg farine @ 100 DA = 10 000 DA + MO 1 000 DA + énergie 1 000 DA = 12 000 DA total !
    await db.query(
      `insert into public.parametres_couts(client_id, taux_horaire, charges_pct)
       values ($1, 1000, 0)
       on conflict (client_id) do update set taux_horaire = 1000, charges_pct = 0`,
      [CLIENT_ID],
    );
    await db.query(
      `insert into public.recette_versions(id, client_id, famille_id, version, active, rendement_qte, rendement_unite, cuisson_perte_pct, mo_min, energie, emballage, frais_generaux, ingredients)
       values
         ($1, $3, $4, 1, true, 100, 'pcs', 0, 60, 1000, 0, 0, $6::jsonb),
         ($2, $3, $5, 1, true, 100, 'pcs', 0, 60, 1000, 0, 0, $6::jsonb)`,
      [
        VER_ECLAIR,
        VER_SURREND,
        CLIENT_ID,
        FAM_ECLAIR,
        FAM_SURREND,
        JSON.stringify([{ articleId: MAT_FARINE, q: 100, u: 'kg', parage: 0 }]),
      ],
    );
  });

  after(async () => {
    if (db) await db.close();
  });

  test('chaîne active >= 78 fichiers, version schéma >= 80 (contient migration 80)', () => {
    assert.ok(version >= 80, `version attendue >= 80, reçu ${version}`);
    assert.ok(fichiers.length >= 78, `nombre de fichiers attendu >= 78, reçu ${fichiers.length}`);
    assert.ok(fichiers.includes('80-phase2-m4-m5-m6-m7-unification.sql'));
  });

  test('M4 SQL : patisgest_convertir et suite_conversion_unite exacts + rejet incompatible', async () => {
    const convMgKg = await db.query(
      'select public.patisgest_convertir($1, 40, $2, $3)::float8 as q',
      [CLIENT_ID, 'mg', 'kg'],
    );
    assert.equal(convMgKg.rows[0].q, 0.00004);

    const convClMl = await db.query(
      'select public.suite_conversion_unite($1, $2)::float8 as f',
      ['cl', 'ml'],
    );
    assert.equal(convClMl.rows[0].f, 10);

    const convIncomp = await db.query(
      'select public.patisgest_convertir($1, 5, $2, $3) as q',
      [CLIENT_ID, 'kg', 'L'],
    );
    assert.equal(convIncomp.rows[0].q, null);

    await assert.rejects(
      db.query('select public.suite_conversion_unite($1, $2)', ['kg', 'L']),
      /incompatibles/i,
    );
  });

  test('M5 SQL : patisgest_cout_unitaire_article (CUMP actif, jamais pv_ht) + blocage labo + maj_prix_achat_matiere', async () => {
    const cump = (
      await db.query('select public.patisgest_cout_unitaire_article($1, $2, $3) as r', [
        CLIENT_ID,
        MAT_FARINE,
        SITE_LAB,
      ])
    ).rows[0].r;
    assert.equal(Number(cump.pu_da), 120); // (100*100 + 100*140)/200, bloqués & périmés exclus
    assert.equal(cump.source, 'cump_lots');

    // Article sans lot ni historique : doit retourner 0 ('inconnu'), JAMAIS pv_ht (9000)
    const unknown = (
      await db.query('select public.patisgest_cout_unitaire_article($1, $2, $3) as r', [
        CLIENT_ID,
        MAT_VANILLE,
        SITE_LAB,
      ])
    ).rows[0].r;
    assert.equal(Number(unknown.pu_da), 0);
    assert.equal(unknown.source, 'inconnu');

    // Confidentialité : `labo` ne peut pas exécuter patisgest_cout_unitaire_article
    await assert.rejects(
      asAuth(db, LABO_AUTH, () =>
        db.query('select public.patisgest_cout_unitaire_article($1, $2, $3)', [CLIENT_ID, MAT_FARINE, SITE_LAB]),
      ),
      /permission denied/i,
    );

    // maj_prix_achat_matiere ne modifie JAMAIS les lots historiques et propage fournisseur_id
    const maj = (
      await asAuth(db, OWNER_AUTH, () =>
        db.query('select public.maj_prix_achat_matiere($1, 185, $2) as r', [MAT_FARINE, FOUR_ID]),
      )
    ).rows[0].r;
    assert.equal(maj.lots_mis_a_jour, 0);
    assert.equal(maj.lots_historiques_preserves, true);
    const oldLot = await db.query(
      "select pu::float8 as pu from public.lots where client_id = $1 and numero = 'LOT-FAR-1'",
      [CLIENT_ID],
    );
    assert.equal(oldLot.rows[0].pu, 100);
    const hist = await db.query(
      'select fournisseur_id, pu::float8 as pu from public.historique_prix where client_id = $1 and article_id = $2',
      [CLIENT_ID, MAT_FARINE],
    );
    assert.equal(hist.rows[0].fournisseur_id, FOUR_ID);
    assert.equal(hist.rows[0].pu, 185);
  });

  test('M7 SQL : conservation exacte 80×120 + 20×120 = 12 000 DA & sur-rendement 110 @ 109.0909 DA', async () => {
    // 1. Cas perte : 100 kg farine @ 100 DA (FEFO LOT-FAR-1) = 10 000 + MO 1 000 + énergie 1 000 = 12 000 DA
    const of1 = (
      await asAuth(db, OWNER_AUTH, () =>
        db.query('select public.creer_of($1, $2, 100, $3::date, $4) as r', [
          VER_ECLAIR,
          SITE_LAB,
          today,
          `OF-LOSS-${randomUUID().slice(0, 6)}`,
        ]),
      )
    ).rows[0].r;
    const of1Id = of1.of_id ?? of1.id;
    await asAuth(db, OWNER_AUTH, () => db.query('select public.demarrer_of($1)', [of1Id]));
    const termLoss = (
      await asAuth(db, OWNER_AUTH, () =>
        db.query('select public.terminer_of_final($1, 80, $2, ($3::date + 3), true) as r', [
          of1Id,
          'LOT-ECL-LOSS',
          today,
        ]),
      )
    ).rows[0].r;

    assert.equal(Number(termLoss.cout_total_batch), 12000);
    assert.equal(Number(termLoss.cout_unitaire), 120);
    assert.equal(Number(termLoss.perte_qte), 20);
    assert.equal(termLoss.sur_rendement, false);
    assert.equal(80 * Number(termLoss.cout_unitaire) + 20 * Number(termLoss.cout_unitaire), 12000);

    // 2. Cas sur-rendement : recharger 100 kg @ 100 DA pour retrouver 12 000 DA exacts
    await db.query(
      `insert into public.lots(client_id, article_id, site_id, numero, qte_init, qte_rest, pu, dlc, date_reception, bloque)
       values ($1, $2, $3, 'LOT-FAR-SUR', 100, 100, 100, ($4::date + 10), $4::date, false)`,
      [CLIENT_ID, MAT_FARINE, SITE_LAB, today],
    );
    const of2 = (
      await asAuth(db, OWNER_AUTH, () =>
        db.query('select public.creer_of($1, $2, 100, $3::date, $4) as r', [
          VER_SURREND,
          SITE_LAB,
          today,
          `OF-SUR-${randomUUID().slice(0, 6)}`,
        ]),
      )
    ).rows[0].r;
    const of2Id = of2.of_id ?? of2.id;
    await asAuth(db, OWNER_AUTH, () => db.query('select public.demarrer_of($1)', [of2Id]));
    const termOver = (
      await asAuth(db, OWNER_AUTH, () =>
        db.query('select public.terminer_of_final($1, 110, $2, ($3::date + 3), true) as r', [
          of2Id,
          'LOT-SUR-110',
          today,
        ]),
      )
    ).rows[0].r;

    assert.equal(termOver.sur_rendement, true);
    assert.equal(Number(termOver.perte_qte), 0);
    assert.equal(Number(termOver.cout_total_batch), 12000);
    assert.equal(Number(termOver.cout_unitaire), 109.0909);
    assert.ok(Math.abs(110 * Number(termOver.cout_unitaire) - 12000) <= 0.05);
  });

  test('M7 SQL : confidentialité labo sur terminer_of_final + routage auto OF dans produire_lot_du_jour', async () => {
    const ofLabo = (
      await asAuth(db, LABO_AUTH, () =>
        db.query('select public.creer_of($1, $2, 10, $3::date, $4) as r', [
          VER_ECLAIR,
          SITE_LAB,
          today,
          `OF-LABO-${randomUUID().slice(0, 6)}`,
        ]),
      )
    ).rows[0].r;
    const ofLaboId = ofLabo.of_id ?? ofLabo.id;
    await asAuth(db, LABO_AUTH, () => db.query('select public.demarrer_of($1)', [ofLaboId]));
    const termLabo = (
      await asAuth(db, LABO_AUTH, () =>
        db.query('select public.terminer_of_final($1, 10, $2, ($3::date + 3), true) as r', [
          ofLaboId,
          'LOT-LABO-10',
          today,
        ]),
      )
    ).rows[0].r;

    for (const secretKey of [
      'cout_unitaire',
      'cout_estime',
      'cout_total_batch',
      'cout_mo',
      'cout_manquants',
      'manquant_valorise',
    ]) {
      assert.equal(secretKey in termLabo, false, `clé secrète exposée au rôle labo : ${secretKey}`);
    }

    // produire_lot_du_jour avec p_deduire_matieres = false doit quand même router via OF si recette active !
    const autoOf = (
      await asAuth(db, LABO_AUTH, () =>
        db.query('select public.produire_lot_du_jour($1, $2, 5, $3::date, null, false, $4, $5) as r', [
          PROD_ECLAIR,
          SITE_LAB,
          today,
          'matin',
          `AUTO-${randomUUID().slice(0, 6)}`,
        ]),
      )
    ).rows[0].r;
    assert.equal(autoOf.via_of, true);
    assert.equal(autoOf.deduit_matieres, true);
    assert.ok(autoOf.of_id);
    assert.ok(autoOf.lot_id);
    assert.ok(autoOf.dlc);
  });
});
