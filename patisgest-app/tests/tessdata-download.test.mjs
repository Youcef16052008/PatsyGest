import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { ensureModel, TESSDATA_MANIFEST } from '../scripts/fetch-tessdata.mjs';

test('modèles OCR : sources GitHub figées, pas de branche mutable', () => {
  for (const model of TESSDATA_MANIFEST) {
    assert.match(model.url, /^https:\/\/api\.github\.com\/repos\/tesseract-ocr\/tessdata_fast\/git\/blobs\/[a-f0-9]{40}$/);
    assert.match(model.sha256, /^[a-f0-9]{64}$/);
  }
});

test('modèles OCR : téléchargement vérifié, cache hors ligne et fichier corrompu refusé', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'patsy-tess-'));
  const data = Buffer.from('modèle de test');
  const entry = { file: 'test.traineddata', url: 'https://api.github.com/test', sha256: createHash('sha256').update(data).digest('hex') };
  const options = { directory, checkOnly: false, fetchModel: async () => ({ok:true, json:async()=>({encoding:'base64',content:data.toString('base64')})}) };
  try {
    assert.equal((await ensureModel(entry, options)).status, 'downloaded');
    assert.deepEqual(await readFile(join(directory, entry.file)), data);
    assert.equal((await ensureModel(entry, {...options, checkOnly:true, fetchModel:()=>assert.fail('aucun réseau en --check')})).status, 'ok');
    await writeFile(join(directory, entry.file), 'corrompu');
    await assert.rejects(ensureModel(entry, {...options, checkOnly:true}), /mismatch/);
    await assert.rejects(ensureModel(entry, {...options, fetchModel:async()=>({ok:true,json:async()=>({encoding:'base64',content:'aW52YWxpZGU='})})}), /checksum mismatch/);
    assert.equal(await readFile(join(directory, entry.file), 'utf8'), 'corrompu', 'ne pas écrire un téléchargement invalide');
    await assert.rejects(ensureModel(entry, {...options, fetchModel:async()=>({ok:false,status:503})}), /503/);
  } finally { await rm(directory, {recursive:true, force:true}); }
});
