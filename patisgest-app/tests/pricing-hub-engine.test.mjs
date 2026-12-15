import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import * as E from "../src/lib/pricing-hub-engine.ts";
import {
  createDefaultMonthlyFinanceConfig,
  computeSitePayrollDa,
  parseMonthlyFinanceConfig,
} from "../src/lib/monthly-finance.ts";
const sites = [
  { id: "lab", label: "Laboratoire", type: "laboratoire" },
  { id: "shop", label: "Boutique", type: "boutique" },
];
const config = E.sanitizePricingHubConfig(
  {
    monthlyRevenueTargetDa: 1200000,
    charges: [
      { id: "rent", category: "loyer", amountDa: 70000, frequency: "monthly" },
      {
        id: "elec",
        category: "electricite",
        amountDa: 36000,
        frequency: "quarterly",
      },
      { id: "ifu", category: "autre", amountDa: 48000, frequency: "yearly" },
      { id: "off", amountDa: 99000, active: false },
    ],
    workers: [
      { id: "day", payMode: "daily", dailyRateDa: 2000, daysPerMonth: 26 },
      {
        id: "month",
        payMode: "monthly",
        monthlySalaryDa: 65000,
        socialChargesPct: 20,
      },
      {
        id: "extra",
        payMode: "seasonal",
        seasonalAmountDa: 96000,
        seasonalPeriod: "year",
      },
    ],
  },
  sites,
);
test("Charges Sonelgaz / IFU et paie mixte sur 1m / 3m / 1y", () => {
  for (const [horizon, m] of [
    ["1m", 1],
    ["3m", 3],
    ["1y", 12],
  ]) {
    const s = E.computePricingHubSummary({ ...config, horizon });
    assert.equal(s.totalChargesPeriodDa, 86000 * m);
    assert.equal(s.totalPayrollPeriodDa, 138000 * m);
    assert.equal(s.activeWorkerCount, 3);
    assert.equal(s.monthlyOverheadDa, 224000);
  }
});
test("Projection non divisible : arrondi après projection, jamais mensuel × 12", () => {
  const c = E.sanitizePricingHubConfig(
    {
      charges: [{ amountDa: 100, frequency: "yearly" }],
      workers: [
        {
          payMode: "seasonal",
          seasonalAmountDa: 100,
          seasonalPeriod: "quarter",
        },
      ],
    },
    sites,
  );
  assert.equal(E.computeChargeCostForHorizon(c.charges[0], "1y"), 100);
  assert.equal(E.computeChargeCostForHorizon(c.charges[0], "3m"), 25);
  assert.equal(E.computeWorkerCostForHorizon(c.workers[0], "1y"), 400);
  const w = {
    ...c.workers[0],
    payMode: "monthly",
    monthlySalaryDa: 101,
    socialChargesPct: 1,
  };
  assert.equal(E.computeWorkerCostForHorizon(w, "1y"), 1224);
});
test("Finance conserve exactement la paie flexible après sérialisation et lecture", () => {
  const hub = E.createAlgerianBakeryPresetConfig(sites);
  const summary = E.computePricingHubSummary(hub);
  const finance = E.buildSyncedMonthlyFinanceConfig(
    createDefaultMonthlyFinanceConfig(sites),
    hub,
    sites,
  );
  const parsed = parseMonthlyFinanceConfig(
    JSON.stringify(finance),
    sites,
    false,
  );
  assert.equal(
    Object.values(parsed.bySite).reduce(
      (n, c) => n + computeSitePayrollDa(c),
      0,
    ),
    summary.monthlyPayrollDa,
  );
  assert.equal(
    Object.values(parsed.bySite).reduce(
      (n, c) => n + c.rentDa + c.utilitiesDa + c.otherFixedDa,
      0,
    ),
    summary.monthlyChargesDa,
  );
  const bridge = E.buildSigBridgeFromHub(summary, "2026-12-03");
  assert.equal(bridge.overheadRatePct, summary.overheadRatePct);
  const p = E.computeProductFullPricing({
    directCostDa: 85,
    currentSellingPriceDa: 220,
    overheadRatePct: summary.overheadRatePct,
  });
  assert.equal(p.tiers.length, 3);
  assert.ok(p.fullCostPerPortionDa > 85);
  assert.ok(p.tiers.every((t, i) => !i || t.priceDa >= p.tiers[i - 1].priceDa));
});
test("Validation et configuration vide réelle : bornes, sites, JSON corrompu, prototype", () => {
  assert.equal(
    E.parsePricingHubConfig("{broken", sites, false).charges.length,
    0,
  );
  const bad = E.sanitizePricingHubConfig(
    {
      horizon: "bad",
      monthlyRevenueTargetDa: Infinity,
      charges: [
        null,
        { category: "__proto__", amountDa: -2, siteId: "foreign" },
      ],
      workers: [{ daysPerMonth: 90, socialChargesPct: 999, payMode: "bad" }],
    },
    sites,
  );
  assert.equal(bad.horizon, "3m");
  assert.equal(bad.charges[0].category, "autre");
  assert.equal(bad.charges[0].amountDa, 0);
  assert.equal(bad.charges[0].siteId, "lab");
  assert.equal(bad.workers[0].daysPerMonth, 31);
  assert.equal(bad.workers[0].socialChargesPct, 100);
  assert.equal(
    E.computePricingHubSummary({ ...config, monthlyRevenueTargetDa: 0 }, 0)
      .overheadRatePct,
    0,
  );
  assert.equal(
    E.computeWorkerMonthlyDa({ ...config.workers[0], active: false }),
    0,
  );
});
test("Architecture : hub connecté et démo, garde propriétaire et isolation client", async () => {
  const actions = await readFile(
    new URL("../src/lib/actions-couts.ts", import.meta.url),
    "utf8",
  );
  for (const name of [
    "updateArticleSellingPriceAction",
    "updateRawMaterialPurchasePriceAction",
  ]) {
    const body = actions
      .split(`export async function ${name}`)[1]
      .split("export async function")[0];
    assert.match(body, /canManagePrices\(ctx.role\)/);
    assert.match(body, /Number.isFinite/);
    /* Le filtre `client_id` n'est plus écrit dans l'action pour les matières :
       la RPC `maj_prix_achat_matiere` (migration 69) résout le tenant depuis
       `auth.uid()` et refuse un article hors périmètre AVANT toute écriture.
       La garde reste donc exigée, sous l'une ou l'autre forme — mais jamais
       absente, sinon l'action deviendrait inter-tenant. */
    assert.ok(
      /\.eq\(['"]client_id['"],\s*ctx\.clientId\)/.test(body) ||
        /rpc\(['"]maj_prix_achat_matiere['"]/.test(body),
      `${name} : ni filtre client_id ni RPC cloisonnée par tenant`,
    );
  }
  const stock = await readFile(
    new URL("../src/components/stock-workspace.tsx", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(stock, /ChargesFacturesList/);
  assert.match(stock, /hidePricingAndBills/);
  const page = await readFile(
    new URL("../src/app/(app)/[module]/page.tsx", import.meta.url),
    "utf8",
  );
  assert.match(page, /PricingHubWorkspace/);
  assert.match(page, /voirPrix=\{false\}/);
  assert.match(page, /hidePricingUi/);
});

test('Actions prix : session et rôle refusés avant tout accès base',async()=>{
 const {installer,session,fauxClient}=await import('./harness-execution.mjs');
 const actions=await import('../src/lib/actions-couts.ts');
 for(const role of [null,'labo','vendeur']){
  const client=fauxClient();installer({session:role?session({role}):null,client});
  for(const action of [actions.updateArticleSellingPriceAction,actions.updateRawMaterialPurchasePriceAction]){const result=await action({},new FormData());assert.ok(result.erreur);}
  assert.deepEqual(client.appels,[]);
 }
});
test('Actions prix : UUID et montants invalides rejetés avant accès base',async()=>{
 const {installer,session,fauxClient}=await import('./harness-execution.mjs');const actions=await import('../src/lib/actions-couts.ts');
 for(const [id,amount] of [['------------------------------------','1'],['33333333-3333-4333-8333-333333333333',''],['33333333-3333-4333-8333-333333333333','Infinity'],['33333333-3333-4333-8333-333333333333','-1'],['33333333-3333-4333-8333-333333333333','100000001']]){
  const client=fauxClient();installer({session:session(),client});const fd=new FormData();fd.set('articleId',id);fd.set('prixTtc',amount);fd.set('pu',amount);fd.set('tva','19');
  assert.ok((await actions.updateArticleSellingPriceAction({},fd)).erreur);assert.ok((await actions.updateRawMaterialPurchasePriceAction({},fd)).erreur);assert.deepEqual(client.appels,[]);
 }
});
test('Action vente : TTC vers HT, filtre client et niveau produit à l’écriture',async()=>{
 const {installer,session,fauxClient}=await import('./harness-execution.mjs');const {updateArticleSellingPriceAction}=await import('../src/lib/actions-couts.ts');
 const ctx=session(),id='33333333-3333-4333-8333-333333333333',client=fauxClient({data:{id,niveau:'produit'}});installer({session:ctx,client});const fd=new FormData();fd.set('articleId',id);fd.set('prixTtc','119');fd.set('tva','19');const result=await updateArticleSellingPriceAction({},fd);assert.equal(result.pvHt,100);assert.equal(result.erreur,undefined);
 assert.ok(client.appels.some(a=>a.op==='eq'&&a.args[0]==='client_id'&&a.args[1]===ctx.clientId));assert.ok(client.appels.some(a=>a.op==='eq'&&a.args[0]==='niveau'&&a.args[1]==='produit'));
});
test('Action matière : coût de référence enregistré par la RPC transactionnelle',async()=>{
 const {installer,session,fauxClient}=await import('./harness-execution.mjs');const {updateRawMaterialPurchasePriceAction}=await import('../src/lib/actions-couts.ts');
 // Une seule RPC (migration 69) : lots actifs + historique de prix dans la même
 // transaction. L'ancienne version faisait un UPDATE puis un INSERT séparés,
 // d'où le message « vérifiez leurs coûts » quand le second échouait.
 const appels=[];const client=fauxClient({rpc:(nom,args)=>{appels.push({nom,args});return {data:{lots_mis_a_jour:0,article_id:args.p_article_id,pu:args.p_nouveau_pu},error:null};}});
 installer({session:session(),client});const fd=new FormData();fd.set('articleId','33333333-3333-4333-8333-333333333333');fd.set('pu','950');
 const result=await updateRawMaterialPurchasePriceAction({},fd);
 assert.equal(result.erreur,undefined);assert.match(result.succes,/référence.*enregistré/);
 assert.equal(appels.length,1,'une seule RPC attendue');assert.equal(appels[0].nom,'maj_prix_achat_matiere');
 assert.equal(appels[0].args.p_nouveau_pu,950);
 // Aucune écriture directe : ni `lots`, ni `historique_prix`.
 assert.deepEqual(client.appels.filter(a=>a.op==='from'||a.op==='update'||a.op==='insert'),[]);
 // Zéro lot actif doit rester un succès : c'est l'historique qui porte le coût.
 assert.match(result.succes,/0 lot\(s\)/);
});
