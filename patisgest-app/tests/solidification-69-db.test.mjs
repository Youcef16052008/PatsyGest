import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { creerChaineActive } from './support/chaine-active.mjs';
import { chaineDeploiement } from './migrations-historique.mjs';

/*
 * Migration 69 — Solidification intégrité complète.
 *
 * Ces tests portent sur ce que la 69 change SEULE : les migrations 01..68 sont
 * déjà couvertes par leurs propres suites. Trois familles :
 *   1. surface des privilèges (aucun `anon`, pas de surcharge ambiguë) ;
 *   2. invariants financiers du tiroir (avoirs plafonnés, règlements de
 *      crédits espèces, prorata TVA exact par taux) ;
 *   3. restauration : une seule trace d'audit, aucun flood par ligne.
 */

async function asRole(db, role, uid, work) {
  await db.exec('reset role');
  await db.query("select set_config('test.uid', $1, false)", [uid ?? '']);
  await db.exec(`set role ${role}`);
  try {
    return await work();
  } finally {
    await db.exec('reset role');
    await db.query("select set_config('test.uid', '', false)");
  }
}
const asAuth = (db, uid, work) => asRole(db, 'authenticated', uid, work);
const rpc = (db, uid, sql, args = []) => asAuth(db, uid, async () => (await db.query(sql, args)).rows[0].r);

const today = (db) => db.query("select to_char((now() at time zone 'Africa/Algiers')::date, 'YYYY-MM-DD') d").then((r) => r.rows[0].d);
const yesterday = (db) => db.query("select to_char((now() at time zone 'Africa/Algiers')::date - 1, 'YYYY-MM-DD') d").then((r) => r.rows[0].d);

test('Migration 69 — surface, tiroir, TVA par taux et restauration silencieuse', async (t) => {
  const { db, version } = await creerChaineActive({ through: '69-solidification-integrite-complete.sql' });
  const fichiers = chaineDeploiement();
  const mig69Sql = await readFile(new URL('../supabase/69-solidification-integrite-complete.sql', import.meta.url), 'utf8');

  const C1 = randomUUID(), C2 = randomUUID();
  const SHOP = randomUUID(), LAB = randomUUID(), SHOP2 = randomUUID();
  const A_OWN = randomUUID(), A_SELL = randomUUID(), A_LAB = randomUUID(), A_OWN2 = randomUUID();
  const U_OWN = randomUUID(), U_SELL = randomUUID(), U_LAB = randomUUID(), U_OWN2 = randomUUID();
  const P19 = randomUUID(), P0 = randomUUID(), MAT = randomUUID();

  try {
    assert.ok(version >= 69, 'app_schema_version doit atteindre au moins 69');
    assert.equal(fichiers.length, 83, 'la chaîne active compte 83 fichiers (seed exclu)');
    assert.equal(fichiers.at(-1), '84-verrouillage-pilote-pin-flow-export.sql');

    // Rejeu : la migration est entièrement additive et rejouable telle quelle.
    await db.exec(mig69Sql);
    await db.exec(mig69Sql);
    assert.ok((await db.query('select max(version)::int v from public.app_schema_version')).rows[0].v >= 69);

    const JOUR = await today(db);
    const HIER = await yesterday(db);
    const JOUR_MINUS2 = (await db.query("select to_char((now() at time zone 'Africa/Algiers')::date - 2, 'YYYY-MM-DD') d")).rows[0].d;

    await db.exec(`
      insert into auth.users(id, email) values
        ('${A_OWN}', 'owner69@example.test'), ('${A_SELL}', 'seller69@example.test'),
        ('${A_LAB}', 'lab69@example.test'), ('${A_OWN2}', 'owner2-69@example.test');
      insert into clients(id, nom) values ('${C1}', 'Pâtisserie 69'), ('${C2}', 'Voisine 69');
      insert into sites(id, client_id, nom, type) values
        ('${SHOP}', '${C1}', 'Boutique 69', 'boutique'),
        ('${LAB}', '${C1}', 'Labo 69', 'laboratoire'),
        ('${SHOP2}', '${C2}', 'Boutique voisine', 'boutique');
      insert into utilisateurs(id, client_id, auth_user_id, email, nom, role) values
        ('${U_OWN}', '${C1}', '${A_OWN}', 'owner69@example.test', 'Propriétaire', 'proprietaire'),
        ('${U_SELL}', '${C1}', '${A_SELL}', 'seller69@example.test', 'Vendeur', 'vendeur'),
        ('${U_LAB}', '${C1}', '${A_LAB}', 'lab69@example.test', 'Labo', 'labo'),
        ('${U_OWN2}', '${C2}', '${A_OWN2}', 'owner2-69@example.test', 'Voisin', 'proprietaire');
      -- Le labo et le vendeur ne doivent appartenir qu'à C1 : un utilisateur
      -- partagé ferait fuiter les vues par le client, pas par le rôle.
      insert into equipe_sites(utilisateur_id, site_id) values
        ('${U_OWN}', '${SHOP}'), ('${U_OWN}', '${LAB}'),
        ('${U_SELL}', '${SHOP}'), ('${U_LAB}', '${LAB}'), ('${U_OWN2}', '${SHOP2}');
      insert into articles(id, client_id, code, nom, niveau, unite, pv_ht, tva, origine) values
        ('${P19}', '${C1}', 'E19', 'Éclair', 'produit', 'pcs', 100, 19, 'recette'),
        ('${P0}', '${C1}', 'B0', 'Baguette', 'produit', 'pcs', 20, 0, 'revente'),
        ('${MAT}', '${C1}', 'M9', 'Farine', 'matiere', 'kg', 0, 9, 'revente');
      insert into lots(client_id, article_id, site_id, numero, qte_init, qte_rest, pu, date_reception, dlc) values
        ('${C1}', '${P19}', '${SHOP}', 'L69-1', 100, 100, 50, '${JOUR}'::date, '${JOUR}'::date + 30),
        ('${C1}', '${P0}', '${SHOP}', 'L69-2', 100, 100, 10, '${JOUR}'::date, '${JOUR}'::date + 30);
    `);

    // ------------------------------------------------------------------
    // 1. Surface des privilèges
    // ------------------------------------------------------------------
    await t.test('aucune RPC 69 nouvelle n\'est exécutable par anon, sans surcharge ambiguë', async () => {
      const noms = [
        'creer_article_catalogue', 'creer_charge_facture', 'modifier_total_credit_client',
        'annuler_credit_client', 'enregistrer_dette_grossiste', 'maj_prix_achat_matiere',
        'equipe_provisionner_membre_admin', 'patisgest_purger_tables_techniques',
      ];
      for (const nom of noms) {
        const lignes = (await db.query(`
          select p.oid::regprocedure::text sig, p.prosecdef,
                 has_function_privilege('anon', p.oid, 'execute') as anon,
                 has_function_privilege('authenticated', p.oid, 'execute') as auth
            from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname = $1`, [nom])).rows;
        assert.equal(lignes.length, 1, `${nom} : une seule signature attendue (surcharge ambiguë sinon)`);
        assert.equal(lignes[0].prosecdef, true, `${nom} doit être SECURITY DEFINER`);
        assert.equal(lignes[0].anon, false, `${nom} ne doit pas être exécutable par anon`);
      }
      // Les deux fonctions d'administration ne doivent pas être exposées aux
      // utilisateurs : seule la clé de service les appelle.
      for (const nom of ['equipe_provisionner_membre_admin', 'patisgest_purger_tables_techniques']) {
        const r = (await db.query(`
          select has_function_privilege('authenticated', p.oid, 'execute') as auth
            from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname = $1`, [nom])).rows[0];
        assert.equal(r.auth, false, `${nom} doit rester réservé au service_role`);
      }
      // Le règlement de crédit n'a plus qu'une signature : l'ancienne 3-arg a
      // été retirée, sinon PostgreSQL refuse l'appel (42725).
      const reglements = (await db.query(`
        select p.oid::regprocedure::text sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public' and p.proname = 'enregistrer_reglement_credit'`)).rows;
      assert.equal(reglements.length, 1, `une seule signature de enregistrer_reglement_credit, vu ${JSON.stringify(reglements)}`);
      // L'appel historique à 3 arguments doit continuer de fonctionner
      // (`pati_regler_credit` l'utilise) : les défauts couvrent le reste.
      assert.match(reglements[0].sig, /numeric,\s*text,\s*text,\s*uuid/);
    });

    await t.test('les vues de rôle montrent les données au propriétaire sans les ouvrir aux autres rôles', async () => {
      const compter = (uid, vue) => asAuth(db, uid, async () =>
        (await db.query(`select count(*)::int n from public.${vue}`)).rows[0].n);
      const vues = ['labo_articles', 'labo_lots', 'labo_recette_versions', 'labo_ventes_quantites',
        'labo_ordres_fabrication', 'labo_cakes', 'labo_bons_commande',
        'vendeur_lots', 'vendeur_ordres_fabrication', 'vendeur_ventes'];
      for (const vue of vues) {
        const own = await compter(A_OWN, vue);
        const autres = await compter(A_OWN2, vue);
        const sell = await compter(A_SELL, vue);
        const lab = await compter(A_LAB, vue);
        // Aucune ligne d'un autre établissement, jamais.
        assert.equal(autres, 0, `${vue} : un autre établissement voit ${autres} ligne(s)`);
        // Le propriétaire est le plus large : un rôle métier ne voit pas plus.
        assert.ok(sell <= own && lab <= own,
          `${vue} : rôle métier plus large que le propriétaire (own=${own}, vendeur=${sell}, labo=${lab})`);
        // Une vue de rôle métier ne s'ouvre jamais aux deux rôles à la fois.
        assert.ok(sell === 0 || lab === 0, `${vue} : la vue reste cantonnée à un rôle métier`);
      }
      // Témoin : les articles et les lots existent bien et le propriétaire les voit.
      assert.ok(await compter(A_OWN, 'labo_articles') >= 3, 'le propriétaire doit voir tous ses articles');
      assert.ok(await compter(A_OWN, 'labo_lots') >= 2, 'le propriétaire doit voir tous ses lots');
    });

    // ------------------------------------------------------------------
    // 2. Prorata TVA exact par taux
    // ------------------------------------------------------------------
    await t.test('vendre_panier_complet : la remise et l\'emballage restent au taux réel de leur produit', async () => {
      // Panier 100 HT à 19 % (Éclair) + 20 HT à 0 % (Baguette) = 139 TTC,
      // plus un emballage de 11,90 à 0 %. `p_remise` est un MONTANT en DA
      // (13,90 = 10 % du panier), pas un pourcentage.
      //
      // Avant la 69 la remise globale était calculée sur un taux « blendé »
      // issu du brut ; chaque part doit désormais garder LE taux de son
      // produit, sinon la déclaration de TVA est fausse.
      const vente = await rpc(db, A_OWN, `
        select public.vendre_panier_complet($1, $2::jsonb, 'T69-MIX', 'especes', 13.9, 11.9, 'Boîte', '[]'::jsonb, null, null) r`,
      [SHOP, JSON.stringify([{ articleId: P19, qte: 1 }, { articleId: P0, qte: 1 }])]);

      assert.ok(Math.abs(Number(vente.totalTTC) - 137.00) < 0.02, `total TTC attendu 137.00, reçu ${vente.totalTTC}`);
      const lignes = (await db.query('select lignes from public.ventes where id = $1', [vente.sale_id])).rows[0].lignes;
      const remises = lignes.filter((l) => l.type === 'remise');
      assert.equal(remises.length, 2, `une ligne de remise par taux attendu, vu ${remises.length}`);

      const totalRemiseTtc = remises.reduce((n, r) => n + Number(r.ttc), 0);
      assert.ok(Math.abs(totalRemiseTtc + 13.90) < 0.02, `remise TTC attendue -13.90, reçue ${totalRemiseTtc}`);

      for (const r of remises) {
        const tva = Number(r.tva);
        assert.ok(tva === 19 || tva === 0, `ligne de remise à un taux inventé : ${tva} % (${JSON.stringify(r)})`);
        // HT = TTC / (1 + taux) : la remise ne fabrique aucun centime de TVA.
        assert.ok(Math.abs(Number(r.ht) * (1 + tva / 100) - Number(r.ttc)) < 0.02,
          `remise incohérente HT/TTC/TVA : ${JSON.stringify(r)}`);
      }
      // Part de remise au taux 19 % : 11,90 TTC. Au taux 0 % : 2,00.
      const remise19 = remises.find((r) => Number(r.tva) === 19);
      const remise0 = remises.find((r) => Number(r.tva) === 0);
      assert.ok(Math.abs(Number(remise19.ttc) + 11.90) < 0.02, `remise 19 % attendue -11.90, reçue ${remise19.ttc}`);
      assert.ok(Math.abs(Number(remise0.ttc) + 2.00) < 0.02, `remise 0 % attendue -2.00, reçue ${remise0.ttc}`);

      // L'emballage reste à 0 % : il ne porte pas la TVA des produits vendus.
      const emballage = lignes.find((l) => l.type === 'emballage');
      assert.ok(emballage, "aucune ligne d'emballage écrite");
      assert.equal(Number(emballage.tva), 0, "l'emballage ne doit pas porter de TVA inventée");
      assert.equal(Number(emballage.ttc), 11.9);

      // Cohérence globale : somme des lignes = totaux du ticket.
      const sommeTtc = lignes.reduce((n, l) => n + Number(l.ttc), 0);
      assert.ok(Math.abs(sommeTtc - Number(vente.totalTTC)) < 0.02,
        `lignes (${sommeTtc}) et total TTC (${vente.totalTTC}) doivent coïncider`);
    });

    // ------------------------------------------------------------------
    // 3. Tiroir : avoirs plafonnés et règlements de crédits espèces
    // ------------------------------------------------------------------
    await t.test('les avoirs espèces ne peuvent pas rendre plus de caisse qu\'il n\'en est entré', async () => {
      // Vente 8 × Éclair (952 TTC) avec 300 DA en espèces et le reste en carte.
      const vente = await rpc(db, A_SELL, `
        select public.vendre_panier_complet($1, $2::jsonb, 'T69-SPLIT', 'carte', 0, 0, null, $3::jsonb, null, null) r`,
      [SHOP, JSON.stringify([{ articleId: P19, qte: 8 }]),
        JSON.stringify([{ mode: 'especes', amountDa: 300 }, { mode: 'carte', amountDa: 652 }])]);
      // Avoir de 5 × Éclair = 595 DA, donc bien plus que les 300 DA encaissés
      // en espèces sur ce ticket.
      await asAuth(db, A_OWN, () => db.query(
        "select public.enregistrer_avoir_article($1, 'destruction', 'retour', 5, $2) r", [vente.sale_id, P19]));

      const avoirs = (await db.query('select public.patisgest_avoirs_especes_jour($1, $2, $3) n', [C1, SHOP, JOUR])).rows[0].n;
      assert.equal(Number(avoirs), 300, `l'avoir espèces est plafonné à la caisse réellement encaissée, vu ${avoirs}`);
    });

    await t.test('un règlement de crédit en espèces entre dans l\'attendu, pas un règlement carte', async () => {
      const cred = (await db.query(`
        insert into credits_clients (client_id, nom_debiteur, type_compte, montant_total_da, montant_regle_da, statut)
        values ($1, 'Ali 69', 'particulier', 5000, 0, 'ouvert') returning id`, [C1])).rows[0].id;

      await rpc(db, A_SELL, "select public.enregistrer_reglement_credit($1, 1000, '', 'especes', $2) r", [cred, SHOP]);
      await rpc(db, A_SELL, "select public.enregistrer_reglement_credit($1, 1500, '', 'carte', $2) r", [cred, SHOP]);
      // Règlement sans caisse : ne doit compter nulle part.
      await rpc(db, A_SELL, "select public.enregistrer_reglement_credit($1, 500) r", [cred]);

      const especes = (await db.query('select public.patisgest_reglements_credits_especes_jour($1, $2, $3) n', [C1, SHOP, JOUR])).rows[0].n;
      assert.equal(Number(especes), 1000, `seule l'espèce du site compte, vu ${especes}`);

      const credit = (await db.query('select montant_regle_da, reglements from public.credits_clients where id = $1', [cred])).rows[0];
      assert.equal(Number(credit.montant_regle_da), 3000);
      assert.equal(credit.reglements.length, 3, 'les trois versements doivent être conservés');
      assert.equal(credit.reglements[0].mode, 'especes', 'le mode par défaut doit rester l\'espèce');
      assert.equal(credit.reglements[2].site_id, undefined, 'un règlement hors caisse ne porte pas de site');
    });

    await t.test('la clôture intègre les règlements de crédits espèces et refuse un site voisin', async () => {
      const bilan = await rpc(db, A_OWN, `
        select public.valider_tiroir_jour($1::date, $2::uuid, 1000, 0, 0, 'clôture 69') r`, [JOUR, SHOP]);
      const caisse = bilan.caisse_bilan;
      assert.equal(Number(caisse.reglements_credits_especes_da), 1000, 'les règlements espèces doivent apparaître');
      assert.equal(Number(caisse.avoirs_especes_da), 300, 'avoir plafonné');
      assert.equal(Number(caisse.remboursements_especes_da), 300, 'remboursement = avoir plafonné (rétro-compatibilité)');
      // L'attendu doit se lire pièce par pièce : sans les règlements de crédits
      // espèces, la caisse paraîtrait manquante de 1000 DA.
      // Le fond d'ouverture est suivi à part (`fond_ouverture`) : l'attendu
      // ne compte que les mouvements de la journée.
      const attendu =
        Number(caisse.ventes_especes_da) - Number(caisse.avoirs_especes_da)
        + Number(caisse.reglements_credits_especes_da) - Number(caisse.avances_salariales_da)
        - Number(caisse.sorties_tiroir_da);
      assert.ok(Math.abs(attendu - Number(caisse.especes_attendues)) < 0.02,
        `attendu recalculé ${attendu} ≠ especes_attendues ${caisse.especes_attendues} : ${JSON.stringify(caisse)}`);
      assert.ok(attendu > Number(caisse.ventes_especes_da) - Number(caisse.avoirs_especes_da),
        'les règlements de crédits espèces doivent AUGMENTER le tiroir');
      assert.ok('especes_attendues' in caisse && 'ventes_especes_da' in caisse, 'clés historiques conservées');

      // Le propriétaire du site voisin ne peut pas clôturer cette caisse.
      await assert.rejects(
        () => rpc(db, A_OWN2, "select public.valider_tiroir_jour($1::date, $2::uuid, 0, 0, 0, 'x') r", [JOUR, SHOP]),
        /Site non autorise|Site hors perimetre/i,
      );
    });

    // ------------------------------------------------------------------
    // 4. Gardes sur les sorties de tiroir
    // ------------------------------------------------------------------
    await t.test('sorties de tiroir : site, catégorie et jour clôturé verrouillés', async () => {
      const insert = (id, categorie, date, site, uid) => asAuth(db, uid, () => db.query(
        `insert into sorties_tiroir (id, client_id, site_id, date_sortie, categorie, montant_da, libelle)
         values ($1, $2, $3, $4::date, $5, 100, 'test')`, [id, C1, site, date, categorie]));

      // Cas nominal : le propriétaire saisit une sortie marchandise sur son site.
      await insert('st69-ok', 'achat_marche', HIER, SHOP, A_OWN);
      assert.equal((await db.query("select count(*)::int n from public.sorties_tiroir where id = 'st69-ok'")).rows[0].n, 1);

      // Le vendeur n'a pas la catégorie patronale…
      await assert.rejects(() => insert('st69-patron', 'retrait_patron', HIER, SHOP, A_SELL), /proprietaire/i);
      // …ni le droit d'antidater une sortie…
      await assert.rejects(() => insert('st69-j2', 'achat_marche', JOUR_MINUS2, SHOP, A_SELL), /date du jour/i);
      // …et le jour clôturé est verrouillé pour tout le monde.
      await assert.rejects(() => insert('st69-clos-sell', 'achat_marche', JOUR, SHOP, A_SELL), /deja cloturee/i);
      await assert.rejects(() => insert('st69-clos-own', 'achat_marche', JOUR, SHOP, A_OWN), /deja cloturee/i);
      // Un site hors établissement, ou aucun site, est refusé.
      await assert.rejects(() => insert('st69-site', 'achat_marche', HIER, SHOP2, A_OWN), /Site non autorise/i);
      await assert.rejects(() => insert('st69-sans', 'achat_marche', HIER, null, A_OWN), /Site non autorise/i);
    });

    // ------------------------------------------------------------------
    // 5. RPC labo-safe et administratives
    // ------------------------------------------------------------------
    await t.test('creer_article_catalogue ignore les prix d\'un labo et les applique au propriétaire', async () => {
      const parLabo = await rpc(db, A_LAB, `
        select public.creer_article_catalogue('L69', 'Pain labo', 'produit', 'pcs', 0, 999, 19, '{}'::text[], '{}'::text[], null) r`);
      const articleLabo = (await db.query('select pv_ht, tva from public.articles where id = $1', [parLabo.id])).rows[0];
      assert.equal(Number(articleLabo.pv_ht), 0, 'un labo ne fixe aucun prix');
      assert.equal(Number(articleLabo.tva), 0);

      const parOwner = await rpc(db, A_OWN, `
        select public.creer_article_catalogue('O69', 'Pain patron', 'produit', 'pcs', 0, 250, 9, '{}'::text[], '{}'::text[], 'revente') r`);
      const articleOwner = (await db.query('select pv_ht, tva, origine from public.articles where id = $1', [parOwner.id])).rows[0];
      assert.equal(Number(articleOwner.pv_ht), 250);
      assert.equal(Number(articleOwner.tva), 9);
      assert.equal(articleOwner.origine, 'revente');

      // Refus d'un vendeur (rôle non autorisé à créer un article).
      await assert.rejects(
        () => rpc(db, A_SELL, "select public.creer_article_catalogue('V69', 'Voleur', 'produit', 'pcs', 0, 0, 0, '{}'::text[], '{}'::text[], null) r"),
        /Role non autorise/i,
      );
    });

    await t.test('creer_charge_facture exige un site du périmètre', async () => {
      const ok = await rpc(db, A_OWN, `
        select public.creer_charge_facture($1, $2::date, 'gaz', 'Sonelgaz', 'REF-69', 'Décembre', 1200, null, 'manuel') r`,
      [SHOP, JOUR]);
      assert.ok(ok.id);

      // Sans site : refusé (une facture sans caisse ne se rattache à rien).
      await assert.rejects(
        () => rpc(db, A_OWN, "select public.creer_charge_facture(null, null, 'gaz', 'Sonelgaz', '', '', 1200, null, 'manuel') r"),
        /Site hors perimetre/i,
      );
      // Site d'un autre établissement : refusé aussi.
      await assert.rejects(
        () => rpc(db, A_OWN, `select public.creer_charge_facture($1, null, 'gaz', 'Sonelgaz', '', '', 1200, null, 'manuel') r`, [SHOP2]),
        /Site hors perimetre/i,
      );
    });

    await t.test('enregistrer_dette_grossiste préserve les versements et refuse un total inférieur', async () => {
      await rpc(db, A_OWN, `
        select public.enregistrer_dette_grossiste('d69-1', 'Grossiste 69', '0555', 'matieres', 10000, $1::date, '') r`, [JOUR]);
      const dette = (await db.query("select id, montant_regle_da, reglements from public.dettes_grossistes where id = 'd69-1'")).rows[0];
      await rpc(db, A_OWN, "select public.enregistrer_paiement_dette_grossiste('d69-1', 2000, 'especes', '') r");
      // Modification du libellé : ne doit PAS effacer le versement.
      await rpc(db, A_OWN, `
        select public.enregistrer_dette_grossiste('d69-1', 'Grossiste 69 bis', '0555', 'matieres', 10000, null, 'renommé') r`);
      const apres = (await db.query("select montant_regle_da, reglements, fournisseur_nom, statut from public.dettes_grossistes where id = 'd69-1'")).rows[0];
      assert.equal(Number(apres.montant_regle_da), 2000, 'le déjà-réglé ne doit pas être réinitialisé');
      assert.equal(apres.reglements.length, 1, 'le versement doit survivre à la modification');
      assert.equal(apres.fournisseur_nom, 'Grossiste 69 bis');
      assert.equal(apres.statut, 'ouvert');
      void dette;

      // Descendre sous le déjà-réglé est refusé.
      await assert.rejects(
        () => rpc(db, A_OWN, "select public.enregistrer_dette_grossiste('d69-1', 'Grossiste 69', '', 'matieres', 1000, null, '') r"),
        /inferieur au montant deja regle/i,
      );
      // Un vendeur n'écrit pas au carnet grossistes.
      await assert.rejects(
        () => rpc(db, A_SELL, "select public.enregistrer_dette_grossiste('d69-2', 'X', '', 'matieres', 1000, null, '') r"),
        /proprietaire/i,
      );
    });

    await t.test('les dettes se modifient et s\'annulent par verrou, pas par écrasement', async () => {
      const creer = (total) => db.query(`
        insert into credits_clients (client_id, nom_debiteur, type_compte, montant_total_da, montant_regle_da, statut)
        values ($1, 'Dette 69', 'particulier', $2, 0, 'ouvert') returning id`, [C1, total]).then((r) => r.rows[0].id);

      // (a) Un crédit déjà réglé ne s'annule pas : c'est un avoir qu'il faut.
      const avecReglement = await creer(5000);
      await rpc(db, A_SELL, "select public.enregistrer_reglement_credit($1, 1000, '', 'especes', $2) r", [avecReglement, SHOP]);
      await assert.rejects(
        () => rpc(db, A_OWN, 'select public.annuler_credit_client($1) r', [avecReglement]),
        /deja des reglements/i,
      );

      // (b) Un crédit vierge s'annule, et l'annulation est idempotente.
      const vierge = await creer(2000);
      const a = await rpc(db, A_OWN, 'select public.annuler_credit_client($1) r', [vierge]);
      const b = await rpc(db, A_OWN, 'select public.annuler_credit_client($1) r', [vierge]);
      assert.equal(a.statut, 'annule');
      assert.equal(b.statut, 'annule');

      // (c) Le total d'un crédit réglé ne descend pas sous le déjà réglé…
      await assert.rejects(
        () => rpc(db, A_OWN, 'select public.modifier_total_credit_client($1, 500, null) r', [avecReglement]),
        /inferieur au deja regle/i,
      );
      // …et (d) une augmentation solde le crédit quand le réglé atteint le total.
      const maj = await rpc(db, A_OWN, 'select public.modifier_total_credit_client($1, 1000, null) r', [avecReglement]);
      assert.equal(maj.statut, 'solde');

      // (e) Un vendeur ne touche ni à l'annulation ni au total : propriétaire seul.
      await assert.rejects(
        () => rpc(db, A_SELL, 'select public.annuler_credit_client($1) r', [vierge]),
        /proprietaire/i,
      );
      await assert.rejects(
        () => rpc(db, A_SELL, 'select public.modifier_total_credit_client($1, 3000, null) r', [vierge]),
        /proprietaire/i,
      );
    });

    // ------------------------------------------------------------------
    // 6. Restauration : une seule trace, aucun flood
    // ------------------------------------------------------------------
    await t.test('restauration : une seule ligne d\'audit et pas de duplication des recettes', async () => {
      const dumpTables = [];
      // `sites` s'exclut par `id`, toutes les autres par `client_id` — exactement
      // comme l'export : un dump ne contient jamais les lignes d'un voisin.
      for (const table of ['sites', 'articles', 'recette_familles', 'recette_versions', 'charges_factures']) {
        const colonne = table === 'sites' ? 'id' : 'client_id';
        const lignes = (await db.query(`select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) l from public.${table} x where x.${colonne} = $1`, [C1])).rows[0].l;
        dumpTables.push({ table, lignes });
      }
      const dump = { format: 'patisgest-sauvegarde', version: 1, client_id: C1, tables: dumpTables };

      const compter = async () => ({
        articles: (await db.query('select count(*)::int n from public.articles')).rows[0].n,
        versions: (await db.query('select count(*)::int n from public.recette_versions')).rows[0].n,
        audit: (await db.query("select count(*)::int n from public.journal_audit where action = 'restauration_sauvegarde'")).rows[0].n,
      });
      const avant = await compter();

      // On ne supprime QUE des tables sans dépendance vers nos fixtures : les
      // scénarios de caisse ci-dessus (avoirs, ventes) référencent `articles`,
      // et les détruire testerait une FK, pas la restauration.
      const chargesAvant = (await db.query('select count(*)::int n from public.charges_factures')).rows[0].n;
      assert.ok(chargesAvant >= 1, 'fixture : au moins une facture de charge à restaurer');
      await db.exec('delete from public.charges_factures');

      const r1 = await rpc(db, A_OWN, 'select public.restaurer_sauvegarde($1::jsonb) r', [JSON.stringify(dump)]);
      assert.equal(Number(r1.insere.charges_factures), chargesAvant, 'les factures de charges doivent revenir');
      const apres = await compter();
      assert.equal(apres.audit - avant.audit, 1, `une seule trace de restauration attendue, vu ${apres.audit - avant.audit}`);
      assert.equal(apres.versions, avant.versions,
        'un rejeu de données déjà présentes ne doit pas régénérer de version de recette');
      assert.equal(apres.articles, avant.articles);

      // Rejeu du même dump : tout est ignoré, aucune écriture silencieuse.
      const r2 = await rpc(db, A_OWN, 'select public.restaurer_sauvegarde($1::jsonb) r', [JSON.stringify(dump)]);
      assert.equal(Object.values(r2.insere).reduce((n, x) => n + Number(x), 0), 0, 'un rejeu n\'insère rien');
      assert.ok(Object.values(r2.ignore).some((x) => Number(x) > 0), 'un rejeu doit compter des lignes ignorées');
    });

    await t.test('restauration : un dump mêlant un autre établissement est refusé', async () => {
      const site = (await db.query('select * from public.sites where id = $1', [SHOP2])).rows[0];
      const dump = {
        format: 'patisgest-sauvegarde', version: 1, client_id: C1,
        tables: [{ table: 'sites', lignes: [site] }],
      };
      await assert.rejects(
        () => rpc(db, A_OWN, 'select public.restaurer_sauvegarde($1::jsonb) r', [JSON.stringify(dump)]),
        /client_id valide|Reference etrangere inter-tenant/i,
      );
    });
  } finally {
    await db.close();
  }
});

/*
 * Élagage des tables techniques : la migration 69 fournit
 * `patisgest_purger_tables_techniques`, réservée au service_role et sans
 * appelant jusqu'ici — deux tables d'infrastructure grossissaient sans borne
 * (`patisgest_rate_limits`, `assistant_idempotency`).
 */
test('Migration 69 — purge technique : service_role seul, élagage réel et idempotent', async (t) => {
  const { db } = await creerChaineActive();

  try {
    await t.test('seul service_role peut purger', async () => {
      const exposes = (await db.query(`
        select has_function_privilege('authenticated', p.oid, 'execute') as auth,
               has_function_privilege('anon', p.oid, 'execute') as anon,
               p.prosecdef
          from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public' and p.proname = 'patisgest_purger_tables_techniques'`)).rows;
      assert.equal(exposes.length, 1, 'une seule signature attendue');
      assert.equal(exposes[0].prosecdef, true);
      assert.equal(exposes[0].auth, false, 'un utilisateur ne doit pas pouvoir purger à la demande');
      assert.equal(exposes[0].anon, false);

      await assert.rejects(
        () => asAuth(db, randomUUID(), () => db.query('select public.patisgest_purger_tables_techniques()')),
        /permission denied|non autorise/i,
      );
    });

    await t.test('purge uniquement l\'expiré, et rejouable sans effet', async () => {
      const client = randomUUID();
      const authNew = randomUUID();
      await db.exec(`
        insert into auth.users(id, email) values ('${authNew}', 'purge69@example.test');
        insert into clients(id, nom) values ('${client}', 'Pâtisserie purge 69');`);

      // Trois fenêtres de débit : deux expirées depuis plus d'une heure, une active.
      const y = "now() - interval '2 hours'";
      await db.exec(`
        insert into public.patisgest_rate_limits (bucket, window_reset_at, hits)
        values ('b-expire-1', ${y}, 10),
               ('b-expire-2', ${y}, 10),
               ('b-actif', now() + interval '10 minutes', 1);`);

      const premier = await asRole(db, 'service_role', '', async () =>
        (await db.query('select public.patisgest_purger_tables_techniques() r')).rows[0].r);
      assert.ok(Number(premier.rate_limits_deleted) >= 2, `deux fenêtres expirées attendues, vu ${JSON.stringify(premier)}`);
      assert.equal(
        (await db.query("select count(*)::int n from public.patisgest_rate_limits where bucket like 'b-expire-%'")).rows[0].n,
        0,
        'les fenêtres expirées doivent disparaître',
      );
      assert.equal(
        (await db.query("select count(*)::int n from public.patisgest_rate_limits where bucket = 'b-actif'")).rows[0].n,
        1,
        'une fenêtre encore active ne doit pas être purgée',
      );

      // Rejeu immédiat : plus rien à supprimer, aucune erreur.
      const second = await asRole(db, 'service_role', '', async () =>
        (await db.query('select public.patisgest_purger_tables_techniques() r')).rows[0].r);
      assert.equal(Number(second.rate_limits_deleted), 0, 'la purge doit être idempotente');
    });
  } finally {
    await db.close();
  }
});

/*
 * Provisionnement d'un membre d'équipe (service_role). Avant la 69, l'action
 * serveur faisait deux insertions séparées (`utilisateurs` puis `equipe_sites`)
 * et compensait par un rollback applicatif : si celui-ci échouait, le compte
 * restait créé sans aucune affectation — donc utilisable mais sans accès à rien.
 */
test('Migration 69 — provisionnement équipe : atomique, sites filtrés par type, propriétaire seul', async (t) => {
  const { db } = await creerChaineActive();
  const C = randomUUID(), BOUTIQUE = randomUUID(), LABO = randomUUID();
  const AUTH_OWNER = randomUUID(), AUTH_LAB = randomUUID(), AUTH_SELLER = randomUUID();
  // Comptes Auth distincts par cas : réutiliser le même id ferait échouer le cas
  // suivant pour une raison qui n'a rien à voir avec ce qu'il vérifie.
  const AUTH_DOUBLON = randomUUID();

  try {
    await db.exec(`
      insert into auth.users(id, email) values
        ('${AUTH_OWNER}', 'owner-prov69@example.test'),
        ('${AUTH_LAB}', 'labo-prov69@example.test'),
        ('${AUTH_SELLER}', 'seller-prov69@example.test');
      -- AUTH_DOUBLON n'a volontairement AUCUN profil : il sera provisionné deux fois.
      insert into clients(id, nom) values ('${C}', 'Pâtisserie provision 69');
      insert into sites(id, client_id, nom, type) values
        ('${BOUTIQUE}', '${C}', 'Boutique', 'boutique'),
        ('${LABO}', '${C}', 'Laboratoire', 'laboratoire');
      insert into utilisateurs(id, client_id, auth_user_id, email, nom, role) values
        ('${randomUUID()}', '${C}', '${AUTH_OWNER}', 'owner-prov69@example.test', 'Patron', 'proprietaire');`);

    const provisionner = (args) => asRole(db, 'service_role', '', async () =>
      (await db.query(`
        select public.equipe_provisionner_membre_admin(
          $1::uuid, $2::uuid, $3::text, $4::text, $5::text, null, $6::uuid[]
        ) r`, args)).rows[0].r);

    await t.test('un vendeur n\'est affecté qu\'aux boutiques, même si on demande le laboratoire', async () => {
      const r = await provisionner([C, AUTH_SELLER, 'seller-prov69@example.test', 'Vendeur', 'vendeur', [BOUTIQUE, LABO]]);
      assert.deepEqual(r.site_ids, [BOUTIQUE], `seule la boutique doit être retenue, vu ${JSON.stringify(r.site_ids)}`);
      const liens = (await db.query('select site_id from public.equipe_sites where utilisateur_id = $1', [r.utilisateur_id])).rows;
      assert.deepEqual(liens.map((l) => l.site_id), [BOUTIQUE]);
    });

    await t.test('le compte et ses affectations naissent ensemble, ou pas du tout', async () => {
      const avant = (await db.query('select count(*)::int n from public.utilisateurs')).rows[0].n;
      // Rôle invalide : RIEN ne doit être écrit (pas de profil orphelin).
      await assert.rejects(
        () => provisionner([C, randomUUID(), 'chef@example.test', 'Chef', 'proprietaire', []]),
        /Role equipe invalide/i,
      );
      assert.equal(
        (await db.query('select count(*)::int n from public.utilisateurs')).rows[0].n,
        avant,
        'un rôle refusé ne doit pas créer de profil',
      );

      // `utilisateurs` n'a PAS de contrainte d'unicité sur `email` (seul
      // `auth_user_id` est unique) : l'anti-doublon d'adresse est une garde
      // applicative (recherche `ilike` avant création Auth). On vérifie donc
      // l'atomicité sur ce que la BASE garantit vraiment : l'unicité du compte
      // Auth. Un second profil pour le MÊME auth_user_id doit tout annuler.
      // Premier passage : succès complet (profil + affectation au laboratoire).
      const premier = await provisionner([C, AUTH_DOUBLON, 'doublon69@example.test', 'Doublon', 'labo', [LABO]]);
      assert.ok(premier.utilisateur_id);
      // Second passage sur le MÊME compte Auth : la violation d'unicité survient
      // AVANT l'affectation, donc aucune ligne `equipe_sites` ne doit s'ajouter.
      const liensAvant = (await db.query('select count(*)::int n from public.equipe_sites where utilisateur_id = $1', [premier.utilisateur_id])).rows[0].n;
      await assert.rejects(
        () => provisionner([C, AUTH_DOUBLON, 'doublon69-bis@example.test', 'Doublon', 'labo', [LABO, BOUTIQUE]]),
        /duplicate|unique|23505/i,
      );
      assert.equal(
        (await db.query('select count(*)::int n from public.utilisateurs where auth_user_id = $1', [AUTH_DOUBLON])).rows[0].n,
        1,
        'un compte Auth ne doit jamais avoir deux profils',
      );
      assert.equal(
        (await db.query('select count(*)::int n from public.equipe_sites where utilisateur_id = $1', [premier.utilisateur_id])).rows[0].n,
        liensAvant,
        'un provisionnement refusé ne doit pas ajouter d\'affectation',
      );
      assert.equal(
        (await db.query('select count(*)::int n from public.utilisateurs where email = $1', ['doublon69-bis@example.test'])).rows[0].n,
        0,
        'un provisionnement refusé ne doit laisser aucun profil',
      );
    });

    await t.test('un labo n\'est affecté qu\'au laboratoire et le rôle est typé', async () => {
      const r = await provisionner([C, AUTH_LAB, 'labo-prov69@example.test', 'Labo', 'labo', [LABO, BOUTIQUE]]);
      assert.deepEqual(r.site_ids, [LABO]);
      const role = (await db.query('select role::text r from public.utilisateurs where id = $1', [r.utilisateur_id])).rows[0].r;
      assert.equal(role, 'labo', 'le cast role_utilisateur doit produire le rôle métier');
      // Idempotence de l'affectation : rejouer ne crée pas de doublon de lien.
      await provisionner([C, AUTH_LAB, 'labo-prov69@example.test', 'Labo', 'labo', [LABO]]).catch(() => {});
      assert.equal(
        (await db.query("select count(*)::int n from public.equipe_sites where site_id = $1 and utilisateur_id = $2",
          [LABO, r.utilisateur_id])).rows[0].n,
        1,
      );
    });

    await t.test('la RPC est réservée au service_role', async () => {
      await assert.rejects(
        () => asAuth(db, AUTH_OWNER, () => db.query(`
          select public.equipe_provisionner_membre_admin($1::uuid, $2::uuid, 'x@example.test', 'X', 'vendeur', null, '{}'::uuid[])`,
        [C, randomUUID()])),
        /permission denied|non autorise/i,
        'un propriétaire ne doit pas pouvoir provisionner via la RPC de service',
      );
    });
  } finally {
    await db.close();
  }
});

/*
 * Régression trouvée par la CI (matrice « active-68 ») : en réécrivant
 * `vendre_panier_complet` pour le prorata TVA, la 69 avait perdu le verrou
 * consultatif du ticket ET déplacé la lecture d'idempotence avant lui. Deux
 * ventes simultanées du même ticket lisaient alors toutes deux « pas encore
 * enregistré » et la seconde mourait sur la contrainte d'unicité au lieu de
 * renvoyer `duplicate`. Ces contrôles sont statiques : ils ne peuvent pas être
 * satisfaits « par hasard » par un comportement runtime.
 */
test('Migration 69 — verrou de ticket et rejeu complet conservés dans vendre_panier_complet', async () => {
  const sql = await readFile(new URL('../supabase/69-solidification-integrite-complete.sql', import.meta.url), 'utf8');
  const debut = sql.indexOf('create or replace function public.vendre_panier_complet');
  assert.ok(debut > 0, 'vendre_panier_complet absente de la 69');
  const corps = sql.slice(debut, sql.indexOf('\n$fn$;', debut));

  const positionVerrou = corps.indexOf("pg_advisory_xact_lock(hashtextextended(v_client::text || ':' || v_ticket, 0))");
  const positionLecture = corps.indexOf('from public.ventes v\n   where v.client_id = v_client and v.ticket = v_ticket');
  assert.ok(positionVerrou > 0, 'le verrou consultatif du ticket doit exister');
  assert.ok(positionLecture > 0, 'la lecture d’idempotence doit exister');
  assert.ok(
    positionVerrou < positionLecture,
    'le verrou doit être pris AVANT la lecture du ticket, sinon deux ventes concurrentes se heurtent à l’unicité',
  );

  // Rejeu strictement comparé : ces six critères viennent de la 68.
  for (const critere of [
    'v_existing.mode_paiement is distinct from v_mode',
    'v_stocke is distinct from v_demande',
    'coalesce(v_existing.remise_da, 0) is distinct from v_remise_da',
    'coalesce(v_existing.emballage_da, 0) is distinct from v_emballage_da',
    "nullif(v_existing.emballage_libelle, '') is distinct from v_emb_label",
    "coalesce(v_existing.paiements_detail, '[]'::jsonb) is distinct from v_splits",
    'coalesce(v_existing.vente_a_credit, false) is distinct from v_is_credit',
  ]) {
    assert.ok(corps.includes(critere), `critère de rejeu perdu : ${critere}`);
  }
});
