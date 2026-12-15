import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { creerChaineActive } from './support/chaine-active.mjs';
import { ORDRE_RESTAURATION, colonneTenant } from '../src/lib/sauvegarde.ts';
import { createDemoWorkspace } from '../src/lib/demo-workspace.ts';
import { traceLot } from '../src/lib/patisgest-store.ts';
import {
  convertStockUnitQuantityAndPrice,
  parseOcrTextToAnalyzedDocument,
} from '../src/lib/document-photo-normalizer.ts';
import {
  despeckleBinary,
  enhanceDocumentPixels,
  estimateSkewAngleDeg,
  medianDenoise3x3,
  removeShadowsAndNormalize,
  sauvolaBinarize,
} from '../src/lib/ocr-image-pipeline.ts';
import { scoreOcrPass } from '../src/lib/ocr-server.ts';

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
  await db.exec(uid === 'service_role' ? `set role service_role; reset test.uid;` : uid ? `set role authenticated; set test.uid='${uid}';` : `set role anon; reset test.uid;`);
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
    assert.ok(version >= 69);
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
      assert.equal(ORDRE_RESTAURATION.length, 44);
      assert.equal(ORDRE_RESTAURATION.at(-1), 'dettes_grossistes');

      const dumpTables = [];
      for (const table of ORDRE_RESTAURATION) {
        const col = colonneTenant(table);
        const rows = (await db.query(`select * from public.${table} where ${col} = $1`, [C])).rows;
        dumpTables.push({ table, lignes: rows });
      }
      const dump = { format: 'patisgest-sauvegarde', version: 1, client_id: C, tables: dumpTables };

      // Purge et restauration depuis zéro
      await db.query('delete from public.charges_factures where client_id = $1', [C]);
      await as(db, OWNER, async () => assert.rejects(db.query('select public.restaurer_sauvegarde($1::jsonb)', [JSON.stringify(dump)]), /permission denied/));
      const summary = await as(db, 'service_role', async () => {
        const r = await db.query('select public.patisgest_restaurer_sauvegarde_admin($1::jsonb,$2::uuid,true) r', [JSON.stringify(dump), OWNER]);
        return r.rows[0].r;
      });
      assert.equal(Number(summary.insere.charges_factures), 2);

      const restored = (await db.query('select id from public.charges_factures where client_id = $1', [C])).rows;
      assert.equal(restored.length, 2);

      // Rejet inter-tenant sur charges_factures.site_id dans un dump falsifié
      const poisoned = structuredClone(dump);
      const cf = poisoned.tables.find((x) => x.table === 'charges_factures');
      cf.lignes[0].site_id = OTHER_SHOP;
      await as(db, 'service_role', async () => {
        await assert.rejects(
          () => db.query('select public.patisgest_restaurer_sauvegarde_admin($1::jsonb,$2::uuid,false)', [JSON.stringify(poisoned), OWNER]),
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

test('Audit API & Auth : OCR local sans IA, exports mode démo et retour propriétaire', async () => {
  const ocrRouteSrc = await readFile(new URL('../src/app/api/invoice-ocr/route.ts', import.meta.url), 'utf8');
  assert.match(ocrRouteSrc, /export const dynamic = "force-dynamic"/);
  assert.match(ocrRouteSrc, /createRateLimiter/);
  assert.match(ocrRouteSrc, /createConcurrencySemaphore/);
  assert.match(ocrRouteSrc, /validerOctetsImageOcr/);
  assert.match(ocrRouteSrc, /Cache-Control.*no-store/);
  assert.match(ocrRouteSrc, /altImage/);
  assert.match(ocrRouteSrc, /profile/);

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
  assert.match(authActions, /realOwner\.mode === "pilote-local"/ );

  const stockActions = await readFile(new URL('../src/lib/actions-stock.ts', import.meta.url), 'utf8');
  assert.match(stockActions, /error:\s*notifError/);
  assert.match(stockActions, /export async function autoStockFromDocumentAction/);

  const photoIntake = await readFile(new URL('../src/components/invoice-photo-intake.tsx', import.meta.url), 'utf8');
  assert.match(photoIntake, /\/api\/invoice-ocr/);
  assert.match(photoIntake, /prepareDocumentForLocalOcr/);
  assert.doesNotMatch(photoIntake, /analyze-document-photo/);
  assert.match(photoIntake, /autoStockFromDocumentAction/);
  assert.doesNotMatch(photoIntake, /catalog\[0\]\?\.id/);
});

test('Photo -> texte OCR -> stock automatique : parseOcrTextToAnalyzedDocument et conversions unités', () => {
  const catalog = [
    { id: 'art-farine', nom: 'Farine T55', unite: 'kg' },
    { id: 'art-beurre', nom: 'Beurre de tourage', unite: 'kg' },
  ];

  const ocrText = [
    'FACTURE FOURNISSEUR N° BL-2026-44',
    'Date 2026-12-02',
    'Farine T55 25 kg 95 DA',
    'Beurre de tourage 10 kg 950 DA',
    'Miel naturel 50 kg 680 DA',
    'Total 45875 DA',
  ].join('\n');

  const doc = parseOcrTextToAnalyzedDocument(ocrText, catalog, '2026-12-02', 'auto');
  assert.equal(doc.documentType, 'fournisseur');
  assert.equal(doc.reference, 'BL-2026-44');
  assert.equal(doc.items.length, 3);
  assert.equal(doc.items[0].matchedArticleId, 'art-farine');
  assert.equal(doc.items[0].shouldCreateArticle, false);
  assert.equal(doc.items[2].designation, 'Miel naturel');
  assert.equal(doc.items[2].matchedArticleId, null);
  assert.equal(doc.items[2].shouldCreateArticle, true);
  assert.equal(doc.items[2].quantity, 50);
  assert.equal(doc.items[2].unitPriceDa, 680);

  const naturalDoc = parseOcrTextToAnalyzedDocument(
    '20kg farine, 50kg miel, 100L crème liquide',
    catalog,
    '2026-12-02',
    'fournisseur',
  );
  assert.equal(naturalDoc.items.length, 3);
  assert.equal(naturalDoc.items[0].matchedArticleId, 'art-farine');
  assert.equal(naturalDoc.items[1].shouldCreateArticle, true);
  assert.equal(naturalDoc.items[2].unit, 'L');

  const billDoc = parseOcrTextToAnalyzedDocument(
    'SONELGAZ FACTURE ELECTRICITE\nRef SG-991\nMontant TTC 18500 DA',
    catalog,
    '2026-12-02',
    'auto',
  );
  assert.equal(billDoc.documentType, 'electricite');
  assert.equal(billDoc.supplierOrProvider, 'Sonelgaz');
  assert.equal(billDoc.totalDa, 18500);

  const convG = convertStockUnitQuantityAndPrice(500, 'g', 'kg', 1.2);
  assert.equal(convG.quantity, 0.5);
  assert.equal(convG.unitPriceDa, 1200);
  assert.equal(convG.targetUnit, 'kg');

  const convMl = convertStockUnitQuantityAndPrice(250, 'ml', 'L', 0.85);
  assert.equal(convMl.quantity, 0.25);
  assert.equal(convMl.unitPriceDa, 850);
  assert.equal(convMl.targetUnit, 'L');
});

test('Auto-stock photo en base : propriétaire et labo peuvent auto-créer une matière et réceptionner le lot', async () => {
  const { db } = await creerChaineActive();
  try {
    await db.exec(`
      insert into auth.users(id, email) values
        ('${OWNER}', 'owner-auto@example.test'),
        ('${BAKER}', 'labo-auto@example.test');
      insert into clients(id, nom) values ('${C}', 'Pâtisserie AutoStock');
      insert into sites(id, client_id, nom, type) values ('${LAB}', '${C}', 'Laboratoire', 'laboratoire');
      insert into utilisateurs(id, client_id, auth_user_id, email, nom, role) values
        ('${UO}', '${C}', '${OWNER}', 'owner-auto@example.test', 'Patron', 'proprietaire'),
        ('${UB}', '${C}', '${BAKER}', 'labo-auto@example.test', 'Chef Labo', 'labo');
      insert into equipe_sites(utilisateur_id, site_id) values ('${UB}', '${LAB}');
    `);

    const ownerArtId = randomUUID();
    await as(db, OWNER, async () => {
      await db.query(
        `insert into public.articles (id, client_id, code, nom, niveau, unite, seuil, pv_ht, tva, allergenes, traces)
         values ($1, $2, 'MAT-A1', 'Miel naturel', 'matiere', 'kg', 5, 0, 9, '{}', '{}')`,
        [ownerArtId, C],
      );
      await db.query(
        `select public.receptionner_lot($1, $2, 'BL-AUTO-1', 50, 680, null, null, 'Photo IA')`,
        [ownerArtId, LAB],
      );
    });

    // Le rôle labo ne peut pas SELECT articles (labo_sans_finance) mais peut INSERT sans RETURNING puis réceptionner
    const laboArtId = randomUUID();
    await as(db, BAKER, async () => {
      await db.query(
        `insert into public.articles (id, client_id, code, nom, niveau, unite, seuil, pv_ht, tva, allergenes, traces)
         values ($1, $2, 'MAT-B2', 'Crème liquide 35%', 'matiere', 'L', 5, 0, 0, '{}', '{}')`,
        [laboArtId, C],
      );
      await db.query(
        `select public.receptionner_lot($1, $2, 'BL-AUTO-2', 100, 0, null, null, 'OCR local')`,
        [laboArtId, LAB],
      );
      const visibleLabo = (await db.query('select id, nom from public.labo_articles where client_id = $1', [C])).rows;
      assert.equal(visibleLabo.length, 2);
    });

    const lots = (await db.query('select article_id, qte_rest, pu from public.lots where client_id = $1 order by numero', [C])).rows;
    assert.equal(lots.length, 2);
    assert.equal(Number(lots[0].qte_rest), 50);
    assert.equal(Number(lots[0].pu), 680);
    assert.equal(Number(lots[1].qte_rest), 100);
    assert.equal(Number(lots[1].pu), 0);
  } finally {
    await db.close();
  }
});

test('Pipeline CV local OCR : suppression d’ombres, débruitage, Sauvola, despeckle, redressement et score multi-passes', () => {
  // 1. Image synthétique avec forte ombre à droite + texte sombre + poussière isolée
  const w = 160;
  const h = 100;
  const gray = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      // Dégradé d'ombre sévère : papier clair à gauche (230), papier très sombre à droite (95)
      const paper = Math.round(230 - (x / w) * 135);
      const isInkBand = y >= 42 && y <= 50 && x >= 16 && x <= 144 && (x % 8 < 5);
      gray[y * w + x] = isInkBand ? Math.max(15, paper - 65) : paper;
    }
  }
  const noShadow = removeShadowsAndNormalize(gray, w, h, 24);
  // Après normalisation, le fond gauche et le fond droit doivent être tous deux clairs (> 190)
  assert.ok(noShadow[10 * w + 10] > 190, 'fond gauche doit rester clair');
  assert.ok(noShadow[10 * w + 145] > 190, 'fond droit ombragé doit redevenir clair');

  // 2. Sauvola doit séparer l'encre (0) du papier (255) des deux côtés (clair et ombragé)
  const bin = sauvolaBinarize(noShadow, w, h, { radius: 14, k: 0.2 });
  assert.equal(bin[10 * w + 10], 255, 'marge blanche gauche sans bruit');
  assert.equal(bin[10 * w + 145], 255, 'marge ombragée droite nettoyée');
  assert.equal(bin[46 * w + 18], 0, 'encre côté clair préservée');
  assert.equal(bin[46 * w + 138], 0, 'encre côté ombragé récupérée');

  // 3. Débruitage médian 3×3 et despeckle binaire suppriment une poussière isolée
  const noisy = new Uint8Array(w * h).fill(255);
  noisy[20 * w + 20] = 0; // poussière 1px
  assert.equal(medianDenoise3x3(noisy, w, h)[20 * w + 20], 255);
  assert.equal(despeckleBinary(noisy, w, h)[20 * w + 20], 255);

  // 4. Estimation d'angle d'inclinaison (document penché de +5°)
  const sw = 240;
  const sh = 180;
  const tilted = new Uint8Array(sw * sh).fill(245);
  const rad = (5 * Math.PI) / 180;
  for (const baseY of [40, 75, 110, 145]) {
    for (let x = 25; x < sw - 25; x++) {
      const y = Math.round(baseY + (x - sw / 2) * Math.tan(rad));
      for (let dy = -1; dy <= 1; dy++) {
        if (y + dy >= 0 && y + dy < sh) tilted[(y + dy) * sw + x] = 25;
      }
    }
  }
  const detectedAngle = estimateSkewAngleDeg(tilted, sw, sh);
  assert.ok(
    Math.abs(detectedAngle - 5) <= 1.25,
    `angle détecté attendu proche de +5°, reçu ${detectedAngle}°`,
  );

  // 5. enhanceDocumentPixels produit les 2 variantes RGBA + diagnostics d'ombre
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    rgba[i * 4] = gray[i];
    rgba[i * 4 + 1] = gray[i];
    rgba[i * 4 + 2] = gray[i];
    rgba[i * 4 + 3] = 255;
  }
  const res = enhanceDocumentPixels(rgba, w, h, 'damaged');
  assert.equal(res.enhancedGrayRgba.length, w * h * 4);
  assert.equal(res.binarizedRgba.length, w * h * 4);
  assert.equal(res.diagnostics.shadowDetected, true);

  // 6. scoreOcrPass préfère du texte fidèle lisible au bruit symbolique
  const goodScore = scoreOcrPass('CONTRAT DE FOURNITURE\nFarine T55 25 kg 95 DA\nTotal 2375 DA', 86);
  const garbageScore = scoreOcrPass('||| ~~~ ### @@@ |||', 86);
  assert.ok(goodScore > garbageScore + 25, `score lisible (${goodScore}) doit largement battre le bruit (${garbageScore})`);
});
