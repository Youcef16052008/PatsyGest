/**
 * Garde-fous de la remédiation « Zéro Papier Algérie » (migration 66).
 *
 * Ces tests figent les invariants qui ne doivent jamais régresser :
 *  1. un seul fuseau métier, `Africa/Algiers`, et aucune dépendance au fuseau
 *     du poste (téléphone mal réglé, tablette partagée, serveur UTC) ;
 *  2. les quatre modes de règlement algériens sont ouverts de bout en bout
 *     (saisie caisse, validation, base) et un mode inconnu est refusé ;
 *  3. une remise anti-gaspi ne peut jamais rendre un ticket négatif ni
 *     dépasser 90 % (protège la TVA et le chiffre d'affaires déclaré) ;
 *  4. le ticket thermique ESC/POS reste en ASCII pur et se découpe au bon
 *     format 58 mm / 80 mm, sans dépendre d'une imprimante réseau ;
 *  5. le colisage DZ divise sans perte et refuse une unité inconnue ;
 *  6. un colis mixte retire exactement les grammes vendus du stock ;
 *  7. la lecture de facture fournisseur reconnaît « Farine 25 kg 95 DA »
 *     comme 25 kg à 95 DA — pas comme 2595 DA ;
 *  8. un créneau de clôture inconnu retombe sur `journee`, jamais sur une
 *     valeur qui casserait la contrainte SQL.
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  FUSEAU_METIER,
  ajouterJours,
  heureLocale,
  jourLocal,
  jourPasseeOuAujourdhui,
  normaliserShiftCloture,
} from "./dz-date.ts";
import {
  PAYMENT_MODES_DB,
  PAYMENT_MODES_SAISIE,
  isPaymentMode,
  libelleModePaiement,
  summarizeSplitPayment,
} from "./pos-cart.ts";
import { computePosMarkdown, convertBulkColisage, computeMixedBoxSummary } from "./four-trades-engine.ts";
import { buildEscPosSaleReceipt } from "./suite-pro-dz.ts";
import { parseSupplierInvoiceText } from "./invoice-photo-parser.ts";

const decode = (bytes: Uint8Array) => Array.from(bytes, (b) => String.fromCharCode(b)).join("");

test("1. fuseau métier unique Africa/Algiers, insensible au réglage du poste", () => {
  assert.equal(FUSEAU_METIER, "Africa/Algiers");
  // 23:30 UTC un 29 février = 00:30 le 1er mars à Alger (année bissextile).
  const instant = new Date("2028-02-29T23:30:00Z");
  assert.equal(jourLocal(instant), "2028-03-01");
  assert.equal(heureLocale(instant), "00:30");
  // Aucun décalage d'un jour ne se perd en avançant/recoulant.
  assert.equal(ajouterJours("2028-02-28", 1), "2028-02-29");
  assert.equal(ajouterJours("2028-03-01", -1), "2028-02-29");
  assert.equal(ajouterJours("2026-12-31", 1), "2027-01-01");
  assert.throws(() => ajouterJours("31/12/2026", 1), RangeError);
  // Une clôture ne peut pas être datée dans le futur du fuseau métier.
  const reference = new Date("2026-12-05T22:30:00Z"); // 23:30 à Alger
  assert.equal(jourLocal(reference), "2026-12-05");
  assert.equal(jourPasseeOuAujourdhui("2026-12-05", reference), true);
  assert.equal(jourPasseeOuAujourdhui("2026-12-06", reference), false);
});

test("2. quatre modes de règlement DZ ouverts, cohérents entre saisie, validation et base", () => {
  assert.deepEqual([...PAYMENT_MODES_SAISIE], ["especes", "carte", "mobile", "cheque_virement"]);
  assert.deepEqual([...PAYMENT_MODES_DB], ["especes", "carte", "mobile", "cheque_virement"]);
  for (const mode of PAYMENT_MODES_DB) assert.equal(isPaymentMode(mode), true, `${mode} doit être accepté`);
  assert.equal(isPaymentMode("crypto"), false);
  assert.equal(libelleModePaiement("carte"), "Carte CIB / Edahabia");
  assert.equal(libelleModePaiement("mobile"), "BaridiMob / mobile");
  assert.equal(libelleModePaiement("crypto"), "Non précisé");
  // Un règlement mixte se résume sans inventer de montant.
  assert.equal(
    summarizeSplitPayment([{ mode: "especes", amountDa: 2000 }, { mode: "carte", amountDa: 1500 }]),
    "2000 DA espèces + 1500 DA mobile/chèque",
  );
});

test("3. remise anti-gaspi bornée : jamais de ticket négatif ni de rabais > 90 %", () => {
  const normal = computePosMarkdown(1000, 20);
  assert.equal(normal.discountDa, 200);
  assert.equal(normal.netTotalDa, 800);
  assert.equal(normal.effectivePct, 20);
  // Pourcentage délirant saisi à la main : borné à 90 %, le ticket reste positif.
  const borne = computePosMarkdown(1000, 5000);
  assert.equal(borne.discountDa, 900);
  assert.equal(borne.netTotalDa, 100);
  // Une remise fixe supérieure au panier ne rend pas le total négatif.
  const fixe = computePosMarkdown(500, 0, 10000);
  assert.equal(fixe.netTotalDa, 0);
  assert.equal(fixe.discountDa, 500);
  assert.equal(computePosMarkdown(0, 30).effectivePct, 0);
});

test("4. ticket ESC/POS en ASCII pur, largeur 58 mm et 80 mm respectées", () => {
  const commun = {
    shopName: "Pâtisserie El Yasmine — Oran",
    shopAddress: "Rue Larbi Ben M'hidi, Oran",
    numero: "T-2026-0042",
    dateStr: "05/12/2026",
    timeStr: "18:45",
    lines: [{ label: "Baguette traditionnelle", qty: 2, unit: "pcs", totalDa: 30 }],
    totalDa: 30,
    modePaiement: "Espèces",
  };
  const ticket58 = decode(buildEscPosSaleReceipt({ ...commun, widthMm: 58 }));
  const ticket80 = decode(buildEscPosSaleReceipt({ ...commun, widthMm: 80 }));
  for (const ticket of [ticket58, ticket80]) {
    assert.ok(ticket.includes("TOTAL A PAYER"), "le total doit être imprimé en clair");
    assert.ok(ticket.includes("Reglement"), "le mode de règlement doit figurer sur le ticket");
    // Le texte n'utilise que de l'ASCII imprimable ; les seuls octets de
    // contrôle sont ceux du protocole ESC/POS (init 1B 40, coupe GS V).
    const texte = ticket.replace(/\x1b@/g, "").replace(/\x1dVB\x00/g, "");
    assert.equal(/[^\x20-\x7e\n]/.test(texte), false, "le ticket ne doit contenir aucun accent");
  }
  assert.equal(ticket58.includes("PATISSERIE EL YASMINE"), true, "l'enseigne doit survivre au nettoyage ASCII");
  assert.equal(ticket58.includes("Pâtisserie"), false, "aucun accent ne doit atteindre l'imprimante");
  // Le format 58 mm coupe ses lignes plus tôt : le ticket est plus haut, pas plus large.
  const lignes58 = ticket58.split("\n").length;
  const lignes80 = ticket80.split("\n").length;
  assert.ok(lignes58 >= lignes80, "le 58 mm ne peut pas être plus compact en lignes");
});

test("5. colisage DZ : sac de 25 kg et carton de 5 kg divisés sans perte", () => {
  // 1 sac de 25 kg = 25 kg réels, coût au kilo = prix du sac / 25.
  const sac = convertBulkColisage(1, 25, 2375);
  assert.equal(sac.totalBaseQty, 25);
  assert.equal(sac.unitCostDa, 95);
  // 3 cartons de 5 kg = 15 kg ; un facteur absurde ne rend pas le prix infini.
  assert.equal(convertBulkColisage(3, 5).totalBaseQty, 15);
  const garde = convertBulkColisage(1, 0, 1000);
  assert.equal(garde.totalBaseQty, 0.001, "un facteur nul est ramené au minimum, pas à l'infini");
  assert.equal(convertBulkColisage(-5, 25).totalBaseQty, 0, "une quantité négative ne peut pas exister");
});

test("6. boîte mixte : grammes déduits du stock, surcharge et tare visibles", () => {
  const resume = computeMixedBoxSummary(
    [
      { articleId: "a1", label: "Makrout", unit: "kg", unitPriceDa: 1800, grams: 400 },
      { articleId: "a2", label: "Baklawa", unit: "kg", unitPriceDa: 3200, grams: 600 },
    ],
    "boite_1kg",
  );
  assert.equal(resume.totalGrams, 1000);
  assert.deepEqual(resume.deductions, [
    { articleId: "a1", qty: 0.4 },
    { articleId: "a2", qty: 0.6 },
  ]);
  assert.equal(resume.packagingDa, 140);
  assert.equal(resume.tareGrams, 80);
  assert.equal(resume.componentsTotalDa, 2640);
  assert.equal(resume.finalBoxPriceDa, 2780);
  // Un prix de vente imposé ne fait pas disparaître la surcharge d'emballage.
  assert.equal(computeMixedBoxSummary([{ articleId: "a1", label: "Makrout", unit: "kg", unitPriceDa: 1800, grams: 1000 }], "boite_luxe", 2500).finalBoxPriceDa, 2720);
});

test("7. facture fournisseur lue sans fusionner quantité, unité et prix", () => {
  const catalogue = [{ id: "art-farine", nom: "Farine pâtissière", unite: "kg" }];
  const lues = parseSupplierInvoiceText("Farine 25 kg 95 DA", catalogue);
  assert.equal(lues.length, 1);
  // « 25 » et « 95 » restent deux nombres : quantité 25 kg, prix 95 DA — pas 2595.
  assert.equal(lues[0].qte, 25);
  assert.equal(lues[0].puDa, 95);
  assert.equal(lues[0].matched, true, "la désignation doit être rapprochée du catalogue");
  assert.equal(lues[0].articleId, "art-farine");
  // « 10 x 950 » : 10 unités à 950 DA, jamais 10 950 DA.
  const multiple = parseSupplierInvoiceText("10 x 950", catalogue);
  assert.equal(multiple[0].qte, 10);
  assert.equal(multiple[0].puDa, 950);
  // Une ligne sans prix n'invente pas de montant : quantité 1, prix 0.
  const seule = parseSupplierInvoiceText("Farine", catalogue);
  assert.equal(seule[0].qte, 1);
  assert.equal(seule[0].puDa, 0);
});

test("8. créneau de clôture : valeur inconnue ramenée à la journée, jamais rejetée en base", () => {
  assert.equal(normaliserShiftCloture("matin"), "matin");
  assert.equal(normaliserShiftCloture("soir"), "soir");
  assert.equal(normaliserShiftCloture("ramadan_nuit"), "ramadan_nuit");
  assert.equal(normaliserShiftCloture("journee"), "journee");
  assert.equal(normaliserShiftCloture("nuit"), "journee");
  assert.equal(normaliserShiftCloture(null), "journee");
  assert.equal(normaliserShiftCloture("RAMADAN"), "journee");
});
