import test from "node:test";
import assert from "node:assert/strict";

import { computeCartFinancials, computeCartTotals } from "../src/lib/pos-cart.ts";
import { subRecipeQuantity } from "../src/lib/free-recipes.ts";
import { convertStockUnitQuantityAndPrice } from "../src/lib/document-photo-normalizer.ts";
import {
  computeCanonicalUnitCostMap,
  computeEffectiveOverheadPctFromDb,
} from "../src/lib/recipe-cost-engine.ts";
import { construireSyntheseG50Centimes, controleEquilibre, ecrituresComptables } from "../src/lib/export-comptable.ts";

const r2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rand = mulberry32(20261222);
const pick = (values) => values[Math.floor(rand() * values.length)];

test("Ticket 3 — POS : panier multi-TVA + boîte mixte + remise 33.33%/1 DA reste équilibré au centime", () => {
  const cart = [
    { articleId: "a1", label: "Pain", code: "PAIN", qte: 3, prixHT: 10, tva: 19 },
    { articleId: "a2", label: "Pâtisserie", code: "PATE", qte: 2, prixHT: 20, tva: 9 },
    { articleId: "a3", label: "Eau", code: "EAU", qte: 5, prixHT: 0.5, tva: 0 },
  ];

  const totals = computeCartTotals(cart);
  assert.equal(totals.valide, true);
  assert.equal(totals.totalHT + totals.totalTVA, totals.totalTTC, "computeCartTotals : HT + TVA = TTC exact");

  const brut = cart.reduce((s, l) => s + l.qte * l.prixHT, 0);
  const remise = r2(brut * 0.3333) + 1;
  const fin = computeCartFinancials(cart, {
    manualDiscountDa: remise,
    mixedBoxes: [{ fixedBoxPriceDa: 120, packagingDa: 3, componentsTotalDa: 100 }],
    includeStampDuty: false,
  });

  assert.equal(fin.discountAppliedCents, Math.min(Math.round(remise * 100), fin.grossTotalTtcCents));
  assert.equal(fin.netHtCents + fin.netTvaCents, fin.netTtcCents, "net HT + net TVA = net TTC exact");
  assert.equal(fin.buckets.reduce((s, b) => s + b.netTtcCents, 0), fin.netTtcCents);
  for (const b of fin.buckets) {
    assert.equal(b.htCents + b.tvaCents, b.netTtcCents, `bucket ${b.tvaPct}% équilibré`);
  }
  assert.equal(fin.netTtcCents, fin.grossTotalTtcCents - fin.discountAppliedCents);
});

test("Ticket 3 — unités : free-recipes et normalisateur délèguent à units-dz", () => {
  assert.equal(subRecipeQuantity(50, "cl", "ml"), 500);
  assert.equal(subRecipeQuantity(40, "mg", "kg"), 0.00004);
  assert.equal(subRecipeQuantity(1, "kg", "L"), null, "kg -> L doit être rejeté");

  const cl = convertStockUnitQuantityAndPrice(50, "cl", "ml", 100);
  assert.equal(cl.valid, true);
  assert.equal(cl.quantity, 500);
  assert.equal(cl.targetUnit, "ml");

  const mg = convertStockUnitQuantityAndPrice(40, "mg", "kg", 100);
  assert.equal(mg.valid, true);
  assert.equal(mg.quantity, 0.00004);

  const incompatible = convertStockUnitQuantityAndPrice(1, "kg", "L", 100);
  assert.equal(incompatible.valid, false);
  assert.equal(incompatible.incompatible, true);
});

test("Ticket 3 — coût recette : CUMP ignore bloqués/périmés et ne lit jamais pv_ht", () => {
  const lots = [
    { article_id: "A", pu: 100, qte_rest: 2, bloque: false, dlc: null },
    { article_id: "A", pu: 999, qte_rest: 100, bloque: true, dlc: null },
    { article_id: "A", pu: 888, qte_rest: 50, bloque: false, dlc: "2020-01-01" },
    { article_id: "B", pu: 700, qte_rest: 10, bloque: true, dlc: null },
    { article_id: "B", pu: 600, qte_rest: 5, bloque: false, dlc: "2020-01-01" },
    // pv_ht ne doit pas servir de coût : le lot a un pu de 0 et un pv_ht artificiel.
    { article_id: "C", pu: 0, qte_rest: 10, bloque: false, dlc: null, pv_ht: 500 },
  ];

  const map = computeCanonicalUnitCostMap({
    lots: lots,
    fallbackPuByArticle: new Map([
      ["A", 50],
      ["B", 70],
      ["C", 0],
    ]),
    asOf: "2026-12-22",
  });

  assert.equal(map.get("A")?.unitCostDa, 100, "CUMP A = 2×100 / 2, pas 999 ni 888");
  assert.equal(map.get("A")?.source, "cump_lots");
  assert.equal(map.get("B")?.unitCostDa, 70, "repli dernier prix d'achat, pas le lot bloqué 700");
  assert.equal(map.get("B")?.source, "dernier_pu_connu");
  assert.equal(map.has("C"), false, "pv_ht n'est jamais une source de coût");

  const overhead = computeEffectiveOverheadPctFromDb({
    chargeBills30dDa: 3000,
    monthlyRevenueDa: 10000,
  });
  assert.equal(overhead.effectiveOverheadPct, 30);
  assert.equal(overhead.source, "charges_factures");
});

test("Ticket 3 — G50 : 120 paniers randomisés multi-TVA contrôlés, puis lignes/en-têtes falsifiés rejetés", () => {
  const rates = [0, 9, 19];
  const carts = [];

  for (let i = 0; i < 120; i++) {
    const lignes = [];
    const n = 1 + Math.floor(rand() * 4);
    for (let j = 0; j < n; j++) {
      const tva = pick(rates);
      const ht = r2(Math.round((1 + rand() * 500) * 100) / 100);
      const ttc = r2((ht * (100 + tva)) / 100);
      lignes.push({ ht, tva, ttc });
    }
    const totalHT = r2(lignes.reduce((s, l) => s + l.ht, 0));
    const totalTTC = r2(lignes.reduce((s, l) => s + l.ttc, 0));
    const attendu = new Map();
    for (const l of lignes) attendu.set(l.tva, (attendu.get(l.tva) ?? 0) + Math.round((l.ttc - l.ht) * 100));

    const vente = {
      id: `v-${i}`,
      numero: `V-${String(i + 1).padStart(4, "0")}`,
      date: "2026-12-22",
      site: "A",
      totalHT,
      totalTTC,
      tva: 19,
      lignes,
    };
    carts.push({ vente, attendu });
  }

  const controle = controleEquilibre(ecrituresComptables({ ventes: carts.map((c) => c.vente), avoirs: [] }));
  assert.equal(controle.ok, true, `120 paniers randomisés doivent être équilibrés (écart ${controle.ecart})`);
  assert.equal(controle.verse, true);
  assert.equal(controle.anomalies, 0);
  assert.equal(controle.ecart, 0);
  assert.equal(controle.ventilationTva.tva0Cents, [...carts].reduce((s, c) => s + (c.attendu.get(0) ?? 0), 0));
  assert.equal(controle.ventilationTva.tva9Cents, [...carts].reduce((s, c) => s + (c.attendu.get(9) ?? 0), 0));
  assert.equal(controle.ventilationTva.tva19Cents, [...carts].reduce((s, c) => s + (c.attendu.get(19) ?? 0), 0));

  const synth = construireSyntheseG50Centimes({ ventes: carts.map((c) => c.vente), avoirs: [] });
  assert.equal(synth.complete, true);
  assert.equal(synth.piecesNonVentilees.length, 0);
  const tva50 = synth.lignes.find((l) => l.tauxTvaPct === 0)?.tvaCentimes ?? 0;
  const tva9 = synth.lignes.find((l) => l.tauxTvaPct === 9)?.tvaCentimes ?? 0;
  const tva19 = synth.lignes.find((l) => l.tauxTvaPct === 19)?.tvaCentimes ?? 0;
  assert.equal(tva50, [...carts].reduce((s, c) => s + (c.attendu.get(0) ?? 0), 0));
  assert.equal(tva9, [...carts].reduce((s, c) => s + (c.attendu.get(9) ?? 0), 0));
  assert.equal(tva19, [...carts].reduce((s, c) => s + (c.attendu.get(19) ?? 0), 0));

  // Ligne falsifiée : TTC incohérent avec HT + taux, même si l'en-tête est mis à jour.
  const [base] = carts;
  const falsifieeLigne = structuredClone(base.vente);
  falsifieeLigne.lignes[0].ttc = r2(falsifieeLigne.lignes[0].ttc + 0.11);
  falsifieeLigne.totalTTC = r2(falsifieeLigne.lignes.reduce((s, l) => s + l.ttc, 0));
  const cLigne = controleEquilibre(ecrituresComptables({ ventes: [falsifieeLigne], avoirs: [] }));
  assert.equal(cLigne.ok, false, "ligne TTC falsifiée doit casser l'export");
  assert.equal(cLigne.verse, false);

  // En-tête falsifié : total_ttc modifié sans toucher aux lignes.
  const falsifieeEntete = structuredClone(base.vente);
  falsifieeEntete.totalTTC = r2(falsifieeEntete.totalTTC + 0.11);
  const cEntete = controleEquilibre(ecrituresComptables({ ventes: [falsifieeEntete], avoirs: [] }));
  assert.equal(cEntete.ok, false, "total_ttc falsifié doit casser l'export");
  assert.equal(cEntete.verse, false);

  // Taux non supporté (5 %) : rejet explicite, pas de ventilation maçonnée.
  const tauxInconnu = structuredClone(base.vente);
  tauxInconnu.lignes[0] = { ht: 100, tva: 5, ttc: 119 };
  tauxInconnu.totalHT = 100;
  tauxInconnu.totalTTC = 119;
  const cTaux = controleEquilibre(ecrituresComptables({ ventes: [tauxInconnu], avoirs: [] }));
  assert.equal(cTaux.ok, false);
  assert.equal(cTaux.verse, false);
});