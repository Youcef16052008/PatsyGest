import test from "node:test";
import assert from "node:assert/strict";
import { applyLoyaltyPurchase, buildEscPosKitchenTicket, buildEscPosSaleReceipt, buildOwnerEveningDigest, buildProductionForecast, computeAdvancesDeductionForSiteDay, computeEan13CheckDigit, computeNetTreasuryPosition, computePurchasesVsTheoreticalVariance, computeShiftPerformance, computeStaffAttendanceSummary, computeTransferDiscrepancies, detectShiftFromIso, findUpcomingAnniversaryReminders, normalizeDzPhone, parseScaleBarcode, rollingSigHistory, starterDemoAttendanceEntries, starterDemoCrmClients, starterDemoSigHistory } from "./suite-pro-dz.ts";
import { computeFreeRecipeSummary, countSubRecipeUsages, starterFreeRecipes, subRecipeQuantity, wouldCreateSubRecipeCycle, type FreeRecipe } from "./free-recipes.ts";
import { enqueueOfflineOp, parseOfflineOps, scopedOfflineOps, syncOfflineOps } from "./offline-ops-queue.ts";
import { buildMultiBoutiqueAnalytics, type MultiShopSale } from "./multi-boutique-analytics.ts";
const today = "2026-12-01";
const ean = (first12: string) => first12 + computeEan13CheckDigit(first12);
const store = () => { const data = new Map<string, string>(); return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); } }; };
const id = { clientId: "tenant-a", authUserId: "user-a" };
const op = (payload = { siteId: "b" }) => ({ kind: "cloture" as const, label: "Comptage", payload, scopeKey: id.clientId, authUserId: id.authUserId });

test("EAN-13 : checksum, grammes exacts, prix DA et codes standard", () => {
  const weight = parseScaleBarcode(ean("200123400375"));
  assert.equal(weight.valid && weight.kind, "weight"); assert.equal(weight.valid && weight.weightKg, .375); assert.equal(weight.valid && weight.productCode, "01234");
  const price = parseScaleBarcode(ean("250123401250")); assert.equal(price.valid && price.priceDa, 1250);
  assert.equal(parseScaleBarcode("2001234003750").valid, false); assert.equal(parseScaleBarcode("123").valid, false);
  const standard = parseScaleBarcode(ean("613123456789")); assert.equal(standard.valid && standard.kind, "standard");
  assert.equal(parseScaleBarcode(ean("200123400000")).valid, false); assert.throws(() => computeEan13CheckDigit("abc"));
});
test("sous-recettes : propagation du beurre, pas de coût copié", () => {
  const recipes = starterFreeRecipes(), parent = recipes.find(r => r.id === "free-millefeuille")!, base = recipes[0];
  const before = computeFreeRecipeSummary(parent, recipes);
  const updated = recipes.map(r => r.id === base.id ? { ...r, ingredients: r.ingredients.map(l => l.id === "cp5" ? { ...l, prix: l.prix * 2 } : l) } : r);
  assert.ok(computeFreeRecipeSummary(parent, updated).coutTotal > before.coutTotal);
  assert.equal(before.subRecipeCount, 1); assert.equal(countSubRecipeUsages(base.id, recipes), 1);
});
test("sous-recettes : cycles directs/indirects, unités et rendement fractionnaire", () => {
  const r = starterFreeRecipes()[0];
  const a: FreeRecipe = { ...r, id: "a", portions: .5, emballageDa: 0, cuissonMoDa: 0, ingredients: [{ id: "i", nom: "Base", qty: .5, unite: "kg", prix: 0, basePrix: "total", subRecipeId: "b" }] };
  const b: FreeRecipe = { ...a, id: "b", ingredients: [{ ...a.ingredients[0], subRecipeId: "a" }] };
  assert.equal(wouldCreateSubRecipeCycle("a", "b", [a, b]), true); assert.equal(computeFreeRecipeSummary(a, [a, b]).hasCycle, true);
  assert.equal(subRecipeQuantity(500, "g", "kg"), .5); assert.equal(subRecipeQuantity(50, "cl", "L"), .5); assert.equal(subRecipeQuantity(1, "L", "kg"), null);
  assert.equal(computeFreeRecipeSummary({ ...a, ingredients: [{ id: "i", nom: "Beurre", qty: .5, unite: "kg", prix: 1000, basePrix: "par_kg" }] }).coutParPart, 1000);
});
test("ESC/POS : init/coupe, colonnes 58/80 mm, données utilisateur sans contrôles", () => {
  for (const widthMm of [58, 80] as const) {
    const bytes = buildEscPosSaleReceipt({ widthMm, shopName: "Pâtisserie\x1b@Oran", dateStr: today, timeStr: "21:00", lines: [{ label: "Éclair chocolat très long ".repeat(3), qty: 2, totalDa: 600 }], totalDa: 600 });
    assert.deepEqual([...bytes.slice(0, 2)], [27, 64]); assert.deepEqual([...bytes.slice(-4)], [29, 86, 66, 0]);
    const body = new TextDecoder().decode(bytes.slice(2, -4)); assert.ok(body.includes("TOTAL A PAYER")); assert.equal(body.includes("\x1b"), false);
    for (const line of body.split("\n")) assert.ok(line.length <= (widthMm === 58 ? 32 : 48), line);
  }
  const kitchen = new TextDecoder().decode(buildEscPosKitchenTicket({ widthMm: 58, shopName: "Oran", numero: "C-1", clientNom: "Client", eventDate: today, nbParts: 12, statut: "confirme" }));
  assert.match(kitchen, /BON CUISINE/); assert.match(kitchen, /PARTS: 12/);
});
test("achats réels : seuils 4 %, 10 %, −10 % et théorique manquant", () => {
  assert.equal(computePurchasesVsTheoreticalVariance({ realPurchasesDa: 1039, theoreticalMaterialsDa: 1000 }).severity, "ok");
  assert.equal(computePurchasesVsTheoreticalVariance({ realPurchasesDa: 1040, theoreticalMaterialsDa: 1000 }).severity, "warning");
  assert.equal(computePurchasesVsTheoreticalVariance({ realPurchasesDa: 1100, theoreticalMaterialsDa: 1000 }).severity, "danger");
  assert.equal(computePurchasesVsTheoreticalVariance({ realPurchasesDa: 900, theoreticalMaterialsDa: 1000 }).severity, "warning");
  assert.equal(computePurchasesVsTheoreticalVariance({ realPurchasesDa: 100, theoreticalMaterialsDa: 0 }).variancePct, null);
});
test("paie : demi-journée, absence, avance en tiroir une seule fois, net négatif conservé", () => {
  const entries = starterDemoAttendanceEntries(today);
  entries.push({ ...entries[0], id: "half", employeNom: "Autre", statut: "demi_journee", avanceDa: 2000 });
  entries.push({ ...entries[0], id: "old", date: "2026-11-30", avanceDa: 9999 });
  const s = computeStaffAttendanceSummary(entries, today, "Labo");
  assert.equal(s.totalBrutDa, 3300); assert.equal(s.totalAvancesDa, 3000); assert.equal(s.totalNetAPayerDa, 300);
  assert.equal(s.byEmployee.find(e => e.employeNom === "Autre")!.netAPayerDa, -900);
  assert.equal(computeAdvancesDeductionForSiteDay(entries, "Labo", today), 3000);
});
test("trésorerie : cash + banque + créances − dettes ouvertes, pas le CA", () => {
  const s = computeNetTreasuryPosition({ today, cashOnHandDa: 10000, bankBalanceDa: 25000, clientCreditsDa: 5000, supplierDebts: [{ id: "d", fournisseurNom: "Minoterie", categorie: "Farine", montantTotalDa: 50000, montantRegleDa: 10000, statut: "ouvert", dateEcheance: "2026-11-30" }] });
  assert.equal(s.netTreasuryDa, 0); assert.equal(s.overdueSupplierDebtsDa, 40000); assert.equal(s.status, "tension");
});
test("prévision : même jour, pluie/Ramadan, pertes et absence de données", () => {
  const article = { id: "a", nom: "Éclair", code: "E", unite: "pcs", niveau: "produit", seuil: 5 };
  const sales: MultiShopSale[] = [{ siteId: "b", date: "2026-11-25", totalTTC: 2000, lignes: [{ articleId: "a", qty: 20 }] }];
  const base = { today, articles: [article], sales, closings: [], weather: "normal" as const, eventDz: "aucun" as const };
  const forecast = buildProductionForecast({ ...base, weather: "frais_pluie", eventDz: "ramadan" });
  assert.equal(forecast[0].recommendedQty, 31); assert.deepEqual(buildProductionForecast({ ...base, sales: [] }), []);
});
test("digest : montants exacts du jour et couverture du point mort", () => {
  const d = buildOwnerEveningDigest({ today, shopName: "Oran", boutiques: [{ label: "Centre", revenueTodayDa: 12000, closedToday: true }], totalTodayDa: 12000, cashDa: 8000, cardDa: 1000, transferDa: 3000, cashVarianceDa: -100, wasteValueDa: 200, breakEvenDailyDa: 10000, phone: "0550124578" });
  assert.match(d.text, /120 %/); assert.match(d.text, /CIB/); assert.ok(d.whatsappUrl.startsWith("https://wa.me/213550124578?text=")); assert.ok(d.text.includes(today));
});
test("shifts : heure Alger, date seule inconnue et aucune fiabilité inventée", () => {
  assert.equal(detectShiftFromIso(today), null); assert.equal(detectShiftFromIso(`${today}T12:59:00Z`), "matin"); assert.equal(detectShiftFromIso(`${today}T13:00:00Z`), "soir");
  const shifts = computeShiftPerformance({ sales: [{ siteId: "b", date: `${today}T10:00:00Z`, totalTTC: 2000, lignes: [], ticketCount: 20 }, { siteId: "b", date: today, totalTTC: 10000, lignes: [] }], closings: [] });
  assert.equal(shifts[0].tickets, 20); assert.equal(shifts[0].reliabilityScore, null); assert.equal(shifts[1].revenueDa, 0);
});
test("bons : écarts de réception physiques et non-réception distincts", () => {
  const result = computeTransferDiscrepancies([{ id: "slip", date: today, fromSiteId: "l", fromSiteLabel: "Labo", toSiteId: "b", toSiteLabel: "Boutique", statut: "ecart_signale", signedByLabo: "Chef", signedByBoutique: "Vente", createdAt: today, receivedAt: today, lines: [{ articleId: "a", articleNom: "Gâteau", unite: "pcs", qtySent: 20, qtyReceived: 18 }, { articleId: "b", articleNom: "Autre", unite: "kg", qtySent: 2, qtyReceived: null }] }]);
  assert.equal(result.length, 1); assert.equal(result[0].delta, -2);
});
test("CRM : téléphone exact, points cumulatifs, anniversaires J−10 et changement d’année", () => {
  assert.equal(normalizeDzPhone("+213 550 12 45 78"), "213550124578"); assert.equal(normalizeDzPhone("124578"), null);
  const client = { ...starterDemoCrmClients(today)[0], visites: 0, totalDepenseDa: 0, points: 0, evenementDate: "2001-01-04" };
  const first = applyLoyaltyPurchase(client, 90, today); assert.equal(first.points, 0); assert.equal(applyLoyaltyPurchase(first, 110, today).points, 1);
  assert.equal(findUpcomingAnniversaryReminders([client], "2026-12-28", "Oran")[0].daysUntil, 7);
});
test("historique SIG : les douze derniers mois calendaires, triés", () => {
  const hist = starterDemoSigHistory(today), extra = { ...hist[0], id: "old", moisIso: "2020-01" };
  const result = rollingSigHistory([extra, ...hist.reverse()], today);
  assert.equal(result.length, 5); assert.equal(result[0].moisIso, "2026-07");
});
test("file unifiée : corruption/quota ne suppriment aucune opération", async () => {
  assert.ok(parseOfflineOps("{").error); assert.ok(parseOfflineOps('[{"kind":"cloture"}]').error);
  const s = store(); s.setItem("patisgest.offline_ops.v1", "invalid");
  await assert.rejects(() => enqueueOfflineOp(op(), s), /illisible/); assert.equal(s.getItem("patisgest.offline_ops.v1"), "invalid");
  await assert.rejects(() => enqueueOfflineOp(op(), { getItem: () => null, setItem: () => { throw new Error("quota"); } }), /quota/);
});
test("file unifiée : accusé exact obligatoire, identité cloisonnée, erreur conservée", async () => {
  const s = store(), entry = await enqueueOfflineOp(op(), s);
  await enqueueOfflineOp({ ...op(), scopeKey: "other" }, s);
  const failed = await syncOfflineOps(id, async () => ({ ok: true, operationId: "wrong" }), s); assert.equal(failed.synced, 0);
  let snapshot = parseOfflineOps(s.getItem("patisgest.offline_ops.v1")); assert.equal(scopedOfflineOps(snapshot, id)[0].attempts, 1);
  const done = await syncOfflineOps(id, async r => ({ ok: true, operationId: r.id }), s); assert.equal(done.synced, 1);
  snapshot = parseOfflineOps(s.getItem("patisgest.offline_ops.v1")); assert.equal(snapshot.total, 1); assert.equal(snapshot.items[0].scopeKey, "other");
  assert.ok(entry.id); const again = await enqueueOfflineOp({ ...op(), id: entry.id }, s); assert.equal(again.id, entry.id);
  await assert.rejects(() => enqueueOfflineOp({ ...op({ siteId: "changed" }), id: entry.id }, s), /déjà utilisée/);
});
test("agrégats >20 000 tickets : vrais comptes, CA et quantités sans doublon", () => {
  const result = buildMultiBoutiqueAnalytics({ sites: [{ id: "b", label: "Centre", type: "boutique" }], today, periodDays: 7, mode: "all", selectedSiteIds: ["b"], articles: [{ id: "a", code: "A", nom: "Éclair", unite: "pcs", niveau: "produit", seuil: 0 }], lots: [], closings: [], transfers: [], cakes: [], sales: [{ siteId: "b", date: today, totalTTC: 240001, lignes: [], ticketCount: 24001 }, { siteId: "b", date: today, totalTTC: 0, ticketCount: 0, lignes: [{ articleId: "a", qty: 30000, totalTTC: 240001 }] }] });
  assert.equal(result.allSnapshots[0].ticketsToday, 24001); assert.equal(result.allSnapshots[0].revenueTodayDa, 240001); assert.equal(result.allSnapshots[0].dailySeries.at(-1)!.tickets, 24001);
});
