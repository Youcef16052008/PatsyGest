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
    assert.match(model.fallbackUrl, /^https:\/\/github\.com\/tesseract-ocr\/tessdata_fast\/raw\/[a-f0-9]{40}\/[a-z]+\.traineddata$/);
    assert.match(model.sha256, /^[a-f0-9]{64}$/);
  }
});

test('modèles OCR : téléchargement vérifié, cache hors ligne et fichier corrompu refusé', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'patsy-tess-'));
  const data = Buffer.from('modèle de test');
  const entry = { file: 'test.traineddata', url: 'https://api.github.com/test', sha256: createHash('sha256').update(data).digest('hex') };
  const options = { directory, checkOnly: false, retryDelayMs: 0, fetchModel: async () => ({ok:true, json:async()=>({encoding:'base64',content:data.toString('base64')})}) };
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


test('modèles OCR : token limité à l’API GitHub, retry puis repli figé vérifié', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'patsy-tess-fallback-'));
  const data = Buffer.from('modèle arabe de test');
  const entry = {
    file: 'ara.traineddata', url: 'https://api.github.com/test', fallbackUrl: 'https://github.com/test/ara.traineddata',
    sha256: createHash('sha256').update(data).digest('hex'),
  };
  const calls = [];
  try {
    const fetchModel = async (url, options) => {
      calls.push({ url, headers: options.headers });
      if (url === entry.url) return { ok: false, status: 403 };
      return { ok: true, arrayBuffer: async () => data };
    };
    assert.equal((await ensureModel(entry, { directory, fetchModel, token: 'test-token', retryDelayMs: 0 })).status, 'downloaded');
    assert.deepEqual(calls.map((c) => c.url), [entry.url, entry.url, entry.fallbackUrl]);
    assert.equal(calls[0].headers.Authorization, 'Bearer test-token');
    assert.equal(calls[1].headers.Authorization, undefined, 'repli anonyme si le token est refusé ou limité');
    assert.equal(calls[2].headers.Authorization, undefined, 'jamais de token vers une autre origine');
    assert.deepEqual(await readFile(join(directory, entry.file)), data);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
