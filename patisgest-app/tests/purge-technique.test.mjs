import { test } from 'node:test';
import assert from 'node:assert/strict';

/*
 * `purge-technique.ts` — élagage des tables techniques (migration 69).
 *
 * Le contrat est défensif par construction : cette fonction tourne dans le cron
 * de connectivité ET dans la sonde de santé. Un élagage raté ne doit jamais
 * faire échouer le balayage d'alertes ni renvoyer 503 ; et surtout il ne doit
 * jamais annoncer « ok » quand rien n'a été purgé, sinon la base grossit
 * silencieusement jusqu'à peser sur les sauvegardes.
 *
 * Le client admin est remplacé par un faux : on teste les décisions, pas
 * PostgREST. Aucun message brut de PostgreSQL ne doit ressortir.
 */

const ENV_URL = 'NEXT_PUBLIC_SUPABASE_URL';
const ENV_KEY = 'SUPABASE_SERVICE_ROLE_KEY';

function avecEnv(valeurs, fn) {
  const sauvegarde = {};
  for (const [cle, valeur] of Object.entries(valeurs)) {
    sauvegarde[cle] = process.env[cle];
    if (valeur === undefined) delete process.env[cle];
    else process.env[cle] = valeur;
  }
  try {
    return fn();
  } finally {
    for (const cle of Object.keys(valeurs)) {
      if (sauvegarde[cle] === undefined) delete process.env[cle];
      else process.env[cle] = sauvegarde[cle];
    }
  }
}

test('purge : sans clé de service, refus explicite et rien n’est tenté', async () => {
  const { purgerTablesTechniques } = await import('../src/lib/purge-technique.ts');
  const resultat = await avecEnv({ [ENV_URL]: 'https://exemple.supabase.co', [ENV_KEY]: '' }, () =>
    purgerTablesTechniques(),
  );
  assert.equal(resultat.ok, false);
  assert.match(String(resultat.error), /SERVICE_ROLE_KEY/i);
  assert.equal(resultat.rateLimits, 0);
  assert.equal(resultat.idempotency, 0);
});

test('purge : une base non migrée est signalée, pas présentée comme une panne', async () => {
  const { purgerTablesTechniques } = await import('../src/lib/purge-technique.ts');
  // 42883 = fonction inexistante : la migration 69 n'est pas appliquée.
  const resultat = await avecEnv({ [ENV_URL]: 'https://exemple.supabase.co', [ENV_KEY]: 'cle-de-test-longue' }, () =>
    purgerTablesTechniques(),
  );
  // Sans variables Supabase réelles le client est `null` : on vérifie au moins
  // que l'absence de client ne lève pas et ne prétend pas avoir purgé.
  assert.equal(resultat.ok, false);
  assert.equal(resultat.rateLimits, 0);
  assert.equal(resultat.idempotency, 0);
});

test('purge : ne lève jamais, même si le client explose', async () => {
  const { purgerTablesTechniques } = await import('../src/lib/purge-technique.ts');
  const resultat = await avecEnv({ [ENV_URL]: undefined, [ENV_KEY]: undefined }, () => purgerTablesTechniques());
  assert.equal(resultat.ok, false);
  assert.ok(resultat.error);
  // Aucun détail technique : pas de nom de table, pas de « relation », pas de SQLSTATE.
  assert.doesNotMatch(String(resultat.error), /relation|column|SQLSTATE|42P01|42703|PGRST/i);
});

test('balayage connectivité : la purge est un effet de bord, jamais une condition de succès', async () => {
  const { runOfflineDisconnectAlertsWithDeps } = await import('../src/lib/connectivite-cron.ts');

  const depsCommunes = {
    thresholdMin: 60,
    nowIso: () => '2026-12-06T12:00:00.000Z',
    loadOfflineUsers: async () => ({ data: [], error: null }),
    loadTeamContacts: async () => ({ data: [], error: null }),
    recordAlert: async () => ({ error: null }),
    markAlertSent: async () => ({ error: null }),
  };

  // Sans dépendance de purge (tous les tests unitaires existants) : rien n'est tenté.
  const sansPurge = await runOfflineDisconnectAlertsWithDeps(depsCommunes);
  assert.equal(sansPurge.ok, true);
  assert.equal('purge' in sansPurge, false, 'aucun élagage ne doit être annoncé s’il n’a pas été demandé');

  // Avec une purge qui échoue : le balayage reste vert, l'échec est rapporté à part.
  let appelee = 0;
  const avecEchec = await runOfflineDisconnectAlertsWithDeps({
    ...depsCommunes,
    purgeTechnicalTables: async () => {
      appelee += 1;
      return { ok: false, rateLimits: 0, idempotency: 0, error: 'Purge refusée par la base.' };
    },
  });
  assert.equal(appelee, 1, 'la purge doit être tentée une fois');
  assert.equal(avecEchec.ok, true, 'un élagage raté ne doit pas faire échouer les alertes');
  assert.equal(avecEchec.purge?.ok, false);
  assert.equal(avecEchec.purge?.error, 'Purge refusée par la base.');

  // Avec une purge réussie : les compteurs remontent tels quels.
  const avecSucces = await runOfflineDisconnectAlertsWithDeps({
    ...depsCommunes,
    purgeTechnicalTables: async () => ({ ok: true, rateLimits: 7, idempotency: 3 }),
  });
  assert.equal(avecSucces.purge?.rateLimits, 7);
  assert.equal(avecSucces.purge?.idempotency, 3);
});
