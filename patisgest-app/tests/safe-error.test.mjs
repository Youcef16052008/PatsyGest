import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  logIgnoredError,
  compteurErreursIgnorees,
  reinitialiserJournalErreursIgnorees,
} from '../src/lib/safe-error.ts';

const NODE_ENV_REEL = process.env.NODE_ENV;

beforeEach(() => {
  reinitialiserJournalErreursIgnorees();
  process.env.NODE_ENV = NODE_ENV_REEL;
});

test('S01-F007 : en production, la première erreur d\'une source est émise en console.warn', () => {
  process.env.NODE_ENV = 'production';
  let avertis = [];
  const original = console.warn;
  console.warn = (...args) => avertis.push(args);
  try {
    logIgnoredError('proxy', new Error('panne'));
  } finally {
    console.warn = original;
  }
  assert.equal(avertis.length, 1, 'une ligne observable en prod (avant correctif : 0)');
  assert.match(String(avertis[0][0]), /\[patisgest:proxy\]/);
});

test('S01-F007 : échantillonnage — une 2e erreur rapprochée de la même source est comptée mais silencieuse', () => {
  process.env.NODE_ENV = 'production';
  reinitialiserJournalErreursIgnorees(60_000);
  let lignes = 0;
  const original = console.warn;
  console.warn = () => { lignes++; };
  try {
    logIgnoredError('proxy', new Error('a'));
    logIgnoredError('proxy', new Error('b'));
    logIgnoredError('proxy', new Error('c'));
  } finally {
    console.warn = original;
  }
  assert.equal(lignes, 1, 'une seule émission dans la fenêtre');
  assert.equal(compteurErreursIgnorees()['proxy'], 3, 'le compteur compte tout');
});

test('S01-F007 : après expiration de la fenêtre, une nouvelle émission part', async () => {
  process.env.NODE_ENV = 'production';
  reinitialiserJournalErreursIgnorees(10);
  let lignes = 0;
  const original = console.warn;
  console.warn = () => { lignes++; };
  try {
    logIgnoredError('auth-callback', new Error('a'));
    await new Promise((r) => setTimeout(r, 20));
    logIgnoredError('auth-callback', new Error('b'));
  } finally {
    console.warn = original;
  }
  assert.equal(lignes, 2, 'fenêtre écoulée → nouvelle émission');
});

test('S01-F007 : le compteur fonctionne aussi en développement (debug conservé)', () => {
  process.env.NODE_ENV = 'development';
  let debugs = 0;
  const original = console.debug;
  console.debug = () => { debugs++; };
  try {
    logIgnoredError('server', new Error('x'));
    logIgnoredError('server', new Error('y'));
  } finally {
    console.debug = original;
  }
  assert.equal(debugs, 2);
  assert.equal(compteurErreursIgnorees()['server'], 2);
});

test('S01-F007 : compteurErreursIgnorees expose plusieurs sources sans les muter', () => {
  logIgnoredError('proxy', new Error('a'));
  logIgnoredError('actions-auth', new Error('b'));
  const snapshot = compteurErreursIgnorees();
  assert.equal(snapshot['proxy'], 1);
  assert.equal(snapshot['actions-auth'], 1);
  assert.equal(Object.isFrozen(snapshot), false);
  snapshot['proxy'] = 99;
  assert.equal(compteurErreursIgnorees()['proxy'], 1, 'lecture isolée');
});
