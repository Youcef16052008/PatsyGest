// VAGUE 2 — actions serveur mockées (H05-11, H07-04).
// Fichier séparé de `vague2-preuves.test.mjs` : le harnais `mock.module`
// intercepte la résolution des paquets CommonJS, dont PGlite.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installer, session, fauxClient } from './harness-execution.mjs';

const { saveFreeRecipeCloud } = await import('../src/lib/actions-free-recipes.ts');
const { sellCart } = await import('../src/lib/actions-caisse.ts');

const UUID = '11111111-1111-4111-8111-111111111111';
const UUID2 = '22222222-2222-4222-8222-222222222222';

function forme(entries) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(entries)) fd.set(k, String(v));
  return fd;
}

test('H05-11 : un prix de recette négatif est refusé, 0 reste le sentinelle', async () => {
  const base = {
    id: 'r1', nom: 'Test', portions: 1, unitePortion: 'parts',
    emballageDa: 0, cuissonMoDa: 0, notes: '', ingredients: [], updatedAt: '2026-11-27',
  };
  // Le garde Suite Pro vérifie maintenant les modules avant toute écriture.
  const rpc = nom => ({ data: nom === 'mes_modules_desactives' ? [] : null, error: null });
  const negatif = fauxClient({ data: null, error: null, rpc });
  installer({ session: session(), client: negatif });
  const r = await saveFreeRecipeCloud({ ...base, prixVenteDa: -500 });
  assert.equal(r.ok, false);
  assert.match(r.erreur, /Prix de vente invalide/);
  assert.equal(negatif.appels.filter((a) => a.op === 'from').length, 0, 'la base ne doit pas être appelée');

  const zero = fauxClient({ data: null, error: null, rpc });
  installer({ session: session(), client: zero });
  const z = await saveFreeRecipeCloud({ ...base, prixVenteDa: 0 });
  assert.equal(z.ok, true, '0 = prix non renseigné, toujours accepté');
  assert.ok(zero.appels.some((a) => a.op === 'insert'));
});

test('H07-04 : aucune vente non atomique si la fonction serveur est absente (message sans jargon)', async () => {
  const absent = { code: 'PGRST202', message: 'fonction absente' };
  for (const mode of ['cheque_virement', 'especes']) {
    const client = fauxClient({ rpc: () => ({ data: null, error: absent, status: 404 }) });
    installer({ session: session(), client });
    const fd = forme({ expectedClientId: '11111111-1111-4111-8111-111111111111', expectedAuthUserId: 'auth-1', siteId: UUID, ticket: UUID2, modePaiement: mode, lignesJson: JSON.stringify([{ articleId: UUID, qte: 1 }]) });
    const r = await sellCart({}, fd);
    assert.match(r.erreur, /mis à jour pour enregistrer/);
    assert.doesNotMatch(r.erreur ?? '', /migration|SQL/i);
    const rpcs = client.appels.filter(a => a.op === 'rpc');
    assert.equal(rpcs.length, 1);
    assert.equal(rpcs[0].nom, 'vendre_panier_complet');
    assert.equal(rpcs[0].args.p_mode_paiement, mode);
  }
});

test('caisse : transmet tous les ajustements à la RPC unique et confirme le rejeu vendeur sans coûts', async () => {
  const lignes = [{ articleId: UUID, qty: 1, nom: 'Produit', totalTTC: 100 }, { type: 'remise', qty: 1, totalTTC: -10 }];
  const client = fauxClient({
    data: { id: 'sale-1', numero: 'V-1', total_ttc: 110, lignes, mode_paiement: 'especes', created_at: '2026-12-06T12:00:00Z' },
    rpc: () => ({ data: { sale_id: 'sale-1', duplicate: true, totalHT: 100, totalTTC: 110, lots: [] }, error: null, status: 200 }),
  });
  installer({ session: session({ role: 'vendeur' }), client });
  const parts = [{ mode: 'especes', amountDa: 70 }, { mode: 'carte', amountDa: 40 }];
  const fd = forme({ expectedClientId: '11111111-1111-4111-8111-111111111111', expectedAuthUserId: 'auth-1', siteId: UUID, ticket: UUID2, modePaiement: 'especes', lignesJson: JSON.stringify([{ articleId: UUID, qte: 1 }]), remiseAntiGaspiDa: '10', emballageDa: '20', emballageLibelle: 'Boîte', paiementsDetailJson: JSON.stringify(parts) });
  const result = await sellCart({}, fd);
  assert.equal(result.duplicate, true);
  assert.equal(result.lignesTicket.length, 1);
  const call = client.appels.find(a => a.op === 'rpc');
  assert.equal(call.nom, 'vendre_panier_complet');
  assert.equal(call.args.p_remise_da, 10);
  assert.equal(call.args.p_emballage_da, 20);
  assert.deepEqual(call.args.p_paiements_detail, parts);
  assert.ok(client.appels.some(a => a.op === 'from' && a.table === 'vendeur_ventes'));
  assert.ok(!client.appels.some(a => a.op === 'select' && String(a.args[0]).includes('total_ht')));
});
