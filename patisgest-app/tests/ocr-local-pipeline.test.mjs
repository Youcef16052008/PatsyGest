import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { creerChaineActive } from './support/chaine-active.mjs';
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
const BAKER = '33333333-3333-4333-8333-333333333364';
const C = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa64';
const LAB = 'dddddddd-dddd-4ddd-8ddd-dddddddddd64';
const UO = '10000000-0000-4000-8000-000000000164';
const UB = '30000000-0000-4000-8000-000000000364';

async function as(db, uid, fn) {
  await db.exec(uid ? `set role authenticated; set test.uid='${uid}';` : `set role anon; reset test.uid;`);
  try {
    return await fn();
  } finally {
    await db.exec('reset role; reset test.uid;');
  }
}

test('Audit API & Contrats : OCR local sans IA externe et action auto-stock', async () => {
  const ocrRouteSrc = await readFile(new URL('../src/app/api/invoice-ocr/route.ts', import.meta.url), 'utf8');
  assert.match(ocrRouteSrc, /export const dynamic = "force-dynamic"/);
  assert.match(ocrRouteSrc, /createRateLimiter/);
  assert.match(ocrRouteSrc, /createConcurrencySemaphore/);
  assert.match(ocrRouteSrc, /validerOctetsImageOcr/);
  assert.match(ocrRouteSrc, /Cache-Control.*no-store/);
  assert.match(ocrRouteSrc, /altImage/);
  assert.match(ocrRouteSrc, /profile/);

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
        `select public.receptionner_lot($1, $2, 'BL-AUTO-1', 50, 680, null, null, 'OCR local')`,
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
