import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { creerChaineActive } from "./support/chaine-active.mjs";
import {
  calculerTimbreFiscalDz,
  lireIdentiteEditeur,
  PLAFOND_TIMBRE_FISCAL_LF2027_DA,
  verifierContinuiteChaine,
} from "../src/lib/fiscalite-dz.ts";
import { construireCsp } from "../src/lib/csp.ts";

const C1 = "11111111-1111-4111-8111-111111111111";
const S1 = "22222222-2222-4222-8222-222222222222";
const A_OWN = "33333333-3333-4333-8333-333333333333";
const A_VEND = "44444444-4444-4444-8444-444444444444";
const U_OWN = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const U_VEND = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const A1 = "55555555-5555-4555-8555-555555555555";
const L1 = "66666666-6666-4666-8666-666666666666";

test("Fiscalité DZ pure : barème timbre espèces, exonérations et plafond LF 2027 (10 000 DA)", () => {
  assert.equal(calculerTimbreFiscalDz(25_000, "carte").montantDa, 0);
  assert.equal(calculerTimbreFiscalDz(25_000, "mobile").montantDa, 0);
  assert.equal(calculerTimbreFiscalDz(25_000, "baridimob").montantDa, 0);
  assert.equal(calculerTimbreFiscalDz(25_000, "cheque_virement").montantDa, 0);
  assert.equal(calculerTimbreFiscalDz(250, "especes").montantDa, 0);
  assert.equal(calculerTimbreFiscalDz(350, "especes").montantDa, 5);
  assert.equal(calculerTimbreFiscalDz(10_000, "especes").montantDa, 100);
  assert.equal(calculerTimbreFiscalDz(30_000, "especes").montantDa, 300);
  assert.equal(calculerTimbreFiscalDz(50_000, "especes").montantDa, 750);
  assert.equal(calculerTimbreFiscalDz(100_000, "especes").montantDa, 1_500);
  assert.equal(calculerTimbreFiscalDz(200_000, "especes").montantDa, 4_000);
  const grand = calculerTimbreFiscalDz(1_000_000, "especes");
  assert.equal(grand.montantDa, PLAFOND_TIMBRE_FISCAL_LF2027_DA);
  assert.equal(grand.plafonne, true);
});

test("Hostarts CSP & Identité éditeur : origine API souveraine autorisée et mentions complètes", () => {
  const csp = construireCsp("deadbeef", "https://api.patisgest.com.dz");
  assert.match(csp, /connect-src[^;]*https:\/\/api\.patisgest\.com\.dz/);
  assert.match(csp, /connect-src[^;]*wss:\/\/api\.patisgest\.com\.dz/);
  assert.doesNotMatch(csp, /script-src[^;]*'unsafe-inline'/);
  const incomplet = lireIdentiteEditeur({});
  assert.equal(incomplet.complet, false);
  assert.match(incomplet.hebergeur, /Hostarts/i);
  const complet = lireIdentiteEditeur({
    NEXT_PUBLIC_EDITEUR_RAISON_SOCIALE: "SARL PâtisGest Algérie",
    NEXT_PUBLIC_EDITEUR_RC: "31/00-1234567B26",
    NEXT_PUBLIC_EDITEUR_NIF: "002631012345678",
    NEXT_PUBLIC_EDITEUR_NIS: "002631010012345",
    NEXT_PUBLIC_EDITEUR_ADRESSE: "Oran, Algérie",
    NEXT_PUBLIC_EDITEUR_EMAIL: "contact@patisgest.com.dz",
  });
  assert.equal(complet.complet, true);
  assert.equal(complet.champsManquants.length, 0);
});

test("Migration 70 — Scellement SHA-256 chaîné, inaltérabilité CTCA Art. 51 bis et timbre SQL (PGlite réel)", async () => {
  const { db, version } = await creerChaineActive();
  try {
    assert.ok(version >= 71, "app_schema_version doit atteindre au moins 71");
    const sql70 = await readFile(new URL("../supabase/70-conformite-fiscale-dz-2027.sql", import.meta.url), "utf8");
    await db.exec(sql70);
    for (const [montant, mode, attendu] of [
      [250, "especes", 0], [350, "especes", 5], [10_000, "especes", 100],
      [50_000, "especes", 750], [1_000_000, "especes", 10_000],
      [50_000, "carte", 0], [50_000, "mobile", 0],
    ]) {
      const r = await db.query("select public.patisgest_timbre_fiscal_dz($1, $2)::numeric as t", [montant, mode]);
      assert.equal(Number(r.rows[0].t), attendu, `timbre(${montant}, ${mode})`);
    }
    await db.query(`insert into public.clients (id, nom) values ($1, 'Pâtisserie Oran')`, [C1]);
    await db.query(`insert into public.sites (id, client_id, nom, type) values ($1, $2, 'Boutique Oran', 'boutique')`, [S1, C1]);
    await db.query(
      `insert into public.utilisateurs (id, client_id, auth_user_id, email, nom, role) values
       ($1, $2, $3, 'patron@oran.dz', 'Patron', 'proprietaire'),
       ($4, $2, $5, 'vendeur@oran.dz', 'Vendeur', 'vendeur')`,
      [U_OWN, C1, A_OWN, U_VEND, A_VEND],
    );
    await db.query(
      `insert into public.articles (id, client_id, code, nom, niveau, unite, seuil, pv_ht, tva)
       values ($1, $2, 'BAK-01', 'Baklawa Amandes', 'produit', 'pcs', 0, 1000, 19)`,
      [A1, C1],
    );
    const JOUR = (await db.query("select to_char((now() at time zone 'Africa/Algiers')::date, 'YYYY-MM-DD') d")).rows[0].d;
    await db.query(
      `insert into public.lots (id, client_id, article_id, site_id, numero, qte_init, qte_rest, pu, date_reception, dlc)
       values ($1, $2, $3, $4, 'LOT-70-1', 100, 100, 400, $5::date, $5::date + 30)`,
      [L1, C1, A1, S1, JOUR],
    );
    await db.query(`select set_config('test.uid', $1, false)`, [A_OWN]);
    const v1 = await db.query(
      `select public.vendre_panier_complet($1, $2::jsonb, 'T-70-01', 'especes', 0, 0, null, '[]'::jsonb, null, null) as res`,
      [S1, JSON.stringify([{ article_id: A1, qte: 2 }])],
    );
    const v2 = await db.query(
      `select public.vendre_panier_complet($1, $2::jsonb, 'T-70-02', 'carte', 0, 0, null, '[]'::jsonb, null, null) as res`,
      [S1, JSON.stringify([{ article_id: A1, qte: 1 }])],
    );
    assert.ok(v1.rows[0].res.sale_id);
    assert.ok(v2.rows[0].res.sale_id);
    const ventesRows = await db.query(
      `select id, total_ttc, mode_paiement, timbre_fiscal_da, chaine_seq, hash_precedent, hash_courant
         from public.ventes where client_id = $1 order by chaine_seq asc`, [C1]);
    assert.equal(ventesRows.rows.length, 2);
    assert.equal(Number(ventesRows.rows[0].chaine_seq), 1);
    assert.equal(Number(ventesRows.rows[1].chaine_seq), 2);
    assert.equal(ventesRows.rows[0].hash_precedent, "0".repeat(64));
    assert.equal(ventesRows.rows[1].hash_precedent, ventesRows.rows[0].hash_courant);
    assert.equal(Number(ventesRows.rows[0].timbre_fiscal_da), 24, "2 380 DA espèces => 1% arrondi = 24 DA");
    assert.equal(Number(ventesRows.rows[1].timbre_fiscal_da), 0, "Paiement carte => 0 DA timbre");
    const rapportJs = verifierContinuiteChaine("ventes", ventesRows.rows.map((r) => ({
      chaine_seq: Number(r.chaine_seq), hash_precedent: r.hash_precedent, hash_courant: r.hash_courant,
    })));
    assert.equal(rapportJs.ok, true);
    await db.query(
      `select public.valider_tiroir_jour((now() at time zone 'Africa/Algiers')::date, $1, 5000, 7380, 0, 'Clôture 70')`, [S1]);
    const verifOk = await db.query(`select public.verifier_chaine_fiscale_dz(null, null) as r`);
    assert.equal(verifOk.rows[0].r.ok, true);
    assert.equal(verifOk.rows[0].r.ventes_verifiees, 2);
    assert.equal(verifOk.rows[0].r.clotures_verifiees, 1);
    assert.equal(Number(verifOk.rows[0].r.timbre_fiscal_periode_da), 24);
    await db.query(`select set_config('test.uid', $1, false)`, [A_VEND]);
    await assert.rejects(() => db.query(`select public.verifier_chaine_fiscale_dz(null, null)`), /Verification fiscale reservee au proprietaire/);
    await db.query(`select set_config('test.uid', $1, false)`, [A_OWN]);
    await assert.rejects(() => db.query(`update public.ventes set total_ttc = 1 where id = $1`, [ventesRows.rows[0].id]), /Piece fiscale scellee/);
    await assert.rejects(() => db.query(`delete from public.ventes where id = $1`, [ventesRows.rows[0].id]), /Piece fiscale scellee/);
  } finally {
    await db.close();
  }
});
