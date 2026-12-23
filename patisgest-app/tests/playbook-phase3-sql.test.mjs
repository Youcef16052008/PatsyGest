import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { creerChaineActive } from './support/chaine-active.mjs';

const CLIENT_ID = '33333333-3333-4333-8333-333333333001';
const OWNER_AUTH = '33333333-3333-4333-8333-333333333002';
const VENDEUR_AUTH = '33333333-3333-4333-8333-333333333003';
const SITE_LAB = '33333333-3333-4333-8333-333333333010';
const SITE_SHOP = '33333333-3333-4333-8333-333333333011';
const ART_CAKE = '33333333-3333-4333-8333-333333333020';
const ART_ECLAIR = '33333333-3333-4333-8333-333333333021';
const ART_FARINE = '33333333-3333-4333-8333-333333333022';
const FAM_CAKE = '33333333-3333-4333-8333-333333333030';
const VER_CAKE = '33333333-3333-4333-8333-333333333031';
const SUBDOMAIN = 'maison-phase3-dz';

function pad2(n) {
  return String(n).padStart(2, '0');
}

function addDaysIso(baseIso, days) {
  const [y, m, d] = baseIso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

async function setAuthUid(db, uid) {
  await db.query(`select set_config('test.uid', $1, false)`, [uid ?? '']);
}

describe('Phase 3 — SQL Migration 81 (PGlite chaîne active complète)', () => {
  let db;
  let version;
  let fichiers;
  let today;

  before(async () => {
    const etat = await creerChaineActive({ through: '81-zzz' });
    db = etat.db;
    version = etat.version;
    fichiers = etat.fichiers;
    const t = await db.query(`select (now() at time zone 'Africa/Algiers')::date::text as d`);
    today = t.rows[0].d;

    await db.exec(`
      create or replace function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('test.uid', true), '')::uuid
      $$;
    `);

    await db.query(`insert into public.clients(id, nom) values ($1, 'Maison Phase 3') on conflict (id) do nothing`, [CLIENT_ID]);
    await db.query(
      `insert into public.utilisateurs(auth_user_id, client_id, email, role)
       values ($1, $3, 'patron@phase3.dz', 'proprietaire'),
              ($2, $3, 'vendeur@phase3.dz', 'vendeur')
       on conflict (auth_user_id) do nothing`,
      [OWNER_AUTH, VENDEUR_AUTH, CLIENT_ID],
    );
    await db.query(
      `insert into public.sites(id, client_id, nom, type, subdomain, publication)
       values ($1, $3, 'Labo Central', 'laboratoire', null, 'brouillon'),
              ($2, $3, 'Boutique Alger', 'boutique', $4, 'publiee')
       on conflict (id) do nothing`,
      [SITE_LAB, SITE_SHOP, CLIENT_ID, SUBDOMAIN],
    );
    await db.query(
      `insert into public.articles(id, client_id, code, nom, niveau, unite, pv_ht, tva, alerte_jours)
       values
         ($1, $4, 'CK-P3', 'Cake Mariage', 'produit', 'pcs', 10000, 0, 5),
         ($2, $4, 'ECL-P3', 'Eclair Vanille', 'produit', 'pcs', 200, 0, 3),
         ($3, $4, 'FAR-P3', 'Farine Phase 3', 'matiere', 'kg', 100, 0, 60)
       on conflict (id) do nothing`,
      [ART_CAKE, ART_ECLAIR, ART_FARINE, CLIENT_ID],
    );
    await db.query(
      `insert into public.recette_familles(id, client_id, code, nom, produit_id, visible_vitrine)
       values ($1, $2, 'FAM-CK3', 'Cake Mariage Royale', $3, true)
       on conflict (id) do nothing`,
      [FAM_CAKE, CLIENT_ID, ART_CAKE],
    );
    await db.query(
      `insert into public.recette_versions(id, client_id, famille_id, version, active, rendement_qte, rendement_unite, cuisson_perte_pct, mo_min, energie, emballage, frais_generaux, ingredients)
       values ($1, $2, $3, 1, true, 1, 'pcs', 0, 30, 0, 0, 0, $4::jsonb)
       on conflict (id) do nothing`,
      [VER_CAKE, CLIENT_ID, FAM_CAKE, JSON.stringify([{ articleId: ART_FARINE, q: 1, u: 'kg', parage: 0 }])],
    );
  });

  after(async () => {
    if (db) await db.close();
  });

  test('chaîne active >= 79 fichiers, version schéma >= 81', () => {
    assert.ok(version >= 81, `version >= 81 attendue, reçu ${version}`);
    assert.ok(fichiers.length >= 79, `>= 79 fichiers attendus, reçu ${fichiers.length}`);
    assert.ok(fichiers.includes('81-phase3-m8-m9-m11-m14-m15-unification.sql'));
  });

  test('M8 SQL : editer_cake synchronise date_prevue + snapshot sur OF planifié lié', async () => {
    await setAuthUid(db, OWNER_AUTH);
    const created = await db.query(
      `select public.creer_cake_production(
         'Amine B.', '0550123456', $1::date, 20, 10000, '[]'::jsonb,
         'Note initiale', true, $2::uuid, $3::uuid, 1
       ) as res`,
      [addDaysIso(today, 5), VER_CAKE, SITE_LAB],
    );
    const cakeId = created.rows[0].res.cake_id;

    // Acompte 4 000 DA (40% >= 30%) + frais livraison 1 500 + caution 5 000
    const payRes = await db.query(
      `select public.evoluer_cake_detail($1::uuid, 'payer', 4000, 'especes', $2::uuid, 1500, 5000, 'conserve') as res`,
      [cakeId, SITE_SHOP],
    );
    assert.equal(Number(payRes.rows[0].res.balance), 7500, '10 000 + 1 500 - 4 000 = 7 500 (caution 5 000 exclue)');

    const confRes = await db.query(
      `select public.evoluer_cake_detail($1::uuid, 'confirme', null, 'especes', $2::uuid, 1500, 5000, 'conserve') as res`,
      [cakeId, SITE_SHOP],
    );
    const ofId = confRes.rows[0].res.of_id;
    assert.ok(ofId);

    const newDate = addDaysIso(today, 8);
    const edited = await db.query(
      `select public.editer_cake(
         $1::uuid, 'Amine Benali', '0550998877', $2::date, 35, 12000, 0,
         'Sans arachides - inscription Joyeux Mariage', '[]'::jsonb
       ) as res`,
      [cakeId, newDate],
    );
    assert.equal(edited.rows[0].res.of_synced, true);
    assert.equal(Number(edited.rows[0].res.ttc), 13500, '12 000 + 1 500 livraison = 13 500');

    const ofRow = await db.query(
      `select date_prevue::text as d, snapshot from public.ordres_fabrication where id = $1`,
      [ofId],
    );
    assert.equal(ofRow.rows[0].d, newDate);
    assert.equal(ofRow.rows[0].snapshot.client_nom, 'Amine Benali');
    assert.equal(Number(ofRow.rows[0].snapshot.nb_parts), 35);
    assert.equal(ofRow.rows[0].snapshot.notes, 'Sans arachides - inscription Joyeux Mariage');
  });

  test('M9 SQL : plafond_commandes_jour = 2 bloque la 3e commande sur D1 et autorise D2', async () => {
    await setAuthUid(db, VENDEUR_AUTH);
    await assert.rejects(
      () => db.query(`select public.configurer_capacite_vitrine(2)`),
      /proprietaire/i,
    );

    await setAuthUid(db, OWNER_AUTH);
    const cfg = await db.query(`select public.configurer_capacite_vitrine(2) as res`);
    assert.equal(cfg.rows[0].res.plafond_commandes_jour, 2);

    const d1 = addDaysIso(today, 20);
    const d2 = addDaysIso(today, 21);

    const o1 = await db.query(
      `select public.patisgest_demander_commande($1, 'Cake Mariage Royale', 'Client 1', '0551000001', $2::date, 10, 'Note 1', 'vitrine-key-p3-001') as res`,
      [SUBDOMAIN, d1],
    );
    const o2 = await db.query(
      `select public.patisgest_demander_commande($1, 'Cake Mariage Royale', 'Client 2', '0551000002', $2::date, 12, 'Note 2', 'vitrine-key-p3-002') as res`,
      [SUBDOMAIN, d1],
    );
    assert.ok(o1.rows[0].res.code_suivi);
    assert.ok(o2.rows[0].res.code_suivi);

    await assert.rejects(
      () =>
        db.query(
          `select public.patisgest_demander_commande($1, 'Cake Mariage Royale', 'Client 3', '0551000003', $2::date, 15, 'Note 3', 'vitrine-key-p3-003')`,
          [SUBDOMAIN, d1],
        ),
      /Complet|الموعد مكتمل|Fully booked/i,
    );

    const oNext = await db.query(
      `select public.patisgest_demander_commande($1, 'Cake Mariage Royale', 'Client 4', '0551000004', $2::date, 15, 'Lendemain', 'vitrine-key-p3-004') as res`,
      [SUBDOMAIN, d2],
    );
    assert.ok(oNext.rows[0].res.code_suivi);
  });

  test('M11 SQL : patisgest_sig_mensuel réconcilie les flux réels, exclut patron/echange/caution et gère CA=0', async () => {
    await setAuthUid(db, VENDEUR_AUTH);
    await assert.rejects(
      () => db.query(`select public.patisgest_sig_mensuel('2026-12', null)`),
      /proprietaire/i,
    );

    await setAuthUid(db, OWNER_AUTH);

    // Mois vide -> strictement 0 (pas de NaN/Infinity)
    const empty = await db.query(`select public.patisgest_sig_mensuel('2020-01', null) as res`);
    assert.equal(Number(empty.rows[0].res.ca_net_ttc), 0);
    assert.equal(Number(empty.rows[0].res.point_mort_jour_da), 0);
    assert.equal(Number(empty.rows[0].res.ebe_da), 0);

    // Données contrôlées sur 2026-06
    const mois = '2026-06';
    const d = '2026-06-15';
    const venteRes = await db.query(
      `insert into public.ventes(client_id, site_id, numero, ticket, date_vente, source, total_ht, total_ttc)
       values ($1, $2, 'V-SIG-1', 'T-SIG-1', $3::date, 'caisse', 10000, 10000)
       returning id`,
      [CLIENT_ID, SITE_SHOP, d],
    );
    const venteId = venteRes.rows[0].id;

    // Avoir financier 1 000 DA (déduit) + avoir échange 500 DA (exclu)
    await db.query(
      `insert into public.avoirs(client_id, vente_id, site_id, article_id, numero, qte, pu_ht, tva_pct, total_ht, total_ttc, mode, motif, cree_le)
       values
         ($1, $2, $3, $4, 'AV-SIG-1', 1, 1000, 0, 1000, 1000, 'destruction', 'Produit abime', '2026-06-15T12:00:00Z'),
         ($1, $2, $3, $4, 'AV-SIG-2', 1, 500, 0, 500, 500, 'echange', 'Echange client', '2026-06-15T13:00:00Z')`,
      [CLIENT_ID, venteId, SITE_SHOP, ART_ECLAIR],
    );

    // Cake paiement 3 000 DA + caution 2 000 DA (caution exclue)
    await db.query(
      `insert into public.cakes(client_id, site_id, numero, client_nom, date_event, nb_parts, options, prix_ht, acompte, statut, cgv, paiements)
       values ($1, $2, 'CK-SIG-1', 'Sonia', $3::date, 10, '[]'::jsonb, 3000, 3000, 'acompte', true, $4::jsonb)`,
      [
        CLIENT_ID,
        SITE_SHOP,
        d,
        JSON.stringify([
          { date_dz: d, type: 'acompte', montant: 3000, mode: 'especes', site_id: SITE_SHOP },
          { date_dz: d, type: 'caution_recue', montant: 2000, mode: 'especes', site_id: SITE_SHOP },
        ]),
      ],
    );

    // Sorties tiroir : achat_marche 800 (compté) + retrait_patron 5 000 (exclu)
    await db.query(
      `insert into public.sorties_tiroir(id, client_id, site_id, date_sortie, categorie, montant_da, libelle)
       values
         ('st-sig-1', $1, $2, $3::date, 'achat_marche', 800, 'Oeufs frais'),
         ('st-sig-2', $1, $2, $3::date, 'retrait_patron', 5000, 'Retrait patron')`,
      [CLIENT_ID, SITE_SHOP, d],
    );

    // Perte stock 400 DA
    await db.query(
      `insert into public.mouvements(client_id, article_id, site_id, type, qte, pu, ref, motif, date_mvt)
       values ($1, $2, $3, 'perte', -4, 100, 'PERTE-1', 'Casse vitrine', $4::date)`,
      [CLIENT_ID, ART_ECLAIR, SITE_SHOP, d],
    );

    // Facture charge loyer 2 000 DA
    await db.query(
      `insert into public.charges_factures(client_id, site_id, date_facture, categorie, organisme, montant_da)
       values ($1, $2, $3::date, 'loyer', 'Proprietaire local', 2000)`,
      [CLIENT_ID, SITE_SHOP, d],
    );

    const sigRes = await db.query(`select public.patisgest_sig_mensuel($1, $2::uuid) as res`, [mois, SITE_SHOP]);
    const sig = sigRes.rows[0].res;
    // CA net = 10 000 (ventes) + 3 000 (cake hors caution) - 1 000 (avoir hors echange) = 12 000
    assert.equal(Number(sig.ca_ventes_ttc), 10000);
    assert.equal(Number(sig.ca_cakes_encaissements_ttc), 3000);
    assert.equal(Number(sig.avoirs_ttc), 1000);
    assert.equal(Number(sig.ca_net_ttc), 12000);
    assert.equal(Number(sig.sorties_tiroir_charges_da), 800);
    assert.equal(Number(sig.pertes_stock_da), 400);
    assert.equal(Number(sig.charges_factures_da), 2000);
    // EBE = 12 000 - 400 (pertes) - 800 (tiroir) - 2 000 (factures) = 8 800
    assert.equal(Number(sig.ebe_da), 8800);
    assert.ok(Number.isFinite(Number(sig.point_mort_jour_da)));
  });
});
