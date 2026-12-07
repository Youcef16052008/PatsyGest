// Stack Supabase CLI locale et jetable uniquement, jamais de base hébergée.
import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { BASE, ouvrirNavigateur, connecter } from './helpers.mjs';

const clientId = '11111111-1111-4111-8111-111111111111';
const creditId = '99999999-9999-4999-8999-999999999991';

function baseJetable() {
  assert.equal(process.env.PATSYGEST_DISPOSABLE, 'yes', 'Base jetable explicitement requise');
  const app = new URL(BASE);
  assert.ok(['localhost', '127.0.0.1', '::1'].includes(app.hostname), 'Application hébergée interdite');
  assert.equal(app.port, '3416', 'Port de l’application de test requis');
  const target = new URL(process.env.PATSYGEST_PG_URL);
  assert.ok(['localhost', '127.0.0.1', '::1'].includes(target.hostname), 'Base hébergée interdite');
  assert.equal(target.port, '54322', 'Port de la pile Supabase locale requis');
  return new pg.Client(process.env.PATSYGEST_PG_URL);
}

test('PâtiAssistant Cloud : règlement, réponse perdue, rechargement et rejeu sans doublon', { timeout: 120_000 }, async () => {
  const db = baseJetable();
  await db.connect();
  const browser = await ouvrirNavigateur();
  try {
    await db.query(`insert into public.credits_clients(id, client_id, nom_debiteur, montant_total_da)
      values ($1, $2, 'Karim Rejeu', 1000)`, [creditId, clientId]);
    const page = await browser.newPage();
    await connecter(page);
    await page.getByTestId('pati-assistant-launcher').click();
    const drawer = page.getByTestId('pati-assistant-drawer');
    await drawer.getByTestId('pati-tab-assistant').click();
    await drawer.getByTestId('pati-assistant-input').fill('Karim Rejeu a payé 250 DA');
    await drawer.getByTestId('pati-assistant-send').click();
    const preview = drawer.getByTestId('pati-credit-preview');
    await preview.waitFor({ timeout: 30_000 });
    await preview.getByTestId('pati-credit-confirm').waitFor();
    assert.equal(Number((await db.query('select montant_regle_da from public.credits_clients where id=$1', [creditId])).rows[0].montant_regle_da), 0, 'Aucune mutation avant confirmation');

    // La requête est exécutée, puis sa réponse est coupée côté navigateur.
    let intercepted = false;
    const loseResponse = async route => {
      const request = route.request();
      if (!intercepted && request.method() === 'POST' && request.headers()['next-action']) {
        intercepted = true;
        const response = await route.fetch();
        assert.equal(response.status(), 200, 'Action serveur exécutée');
        await response.body();
        await route.abort('failed');
      } else await route.continue();
    };
    await page.route('**/*', loseResponse);
    await preview.getByTestId('pati-credit-confirm').click();
    const pending = drawer.getByTestId('pati-credit-v68-pending');
    await pending.waitFor({ timeout: 30_000 });
    await drawer.getByRole('alert').waitFor({ timeout: 30_000 });
    assert.equal(intercepted, true, 'Réponse du règlement interrompue');
    await page.unroute('**/*', loseResponse);
    const before = await db.query(`select montant_regle_da, jsonb_array_length(reglements) as nb,
      (select count(*)::int from public.pati_reglements_requetes where credit_id=$1) as recus
      from public.credits_clients where id=$1`, [creditId]);
    assert.deepEqual([Number(before.rows[0].montant_regle_da), before.rows[0].nb, before.rows[0].recus], [250, 1, 1]);

    await page.reload({ waitUntil: 'networkidle' });
    await page.getByTestId('pati-assistant-launcher').click();
    await pending.getByRole('button', { name: 'Vérifier / réessayer' }).click();
    await drawer.getByText('Règlement déjà enregistré : aucun doublon créé.').waitFor({ timeout: 30_000 });
    const after = await db.query(`select montant_regle_da, jsonb_array_length(reglements) as nb,
      (select count(*)::int from public.pati_reglements_requetes where credit_id=$1) as recus
      from public.credits_clients where id=$1`, [creditId]);
    assert.deepEqual([Number(after.rows[0].montant_regle_da), after.rows[0].nb, after.rows[0].recus], [250, 1, 1]);
  } finally {
    await browser.close();
    await db.end();
  }
});
