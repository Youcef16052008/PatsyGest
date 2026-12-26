import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { creerChaineActive } from './support/chaine-active.mjs';
import { filterPackByActivityAndVat } from '../src/lib/pack-patisserie-dz.ts';
import { validerLignesVentesComptables } from '../src/lib/export-comptable-lignes.ts';
import { controleEquilibre, ecrituresComptables } from '../src/lib/export-comptable.ts';
import { runOfflineDisconnectAlertsWithDeps } from '../src/lib/connectivite-cron.ts';
import { signOwnerSwitchToken, verifyOwnerSwitchToken } from '../src/lib/owner-switch.ts';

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
const asService = (db, work) => asRole(db, 'service_role', '', work);
const rpc = (db, uid, sql, args = []) => asAuth(db, uid, async () => (await db.query(sql, args)).rows[0].r);
const rpcService = (db, sql, args = []) => asService(db, async () => (await db.query(sql, args)).rows[0].r);

test('Migration 68 — Solidification Backend & Bases PostgreSQL (PGlite réel)', async (t) => {
  const { db, version } = await creerChaineActive();
  const mig67Sql = await readFile(new URL('../supabase/68-solidification-backend-et-bases.sql', import.meta.url), 'utf8');

  const C1 = randomUUID(), C2 = randomUUID();
  const SHOP1 = randomUUID(), SHOP1B = randomUUID(), LAB1 = randomUUID(), SHOP2 = randomUUID();
  const AUTH_OWNER1 = randomUUID(), AUTH_SELLER1 = randomUUID(), AUTH_LAB1 = randomUUID();
  const AUTH_OWNER2 = randomUUID();
  const U_OWNER1 = randomUUID(), U_SELLER1 = randomUUID(), U_LAB1 = randomUUID(), U_OWNER2 = randomUUID();
  const PROD_TVA19 = randomUUID(), PROD_TVA0 = randomUUID(), PROD_C2 = randomUUID();

  try {
    assert.ok(version >= 68, 'app_schema_version doit atteindre au moins 68 (69 en production)');

    // Double rejeu historique isolé : la surcharge 2 args est réintroduite par 68, puis retirée par 75.
    await db.exec(mig67Sql);
    await db.exec(await readFile(new URL('../supabase/75-hotfix-pilote-securite-caisse.sql', import.meta.url), 'utf8'));

    await db.exec(`
      insert into auth.users(id, email) values
        ('${AUTH_OWNER1}', 'owner1-67@example.test'),
        ('${AUTH_SELLER1}', 'seller1-67@example.test'),
        ('${AUTH_LAB1}', 'lab1-67@example.test'),
        ('${AUTH_OWNER2}', 'owner2-67@example.test');

      insert into clients(id, nom) values
        ('${C1}', 'Pâtisserie Solidarité 67'),
        ('${C2}', 'Pâtisserie Voisine 67');

      insert into sites(id, client_id, nom, type) values
        ('${SHOP1}', '${C1}', 'Boutique Principale', 'boutique'),
        ('${SHOP1B}', '${C1}', 'Boutique Annexe', 'boutique'),
        ('${LAB1}', '${C1}', 'Laboratoire Central', 'laboratoire'),
        ('${SHOP2}', '${C2}', 'Boutique C2', 'boutique');

      insert into utilisateurs(id, client_id, auth_user_id, email, nom, role) values
        ('${U_OWNER1}', '${C1}', '${AUTH_OWNER1}', 'owner1-67@example.test', 'Patron 1', 'proprietaire'),
        ('${U_SELLER1}', '${C1}', '${AUTH_SELLER1}', 'seller1-67@example.test', 'Vendeur 1', 'vendeur'),
        ('${U_LAB1}', '${C1}', '${AUTH_LAB1}', 'lab1-67@example.test', 'Chef Labo 1', 'labo'),
        ('${U_OWNER2}', '${C2}', '${AUTH_OWNER2}', 'owner2-67@example.test', 'Patron 2', 'proprietaire');

      insert into equipe_sites(utilisateur_id, site_id) values
        ('${U_SELLER1}', '${SHOP1}'),
        ('${U_LAB1}', '${LAB1}');

      insert into articles(id, client_id, code, nom, niveau, unite, pv_ht, tva, origine) values
        ('${PROD_TVA19}', '${C1}', 'ECL-67', 'Éclair chocolat 67', 'produit', 'pcs', 100, 19, 'revente'),
        ('${PROD_TVA0}', '${C1}', 'BAG-67', 'Baguette 67', 'produit', 'pcs', 20, 0, 'revente'),
        ('${PROD_C2}', '${C2}', 'C2-ART', 'Article C2', 'produit', 'pcs', 150, 0, 'revente');

      insert into lots(client_id, article_id, site_id, numero, qte_init, qte_rest, pu, date_reception, dlc) values
        ('${C1}', '${PROD_TVA19}', '${SHOP1}', 'LOT-67-19', 100, 100, 50, (now() at time zone 'Africa/Algiers')::date, (now() at time zone 'Africa/Algiers')::date + 20),
        ('${C1}', '${PROD_TVA0}', '${SHOP1}', 'LOT-67-0', 100, 100, 10, (now() at time zone 'Africa/Algiers')::date, (now() at time zone 'Africa/Algiers')::date + 20),
        ('${C1}', '${PROD_TVA19}', '${SHOP1B}', 'LOT-67-1B', 50, 50, 50, (now() at time zone 'Africa/Algiers')::date, (now() at time zone 'Africa/Algiers')::date + 20);
    `);

    const today = (await db.query("select to_char((now() at time zone 'Africa/Algiers')::date, 'YYYY-MM-DD') d")).rows[0].d;

    await t.test('1. Audit trigger clés text + PK composites inter-tenant (sorties_tiroir, pointages_express, dettes_grossistes)', async () => {
      const sharedId = 'shared-id-67';

      // Les 2 tenants insèrent EXACTEMENT le même ID texte sans aucune collision PK ni erreur UUID dans le trigger d'audit
      await asAuth(db, AUTH_OWNER1, () =>
        db.query(
          `insert into public.sorties_tiroir(id, client_id, site_id, date_sortie, categorie, montant_da, libelle)
           values ($1, $2, $3, $4, 'achat_marche', 1500, 'Fraises C1')`,
          [sharedId, C1, SHOP1, today],
        ),
      );
      await asAuth(db, AUTH_OWNER2, () =>
        db.query(
          `insert into public.sorties_tiroir(id, client_id, site_id, date_sortie, categorie, montant_da, libelle)
           values ($1, $2, $3, $4, 'retrait_patron', 2500, 'Retrait C2')`,
          [sharedId, C2, SHOP2, today],
        ),
      );

      // Update + Delete sur sorties_tiroir (vérifie la policy UPDATE ajoutée + rejouabilité DELETE)
      await asAuth(db, AUTH_OWNER1, () =>
        db.query(`update public.sorties_tiroir set libelle = 'Fraises bio C1' where client_id = $1 and id = $2`, [C1, sharedId]),
      );
      // B9 : le vendeur ne peut pas modifier une sortie de tiroir (UPDATE réservé au propriétaire).
      await asAuth(db, AUTH_SELLER1, () =>
        db.query(`update public.sorties_tiroir set libelle = 'Piratage vendeur' where client_id = $1 and id = $2`, [C1, sharedId]),
      );
      const sortieApresVendeur = (
        await db.query(`select libelle from public.sorties_tiroir where client_id = $1 and id = $2`, [C1, sharedId])
      ).rows[0];
      assert.equal(sortieApresVendeur.libelle, 'Fraises bio C1', 'le vendeur ne doit pas pouvoir modifier une sortie de tiroir');
      await asAuth(db, AUTH_OWNER2, () =>
        db.query(`delete from public.sorties_tiroir where client_id = $1 and id = $2`, [C2, sharedId]),
      );

      // Vérifie que journal_audit a bien tracé l'ID texte sans crash UUID (ligne_id IS NULL)
      const auditRows = (await db.query(
        `select action, ligne_id, details->>'row_id_text' as row_id_text
           from public.journal_audit
          where table_cible = 'sorties_tiroir' and client_id = $1
          order by cree_le asc`,
        [C1],
      )).rows;
      assert.ok(auditRows.length >= 2, 'audit doit tracer INSERT et UPDATE sur sorties_tiroir');
      assert.equal(auditRows[0].ligne_id, null);
      assert.equal(auditRows[0].row_id_text, sharedId);

      // pointages_express : même ID pour C1 et C2
      await asAuth(db, AUTH_OWNER1, () =>
        db.query(
          `insert into public.pointages_express(id, client_id, date_pointage, worker_key, worker_name, statut)
           values ($1, $2, $3, 'karim', 'Karim C1', 'present')`,
          [sharedId, C1, today],
        ),
      );
      await asAuth(db, AUTH_OWNER2, () =>
        db.query(
          `insert into public.pointages_express(id, client_id, date_pointage, worker_key, worker_name, statut)
           values ($1, $2, $3, 'karim', 'Karim C2', 'demi')`,
          [sharedId, C2, today],
        ),
      );

      // dettes_grossistes : même ID pour C1 et C2 + paiement isolé par tenant
      await asAuth(db, AUTH_OWNER1, () =>
        db.query(
          `insert into public.dettes_grossistes(id, client_id, fournisseur_nom, montant_total_da, montant_regle_da)
           values ($1, $2, 'Grossiste C1', 10000, 0)`,
          [sharedId, C1],
        ),
      );
      await asAuth(db, AUTH_OWNER2, () =>
        db.query(
          `insert into public.dettes_grossistes(id, client_id, fournisseur_nom, montant_total_da, montant_regle_da)
           values ($1, $2, 'Grossiste C2', 10000, 0)`,
          [sharedId, C2],
        ),
      );

      const paid = await rpc(
        db,
        AUTH_OWNER1,
        `select public.enregistrer_paiement_dette_grossiste($1, 4000, 'especes', 'Acompte C1') r`,
        [sharedId],
      );
      assert.equal(Number(paid.montant_regle_da), 4000);
      assert.equal(paid.statut, 'ouvert');

      const c2Debt = (await db.query(
        `select montant_regle_da from public.dettes_grossistes where client_id = $1 and id = $2`,
        [C2, sharedId],
      )).rows[0];
      assert.equal(Number(c2Debt.montant_regle_da), 0, 'la dette de C2 ne doit jamais être touchée par C1');
    });

    await t.test('2. Encaissement atomique vendre_panier_complet + équilibre comptable + fidélité/crédit sur net', async () => {
      // Vente A : mixte (espèces + carte), remise 50 DA, boîte 140 DA, fidélité CRM, articles TVA 19% + TVA 0%
      // 2 × Éclair (100 HT, TVA 19% -> 238 TTC) + 1 × Baguette (20 HT, TVA 0% -> 20 TTC) + Boîte 140 DA (TVA 0%) - Remise 50 DA = 348 TTC
      const lignesA = JSON.stringify([
        { articleId: PROD_TVA19, qte: 2 },
        { articleId: PROD_TVA0, qte: 1 },
      ]);
      const splitsA = JSON.stringify([
        { mode: 'especes', amountDa: 200 },
        { mode: 'carte', amountDa: 148 },
      ]);
      const resA = await rpc(
        db,
        AUTH_SELLER1,
        `select public.vendre_panier_complet($1, $2::jsonb, 'TKT-67-A', 'carte', 50, 140, 'Boîte 1 kg', $3::jsonb, null, '0550112233') r`,
        [SHOP1, lignesA, splitsA],
      );
      assert.equal(resA.duplicate, false);
      assert.equal(Number(resA.totalTTC), 348);
      assert.equal(Number(resA.remiseDa), 50);
      assert.equal(Number(resA.emballageDa), 140);
      assert.equal(resA.modePaiement, 'carte');

      // Rejeu idempotent exact -> duplicate = true sans toucher stock ni fidélité
      const stockAfterA = Number((await db.query(
        `select coalesce(sum(qte_rest), 0) n from public.lots where client_id = $1 and site_id = $2 and article_id = $3`,
        [C1, SHOP1, PROD_TVA19],
      )).rows[0].n);
      const replayA = await rpc(
        db,
        AUTH_SELLER1,
        `select public.vendre_panier_complet($1, $2::jsonb, 'TKT-67-A', 'carte', 50, 140, 'Boîte 1 kg', $3::jsonb, null, '0550112233') r`,
        [SHOP1, lignesA, splitsA],
      );
      assert.equal(replayA.duplicate, true);
      assert.equal(replayA.sale_id, resA.sale_id);
      assert.equal(Number((await db.query(
        `select coalesce(sum(qte_rest), 0) n from public.lots where client_id = $1 and site_id = $2 and article_id = $3`,
        [C1, SHOP1, PROD_TVA19],
      )).rows[0].n), stockAfterA);

      // Rejeu altéré sur le même ticket -> refus 23505
      await assert.rejects(
        rpc(
          db,
          AUTH_SELLER1,
          `select public.vendre_panier_complet($1, $2::jsonb, 'TKT-67-A', 'carte', 0, 140, 'Boîte 1 kg', '[]'::jsonb, null, '0550112233') r`,
          [SHOP1, lignesA],
        ),
        /Ticket deja utilise/,
      );

      // Le même ticket ne doit pas masquer une modification du paiement ou de la fidélité.
      await assert.rejects(
        rpc(db, AUTH_SELLER1, `select public.vendre_panier_complet($1, $2::jsonb, 'TKT-67-A', 'carte', 50, 140, 'Boîte 1 kg', $3::jsonb, null, '0550112233') r`,
          [SHOP1, lignesA, JSON.stringify([{mode:'especes',amountDa:100},{mode:'carte',amountDa:248}])]),
        /Ticket deja utilise/,
      );
      await assert.rejects(
        rpc(db, AUTH_SELLER1, `select public.vendre_panier_complet($1, $2::jsonb, 'TKT-67-A', 'carte', 50, 140, 'Boîte 1 kg', $3::jsonb, null, null) r`,
          [SHOP1, lignesA, JSON.stringify([{mode:'especes',amountDa:200},{mode:'carte',amountDa:148}])]),
        /Ticket deja attribue a un autre client/,
      );

      // Vérifie que crm_ventes.montant_da = NET 348 DA (et non le brut avant remise)
      const crmSale = (await db.query(`select montant_da from public.crm_ventes where vente_id = $1`, [resA.sale_id])).rows[0];
      assert.equal(Number(crmSale.montant_da), 348);

      // Vente B : mode mobile (BaridiMob), taux unique 19% + remise 19 DA -> 1 × Éclair (119 TTC) - 19 = 100 TTC
      const resB = await rpc(
        db,
        AUTH_SELLER1,
        `select public.vendre_panier_complet($1, $2::jsonb, 'TKT-67-B', 'mobile', 19, 0, null, '[]'::jsonb, null, null) r`,
        [SHOP1, JSON.stringify([{ articleId: PROD_TVA19, qte: 1 }])],
      );
      assert.equal(resB.modePaiement, 'mobile');
      assert.equal(Number(resB.totalTTC), 100);

      // Vente C : crédit carnet + remise 20 DA + emballage 50 DA -> 2 × Baguette (40) + 50 - 20 = 70 DA net
      const resC = await rpc(
        db,
        AUTH_SELLER1,
        `select public.vendre_panier_complet($1, $2::jsonb, 'TKT-67-C', 'cheque_virement', 20, 50, 'Sachet', '[]'::jsonb, $3::jsonb, '0550112233') r`,
        [
          SHOP1,
          JSON.stringify([{ articleId: PROD_TVA0, qte: 2 }]),
          JSON.stringify({ nomDebiteur: 'Café El Aurassi', telephone: '0550112233', typeCompte: 'cafe_entreprise' }),
        ],
      );
      assert.ok(resC.creditId, 'creditId doit être retourné');
      assert.equal(Number(resC.totalTTC), 70);
      const creditRow = (await db.query(`select montant_total_da from public.credits_clients where id = $1`, [resC.creditId])).rows[0];
      assert.equal(Number(creditRow.montant_total_da), 70, 'le crédit carnet doit refléter le NET TTC');

      // Vente D : espèces pures sur Boutique Principale (3 × Baguette = 60 DA)
      const resD = await rpc(
        db,
        AUTH_SELLER1,
        `select public.vendre_panier_complet($1, $2::jsonb, 'TKT-67-D', 'especes', 0, 0, null, '[]'::jsonb, null, null) r`,
        [SHOP1, JSON.stringify([{ articleId: PROD_TVA0, qte: 3 }])],
      );
      assert.equal(Number(resD.totalTTC), 60);

      // Vente E : sur Boutique Annexe (SHOP1B) par le propriétaire, pour vérifier l'isolation de la vue vendeur_ventes
      await rpc(
        db,
        AUTH_OWNER1,
        `select public.vendre_panier_complet($1, $2::jsonb, 'TKT-67-SHOP1B', 'especes', 0, 0, null, '[]'::jsonb, null, null) r`,
        [SHOP1B, JSON.stringify([{ articleId: PROD_TVA19, qte: 1 }])],
      );

      // Un vendeur ne peut pas rejouer un ticket d'une boutique qui ne lui est pas affectée.
      await assert.rejects(
        rpc(db, AUTH_SELLER1, `select public.vendre_panier_complet($1, $2::jsonb, 'TKT-67-SHOP1B', 'especes', 0, 0, null, '[]'::jsonb, null, null) r`,
          [SHOP1B, JSON.stringify([{ articleId: PROD_TVA19, qte: 1 }])]),
        /Site non autorise/,
      );

      // Contrôle comptable réel : les lignes générées par vendre_panier_complet doivent passer
      // validerLignesVentesComptables + ecrituresComptables + controleEquilibre avec 0 écart et 0 anomalie !
      const ventesRows = (await db.query(
        `select id, numero, date_vente::text as date_vente, total_ht, total_ttc, lignes
           from public.ventes
          where client_id = $1
          order by id`,
        [C1],
      )).rows;
      const valide = validerLignesVentesComptables(ventesRows);
      assert.equal(valide.ok, true, valide.ok ? '' : `validation échouée: ${valide.raison}`);
      const mapped = valide.lignes.map((v) => {
        const lignes = v.lignes ?? [];
        const taux = lignes.map((l) => l.tva).filter((x) => typeof x === 'number' && Number.isFinite(x));
        const uniqueTaux = Array.from(new Set(taux));
        const tva =
          uniqueTaux.length === 1
            ? uniqueTaux[0]
            : v.total_ht > 0
              ? Math.round(((v.total_ttc - v.total_ht) / v.total_ht) * 10000) / 100
              : 0;
        return {
          id: v.id,
          numero: v.numero,
          date: v.date_vente.slice(0, 10),
          site: 'Pâtisserie Solidarité 67',
          totalHT: v.total_ht,
          totalTTC: v.total_ttc,
          tva,
          lignes: lignes.length > 0 ? lignes : undefined,
        };
      });
      const ecritures = ecrituresComptables({ ventes: mapped, avoirs: [] });
      const eq = controleEquilibre(ecritures);
      assert.equal(eq.ok, true, `écart comptable inattendu: ${eq.ecart}`);
      assert.equal(eq.verse, true, `anomalies comptables détectées: ${eq.anomalies}`);
      assert.equal(eq.ecart, 0);
      assert.equal(eq.anomalies, 0);
    });

    await t.test('3. Vue vendeur_ventes sans coût + rapprochement unifié valider_tiroir_jour (6 args)', async () => {
      // Vérifie que l'ancienne surcharge cassée 4 arguments de valider_tiroir_jour a bien été supprimée
      const overloads = (await db.query(
        `select oid::regprocedure::text as sig
           from pg_proc
          where pronamespace = 'public'::regnamespace
            and proname = 'valider_tiroir_jour'`,
      )).rows.map((r) => r.sig);
      assert.equal(overloads.length, 1, `une seule signature canonique attendue, reçu: ${overloads.join(', ')}`);
      assert.match(overloads[0], /valider_tiroir_jour\(date,uuid,numeric,numeric,numeric,text\)/);

      // Le vendeur (assigné uniquement à SHOP1) voit les ventes de SHOP1 via vendeur_ventes, pas SHOP1B, et aucune colonne total_ht
      const sellerSales = await asAuth(db, AUTH_SELLER1, () =>
        db.query(`select * from public.vendeur_ventes order by ticket asc`),
      );
      assert.ok(sellerSales.rows.length >= 4);
      assert.ok(sellerSales.rows.every((r) => r.site_id === SHOP1), 'vendeur ne doit voir que SHOP1');
      assert.equal('total_ht' in sellerSales.rows[0], false, 'vendeur_ventes ne doit pas exposer total_ht');

      // Vérifie le calcul espèces du tiroir sur SHOP1 :
      //   - Vente A mixte : 200 DA en espèces (sur 348 TTC)
      //   - Vente B mobile : 0 DA espèces
      //   - Vente C crédit : 0 DA espèces (vente_a_credit = true)
      //   - Vente D espèces : 60 DA espèces
      //   Total ventes espèces SHOP1 = 260 DA
      //   - Sortie tiroir terrain enregistrée en test 1 : 1500 DA (achat_marche)
      //   - Avance salariale pointages_avances (pris_au_tiroir = true) : 300 DA
      //   Total attendu recalculé côté serveur (p_attendu client ignoré) :
      //     especes_attendues = 260 - 1500 - 300 = -1540 DA
      //     avec fond_ouverture = 2000 DA et especes_comptees = 460 DA -> ecart = 460 - (2000 - 1540) = 0 DA
      await rpc(
        db,
        AUTH_OWNER1,
        `select public.suite_pro_appliquer_operation($1, 'pointage', $2::jsonb, $3, $4) r`,
        [
          randomUUID(),
          JSON.stringify({
            id: randomUUID(),
            siteId: SHOP1,
            date: today,
            employeNom: 'Yacine',
            role: 'vendeur',
            statut: 'present',
            salaireJourDa: 2000,
            avanceDa: 300,
            prisAuTiroir: true,
          }),
          C1,
          AUTH_OWNER1,
        ],
      );

      // Clôture en aveugle par le vendeur -> blind = true, aucun caisse_bilan révélé, p_attendu bidon ignoré
      const blindClose = await rpc(
        db,
        AUTH_SELLER1,
        `select public.valider_tiroir_jour($1::date, $2::uuid, 2000, 460, 999999, 'Clôture soir') r`,
        [today, SHOP1],
      );
      assert.equal(blindClose.blind, true);
      assert.equal(blindClose.caisse_bilan, undefined);

      // Clôture par le propriétaire -> caisse_bilan complet exact au centime (p_attendu client ignoré)
      const ownerClose = await rpc(
        db,
        AUTH_OWNER1,
        `select public.valider_tiroir_jour($1::date, $2::uuid, 2000, 460, 999999, 'Clôture soir') r`,
        [today, SHOP1],
      );
      assert.equal(Number(ownerClose.caisse_bilan.ventes_especes_da), 260);
      assert.equal(Number(ownerClose.caisse_bilan.sorties_tiroir_da), 1500);
      assert.equal(Number(ownerClose.caisse_bilan.avances_salariales_da), 300);
      assert.equal(Number(ownerClose.caisse_bilan.especes_attendues), -1540);
      assert.equal(Number(ownerClose.caisse_bilan.ecart), 0);
    });

    await t.test('4. RLS fermées (cake_dz_metadata, pointages_express) + durcissement enregistrer_ajustement_inventaire', async () => {
      // Vérifie que les 2 policies permissives de Migration 65 sur cake_dz_metadata n'existent plus
      const leakyPolicies = (await db.query(
        `select policyname from pg_policies
          where schemaname = 'public' and tablename = 'cake_dz_metadata'
            and policyname in ('cake_dz_metadata_select_all_roles', 'cake_dz_metadata_write_front')`,
      )).rows;
      assert.equal(leakyPolicies.length, 0, 'les anciennes policies permissives cake_dz_metadata doivent être supprimées');

      // Ajustement inventaire :
      // 4a. Rejette un article appartenant à C2 appelé par C1
      await assert.rejects(
        rpc(db, AUTH_OWNER1, `select public.enregistrer_ajustement_inventaire($1, $2, 5, 100, 'Cross tenant', null) r`, [PROD_C2, SHOP1]),
        /Article hors perimetre/,
      );

      // 4b. Le rôle labo force pu = 0 et accepte p_dlc explicite + 2 ajustements consécutifs sans collision de numéro de lot
      const adj1 = await rpc(
        db,
        AUTH_LAB1,
        `select public.enregistrer_ajustement_inventaire($1, $2, 4, 999, 'Comptage labo 1', '2027-06-15'::date) r`,
        [PROD_TVA19, LAB1],
      );
      const adj2 = await rpc(
        db,
        AUTH_LAB1,
        `select public.enregistrer_ajustement_inventaire($1, $2, 3, 888, 'Comptage labo 2', '2027-06-20'::date) r`,
        [PROD_TVA19, LAB1],
      );
      assert.notEqual(adj1.numero, adj2.numero, 'les numéros de lot générés consécutivement ne doivent pas entrer en collision');

      const lot1 = (await db.query(`select pu, dlc::text as dlc from public.lots where id = $1`, [adj1.lot_id])).rows[0];
      assert.equal(Number(lot1.pu), 0, 'un ajustement effectué par le labo doit forcer pu = 0');
      assert.equal(lot1.dlc, '2027-06-15');

      // 4c. Suspension de l'accès labo via acces_equipe -> bloque pointages_express ET enregistrer_ajustement_inventaire
      await db.query(
        `insert into public.acces_equipe(client_id, email, nom, role, actif, premiere_connexion_approuvee, horaire_actif)
         values ($1, 'lab1-67@example.test', 'Chef Labo 1', 'labo', false, true, false)`,
        [C1],
      );
      try {
        await assert.rejects(
          asAuth(db, AUTH_LAB1, () =>
            db.query(
              `insert into public.pointages_express(id, client_id, date_pointage, worker_key, worker_name, statut)
               values ('blocked-lab-67', $1, $2, 'lab', 'Labo', 'present')`,
              [C1, today],
            ),
          ),
          /row-level security/i,
        );
        await assert.rejects(
          rpc(db, AUTH_LAB1, `select public.enregistrer_ajustement_inventaire($1, $2, 1, 0, 'Test suspendu', null) r`, [PROD_TVA19, LAB1]),
          /Acces equipe suspendu/,
        );
      } finally {
        await db.query(`delete from public.acces_equipe where client_id = $1 and email = 'lab1-67@example.test'`, [C1]);
      }
    });

    await t.test('Fabrication rapide : la fin et la consommation sont atomiques', async () => {
      const ingredient = randomUUID(), product = randomUUID(), family = randomUUID(), version = randomUUID();
      await db.query(`insert into public.articles(id,client_id,code,nom,niveau,unite) values ($1,$2,'MP-68','Matière test','matiere','kg')`, [ingredient,C1]);
      await db.query(`insert into public.articles(id,client_id,code,nom,niveau,unite) values ($1,$2,'PF-68-OF','Produit test','produit','pcs')`, [product,C1]);
      await db.query(`insert into public.recette_familles(id,client_id,code,nom,produit_id) values ($1,$2,'REC-68','Recette test',$3)`, [family,C1,product]);
      await db.query(`insert into public.recette_versions(id,client_id,famille_id,rendement_qte,ingredients) values ($1,$2,$3,1,$4::jsonb)`,
        [version,C1,family,JSON.stringify([{articleId:ingredient,q:1,u:'kg'}])]);
      await db.query(`insert into public.lots(client_id,article_id,site_id,numero,qte_init,qte_rest,pu,date_reception,dlc)
        values ($1,$2,$3,'MP-LOT-68',10,10,5,$4::date,$4::date + 5)`, [C1,ingredient,SHOP1,today]);
      // Le numéro vide échoue à la dernière étape : même l'OF et la consommation sont annulés.
      await assert.rejects(rpc(db, AUTH_OWNER1, `select public.produire_fournee_rapide($1,$2,2,$3::date,'',$3::date + 2) r`, [version,SHOP1,today]), /Numero de lot invalide/);
      let stock = (await db.query(`select qte_rest from public.lots where client_id=$1 and numero='MP-LOT-68'`, [C1])).rows[0];
      assert.equal(Number(stock.qte_rest), 10);
      assert.equal((await db.query(`select count(*)::int n from public.ordres_fabrication where client_id=$1 and version_id=$2`, [C1,version])).rows[0].n, 0);
      await rpc(db, AUTH_OWNER1, `select public.produire_fournee_rapide($1,$2,2,$3::date,'PROD-68-TEST',$3::date + 2) r`, [version,SHOP1,today]);
      stock = (await db.query(`select qte_rest from public.lots where client_id=$1 and numero='MP-LOT-68'`, [C1])).rows[0];
      assert.equal(Number(stock.qte_rest), 8);
      assert.equal((await db.query(`select count(*)::int n from public.lots where client_id=$1 and numero='PROD-68-TEST'`, [C1])).rows[0].n, 1);
    });

    await t.test('5. RPCs utilitaires (equipe_definir_sites_admin, rate_limits, assistant_idempotency) & Pack 35 viennoiserie', async () => {
      // 5a. equipe_definir_sites_admin : interdit à authenticated, autorisé à service_role
      await assert.rejects(
        rpc(db, AUTH_OWNER1, `select public.equipe_definir_sites_admin($1, $2, $3::uuid[]) r`, [C1, U_SELLER1, [SHOP1, SHOP1B]]),
        /permission denied/i,
      );
      const assigned = await rpcService(
        db,
        `select public.equipe_definir_sites_admin($1, $2, $3::uuid[]) r`,
        [C1, U_SELLER1, [SHOP1, SHOP1B, LAB1]], // LAB1 filtré car vendeur = boutique uniquement
      );
      assert.equal(assigned.site_ids.length, 2);
      assert.ok(!assigned.site_ids.includes(LAB1), 'un vendeur ne doit pas recevoir un laboratoire');

      // 5b. patisgest_rate_limit_check / reset : interdit à authenticated, fonctionnel sous service_role
      await assert.rejects(
        rpc(db, AUTH_OWNER1, `select public.patisgest_rate_limit_check('login:test', 2, 60) r`),
        /permission denied/i,
      );
      const r1 = await rpcService(db, `select public.patisgest_rate_limit_check('login:67-test', 2, 60) r`);
      const r2 = await rpcService(db, `select public.patisgest_rate_limit_check('login:67-test', 2, 60) r`);
      const r3 = await rpcService(db, `select public.patisgest_rate_limit_check('login:67-test', 2, 60) r`);
      assert.equal(r1.ok, true);
      assert.equal(r2.ok, true);
      assert.equal(r3.ok, false);
      assert.ok(r3.retry_after_sec >= 1);
      await asService(db, () => db.query(`select public.patisgest_rate_limit_reset('login:67-test')`));
      const r4 = await rpcService(db, `select public.patisgest_rate_limit_check('login:67-test', 2, 60) r`);
      assert.equal(r4.ok, true);

      // 5c. assistant_idempotency_lire / ecrire : persistance + isolation par utilisateur/tenant
      await asAuth(db, AUTH_OWNER1, () =>
        db.query(`select public.assistant_idempotency_ecrire('tok-67', $1::jsonb, 600)`, [JSON.stringify({ ok: true, id: 'abc' })]),
      );
      const readOwn = await rpc(db, AUTH_OWNER1, `select public.assistant_idempotency_lire('tok-67') r`);
      assert.deepEqual(readOwn, { ok: true, id: 'abc' });
      const readOther = await rpc(db, AUTH_OWNER2, `select public.assistant_idempotency_lire('tok-67') r`);
      assert.equal(readOther, null, 'un autre tenant ne doit jamais lire un jeton d’idempotence');

      // 5d. importer_pack_patisserie_dz('viennoiserie', 'reel_dz') : 4 viennoiserie + 8 commun = 12 articles
      const packRes = await rpc(
        db,
        AUTH_OWNER2,
        `select public.importer_pack_patisserie_dz('viennoiserie', 'reel_dz') r`,
      );
      assert.equal(packRes.ok, true);
      assert.equal(packRes.total, 12);
      assert.equal(packRes.imported, 12);
      assert.equal(packRes.activite, 'viennoiserie');
      // Le catalogue client et la RPC doivent être identiques pour les 35 articles,
      // même quand un sous-ensemble a déjà été importé.
      const all = await rpc(db, AUTH_OWNER2, `select public.importer_pack_patisserie_dz('mixte', 'reel_dz') r`);
      assert.equal(all.total, 35);
      assert.equal(all.imported, 23);
      const actual = (await db.query(`select code, nom, niveau, unite, seuil, pv_ht, tva from public.articles where client_id = $1`, [C2])).rows;
      const expected = filterPackByActivityAndVat('mixte', 'reel_dz');
      const byCode = new Map(actual.map(row => [row.code, row]));
      for (const item of expected) {
        const row = byCode.get(item.code);
        assert.ok(row, `article ${item.code} absent`);
        assert.deepEqual([row.nom, row.niveau, row.unite, Number(row.seuil), Number(row.pv_ht), Number(row.tva)],
          [item.nom, item.niveau, item.unite, item.seuil, item.pvHt, item.tva]);
      }

    });
  } finally {
    await db.close();
  }
});

test('Migration 68 — Alerte équipe EN LIGNE (connectivite-cron) & isolation secret owner-switch', async (t) => {
  await t.test('l’équipe labo/vendeur EN LIGNE reçoit bien l’alerte quand le propriétaire décroche', async () => {
    const dispatched = [];
    const recorded = [];
    const marked = [];

    const res = await runOfflineDisconnectAlertsWithDeps({
      thresholdMin: 60,
      nowIso: () => '2026-12-06T12:00:00.000Z',
      masterPhone: '0550999999',
      loadOfflineUsers: async () => ({
        data: [
          {
            id: 'u-owner-1',
            client_id: 'client-1',
            nom: 'Patron Amine',
            email: 'patron@patisserie.dz',
            role: 'proprietaire',
            telephone: '0550123456',
            last_seen_at: '2026-12-06T10:00:00.000Z',
            offline_alert_sent_at: null,
            offline_alert_count: 0,
            clients: { id: 'client-1', nom: 'Pâtisserie El Bahdja' },
          },
        ],
        error: null,
      }),
      // loadTeamContacts retourne TOUTE l'équipe (dont le labo & vendeur EN LIGNE, absents de loadOfflineUsers)
      loadTeamContacts: async (clientIds) => {
        assert.deepEqual(clientIds, ['client-1']);
        return {
          data: [
            { client_id: 'client-1', role: 'proprietaire', telephone: '0550123456' },
            { client_id: 'client-1', role: 'labo', telephone: '0661000001' },
            { client_id: 'client-1', role: 'vendeur', telephone: '0770000002' },
          ],
          error: null,
        };
      },
      dispatchAlert: async (args) => {
        dispatched.push(args);
        return {
          canaux: ['sms'],
          statut: 'envoye',
          results: args.recipients.map((to) => ({ channel: 'sms', provider: 'webhook', to, ok: true })),
        };
      },
      recordAlert: async (payload) => {
        recorded.push(payload);
        return { error: null };
      },
      markAlertSent: async (userId, checkedAt, nextCount) => {
        marked.push({ userId, checkedAt, nextCount });
        return { error: null };
      },
    });

    assert.equal(res.ok, true);
    assert.equal(res.disconnectedFound, 1);
    assert.equal(res.alertsDispatched, 1);
    assert.equal(dispatched.length, 1);
    assert.deepEqual(
      dispatched[0].recipients,
      ['+213550999999', '+213661000001', '+213770000002'],
      'Master + labo EN LIGNE + vendeur EN LIGNE doivent tous recevoir l’alerte',
    );
    assert.equal(recorded.length, 1);
    assert.equal(marked.length, 1);
  });

  await t.test('owner-switch : isolé de SUPABASE_SERVICE_ROLE_KEY et fail-closed en production sans secret dédié', () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevSwitch = process.env.PATISGEST_OWNER_SWITCH_SECRET;
    const prevService = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const payload = {
      ownerAuthUserId: 'owner-auth-1',
      clientId: 'client-1',
      targetRole: 'vendeur',
      targetEmail: 'vendeur@test.dz',
      targetNom: 'Vendeur Test',
      targetUtilisateurId: 'u-vendeur-1',
      expires: Date.now() + 60_000,
    };

    try {
      process.env.NODE_ENV = 'production';
      delete process.env.PATISGEST_OWNER_SWITCH_SECRET;
      process.env.SUPABASE_SERVICE_ROLE_KEY = 'super-secret-service-role-key-never-use-here';

      // Sans PATISGEST_OWNER_SWITCH_SECRET en production -> fail-closed
      assert.throws(() => signOwnerSwitchToken(payload), /PATISGEST_OWNER_SWITCH_SECRET/);
      const forged = signOwnerSwitchToken(payload, process.env.SUPABASE_SERVICE_ROLE_KEY);
      assert.equal(verifyOwnerSwitchToken(forged, 'owner-auth-1', 'client-1'), null);

      // Avec un secret dédié >= 16 caractères -> signature et vérification OK, rejet du jeton signé par service_role
      process.env.PATISGEST_OWNER_SWITCH_SECRET = 'dedicated-owner-switch-secret-67';
      const validToken = signOwnerSwitchToken(payload);
      const verified = verifyOwnerSwitchToken(validToken, 'owner-auth-1', 'client-1');
      assert.ok(verified);
      assert.equal(verified.targetRole, 'vendeur');
      assert.equal(verifyOwnerSwitchToken(forged, 'owner-auth-1', 'client-1'), null);
    } finally {
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
      if (prevSwitch === undefined) delete process.env.PATISGEST_OWNER_SWITCH_SECRET;
      else process.env.PATISGEST_OWNER_SWITCH_SECRET = prevSwitch;
      if (prevService === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
      else process.env.SUPABASE_SERVICE_ROLE_KEY = prevService;
    }
  });
});
