import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { creerChaineActive } from './support/chaine-active.mjs';
import { ORDRE_RESTAURATION, colonneTenant } from '../src/lib/sauvegarde.ts';
import { createDemoWorkspace } from '../src/lib/demo-workspace.ts';
import { traceLot } from '../src/lib/patisgest-store.ts';

const OWNER = '11111111-1111-4111-8111-111111111164';
const SELLER = '22222222-2222-4222-8222-222222222264';
const BAKER = '33333333-3333-4333-8333-333333333364';
const OUTSIDER = '44444444-4444-4444-8444-444444444464';
const C = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa64';
const C2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb64';
const SHOP = 'cccccccc-cccc-4ccc-8ccc-cccccccccc64';
const LAB = 'dddddddd-dddd-4ddd-8ddd-dddddddddd64';
const OTHER_SHOP = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeee64';
const UO = '10000000-0000-4000-8000-000000000164';
const US = '20000000-0000-4000-8000-000000000264';
const UB = '30000000-0000-4000-8000-000000000364';
const UX = '40000000-0000-4000-8000-000000000464';

async function as(db, uid, fn) {
  await db.exec(uid ? `set role authenticated; set test.uid='${uid}';` : `set role anon; reset test.uid;`);
  try {
    return await fn();
  } finally {
    await db.exec('reset role; reset test.uid;');
  }
}

test('Migration 64 : table charges_factures, RLS stricte par rôle et sauvegarde/restauration 39 tables', async (t) => {
  const { db, version } = await creerChaineActive();
  const sql64 = await readFile(new URL('../supabase/64-charges-factures-et-cohesion.sql', import.meta.url), 'utf8');
  try {
    assert.equal(version, 64);
    // Idempotence : rejouer 64 ne doit provoquer aucune erreur.
    await db.exec(sql64);

    await db.exec(`
      insert into auth.users(id, email) values
        ('${OWNER}', 'owner64@example.test'),
        ('${SELLER}', 'seller64@example.test'),
        ('${BAKER}', 'baker64@example.test'),
        ('${OUTSIDER}', 'outsider64@example.test');
      insert into clients(id, nom) values
        ('${C}', 'Pâtisserie 64'),
        ('${C2}', 'Autre Pâtisserie 64');
      insert into sites(id, client_id, nom, type) values
        ('${SHOP}', '${C}', 'Boutique Principale', 'boutique'),
        ('${LAB}', '${C}', 'Laboratoire', 'laboratoire'),
        ('${OTHER_SHOP}', '${C2}', 'Boutique Autre', 'boutique');
      insert into utilisateurs(id, client_id, auth_user_id, email, nom, role) values
        ('${UO}', '${C}', '${OWNER}', 'owner64@example.test', 'Patron 64', 'proprietaire'),
        ('${US}', '${C}', '${SELLER}', 'seller64@example.test', 'Vendeuse 64', 'vendeur'),
        ('${UB}', '${C}', '${BAKER}', 'baker64@example.test', 'Chef Labo 64', 'labo'),
        ('${UX}', '${C2}', '${OUTSIDER}', 'outsider64@example.test', 'Autre Patron 64', 'proprietaire');
    `);

    const ownerBillId = randomUUID();
    const laboBillId = randomUUID();

    await t.test('propriétaire : CRUD complet + rejet site inter-tenant', async () => {
      await as(db, OWNER, async () => {
        await db.query(
          `insert into public.charges_factures
            (id, client_id, site_id, date_facture, categorie, organisme, reference, periode, montant_da, source, auteur_id)
           values ($1, $2, $3, '2026-12-01', 'electricite', 'Sonelgaz', 'SG-2026-01', 'T4 2026', 18500, 'photo_ia', $4)`,
          [ownerBillId, C, LAB, UO],
        );
        const rows = (await db.query('select id, organisme, montant_da from public.charges_factures')).rows;
        assert.equal(rows.length, 1);
        assert.equal(rows[0].organisme, 'Sonelgaz');
        assert.equal(Number(rows[0].montant_da), 18500);

        await db.query(`update public.charges_factures set montant_da = 19200 where id = $1`, [ownerBillId]);
        const updated = (await db.query('select montant_da from public.charges_factures where id = $1', [ownerBillId])).rows[0];
        assert.equal(Number(updated.montant_da), 19200);

        // Interdiction d'associer un site appartenant à un autre tenant
        await assert.rejects(
          () =>
            db.query(
              `insert into public.charges_factures
                (client_id, site_id, date_facture, categorie, organisme, montant_da)
               values ($1, $2, '2026-12-01', 'gaz', 'Sonelgaz', 5000)`,
              [C, OTHER_SHOP],
            ),
          /row-level security|policy/i,
        );
      });
    });

    await t.test('labo : insert-only (photo IA) sans lecture ni modification des factures', async () => {
      await as(db, BAKER, async () => {
        await db.query(
          `insert into public.charges_factures
            (id, client_id, site_id, date_facture, categorie, organisme, montant_da, source, auteur_id)
           values ($1, $2, $3, '2026-12-02', 'gaz', 'Sonelgaz Gaz', 7400, 'photo_ia', $4)`,
          [laboBillId, C, LAB, UB],
        );
        const visible = (await db.query('select id from public.charges_factures')).rows;
        assert.equal(visible.length, 0, 'le rôle labo ne doit pas lire les données financières de charges_factures');
      });
    });

    await t.test('vendeur, autre tenant et anon : accès totalement bloqué', async () => {
      await as(db, SELLER, async () => {
        const visible = (await db.query('select id from public.charges_factures')).rows;
        assert.equal(visible.length, 0);
        await assert.rejects(
          () =>
            db.query(
              `insert into public.charges_factures (client_id, date_facture, categorie, organisme, montant_da)
               values ($1, '2026-12-02', 'eau', 'SEAAL', 3000)`,
              [C],
            ),
          /row-level security|policy/i,
        );
      });

      await as(db, OUTSIDER, async () => {
        const visible = (await db.query('select id from public.charges_factures')).rows;
        assert.equal(visible.length, 0);
      });

      await as(db, null, async () => {
        await assert.rejects(() => db.query('select * from public.charges_factures'), /permission denied/i);
      });
    });

    await t.test('sauvegarde / restauration complète inclut charges_factures et bloque un site_id inter-tenant', async () => {
      assert.equal(ORDRE_RESTAURATION.length, 39);
      assert.equal(ORDRE_RESTAURATION.at(-1), 'charges_factures');

      const dumpTables = [];
      for (const table of ORDRE_RESTAURATION) {
        const col = colonneTenant(table);
        const rows = (await db.query(`select * from public.${table} where ${col} = $1`, [C])).rows;
        dumpTables.push({ table, lignes: rows });
      }
      const dump = { format: 'patisgest-sauvegarde', version: 1, client_id: C, tables: dumpTables };

      // Purge et restauration depuis zéro
      await db.query('delete from public.charges_factures where client_id = $1', [C]);
      const summary = await as(db, OWNER, async () => {
        const r = await db.query('select public.restaurer_sauvegarde($1::jsonb) r', [JSON.stringify(dump)]);
        return r.rows[0].r;
      });
      assert.equal(Number(summary.insere.charges_factures), 2);

      const restored = (await db.query('select id from public.charges_factures where client_id = $1', [C])).rows;
      assert.equal(restored.length, 2);

      // Rejet inter-tenant sur charges_factures.site_id dans un dump falsifié
      const poisoned = structuredClone(dump);
      const cf = poisoned.tables.find((x) => x.table === 'charges_factures');
      cf.lignes[0].site_id = OTHER_SHOP;
      await as(db, OWNER, async () => {
        await assert.rejects(
          () => db.query('select public.restaurer_sauvegarde($1::jsonb)', [JSON.stringify(poisoned)]),
          /inter-tenant|autre etablissement/i,
        );
      });
    });
  } finally {
    await db.close();
  }
});

test('Demo /tracabilite : createDemoWorkspace n’a aucun transfert orphelin (legacyTransferLots === 0)', () => {
  const demo = createDemoWorkspace();
  for (const lot of demo.lots) {
    const tr = traceLot(demo, lot.id);
    assert.equal(tr.legacyTransferLots, 0, `lot ${lot.id} ne doit pas déclencher legacyTransferLots`);
  }
  const traceLabEclair = traceLot(demo, 'lot-lab-src-eclair');
  assert.ok(traceLabEclair.lots.some((l) => l.id === 'l5'), 'lot-lab-src-eclair doit remonter jusqu’au lot boutique l5');
  assert.ok(traceLabEclair.transfers.some((t) => t.id === 'tr-demo-1'));
});

test('Audit API & Auth : durcissement analyze-document-photo, exports mode démo et retour propriétaire', async () => {
  const analyzeSrc = await readFile(new URL('../src/app/api/analyze-document-photo/route.ts', import.meta.url), 'utf8');
  assert.match(analyzeSrc, /export const dynamic = "force-dynamic"/);
  assert.match(analyzeSrc, /gemini-4-hydrogen/);
  assert.doesNotMatch(analyzeSrc, /\btemperature\s*:/, 'temperature ne doit plus être transmis à Gemini');
  assert.match(analyzeSrc, /createRateLimiter/);
  assert.match(analyzeSrc, /createConcurrencySemaphore/);
  assert.match(analyzeSrc, /validerSignatureImage/);
  assert.match(analyzeSrc, /Cache-Control.*no-store/);
  assert.match(analyzeSrc, /journalErreurRoute/);

  for (const rel of [
    '../src/app/api/export/route.ts',
    '../src/app/api/export/comptable/route.ts',
    '../src/app/api/sauvegarde/route.ts',
  ]) {
    const src = await readFile(new URL(rel, import.meta.url), 'utf8');
    assert.match(src, /ctx\.mode !== "supabase"/, `${rel} doit gérer proprement le mode démonstration (400)`);
    assert.match(src, /status:\s*400/);
  }

  const authActions = await readFile(new URL('../src/lib/actions-auth.ts', import.meta.url), 'utf8');
  assert.match(authActions, /realOwner\.mode === "pilote-local" && demoEnabled\(\)/);

  const stockActions = await readFile(new URL('../src/lib/actions-stock.ts', import.meta.url), 'utf8');
  assert.match(stockActions, /error:\s*notifError/);
});
