import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { creerChaineActive } from './support/chaine-active.mjs';

describe('Migration 79 — Unification SQL PGlite (idempotence, avoirs, multi-sites)', () => {
  let db;
  let version;
  const CLIENT = '78787878-7878-4878-8878-787878787801';
  const AUTH_OWNER = '78787878-7878-4878-8878-787878787811';
  const SITE_A = '78787878-7878-4878-8878-787878787821';
  const SITE_B = '78787878-7878-4878-8878-787878787822';
  const ART_ID = '78787878-7878-4878-8878-787878787831';
  // Date dynamique (UTC, hier) : la fonction vendre_panier_complet refuse une
  // date de vente hors-ligne hors d'une fenetre de 7 jours par rapport à
  // aujourd'hui. Une date codée en dur devient rapidement hors fenetre et
  // casse le test — on reste donc constamment dans la fenetre valide.
  const TODAY = (() => {
    const d = new Date();
    d.setUTCDate(d.getUTCDate() - 1);
    return d.toISOString().slice(0, 10);
  })();

  before(async () => {
    const res = await creerChaineActive({ through: '79-zzz' });
    db = res.db;
    version = res.version;

    // Rejeu strictement idempotent de la migration 79
    const mig78 = await readFile(new URL('../supabase/79-phase1-m1-m2-m3-unification.sql', import.meta.url), 'utf8');
    await db.exec(mig78);

    await db.exec(`
      insert into auth.users (id, email, email_confirmed_at)
      values ('${AUTH_OWNER}', 'owner78@patisgest.dz', now())
      on conflict (id) do nothing;

      insert into public.clients (id, nom, encaisser_timbre_fiscal)
      values ('${CLIENT}', 'Atelier Test 78', false);

      insert into public.utilisateurs (auth_user_id, client_id, nom, email, role)
      values ('${AUTH_OWNER}', '${CLIENT}', 'Patron 78', 'owner78@patisgest.dz', 'proprietaire');

      insert into public.sites (id, client_id, nom, type) values
        ('${SITE_A}', '${CLIENT}', 'Boutique A', 'boutique'),
        ('${SITE_B}', '${CLIENT}', 'Boutique B', 'boutique');

      insert into public.articles (id, client_id, code, nom, unite, niveau, pv_ht, tva)
      values ('${ART_ID}', '${CLIENT}', 'PRD-78', 'Millefeuille 78', 'pce', 'produit', 200, 0);
    `);
  });

  after(async () => {
    if (db) await db.close();
  });

  test('app_schema_version >= 79 et restaurer_sauvegarde reste révoquée pour authenticated/anon', async () => {
    assert.ok(version >= 79, `attendu >= 79, reçu ${version}`);
    const privs = await db.query(`
      select
        has_function_privilege('anon', 'public.restaurer_sauvegarde(jsonb)', 'EXECUTE') as anon_exec,
        has_function_privilege('authenticated', 'public.restaurer_sauvegarde(jsonb)', 'EXECUTE') as auth_exec
    `);
    assert.equal(privs.rows[0].anon_exec, false);
    assert.equal(privs.rows[0].auth_exec, false);
  });

  test('vendre_panier et vendre_panier_fidelite délèguent au pipeline canonique vendre_panier_complet', async () => {
    const defPanier = (
      await db.query("select pg_get_functiondef('public.vendre_panier(uuid,jsonb,text,text)'::regprocedure) as d")
    ).rows[0].d;
    const defFid = (
      await db.query("select pg_get_functiondef('public.vendre_panier_fidelite(uuid,jsonb,text,text,text)'::regprocedure) as d")
    ).rows[0].d;
    assert.equal(defPanier.includes('vendre_panier_complet'), true);
    assert.equal(defFid.includes('vendre_panier_complet'), true);

    await db.exec(`select set_config('test.uid', '${AUTH_OWNER}', false); set role authenticated;`);
    const r = await db.query(
      "select public.vendre_panier($1, $2::jsonb, 'TKT-78-WRAP', 'especes') as r",
      [SITE_A, JSON.stringify([{ articleId: ART_ID, qte: 2 }])],
    );
    await db.exec('reset role');
    assert.equal(Number(r.rows[0].r.totalTTC), 400);
    assert.equal(r.rows[0].r.remiseDa, 0);
  });

  test('enregistrer_avoir_article applique 0 DA en échange et bloque tout cumul > total_ttc', async () => {
    await db.exec(`select set_config('test.uid', '${AUTH_OWNER}', false); set role authenticated;`);
    const sale = (
      await db.query(
        "select public.vendre_panier_complet($1, $2::jsonb, 'TKT-78-AVOIR', 'especes', 0, 0, null, '[]'::jsonb, null, null, null, $3::date) as r",
        [SITE_A, JSON.stringify([{ articleId: ART_ID, qte: 2 }]), TODAY],
      )
    ).rows[0].r;

    const echange = (
      await db.query(
        "select public.enregistrer_avoir_article($1, 'echange', 'Boite abimee', 1, $2) as r",
        [sale.sale_id, ART_ID],
      )
    ).rows[0].r;
    assert.equal(Number(echange.total_ttc), 0);

    // Simule un avoir déjà enregistré à 350 DA sur un ticket de 400 DA pour tester le plafond TTC strict
    await db.exec('reset role');
    await db.query(`
      insert into public.avoirs (client_id, vente_id, site_id, article_id, numero, mode, motif, qte, pu_ht, tva_pct, total_ht, total_ttc, acteur_id, acteur_email)
      values ('${CLIENT}', '${sale.sale_id}', '${SITE_A}', '${ART_ID}', 'AV-CAP-TEST', 'destruction', 'Test cap', 0.5, 700, 0, 350, 350, '${AUTH_OWNER}', 'owner78@patisgest.dz')
    `);

    await db.exec(`select set_config('test.uid', '${AUTH_OWNER}', false); set role authenticated;`);
    await assert.rejects(
      () => db.query(
        "select public.enregistrer_avoir_article($1, 'destruction', 'Depassement cap', 0.5, $2)",
        [sale.sale_id, ART_ID],
      ),
      /Cumul des avoirs|superieur au total encaisse/i,
    );
    await db.exec('reset role');
  });

  test('patisgest_synthese_jour_caisse ne duplique plus les cakes/cautions sans site_id en multi-boutiques', async () => {
    // Défensif : un échec du test précédent pourrait laisser le rôle en
    // `authenticated` et faire violer la RLS sur l'insertion de cakes.
    await db.exec('reset role');
    await db.query(`
      insert into public.cakes (client_id, numero, client_nom, telephone, date_event, nb_parts, prix_ht, acompte, statut, site_id, paiements, caution_mouvements)
      values (
        '${CLIENT}', 'CK-78-NULL', 'Client Cake Null Site', '0550112233', '${TODAY}'::date, 30, 10000, 3000, 'confirme', null,
        jsonb_build_array(jsonb_build_object('montant', 3000, 'type', 'acompte', 'mode', 'especes', 'date_dz', '${TODAY}')),
        jsonb_build_array(jsonb_build_object('montant', 1000, 'type', 'encaissement', 'mode', 'especes', 'date_dz', '${TODAY}'))
      );
    `);

    const sA = (await db.query("select public.patisgest_synthese_jour_caisse($1, $2, $3::date, 0, false) as r", [CLIENT, SITE_A, TODAY])).rows[0].r;
    const sB = (await db.query("select public.patisgest_synthese_jour_caisse($1, $2, $3::date, 0, false) as r", [CLIENT, SITE_B, TODAY])).rows[0].r;
    const sAll = (await db.query("select public.patisgest_synthese_jour_caisse($1, null, $2::date, 0, false) as r", [CLIENT, TODAY])).rows[0].r;

    // En multi-boutiques, les lignes sans site_id ne sont PAS comptées sur A ni sur B
    assert.equal(Number(sA.cakes_encaissements_especes_da), 0);
    assert.equal(Number(sB.cakes_encaissements_especes_da), 0);
    assert.equal(Number(sA.cautions_encaissees_especes_da), 0);
    assert.equal(Number(sB.cautions_encaissees_especes_da), 0);

    // En lecture consolidée (p_site_id = null), elles sont bien comptées UNE SEULE FOIS
    assert.equal(Number(sAll.cakes_encaissements_especes_da), 3000);
    assert.equal(Number(sAll.cautions_encaissees_especes_da), 1000);
    assert.equal(Number(sAll.ca_brut_ttc_da), Number(sAll.ventes_brut_ttc_da));
  });
});
