import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { creerChaineActive } from './support/chaine-active.mjs';
import { ORDRE_RESTAURATION, colonneTenant } from '../src/lib/sauvegarde.ts';
import { entriesFromProdLots } from '../src/lib/daily-production.ts';

const C = randomUUID();
const C2 = randomUUID();
const SHOP = randomUUID();
const LAB = randomUUID();
const OTHER_SHOP = randomUUID();
const OWNER = randomUUID();
const SELLER = randomUUID();
const BAKER = randomUUID();
const OUTSIDER = randomUUID();
const UO = randomUUID();
const US = randomUUID();
const UB = randomUUID();
const UX = randomUUID();

async function as(db, uid, work) {
  await db.exec('reset role');
  await db.query("select set_config('test.uid', $1, false)", [uid === 'service_role' ? '' : uid ?? '']);
  await db.exec(uid === null ? 'set role anon' : uid === 'service_role' ? 'set role service_role' : 'set role authenticated');
  try {
    return await work();
  } finally {
    await db.exec('reset role');
    await db.query("select set_config('test.uid', '', false)");
  }
}

test('entriesFromProdLots : conversion pure des lots PROD-% vers entrées Production du jour', () => {
  const rows = [
    { id: 'l1', article_id: 'a1', numero: 'PROD-20261201-AB12', qte_init: 12, date_reception: '2026-11-30', created_at: '2026-12-01T06:15:00Z' },
    { id: 'l2', article_id: 'a2', numero: 'PROD-JOUR-CD34', qte_init: '8', date_reception: '2026-12-01', created_at: null },
    { id: 'l3', article_id: 'a3', numero: 'PROD-20261201-EF56', qte_init: 0, date_reception: '2026-12-01', created_at: null },
  ];
  const entries = entriesFromProdLots(rows);
  assert.equal(entries.length, 2);
  assert.deepEqual(entries[0], {
    id: 'l1',
    date: '2026-12-01',
    articleId: 'a1',
    qtyProduced: 12,
    note: 'PROD-20261201-AB12',
    recordedAt: '2026-12-01T06:15:00Z',
  });
  assert.equal(entries[1].date, '2026-12-01');
  assert.equal(entries[1].qtyProduced, 8);
});

test('Migration 63 : alerte_jours, retrait comptoir en perte, téléphone équipe et restauration complète 38 tables', async (t) => {
  const { db, version } = await creerChaineActive();
  const sql63 = await readFile(new URL('../supabase/63-cohesion-sauvegarde-et-liaisons.sql', import.meta.url), 'utf8');
  try {
    assert.ok(version >= 63, `version attendue >= 63, reçu ${version}`);
    // Idempotence : rejouer 63 sans erreur.
    await db.exec(sql63);

    await db.exec(`
      insert into auth.users(id, email) values
        ('${OWNER}', 'owner63@example.test'),
        ('${SELLER}', 'seller63@example.test'),
        ('${BAKER}', 'baker63@example.test'),
        ('${OUTSIDER}', 'outsider63@example.test');
      insert into clients(id, nom) values
        ('${C}', 'Pâtisserie 63'),
        ('${C2}', 'Autre Pâtisserie');
      insert into sites(id, client_id, nom, type) values
        ('${SHOP}', '${C}', 'Boutique Principale', 'boutique'),
        ('${LAB}', '${C}', 'Laboratoire', 'laboratoire'),
        ('${OTHER_SHOP}', '${C2}', 'Boutique Autre', 'boutique');
      insert into utilisateurs(id, client_id, auth_user_id, email, nom, role) values
        ('${UO}', '${C}', '${OWNER}', 'owner63@example.test', 'Patron 63', 'proprietaire'),
        ('${US}', '${C}', '${SELLER}', 'seller63@example.test', 'Vendeuse 63', 'vendeur'),
        ('${UB}', '${C}', '${BAKER}', 'baker63@example.test', 'Chef Labo 63', 'labo'),
        ('${UX}', '${C2}', '${OUTSIDER}', 'outsider63@example.test', 'Autre Patron', 'proprietaire');
      insert into equipe_sites(utilisateur_id, site_id) values
        ('${US}', '${SHOP}'),
        ('${UB}', '${SHOP}');
    `);

    const prodId = randomUUID();
    const otherProdId = randomUUID();
    const supplierId = randomUUID();
    const today = (await db.query("select to_char((now() at time zone 'Africa/Algiers')::date, 'YYYY-MM-DD') d")).rows[0].d;

    await db.exec(`
      insert into fournisseurs(id, client_id, nom) values ('${supplierId}', '${C}', 'Moulin DZ');
      insert into articles(id, client_id, code, nom, niveau, unite, seuil, pv_ht, tva, origine) values
        ('${prodId}', '${C}', 'TARTE-CIT', 'Tarte citron', 'produit', 'pcs', 4, 350, 0, 'revente'),
        ('${otherProdId}', '${C2}', 'AUTRE-1', 'Autre gâteau', 'produit', 'pcs', 2, 200, 0, 'revente');
    `);

    await t.test('alerte_jours & definir_alerte_article : défaut 7, bornes 0..365, labo_articles et préservation pv_ht', async () => {
      const def = (await db.query('select alerte_jours from public.articles where id = $1', [prodId])).rows[0];
      assert.equal(def.alerte_jours, 7);

      await assert.rejects(
        () => db.query('update public.articles set alerte_jours = -1 where id = $1', [prodId]),
        /check|alerte_jours/i,
      );
      await assert.rejects(
        () => db.query('update public.articles set alerte_jours = 366 where id = $1', [prodId]),
        /check|alerte_jours/i,
      );

      // Vendeur refusé sur definir_alerte_article
      await as(db, SELLER, async () => {
        await assert.rejects(
          () => db.query('select public.definir_alerte_article($1, 6, 3)', [prodId]),
          /proprietaire ou laboratoire/i,
        );
      });

      // Le labo met à jour seuil + alerte_jours via la RPC ; pv_ht doit rester intact à 350.
      await as(db, BAKER, async () => {
        const res = (await db.query('select public.definir_alerte_article($1, 6, 3) r', [prodId])).rows[0].r;
        assert.equal(Number(res.seuil), 6);
        assert.equal(res.alerte_jours, 3);
        const vue = await db.query('select alerte_jours, seuil from public.labo_articles where id = $1', [prodId]);
        assert.equal(vue.rows.length, 1);
        assert.equal(vue.rows[0].alerte_jours, 3);
        assert.equal(Number(vue.rows[0].seuil), 6);
      });

      const after = (await db.query('select pv_ht, alerte_jours from public.articles where id = $1', [prodId])).rows[0];
      assert.equal(Number(after.pv_ht), 350);
      assert.equal(after.alerte_jours, 3);
    });

    await t.test('retirer_stock_boutique_perte : verrouille les lots, trace en mouvements(perte) + audit, refuse vendeur et hors-périmètre', async () => {
      const lotShop = randomUUID();
      const lotLab = randomUUID();
      await db.exec(`
        insert into lots(id, client_id, article_id, site_id, numero, qte_init, qte_rest, pu, date_reception, dlc) values
          ('${lotShop}', '${C}', '${prodId}', '${SHOP}', 'LOT-SHOP-63-A', 10, 4, 0, '${today}', '${today}'),
          ('${lotLab}', '${C}', '${prodId}', '${LAB}', 'LOT-LAB-63-B', 10, 5, 0, '${today}', '${today}');
      `);

      // Vendeur refusé
      await as(db, SELLER, async () => {
        await assert.rejects(
          () => db.query("select public.retirer_stock_boutique_perte($1, $2, 'Test vendeur')", [prodId, SHOP]),
          /Role non autorise/i,
        );
      });

      // Labo non affecté à LAB -> refusé sur LAB
      await as(db, BAKER, async () => {
        await assert.rejects(
          () => db.query("select public.retirer_stock_boutique_perte($1, $2, 'Hors site')", [prodId, LAB]),
          /Site non autorise/i,
        );
      });

      // Labo autorisé sur SHOP -> met à 0, bloque, crée un mouvement 'perte' et audite
      const res = await as(db, BAKER, async () => {
        const r = await db.query(
          "select public.retirer_stock_boutique_perte($1, $2, 'Invendus veille') r",
          [prodId, SHOP],
        );
        return r.rows[0].r;
      });
      assert.equal(res.lots, 1);
      assert.equal(Number(res.quantite_retiree), 4);

      const lotRow = (await db.query('select qte_rest, bloque, bloque_motif from public.lots where id = $1', [lotShop])).rows[0];
      assert.equal(Number(lotRow.qte_rest), 0);
      assert.equal(lotRow.bloque, true);
      assert.equal(lotRow.bloque_motif, 'Invendus veille');

      const mvt = (await db.query(
        "select type, qte, motif from public.mouvements where client_id = $1 and lot_id = $2 and type = 'perte'",
        [C, lotShop],
      )).rows;
      assert.equal(mvt.length, 1);
      assert.equal(Number(mvt[0].qte), -4);

      const aud = (await db.query(
        "select action from public.journal_audit where client_id = $1 and action = 'retrait_comptoir_perte'",
        [C],
      )).rows;
      assert.equal(aud.length, 1);

      // Le lot du LAB n'a pas été touché
      const labRow = (await db.query('select qte_rest from public.lots where id = $1', [lotLab])).rows[0];
      assert.equal(Number(labRow.qte_rest), 5);
    });

    await t.test('téléphone contact équipe & lecture acces_equipe : propriétaire écrit, employé bloqué lit le téléphone uniquement', async () => {
      await as(db, OWNER, async () => {
        await db.query("select public.patisgest_definir_telephone_equipe('+213 550 11 22 33')");
        await db.query(
          `insert into public.acces_equipe(client_id, email, role, nom, boutique_nom, actif, horaire_actif, horaire_debut, horaire_fin, premiere_connexion_approuvee)
           values ($1, 'seller63@example.test', 'vendeur', 'Vendeuse 63', 'Boutique Principale', false, true, '08:00', '19:00', true)`,
          [C],
        );
        const res = (await db.query('select public.patisgest_lister_acces_equipe() r')).rows[0].r;
        assert.equal(res.owner_phone, '+213 550 11 22 33');
        assert.equal(res.accounts.length, 1);
        assert.equal(res.accounts[0].email, 'seller63@example.test');
      });

      // Vendeur bloqué peut lire le numéro du propriétaire pour demander l'ouverture
      await as(db, SELLER, async () => {
        const res = (await db.query('select public.patisgest_contact_acces_equipe() r')).rows[0].r;
        assert.equal(res.owner_phone, '+213 550 11 22 33');
        await assert.rejects(
          () => db.query("select public.patisgest_definir_telephone_equipe('0000')"),
          /proprietaire/i,
        );
        await assert.rejects(
          () => db.query('select public.patisgest_lister_acces_equipe()'),
          /proprietaire/i,
        );
      });

      // Un autre établissement ne voit pas le numéro du tenant C
      await as(db, OUTSIDER, async () => {
        const res = (await db.query('select public.patisgest_contact_acces_equipe() r')).rows[0].r;
        assert.equal(res.owner_phone, '');
      });
    });

    await t.test('sauvegarde & restauration complète : aller-retour fidèle sans duplication recettes_libres et blocage inter-tenant', async () => {
      // Peuple les tables ajoutées (41, 45, 46, 48, 51, 59, 62)
      const venteId = randomUUID();
      const avoirId = randomUUID();
      const creditId = randomUUID();
      const recetteLibreId = randomUUID();
      const notifId = randomUUID();
      const alertConnId = randomUUID();
      const pointageId = randomUUID();
      const detteId = randomUUID();
      const vitrineAlertId = randomUUID();
      const bonId = randomUUID();
      const crmClientId = randomUUID();
      const bcId = randomUUID();

      await db.exec(`
        insert into ventes(id, client_id, site_id, numero, ticket, date_vente, total_ht, total_ttc, source, mode_paiement, lignes) values
          ('${venteId}', '${C}', '${SHOP}', 'V-63-1', 'TK-63-1', '${today}', 350, 350, 'caisse', 'especes', '[]'::jsonb);
        insert into avoirs(id, client_id, vente_id, site_id, article_id, numero, qte, pu_ht, tva_pct, total_ht, total_ttc, mode, motif) values
          ('${avoirId}', '${C}', '${venteId}', '${SHOP}', '${prodId}', 'AV-63-1', 1, 100, 0, 100, 100, 'destruction', 'Erreur commande');
        insert into credits_clients(id, client_id, nom_debiteur, montant_total_da, montant_regle_da, statut, vente_id) values
          ('${creditId}', '${C}', 'Café El Bahia', 1200, 200, 'ouvert', '${venteId}');
        insert into notifications_patron(id, client_id, type, severite, cible_type, nom_produit, prix_saisi_da, message) values
          ('${notifId}', '${C}', 'nouveau_prix_employe', 'info', 'nouveau_produit', 'Éclair choco', 180, 'Proposition test');
        insert into connectivite_alertes(id, client_id, utilisateur_id, role, statut) values
          ('${alertConnId}', '${C}', '${UO}', 'proprietaire', 'envoye');
        insert into sig_configurations(client_id, config, objectifs, solde_banque_da) values
          ('${C}', '{"loyer":45000}'::jsonb, '{"ca":500000}'::jsonb, 120000);
        insert into sig_snapshots(client_id, mois, data) values
          ('${C}', '2026-12-01', '{"ca":150000,"ebe":25000}'::jsonb);
        insert into pointages_avances(id, client_id, site_id, date_pointage, employe_nom, role_employe, statut, salaire_jour_da, avance_da) values
          ('${pointageId}', '${C}', '${SHOP}', '${today}', 'Karim', 'labo', 'present', 2500, 500);
        insert into bons_commande(id, client_id, fournisseur_id, numero, statut, lignes) values
          ('${bcId}', '${C}', '${supplierId}', 'BC-63-1', 'commande', '[]'::jsonb);
        insert into dettes_fournisseurs(id, client_id, data) values
          ('${detteId}', '${C}', '{"fournisseur":"Moulin DZ","montantDuDa":20000}'::jsonb);
        insert into alertes_vitrine(id, client_id, site_id, article_id, quantite, statut, cree_par) values
          ('${vitrineAlertId}', '${C}', '${SHOP}', '${prodId}', 6, 'en_attente', '${OWNER}');
        insert into bons_transfert_signes(id, client_id, from_site_id, to_site_id, data) values
          ('${bonId}', '${C}', '${LAB}', '${SHOP}', '{"numero":"BT-63-1","statut":"en_transit"}'::jsonb);
        insert into crm_clients(id, client_id, nom, telephone, visites, total_depense_da, points) values
          ('${crmClientId}', '${C}', 'Nadia', '213550998877', 3, 1800, 18);
        insert into crm_ventes(vente_id, client_id, crm_id, montant_da) values
          ('${venteId}', '${C}', '${crmClientId}', 350);
      `);

      // Insère une recette libre (le trigger lier_recette_catalogue crée 1 article + 1 famille + 1 version)
      await db.query(
        `insert into recettes_libres(id, client_id, nom, parts, prix_vente_da, ingredients)
         values ($1, $2, 'Mille-feuille maison', 10, 250, '[]'::jsonb)`,
        [recetteLibreId, C],
      );

      const articlesBefore = Number((await db.query('select count(*) n from articles where client_id = $1', [C])).rows[0].n);
      const famillesBefore = Number((await db.query('select count(*) n from recette_familles where client_id = $1', [C])).rows[0].n);

      // Construit un dump complet des 39 tables de ORDRE_RESTAURATION
      const dumpTables = [];
      for (const table of ORDRE_RESTAURATION) {
        const col = colonneTenant(table);
        const rows = (await db.query(`select * from public.${table} where ${col} = $1`, [C])).rows;
        if (table === 'connectivite_alertes') {
          // Simule un ancien utilisateur supprimé depuis : la restauration doit mettre utilisateur_id à NULL proprement.
          for (const row of rows) row.utilisateur_id = randomUUID();
        }
        dumpTables.push({ table, lignes: rows });
      }
      const dump = {
        format: 'patisgest-sauvegarde',
        version: 1,
        client_id: C,
        tables: dumpTables,
      };

      // Vide les tables enfants du tenant C (ordre inverse FK) pour prouver une vraie restauration depuis zéro
      for (const table of [...ORDRE_RESTAURATION].reverse()) {
        if (table === 'clients') continue;
        await db.query(`delete from public.${table} where client_id = $1`, [C]);
      }

      // 76 révoque la façade publique, même pour le propriétaire. Le serveur utilise service_role.
      await as(db, OWNER, async () => assert.rejects(db.query('select public.restaurer_sauvegarde($1::jsonb)', [JSON.stringify(dump)]), /permission denied/));
      const summary = await as(db, 'service_role', async () => {
        const r = await db.query('select public.patisgest_restaurer_sauvegarde_admin($1::jsonb,$2::uuid,true) r', [JSON.stringify(dump), OWNER]);
        return r.rows[0].r;
      });
      assert.equal(Number(summary.insere.sig_configurations), 1);
      assert.equal(Number(summary.insere.crm_ventes), 1);
      assert.equal(Number(summary.insere.pointages_avances), 1);
      assert.equal(Number(summary.insere.recettes_libres), 1);
      assert.equal(Number(summary.insere.acces_equipe), 1);

      // Vérifie qu'aucune duplication n'a eu lieu sur articles / recette_familles
      const articlesAfter = Number((await db.query('select count(*) n from articles where client_id = $1', [C])).rows[0].n);
      const famillesAfter = Number((await db.query('select count(*) n from recette_familles where client_id = $1', [C])).rows[0].n);
      assert.equal(articlesAfter, articlesBefore, 'recettes_libres ne doit pas dupliquer les articles à la restauration');
      assert.equal(famillesAfter, famillesBefore, 'recettes_libres ne doit pas dupliquer recette_familles à la restauration');

      // Vérifie que le verrou interne a bien été nettoyé
      const lockCount = Number((await db.query('select count(*) n from public.patisgest_restauration_lock')).rows[0].n);
      assert.equal(lockCount, 0);

      // Vérifie les données clés restaurées
      assert.equal((await db.query('select alerte_jours from articles where id = $1', [prodId])).rows[0].alerte_jours, 3);
      assert.equal(Number((await db.query('select solde_banque_da from sig_configurations where client_id = $1', [C])).rows[0].solde_banque_da), 120000);
      assert.equal((await db.query('select count(*) n from sig_snapshots where client_id = $1', [C])).rows[0].n, 1);
      assert.equal((await db.query('select count(*) n from crm_ventes where client_id = $1', [C])).rows[0].n, 1);
      assert.equal((await db.query('select count(*) n from pointages_avances where client_id = $1', [C])).rows[0].n, 1);
      assert.equal((await db.query('select count(*) n from acces_equipe where client_id = $1', [C])).rows[0].n, 1);
      assert.equal((await db.query('select utilisateur_id from connectivite_alertes where id = $1', [alertConnId])).rows[0].utilisateur_id, null);

      // Rejet inter-tenant sur une nouvelle table Suite Pro DZ (pointages_avances -> site d'un autre tenant)
      const poisoned = structuredClone(dump);
      poisoned.tables = poisoned.tables.filter(t => !['ventes', 'avoirs', 'clotures'].includes(t.table));
      const pt = poisoned.tables.find((x) => x.table === 'pointages_avances');
      pt.lignes[0].site_id = OTHER_SHOP;
      await as(db, 'service_role', async () => {
        await assert.rejects(
          () => db.query('select public.patisgest_restaurer_sauvegarde_admin($1::jsonb,$2::uuid,false)', [JSON.stringify(poisoned), OWNER]),
          /inter-tenant|autre etablissement/i,
        );
      });
    });

    await t.test('durcissement des privilèges : PUBLIC/anon bloqués sur les nouveaux RPC et patisgest_restauration_lock fermé', async () => {
      await as(db, null, async () => {
        await assert.rejects(() => db.query('select public.definir_alerte_article($1, 5, 3)', [prodId]), /permission denied/i);
        await assert.rejects(() => db.query('select public.patisgest_contact_acces_equipe()'), /permission denied/i);
        await assert.rejects(() => db.query("select public.patisgest_definir_telephone_equipe('0550')"), /permission denied/i);
        await assert.rejects(() => db.query('select public.patisgest_lister_acces_equipe()'), /permission denied/i);
        await assert.rejects(() => db.query('select public.retirer_stock_boutique_perte($1, $2)', [prodId, SHOP]), /permission denied/i);
        await assert.rejects(() => db.query('select * from public.patisgest_restauration_lock'), /permission denied/i);
      });
      await as(db, OWNER, async () => {
        await assert.rejects(() => db.query('select * from public.patisgest_restauration_lock'), /permission denied/i);
      });
    });
  } finally {
    await db.close();
  }
});