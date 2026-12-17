import { test } from 'node:test';
import assert from 'node:assert/strict';
import { creerChaineActive } from './support/chaine-active.mjs';
import { buildMasterCatalogueImportPayload } from '../src/lib/catalogue-maitre-dz.ts';

const OWNER = '10000000-0000-4000-8000-000000000001';
const CLIENT = '20000000-0000-4000-8000-000000000001';
const LABO = '30000000-0000-4000-8000-000000000001';
const BOUTIQUE = '30000000-0000-4000-8000-000000000002';

test('migration 77 : import propriétaire, coûts INIT et rejeu sans doublon/écrasement', { timeout: 120_000 }, async () => {
  const { db } = await creerChaineActive();
  try {
    await db.query("insert into public.clients(id,nom) values($1,'Test catalogue')", [CLIENT]);
    await db.query("insert into public.sites(id,client_id,nom,type) values($1,$3,'Labo','laboratoire'),($2,$3,'Boutique','boutique')", [LABO, BOUTIQUE, CLIENT]);
    await db.query("insert into public.utilisateurs(auth_user_id,client_id,email,role) values($1,$2,'owner@example.test','proprietaire')", [OWNER, CLIENT]);
    await db.query("select set_config('test.uid',$1,false)", [OWNER]);
    const { payload, resolved } = buildMasterCatalogueImportPayload(['PM','PT']);
    const first = await db.query('select public.importer_catalogue_maitre_dz($1::jsonb,true) as result', [JSON.stringify(payload)]);
    const result = first.rows[0].result;
    assert.equal(result.insertedMaterials, resolved.stats.materialsCount);
    assert.equal(result.insertedProducts, resolved.stats.productsCount);
    assert.ok(result.insertedBases > 0);
    assert.ok(result.insertedRecipes > 0);
    const prod = payload.products.find((p) => p.code === 'PM-01');
    const row = await db.query("select a.pv_ht,l.pu from public.articles a join public.lots l on l.article_id=a.id where a.client_id=$1 and a.code='PM-01'", [CLIENT]);
    assert.equal(Number(row.rows[0].pu), Number(prod.estimatedUnitCostDa));
    assert.notEqual(Number(row.rows[0].pu), Number(row.rows[0].pv_ht));
    await db.query("update public.articles set nom='Nom patron', dernier_pu_achat=1234 where client_id=$1 and code='FAR-02'", [CLIENT]);
    await db.query("update public.articles set pv_ht=987 where client_id=$1 and code='PM-01'", [CLIENT]);
    const expanded = buildMasterCatalogueImportPayload(['PM','PT','V']).payload;
    const second = await db.query('select public.importer_catalogue_maitre_dz($1::jsonb,false) as result', [JSON.stringify(expanded)]);
    assert.ok(second.rows[0].result.skippedExisting > 0);
    const preserved = await db.query("select nom,dernier_pu_achat from public.articles where client_id=$1 and code='FAR-02'", [CLIENT]);
    assert.equal(preserved.rows[0].nom, 'Nom patron');
    assert.equal(Number(preserved.rows[0].dernier_pu_achat), 1234);
    const preservedProduct = await db.query("select pv_ht from public.articles where client_id=$1 and code='PM-01'", [CLIENT]);
    assert.equal(Number(preservedProduct.rows[0].pv_ht), 987);
    const duplicates = await db.query('select code,count(*)::int n from public.articles where client_id=$1 group by code having count(*)>1', [CLIENT]);
    assert.deepEqual(duplicates.rows, []);
  } finally { await db.close(); }
});
