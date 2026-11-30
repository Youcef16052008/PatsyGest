// Vague P0-A (migration 59) — tests « qui mordent ».
//
// Chaque test reproduit la panne décrite par l'audit forensique et échoue si
// le correctif de `59-correctifs-audit-forensique.sql` est retiré. Les tests
// s'exécutent sur la chaîne SQL COMPLÈTE (01…59) via PGlite : un statut, un nom
// de colonne ou une politique invalide casse réellement la requête.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { creerChaineActive } from './support/chaine-active.mjs';

const CLIENT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa59';
const AUTRE_CLIENT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa60';
const SITE_A = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb59';
const SITE_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb60';
const ARTICLE = 'cccccccc-cccc-4ccc-8ccc-cccccccccc59';
const PRODUIT_LABO = 'cccccccc-cccc-4ccc-8ccc-cccccccccc60';
const A_PROP = '21111111-1111-4111-8111-111111111159';
const A_VEND = '21111111-1111-4111-8111-111111111160';
const A_LABO = '21111111-1111-4111-8111-111111111161';
const U_PROP = '11111111-1111-4111-8111-111111111159';
const U_VEND = '11111111-1111-4111-8111-111111111160';
const U_LABO = '11111111-1111-4111-8111-111111111161';
const VENTE = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeee59';

let db;

/** Exécute une fonction en tant que rôle applicatif réel (sinon PGlite est superuser). */
async function comme(uid, fn) {
  await db.exec('begin');
  try {
    await db.exec(`set local role authenticated; select set_config('test.uid','${uid}',true)`);
    const resultat = await fn();
    await db.exec('commit');
    return resultat;
  } catch (error) {
    await db.exec('rollback');
    throw error;
  }
}

async function compte(sql) {
  const res = await db.query(sql);
  return Number(res.rows[0].n);
}

before(async () => {
  const etat = await creerChaineActive();
  db = etat.db;
  await db.exec(`
    insert into auth.users (id, email) values
      ('${A_PROP}', 'patron59@test.dz'),
      ('${A_VEND}', 'vendeur59@test.dz'),
      ('${A_LABO}', 'labo59@test.dz');
    insert into public.clients (id, nom) values
      ('${CLIENT}', 'Pâtisserie P0-A'),
      ('${AUTRE_CLIENT}', 'Pâtisserie voisine');
    insert into public.sites (id, client_id, nom, type) values
      ('${SITE_A}', '${CLIENT}', 'Boutique A', 'boutique'),
      ('${SITE_B}', '${CLIENT}', 'Boutique B', 'boutique');
    insert into public.utilisateurs (id, client_id, auth_user_id, email, nom, role) values
      ('${U_PROP}', '${CLIENT}', '${A_PROP}', 'patron59@test.dz', 'Patron', 'proprietaire'),
      ('${U_VEND}', '${CLIENT}', '${A_VEND}', 'vendeur59@test.dz', 'Vendeur', 'vendeur'),
      ('${U_LABO}', '${CLIENT}', '${A_LABO}', 'labo59@test.dz', 'Labo', 'labo');
    -- Le vendeur n'est affecté QU'À la boutique A ; le labo à aucune (héritage).
    insert into public.equipe_sites (utilisateur_id, site_id) values ('${U_VEND}', '${SITE_A}');
    -- Les gardes restrictives module_guard_* (migration 23) exigent un accès
    -- explicite : sans ces lignes, tout UPDATE serait filtré à 0 ligne et les
    -- tests ne prouveraient rien.
    insert into public.acces_modules (utilisateur_id, module, actif)
      select u::uuid, m, true
      from unnest(array['${U_PROP}', '${U_VEND}', '${U_LABO}']) u,
           unnest(array['stocks', 'caisse', 'cloture', 'recettes', 'planning', 'qualite', 'achats']) m;
    insert into public.articles (id, client_id, code, nom, niveau, unite, pv_ht, tva, seuil) values
      ('${ARTICLE}', '${CLIENT}', 'MP-59', 'Matière', 'matiere', 'kg', 250, 19, 5),
      ('${PRODUIT_LABO}', '${CLIENT}', 'PF-59', 'Gâteau', 'produit', 'piece', 900, 9, 2);
    insert into public.parametres_couts (client_id, taux_horaire, charges_pct) values ('${CLIENT}', 800, 20);
    insert into public.historique_prix (client_id, article_id, date_prix, pu) values ('${CLIENT}', '${ARTICLE}', current_date, 120);
    insert into public.clotures (client_id, site_id, date_cloture, lignes, caisse_bilan)
      values ('${CLIENT}', '${SITE_A}', current_date, '[]'::jsonb, '{}'::jsonb);
    insert into public.z_imports (client_id, site_id, date_z, caisse, numero_z)
      values ('${CLIENT}', '${SITE_A}', current_date, 'C1', 'Z-59');
    insert into public.ventes (id, client_id, site_id, numero, ticket, date_vente, source, lignes, total_ht, total_ttc)
      values ('${VENTE}', '${CLIENT}', '${SITE_A}', 'V-59', 'T-59', current_date, 'caisse', '[]'::jsonb, 100, 119);
    insert into public.avoirs (client_id, vente_id, site_id, article_id, numero, qte, mode, motif)
      values ('${CLIENT}', '${VENTE}', '${SITE_A}', '${ARTICLE}', 'AV-59', 1, 'destruction', 'Test audit 59');
  `);
});

after(async () => {
  await db?.close();
});

test('S03-F001 : un vendeur ne lit plus les coûts, recettes et clôtures en direct', async () => {
  await comme(A_VEND, async () => {
    for (const [table, colonne] of [
      ['parametres_couts', 'id'],
      ['historique_prix', 'id'],
      ['clotures', 'id'],
      ['z_imports', 'id'],
    ]) {
      assert.equal(
        await compte(`select count(*)::int as n from public.${table}`),
        0,
        `${table} ne doit plus être lisible par vendeur (${colonne})`,
      );
    }
    // Contrôle positif : ses propres ventes restent visibles (écran Caisse).
    assert.equal(await compte('select count(*)::int as n from public.ventes'), 1);
  });
  // Le propriétaire, lui, conserve l'accès complet.
  await comme(A_PROP, async () => {
    assert.equal(await compte('select count(*)::int as n from public.parametres_couts'), 1);
    assert.equal(await compte('select count(*)::int as n from public.clotures'), 1);
  });
});

test('S03-F003 : un labo ne lit plus les montants des avoirs', async () => {
  await comme(A_LABO, async () => {
    assert.equal(await compte('select count(*)::int as n from public.avoirs'), 0);
  });
  await comme(A_PROP, async () => {
    assert.equal(await compte('select count(*)::int as n from public.avoirs'), 1);
  });
});

test('S03-F002 / S06-F002 : le seuil passe par la RPC, le prix de vente ne bouge jamais', async () => {
  // 1) L'UPDATE direct du labo est filtré par `labo_sans_finance` : il ne
  //    touche AUCUNE ligne. C'est précisément la panne silencieuse d'origine.
  const direct = await comme(A_LABO, async () => {
    const r = await db.query(
      `with maj as (update public.articles set seuil = 12, pv_ht = 0
         where id = '${PRODUIT_LABO}' returning 1) select count(*)::int as n from maj`,
    );
    return r.rows[0].n;
  });
  assert.equal(direct, 0, 'aucun chemin d’écriture directe ne doit exister pour le labo');

  // 2) La RPC dédiée enregistre bien le seuil demandé.
  const rpc = await comme(A_LABO, async () => {
    const r = await db.query(
      `select public.patisgest_maj_seuil_article('${PRODUIT_LABO}', 12) as res`,
    );
    return r.rows[0].res;
  });
  assert.equal(Number(rpc.seuil), 12);

  const garde = await db.query(`select pv_ht, tva, seuil from public.articles where id = '${PRODUIT_LABO}'`);
  assert.equal(Number(garde.rows[0].pv_ht), 900, 'le prix de vente ne doit jamais être écrasé à 0 DA');
  assert.equal(Number(garde.rows[0].tva), 9);
  assert.equal(Number(garde.rows[0].seuil), 12, 'le seuil a bien été enregistré');

  await comme(A_LABO, async () => {
    await db.exec(`
      insert into public.articles (client_id, code, nom, niveau, unite, pv_ht, tva, seuil)
      values ('${CLIENT}', 'PF-59-B', 'Nouveau gâteau labo', 'produit', 'piece', 1500, 19, 1)
    `);
  });
  const cree = await db.query(
    `select pv_ht, tva from public.articles where client_id = '${CLIENT}' and code = 'PF-59-B'`,
  );
  assert.equal(Number(cree.rows[0].pv_ht), 0, 'un labo ne fixe jamais un prix de vente');
  assert.equal(Number(cree.rows[0].tva), 0);

  // Le vendeur n'a aucun accès à ce réglage.
  await assert.rejects(
    () =>
      comme(A_VEND, async () =>
        db.query(`select public.patisgest_maj_seuil_article('${PRODUIT_LABO}', 3)`),
      ),
    /reserve au proprietaire|42501/i,
  );
});

test('S03-F004 / S07-F002 : la garde multi-sites refuse un site non affecté', async () => {
  assert.equal(
    await comme(A_VEND, async () => {
      const r = await db.query(`select public.patisgest_site_ecriture_autorisee('${SITE_A}') as ok`);
      return r.rows[0].ok;
    }),
    true,
    'le vendeur travaille sur sa boutique',
  );
  assert.equal(
    await comme(A_VEND, async () => {
      const r = await db.query(`select public.patisgest_site_ecriture_autorisee('${SITE_B}') as ok`);
      return r.rows[0].ok;
    }),
    false,
    'le vendeur ne vend pas sur la boutique B',
  );
  // Sans identité (service_role, restauration, tâche interne) la garde ne bloque pas.
  const service = await db.query(`select public.patisgest_site_ecriture_autorisee('${SITE_B}') as ok`);
  assert.equal(service.rows[0].ok, true);

  // Les deux triggers sont bien posés sur les tables d'écriture caisse.
  const triggers = await db.query(
    `select c.relname as t from pg_trigger g join pg_class c on c.oid = g.tgrelid
      where not g.tgisinternal and g.tgname in ('trg_ventes_site_autorise', 'trg_avoirs_site_autorise')
      order by 1`,
  );
  assert.deepEqual(triggers.rows.map((r) => r.t), ['avoirs', 'ventes']);
});

test('S19-F002 : notifications_patron refuse l’usurpation d’auteur et la pré-approbation', async () => {
  const insert = (auteur, statut) =>
    comme(A_VEND, async () =>
      db.exec(`
        insert into public.notifications_patron
          (client_id, type, cible_type, cible_id, nom_produit, prix_saisi_da, auteur_id, auteur_nom, message, traite_statut)
        values ('${CLIENT}', 'nouveau_prix_employe', 'article', '${ARTICLE}', 'Cake', 100,
                '${auteur}', 'Vendeur', 'Alerte audit', '${statut}')
      `),
    );

  await assert.rejects(() => insert(A_LABO, 'en_attente'), /row-level security|policy/i);
  await assert.rejects(() => insert(A_VEND, 'approuve'), /row-level security|policy/i);
  // Nominal : l'auteur est l'appelant et l'alerte part en attente.
  await insert(A_VEND, 'en_attente');
  assert.equal(await compte('select count(*)::int as n from public.notifications_patron'), 1);

  const privilege = await db.query(
    `select has_table_privilege('authenticated', 'public.notifications_patron', 'DELETE') as peut_supprimer`,
  );
  assert.equal(privilege.rows[0].peut_supprimer, false, 'DELETE retire a authenticated');
});

test('S12-F004 : photo_url refuse une URL externe ou un SVG en base', async () => {
  await assert.rejects(
    () =>
      db.exec(`
        insert into public.recettes_libres (client_id, nom, ingredients, photo_url)
        values ('${CLIENT}', 'Recette trackée', '[]'::jsonb, 'https://externe.example/pixel.png')
      `),
    /recettes_libres_photo_url_check|check constraint/i,
  );
  await assert.rejects(
    () =>
      db.exec(`
        insert into public.recettes_libres (client_id, nom, ingredients, photo_url)
        values ('${CLIENT}', 'Recette SVG', '[]'::jsonb, 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=')
      `),
    /recettes_libres_photo_url_check|check constraint/i,
  );
  // Une data-URL raster courte reste acceptée.
  await db.exec(`
    insert into public.recettes_libres (client_id, nom, ingredients, photo_url)
    values ('${CLIENT}', 'Recette photo', '[]'::jsonb, 'data:image/png;base64,iVBORw0KGgo=')
  `);
  assert.equal(await compte('select count(*)::int as n from public.recettes_libres'), 1);
});

test('S08-F001 : "LOT-01" et "lot-01" ne peuvent plus doubler le stock', async () => {
  await db.exec(`
    insert into public.lots (client_id, article_id, site_id, numero, qte_init, qte_rest, pu, date_reception)
    values ('${CLIENT}', '${ARTICLE}', '${SITE_A}', 'LOT-59-A', 10, 10, 100, current_date)
  `);
  await assert.rejects(
    () =>
      db.exec(`
        insert into public.lots (client_id, article_id, site_id, numero, qte_init, qte_rest, pu, date_reception)
        values ('${CLIENT}', '${ARTICLE}', '${SITE_A}', ' lot-59-a ', 5, 5, 100, current_date)
      `),
    /lots_reception_unique_ci|duplicate key/i,
  );
});

test('S18-F003 : la version de schéma attendue suit la dernière migration', async () => {
  const res = await db.query('select max(version)::int as v from public.app_schema_version');
  assert.equal(Number(res.rows[0].v), 59);
  const source = await import('node:fs/promises').then((fs) =>
    fs.readFile(new URL('../src/lib/schema-version.ts', import.meta.url), 'utf8'),
  );
  assert.match(source, /VERSION_SCHEMA_REQUISE = 59/);
});
