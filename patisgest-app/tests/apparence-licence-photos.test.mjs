import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { essaiActif, modeGratuit, paiementActif } from '../src/lib/licence-mode.ts';
import { sanitizeRecipePhoto } from '../src/lib/recipe-photo.ts';
import { defaultRecipePhoto, RECIPE_PHOTOS } from '../src/lib/pastry-visuals.ts';
import { starterFreeRecipes } from '../src/lib/free-recipes.ts';

test('Licence : l’application active l’essai par défaut, mode gratuit opt-in', () => {
  // Sans variable d'environnement, l'essai et le paiement restent actifs (RT-07).
  delete process.env.NEXT_PUBLIC_PATISGEST_MODE_GRATUIT;
  assert.equal(modeGratuit(), false);
  assert.equal(essaiActif(), true);
  assert.equal(paiementActif(), true);

  // L'interrupteur gratuit s'active uniquement sur une valeur explicite.
  for (const valeur of ['0', 'false', 'non', 'off', 'abonnement', ' FALSE ']) {
    process.env.NEXT_PUBLIC_PATISGEST_MODE_GRATUIT = valeur;
    assert.equal(modeGratuit(), false, `« ${valeur} » doit réactiver l'abonnement`);
    assert.equal(essaiActif(), true);
    assert.equal(paiementActif(), true);
  }
  for (const valeur of ['1', 'true', 'oui', 'on', 'gratuit']) {
    process.env.NEXT_PUBLIC_PATISGEST_MODE_GRATUIT = valeur;
    assert.equal(modeGratuit(), true, `« ${valeur} » doit rester gratuit`);
  }
  delete process.env.NEXT_PUBLIC_PATISGEST_MODE_GRATUIT;
});

test('Licence : Next expose le défaut fermé et respecte la priorité publique puis l’alias serveur', async () => {
  const savedPublic = process.env.NEXT_PUBLIC_PATISGEST_MODE_GRATUIT;
  const savedServer = process.env.PATISGEST_MODE_GRATUIT;
  const cases = [
    [undefined, undefined, '0'],
    [undefined, '1', '1'],
    ['0', '1', '0'],
    ['true', '0', 'true'],
    ['', '1', ''],
  ];
  try {
    for (const [index, [publicValue, serverValue, expected]] of cases.entries()) {
      if (publicValue === undefined) delete process.env.NEXT_PUBLIC_PATISGEST_MODE_GRATUIT;
      else process.env.NEXT_PUBLIC_PATISGEST_MODE_GRATUIT = publicValue;
      if (serverValue === undefined) delete process.env.PATISGEST_MODE_GRATUIT;
      else process.env.PATISGEST_MODE_GRATUIT = serverValue;
      const { default: config } = await import(`../next.config.ts?licence-opt-in=${index}`);
      assert.equal(config.env.NEXT_PUBLIC_PATISGEST_MODE_GRATUIT, expected);
      assert.equal(
        modeGratuit(),
        expected === '1' || expected === 'true',
        'modeGratuit() doit appliquer la même priorité publique puis alias serveur que Next',
      );
    }
  } finally {
    if (savedPublic === undefined) delete process.env.NEXT_PUBLIC_PATISGEST_MODE_GRATUIT;
    else process.env.NEXT_PUBLIC_PATISGEST_MODE_GRATUIT = savedPublic;
    if (savedServer === undefined) delete process.env.PATISGEST_MODE_GRATUIT;
    else process.env.PATISGEST_MODE_GRATUIT = savedServer;
  }
});

test('Photos de recette : seules les images locales et les data-URL compressées passent', () => {
  assert.equal(sanitizeRecipePhoto('/recettes/baklawa.webp'), '/recettes/baklawa.webp');
  assert.equal(sanitizeRecipePhoto('/recettes/mille-feuille.webp'), '/recettes/mille-feuille.webp');

  // Ce qui est refusé : traversée de dossier, protocole, SVG (script possible),
  // origine externe, valeur non textuelle.
  for (const refusé of [
    '/recettes/../.env',
    '/recettes/baklawa.svg',
    '/recettes/baklawa.webp?x=1',
    'javascript:alert(1)',
    'https://exemple.test/photo.jpg',
    'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
    'data:image/jpeg;base64,',
    '',
    null,
    undefined,
    42,
  ]) {
    assert.equal(sanitizeRecipePhoto(refusé), null, `doit être refusé : ${String(refusé)}`);
  }

  // H12-04 : des octets magiques réels, pas seulement un préfixe base64.
  const jpeg = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00]).toString('base64')}`;
  const png = `data:image/png;base64,${Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString('base64')}`;
  const webp = `data:image/webp;base64,${Buffer.from([0x52, 0x49, 0x46, 0x46, 0x0c, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50]).toString('base64')}`;
  for (const image of [jpeg, png, webp]) assert.equal(sanitizeRecipePhoto(image), image);
  assert.equal(sanitizeRecipePhoto(`data:image/jpeg;base64,${'A'.repeat(64)}`), null, 'base64 valide mais pas une image');
  const enorme = `data:image/jpeg;base64,${Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(230_000)]).toString('base64')}`;
  assert.equal(sanitizeRecipePhoto(enorme), null, 'une photo non compressée est refusée');
  assert.equal(sanitizeRecipePhoto('/appearance/croissant.webp'), '/appearance/croissant.webp');
});

test('Photos de recette : les fichiers livrés existent et restent légers', () => {
  const fichiers = readdirSync('public/recettes').filter((f) => f.endsWith('.webp'));
  assert.ok(fichiers.length >= 7, 'les sept photos de recette doivent être livrées');
  let total = 0;
  for (const f of fichiers) {
    const bytes = statSync(`public/recettes/${f}`).size;
    total += bytes;
    assert.ok(bytes < 110_000, `${f} doit rester sous 110 Ko (${bytes} octets)`);
  }
  assert.ok(total < 600_000, `le jeu complet doit rester sous 600 Ko (${total} octets)`);

  // Aucun PNG/JPG non compressé ne doit être gardé dans le dossier public.
  assert.deepEqual(readdirSync('public/recettes').filter((f) => /\.(png|jpe?g|tiff?|bmp)$/i.test(f)), []);

  // Chaque photo de la galerie est réellement présente sur le disque.
  for (const p of RECIPE_PHOTOS) {
    assert.ok(fichiers.includes(p.src.split('/').pop()), `${p.src} manquant`);
  }
});

test('Photos de recette : déduites du nom, et les recettes de départ en ont une', () => {
  assert.equal(defaultRecipePhoto('Baklawa aux amandes'), '/recettes/baklawa.webp');
  assert.equal(defaultRecipePhoto('ÉCLAIR chocolat'), '/recettes/eclair.webp');
  assert.equal(defaultRecipePhoto('Tartelette citron meringuée'), '/recettes/tarte-citron.webp');
  assert.equal(defaultRecipePhoto('Layer cake anniversaire'), '/recettes/layer-cake.webp');
  assert.equal(defaultRecipePhoto('Pain au chocolat'), '/recettes/pain-chocolat.webp');
  assert.equal(defaultRecipePhoto('Croissant au beurre'), '/recettes/croissant.webp');
  assert.equal(defaultRecipePhoto('Mille-feuille vanille'), '/recettes/mille-feuille.webp');
  assert.equal(defaultRecipePhoto('Spécialité sans photo'), null);
  assert.equal(defaultRecipePhoto(''), null);

  for (const r of starterFreeRecipes()) {
    assert.ok(r.photo, `la recette de départ « ${r.nom} » doit avoir une photo`);
    assert.ok(readFileSync(`public${r.photo}`).length > 0, `${r.photo} illisible`);
  }
});
