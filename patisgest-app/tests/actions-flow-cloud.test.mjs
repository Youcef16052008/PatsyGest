import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installer, session, fauxClient } from './harness-execution.mjs';
const { loadFlowContextCloud, loadFlowRoiMensuelCloud, upsertFlowDecisionCloud } = await import('../src/lib/actions-flow-audit.ts');

for (const role of ['labo', 'vendeur']) {
  test(`Flow : ${role} ne peut pas lire les montants ni écrire une décision`, async () => {
    const client = fauxClient({ data: {} });
    installer({ session: session({ role }), client });
    assert.equal((await loadFlowContextCloud()).ok, false);
    assert.equal((await loadFlowRoiMensuelCloud('2026-12')).ok, false);
    assert.equal((await upsertFlowDecisionCloud({ decisionId: 'x', date: '2026-12-01', recordedAt: '', source: 'stock_f2', title: 'x', impactDa: 10, status: 'valide' })).ok, false);
    assert.equal(client.appels.length, 0);
  });
}

test('Flow : vérifie les paramètres et refuse les réponses incomplètes', async () => {
  const client = fauxClient({ data: {} });
  installer({ session: session(), client });
  assert.equal((await loadFlowRoiMensuelCloud('2026-13')).ok, false);
  assert.equal((await loadFlowContextCloud('not-a-uuid')).ok, false);
  assert.equal(client.appels.length, 0);
  assert.equal((await loadFlowRoiMensuelCloud('2026-12')).ok, false);
  assert.deepEqual(client.appels[0].args, { p_mois: '2026-12', p_site_id: null });
});

test('Flow : distingue estimé et réalisé depuis la base', async () => {
  const client = fauxClient({ data: { decisions_total: 2, decisions_appliquees: 1, decisions_ignorees: 1, impact_estime_da: 125.75, impact_realise_da: 0, pertes_evitees_da: 0 } });
  installer({ session: session(), client });
  const result = await loadFlowRoiMensuelCloud('2026-12');
  assert.equal(result.ok, true);
  assert.equal(result.data.estimatedDa, 125.75);
  assert.equal(result.data.realizedDa, 0);
});
