import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { creerChaineActive } from './support/chaine-active.mjs';

const CLIENT_ID = '44444444-4444-4444-8444-444444444401';
const OWNER_AUTH = '44444444-4444-4444-8444-444444444402';
const VENDEUR_AUTH = '44444444-4444-4444-8444-444444444403';
const LABO_AUTH = '44444444-4444-4444-8444-444444444404';
const OWNER_USER_ID = '44444444-4444-4444-8444-444444444405';
const VENDEUR_USER_ID = '44444444-4444-4444-8444-444444444406';
const LABO_USER_ID = '44444444-4444-4444-8444-444444444407';

const SITE_LAB = '44444444-4444-4444-8444-444444444410';
const SITE_SHOP_A = '44444444-4444-4444-8444-444444444411';
const SITE_SHOP_B = '44444444-4444-4444-8444-444444444412';

const ART_CROISSANT = '44444444-4444-4444-8444-444444444421';
const ART_MILLE = '44444444-4444-4444-8444-444444444422';
const ART_FARINE = '44444444-4444-4444-8444-444444444423';
const ART_TRANSIT_ONLY = '44444444-4444-4444-8444-444444444424';

async function setAuthUid(db, uid) {
  await db.query(`select set_config('test.uid', $1, false)`, [uid ?? '']);
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [uid ?? '']);
  await db.query(`select set_config('role', 'authenticated', false)`);
}

async function setSuperuser(db) {
  await db.query(`select set_config('role', 'postgres', false)`);
  await db.query(`select set_config('test.uid', '', false)`);
}

function addDaysIso(iso, days) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

describe('Phase 4 — SQL Migration 82 (PGlite chaîne active complète)', () => {
  let db;
  let version;
  let fichiers;
  let today;

  before(async () => {
    const etat = await creerChaineActive({ through: '82-zzz' });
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

    await db.query(
      `insert into public.clients(id, nom, encaisser_timbre_fiscal)
       values ($1, 'Maison Phase 4', true)
       on conflict (id) do nothing`,
      [CLIENT_ID],
    );
    await db.query(
      `insert into auth.users(id, email)
       values
         ($1, 'patron@phase4.dz'),
         ($2, 'vendeur@phase4.dz'),
         ($3, 'labo@phase4.dz')
       on conflict (id) do nothing`,
      [OWNER_AUTH, VENDEUR_AUTH, LABO_AUTH],
    );
    await db.query(
      `insert into public.utilisateurs(id, auth_user_id, client_id, nom, email, role)
       values
         ($1, $4, $7, 'Patron', 'patron@phase4.dz', 'proprietaire'),
         ($2, $5, $7, 'Vendeur A', 'vendeur@phase4.dz', 'vendeur'),
         ($3, $6, $7, 'Chef Labo', 'labo@phase4.dz', 'labo')
       on conflict (auth_user_id) do nothing`,
      [OWNER_USER_ID, VENDEUR_USER_ID, LABO_USER_ID, OWNER_AUTH, VENDEUR_AUTH, LABO_AUTH, CLIENT_ID],
    );
    await db.query(
      `insert into public.sites(id, client_id, nom, type)
       values
         ($1, $4, 'Labo Central', 'laboratoire'),
         ($2, $4, 'Boutique A', 'boutique'),
         ($3, $4, 'Boutique B', 'boutique')
       on conflict (id) do nothing`,
      [SITE_LAB, SITE_SHOP_A, SITE_SHOP_B, CLIENT_ID],
    );
    // Affecter le vendeur uniquement à Boutique A (interdit sur Boutique B).
    await db.query(
      `insert into public.equipe_sites(utilisateur_id, site_id)
       values ($1, $2)
       on conflict do nothing`,
      [VENDEUR_USER_ID, SITE_SHOP_A],
    );
    await db.query(
      `insert into public.articles(id, client_id, code, nom, niveau, unite, pv_ht, tva, seuil, alerte_jours)
       values
         ($1, $5, 'CR-P4', 'Croissant Beurre', 'produit', 'pcs', 100, 0, 5, 3),
         ($2, $5, 'MF-P4', 'Mille-feuille', 'produit', 'pcs', 200, 0, 5, 3),
         ($3, $5, 'FAR-P4', 'Farine Phase 4', 'matiere', 'kg', 100, 0, 5, 60),
         ($4, $5, 'TR-P4', 'Tarte Transit', 'produit', 'pcs', 300, 0, 5, 3)
       on conflict (id) do nothing`,
      [ART_CROISSANT, ART_MILLE, ART_FARINE, ART_TRANSIT_ONLY, CLIENT_ID],
    );
    await db.query(
      `insert into public.lots(client_id, article_id, site_id, numero, qte_init, qte_rest, pu, dlc, date_reception, bloque)
       values
         ($1, $2, $5, 'LOT-CR-A1', 50, 50, 45, $7::date, $8::date, false),
         ($1, $3, $5, 'LOT-MF-A1', 30, 30, 90, $7::date, $8::date, false),
         ($1, $4, $6, 'LOT-FAR-L1', 25, 25, 110, $7::date, $8::date, false),
         ($1, $9, $6, 'LOT-TR-L1', 10, 10, 150, $7::date, $8::date, false)`,
      [
        CLIENT_ID,
        ART_CROISSANT,
        ART_MILLE,
        ART_FARINE,
        SITE_SHOP_A,
        SITE_LAB,
        addDaysIso(today, 10),
        today,
        ART_TRANSIT_ONLY,
      ],
    );
  });

  after(async () => {
    if (db) await db.close();
  });

  test('chaîne active >= 80 fichiers, version schéma >= 82 (inclut migration 82)', () => {
    assert.ok(version >= 82, `version attendue >= 81, reçu ${version}`);
    assert.ok(fichiers.length >= 80, `fichiers attendus >= 80, reçu ${fichiers.length}`);
    assert.ok(fichiers.includes('82-phase4-m10-m12-m13-unification.sql'));
  });

  test('M10 SQL : livraison B2B scellée + acompte unique + retour invendus sans double sortie caisse', async () => {
    await setAuthUid(db, OWNER_AUTH);
    const lines = JSON.stringify([
      { articleId: ART_CROISSANT, qte: 10 },
      { articleId: ART_MILLE, qte: 5 },
    ]);
    // 10 * 100 + 5 * 200 = 2000 DA TTC, acompte 600 DA espèces.
    const r1 = await db.query(
      `select public.enregistrer_livraison_b2b(
         $1::uuid, 'Café El Bahdja', '0551234567', $2::jsonb, 600, 'especes', 'b2b-ref-001', null
       ) as res`,
      [SITE_SHOP_A, lines],
    );
    const d1 = r1.rows[0].res;
    assert.equal(d1.duplicate, false);
    assert.equal(Number(d1.total_ttc_da), 2000);
    assert.equal(Number(d1.acompte_da), 600);
    assert.equal(Number(d1.reste_da), 1400);
    assert.equal(d1.statut, 'ouvert');

    // Rejeu idempotent exact
    const r2 = await db.query(
      `select public.enregistrer_livraison_b2b(
         $1::uuid, 'Café El Bahdja', '0551234567', $2::jsonb, 600, 'especes', 'b2b-ref-001', null
       ) as res`,
      [SITE_SHOP_A, lines],
    );
    assert.equal(r2.rows[0].res.duplicate, true);
    assert.equal(r2.rows[0].res.sale_id, d1.sale_id);

    // Vente réelle scellée SHA-256 + stock FEFO déduit
    await setSuperuser(db);
    const saleCheck = await db.query(
      `select hash_courant, vente_a_credit, total_ttc from public.ventes where id = $1::uuid`,
      [d1.sale_id],
    );
    assert.ok(saleCheck.rows[0].hash_courant, 'vente B2B doit être scellée SHA-256');
    assert.equal(saleCheck.rows[0].vente_a_credit, true);
    const lotCheck = await db.query(
      `select qte_rest from public.lots where client_id = $1::uuid and article_id = $2::uuid and site_id = $3::uuid`,
      [CLIENT_ID, ART_CROISSANT, SITE_SHOP_A],
    );
    assert.equal(Number(lotCheck.rows[0].qte_rest), 40, '50 - 10 croissants livrés');

    // Synthèse caisse : acompte compté UNE SEULE FOIS, ventes_especes = 0
    const syn1 = await db.query(
      `select public.patisgest_synthese_jour_caisse($1::uuid, $2::uuid, $3::date, 0, false) as s`,
      [CLIENT_ID, SITE_SHOP_A, today],
    );
    assert.equal(Number(syn1.rows[0].s.ventes_especes_da), 0);
    assert.equal(Number(syn1.rows[0].s.ventes_credit_da), 2000);
    assert.equal(Number(syn1.rows[0].s.reglements_credits_especes_da), 600);
    assert.equal(Number(syn1.rows[0].s.especes_attendues), 600);

    // Retour invendus : 4 croissants (= 400 DA) en destruction -> baisse créance, ZERO retrait espèces tiroir
    await setAuthUid(db, OWNER_AUTH);
    const ret = await db.query(
      `select public.enregistrer_retour_invendus_b2b($1::uuid, $2::jsonb, 'Invendus soir') as res`,
      [d1.credit_id, JSON.stringify([{ articleId: ART_CROISSANT, qte: 4, mode: 'destruction' }])],
    );
    const rd = ret.rows[0].res;
    assert.equal(Number(rd.avoir_total_da), 400);
    assert.equal(Number(rd.nouveau_total_da), 1600);
    assert.equal(Number(rd.reste_da), 1000);
    assert.equal(rd.statut, 'ouvert');

    // Interdit de réduire la créance sous le montant déjà encaissé (600 DA) :
    // 1600 - (5×200 + 1×100) = 500 DA < 600 DA encaissés -> refus strict.
    await assert.rejects(
      () =>
        db.query(
          `select public.enregistrer_retour_invendus_b2b($1::uuid, $2::jsonb, 'Trop') as res`,
          [
            d1.credit_id,
            JSON.stringify([
              { articleId: ART_MILLE, qte: 5, mode: 'destruction' },
              { articleId: ART_CROISSANT, qte: 1, mode: 'destruction' },
            ]),
          ],
        ),
      /encaisse|reduirait/i,
    );

    await setSuperuser(db);
    const syn2 = await db.query(
      `select public.patisgest_synthese_jour_caisse($1::uuid, $2::uuid, $3::date, 0, false) as s`,
      [CLIENT_ID, SITE_SHOP_A, today],
    );
    assert.equal(Number(syn2.rows[0].s.avoirs_ttc_da), 400);
    assert.equal(Number(syn2.rows[0].s.avoirs_especes_da), 0, 'zéro double retrait espèces sur vente à crédit');
    assert.equal(Number(syn2.rows[0].s.especes_attendues), 600);
  });

  test('M10 SQL : lettrage FIFO strict + dette grossiste payée depuis tiroir + vue dettes unifiée RLS', async () => {
    await setSuperuser(db);
    const oldId = '44444444-4444-4444-8444-444444444451';
    const newId = '44444444-4444-4444-8444-444444444452';
    await db.query(
      `insert into public.credits_clients(id, client_id, site_id, nom_debiteur, montant_total_da, montant_regle_da, statut, created_at)
       values
         ($1, $3, $4, 'Salon Tea FIFO', 1000, 0, 'ouvert', now() - interval '5 days'),
         ($2, $3, $4, 'Salon Tea FIFO', 1500, 0, 'ouvert', now() - interval '1 day')`,
      [oldId, newId, CLIENT_ID, SITE_SHOP_A],
    );

    await setAuthUid(db, OWNER_AUTH);
    await assert.rejects(
      () =>
        db.query(
          `select public.encaisser_reglement_fifo_client('Salon Tea FIFO', 2500.01, $1::uuid, 'especes', 'Trop')`,
          [SITE_SHOP_A],
        ),
      /depasse/i,
    );

    const fifo = await db.query(
      `select public.encaisser_reglement_fifo_client('Salon Tea FIFO', 1200, $1::uuid, 'especes', 'Versement FIFO') as res`,
      [SITE_SHOP_A],
    );
    assert.equal(Number(fifo.rows[0].res.montant_encaisse_da), 1200);
    assert.equal(Number(fifo.rows[0].res.reste_global_da), 1300);
    assert.equal(fifo.rows[0].res.allocations[0].credit_id, oldId);
    assert.equal(fifo.rows[0].res.allocations[0].statut, 'solde');
    assert.equal(fifo.rows[0].res.allocations[1].credit_id, newId);
    assert.equal(Number(fifo.rows[0].res.allocations[1].montant_da), 200);
    assert.equal(Number(fifo.rows[0].res.allocations[1].reste_da), 1300);

    // Dette grossiste payée depuis tiroir-caisse -> sortie 'fournisseur' atomique
    await setSuperuser(db);
    await db.query(
      `insert into public.dettes_grossistes(id, client_id, fournisseur_nom, montant_total_da, montant_regle_da, statut)
       values ('DG-P4-1', $1, 'Moulins du Sud', 5000, 0, 'ouvert')`,
      [CLIENT_ID],
    );
    await db.query(
      `insert into public.dettes_fournisseurs(id, client_id, data)
       values ('44444444-4444-4444-8444-444444444460', $1, $2::jsonb)`,
      [CLIENT_ID, JSON.stringify({ fournisseurNom: 'Beurre Atlas', montantTotalDa: 3000, montantRegleDa: 500, statut: 'ouvert' })],
    );

    await setAuthUid(db, OWNER_AUTH);
    const payDebt = await db.query(
      `select public.enregistrer_paiement_dette_grossiste('DG-P4-1', 1000, 'especes', 'Acompte farine', true, $1::uuid) as res`,
      [SITE_SHOP_A],
    );
    assert.ok(payDebt.rows[0].res.sortie_tiroir_id, 'doit créer une ligne sorties_tiroir');

    const ownerDebts = await db.query(`select source, fournisseur_nom, reste_da from public.vue_dettes_fournisseurs_unifiee where client_id = $1::uuid order by source`, [CLIENT_ID]);
    assert.equal(ownerDebts.rows.length, 2, 'propriétaire voit grossiste + legacy');

    await setAuthUid(db, VENDEUR_AUTH);
    const vendeurDebts = await db.query(`select id from public.vue_dettes_fournisseurs_unifiee where client_id = $1::uuid`, [CLIENT_ID]);
    assert.equal(vendeurDebts.rows.length, 0, 'vendeur ne doit voir aucune dette fournisseur');

    await setSuperuser(db);
    const syn = await db.query(
      `select public.patisgest_synthese_jour_caisse($1::uuid, $2::uuid, $3::date, 0, false) as s`,
      [CLIENT_ID, SITE_SHOP_A, today],
    );
    assert.equal(Number(syn.rows[0].s.sorties_marche_da), 1000);
    assert.equal(Number(syn.rows[0].s.sorties_tiroir_da), 1000);
  });

  test('M12 SQL : transfert 2 temps en_transit bloque le stock et trace les écarts en perte exacte', async () => {
    await setAuthUid(db, LABO_AUTH);
    const exp = await db.query(
      `select public.expedier_transfert_signe(
         $1::uuid, $2::uuid, $3::uuid, 10, 'Livraison matin', 'Chef Labo', 'tr-p4-001'
       ) as res`,
      [ART_TRANSIT_ONLY, SITE_LAB, SITE_SHOP_A],
    );
    const ed = exp.rows[0].res;
    assert.equal(ed.statut, 'en_transit');
    assert.equal(ed.rejoue, false);

    // Rejeu idempotent
    const exp2 = await db.query(
      `select public.expedier_transfert_signe(
         $1::uuid, $2::uuid, $3::uuid, 10, 'Livraison matin', 'Chef Labo', 'tr-p4-001'
       ) as res`,
      [ART_TRANSIT_ONLY, SITE_LAB, SITE_SHOP_A],
    );
    assert.equal(exp2.rows[0].res.rejoue, true);
    assert.equal(exp2.rows[0].res.bon_id, ed.bon_id);

    // Le lot destination doit être strictement bloqué tant que non signé
    await setSuperuser(db);
    const lotTransit = await db.query(
      `select qte_rest, bloque, bloque_motif from public.lots
        where client_id = $1::uuid and article_id = $2::uuid and site_id = $3::uuid`,
      [CLIENT_ID, ART_TRANSIT_ONLY, SITE_SHOP_A],
    );
    assert.equal(lotTransit.rows[0].bloque, true);
    assert.match(lotTransit.rows[0].bloque_motif, /^en_transit:/);
    assert.equal(Number(lotTransit.rows[0].qte_rest), 10);

    // Vendeur non autorisé sur un bon destiné à Boutique B -> 42501
    await setAuthUid(db, LABO_AUTH);
    const expB = await db.query(
      `select public.expedier_transfert_signe(
         $1::uuid, $2::uuid, $3::uuid, 5, 'Vers B', 'Chef Labo', 'tr-p4-002'
       ) as res`,
      [ART_FARINE, SITE_LAB, SITE_SHOP_B],
    );
    await setAuthUid(db, VENDEUR_AUTH);
    await assert.rejects(
      () =>
        db.query(`select public.receptionner_transfert_signe($1::uuid, 5, null)`, [expB.rows[0].res.bon_id]),
      (err) => err?.code === '42501',
      'vendeur A ne peut pas signer un bon destiné à Boutique B',
    );

    // Quantité reçue > envoyée refusée
    await assert.rejects(
      () => db.query(`select public.receptionner_transfert_signe($1::uuid, 11, 'Erreur')`, [ed.bon_id]),
      /invalide/i,
    );

    // Réception partielle : 8 reçus sur 10 -> 2 en perte exacte à 150 DA/pcs (= 300 DA)
    const rec = await db.query(
      `select public.receptionner_transfert_signe($1::uuid, 8, '2 tartes abimees transport') as res`,
      [ed.bon_id],
    );
    assert.equal(rec.rows[0].res.statut, 'ecart_signale');
    assert.equal(Number(rec.rows[0].res.qte_recue), 8);
    assert.equal(Number(rec.rows[0].res.ecart), 2);
    assert.equal(Number(rec.rows[0].res.valeur_perte_da), 300);

    // Double signature refusée
    await assert.rejects(
      () => db.query(`select public.receptionner_transfert_signe($1::uuid, 8, 'Rejeu')`, [ed.bon_id]),
      /deja ete receptionne/i,
    );

    await setSuperuser(db);
    const lotAfter = await db.query(
      `select qte_rest, bloque from public.lots
        where client_id = $1::uuid and article_id = $2::uuid and site_id = $3::uuid`,
      [CLIENT_ID, ART_TRANSIT_ONLY, SITE_SHOP_A],
    );
    assert.equal(lotAfter.rows[0].bloque, false);
    assert.equal(Number(lotAfter.rows[0].qte_rest), 8, 'zéro stock fantôme en boutique');

    const lossMvt = await db.query(
      `select type, qte, pu, motif from public.mouvements
        where client_id = $1::uuid and article_id = $2::uuid and site_id = $3::uuid and type = 'perte'`,
      [CLIENT_ID, ART_TRANSIT_ONLY, SITE_SHOP_A],
    );
    assert.equal(lossMvt.rows.length, 1);
    assert.equal(Number(lossMvt.rows[0].qte), -2);
    assert.equal(Number(lossMvt.rows[0].pu), 150);
    assert.match(lossMvt.rows[0].motif, /^ecart_transfert/);
  });

  test('M13 SQL : patisgest_assistant_cockpit_snapshot réserve accès au patron, aligne la caisse et respecte modules', async () => {
    await setAuthUid(db, VENDEUR_AUTH);
    await assert.rejects(
      () => db.query(`select public.patisgest_assistant_cockpit_snapshot(null)`),
      (err) => err?.code === '42501',
    );
    await setAuthUid(db, LABO_AUTH);
    await assert.rejects(
      () => db.query(`select public.patisgest_assistant_cockpit_snapshot(null)`),
      (err) => err?.code === '42501',
    );

    // Owner : alignement strict avec patisgest_synthese_jour_caisse
    await setAuthUid(db, OWNER_AUTH);
    const snapRes = await db.query(`select public.patisgest_assistant_cockpit_snapshot($1::uuid) as snap`, [SITE_SHOP_A]);
    const snap = snapRes.rows[0].snap;

    await setSuperuser(db);
    const directSyn = await db.query(
      `select public.patisgest_synthese_jour_caisse($1::uuid, $2::uuid, $3::date, 0, null) as s`,
      [CLIENT_ID, SITE_SHOP_A, today],
    );
    assert.equal(Number(snap.synthese_caisse.ca_net_ttc_da), Number(directSyn.rows[0].s.ca_net_ttc_da));
    assert.equal(Number(snap.synthese_caisse.especes_attendues), Number(directSyn.rows[0].s.especes_attendues));
    assert.equal(Number(snap.synthese_caisse.sorties_tiroir_da), Number(directSyn.rows[0].s.sorties_tiroir_da));

    // Lot en_transit sur ART_FARINE en Boutique B ne doit PAS être compté comme disponible
    const alertFarine = (snap.stock_alerts ?? []).find((a) => a.article_id === ART_FARINE);
    assert.ok(alertFarine, 'farine sans stock disponible en boutique A apparaît en rupture');
    assert.equal(Number(alertFarine.qte_dispo), 0);

    // Désactiver le module cake-design pour le patron -> cakes_j0_j1 vide et module listé
    await setSuperuser(db);
    await db.query(
      `insert into public.acces_modules(utilisateur_id, module, actif)
       values ($1, 'cake-design', false)
       on conflict (utilisateur_id, module) do update set actif = false`,
      [OWNER_USER_ID],
    );
    await setAuthUid(db, OWNER_AUTH);
    const snapMuted = await db.query(`select public.patisgest_assistant_cockpit_snapshot(null) as snap`);
    assert.ok(snapMuted.rows[0].snap.modules_desactives.includes('cake-design'));
    assert.equal(snapMuted.rows[0].snap.cakes_j0_j1.count, 0);
  });
});
