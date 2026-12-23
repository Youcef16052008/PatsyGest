import type { createClient } from "@/lib/supabase/server";
import { computeQualityAlerts, type AlerteQualite } from "@/lib/quality-alerts";
import { jourLocal, plusJours, type WorkspaceSite } from "@/lib/workspace-data";
import { computePriceAlerts } from "@/lib/price-alerts";
import { computeCashReconciliation, computeReconciliation, type CashDrawerDeclaration, type ClosingRecord, type SaleRecord } from "@/lib/reconciliation";
import { lireVentesPeriode } from "@/lib/workspace-read";
import { parseSyntheseJourCaisse, type DailyCashSynthese } from "@/lib/daily-cash-truth";
import { computeConnectedRecipeUnitCosts, type ConnectedCostVersion } from "@/lib/connected-recipe-costs";
import { computeCanonicalUnitCostMap, computeEffectiveOverheadPctFromDb } from "@/lib/recipe-cost-engine";
import { lireLotsPourArticles, type ClientLots } from "@/lib/lots-batch";
import { loadFreeRecipesCloud } from "@/lib/actions-free-recipes";
import type { QuickPriceAlert } from "@/components/ingredient-impact-panel";
import type { PriceHikeItem, PricingMaterialItem, PricingProductItem } from "@/components/pricing/pricing-helpers";
import type { ChargeFactureRow } from "@/components/charges-factures-list";

export const moduleDescriptions: Partial<Record<string, string>> = {
  achats: "Préparez les commandes et retrouvez vos fournisseurs.",
  recettes: "Écrivez vos recettes, grammages et étapes de fabrication.",
  simulation: "Charges (1 mois / 3 mois / 1 an), salaires flexibles, matières et fixation des prix de vente.",
  transferts: "Retrouvez les mouvements de stock entre vos sites.",
  planning: "Préparez la journée et suivez les tâches du laboratoire.",
  tracabilite: "Retrouvez l’origine et les mouvements de chaque lot.",
  'cake-design': "Mariages, anniversaires, acomptes payés, reste à encaisser et suivi client.",
  qualite: "Contrôlez vos températures, nettoyages et alertes.",
  cloture: "Faites le bilan des ventes et des pertes par site.",
};
export const columnLabels: Record<string, string> = {
  numero: "Référence", nom: "Nom", statut: "État", code: "Code", qte: "Quantité", qte_rest: "Reste en stock", qte_init: "Quantité reçue",
  dlc: "DLC", date_reception: "Réception", pv_ht: "Prix de vente", prix_ht: "Montant", pu: "Prix unitaire", fait: "Terminé", bloque: "Bloqué",
  date_event: "Date de l’événement", client_nom: "Client", nb_parts: "Parts", rendement_qte: "Rendement", rendement_unite: "Unité",
  responsable: "Responsable", motif: "Motif", mode_paiement: "Règlement",
};
export const readableValue = (value: unknown) => value == null ? '—' : typeof value === 'boolean' ? value ? 'Oui' : 'Non'
  : Array.isArray(value) ? value.every(v => typeof v === 'string') ? value.join(', ') || '—' : '—' : typeof value === 'object' ? '—' : String(value);

export async function buildQualiteAlerts(supabase: Awaited<ReturnType<typeof createClient>>, clientId: string, role: 'proprietaire' | 'labo' | 'vendeur'): Promise<AlerteQualite[] | null> {
  const [tRes,nRes,ncRes,lotRes,articleRes,tkRes]=await Promise.all([
    supabase.from('releve_temperatures').select('frigo_nom,date_releve,temperature,seuil_max').eq('client_id',clientId).order('date_releve',{ascending:false}).limit(300),
    supabase.from('nettoyages').select('zone,date_nettoyage,fait').eq('client_id',clientId).order('date_nettoyage',{ascending:false}).limit(200),
    supabase.from('non_conformites').select('type,lot_numero,statut,date_nc').eq('client_id',clientId).order('date_nc',{ascending:false}).limit(200),
    supabase.from(role==='labo'?'labo_lots':role==='vendeur'?'vendeur_lots':'lots').select('numero,dlc,qte_rest,bloque,article_id').eq('client_id',clientId).gt('qte_rest',0).order('dlc').limit(500),
    supabase.from(role==='labo'?'labo_articles':'articles').select('id,code,nom').eq('client_id',clientId).limit(1000),
    supabase.from('taches_planning').select('tache,date_tache,fait').eq('client_id',clientId).order('date_tache',{ascending:false}).limit(200),
  ]);
  if(tRes.error||nRes.error||ncRes.error||lotRes.error||articleRes.error||tkRes.error) return null;
  const articles=new Map((articleRes.data??[]).map(a=>[a.id,a]));
  const lots=(lotRes.data??[]).flatMap(l=>{const a=articles.get(l.article_id);return a?[{numero:l.numero,code:a.code,nom:a.nom,dlc:l.dlc,qteRest:l.qte_rest,bloque:l.bloque}]:[];});
  return computeQualityAlerts({
    today: jourLocal(),
    temperatures: (tRes.data??[]).map(t=>({frigoNom:t.frigo_nom,dateReleve:t.date_releve,temperature:t.temperature,seuilMax:t.seuil_max})),
    nettoyages: (nRes.data??[]).map(n=>({zone:n.zone,dateNettoyage:n.date_nettoyage,fait:n.fait})),
    nonConformites: (ncRes.data??[]).map(n=>({type:n.type,lotNumero:n.lot_numero,statut:n.statut,dateNc:n.date_nc})),
    lots,
    taches: (tkRes.data??[]).map(t=>({tache:t.tache,dateTache:t.date_tache,fait:t.fait})),
  });
}

export function firstParam(v?: string | string[]): string | undefined {
  return typeof v === 'string' ? v : Array.isArray(v) ? v[0] : undefined;
}

export async function loadSimulationModuleData(supabase: Awaited<ReturnType<typeof createClient>>, clientId: string) {
  const today = jourLocal();
  const start30d = plusJours(today, -29);
  const [famRes, sArtRes, lotsRes, histRes, fourRes, sitesRes, chargesRes, ventes30Res] = await Promise.all([
    supabase.from("recette_familles").select("id, produit_id").eq("client_id", clientId),
    supabase.from("articles").select("id, code, nom, niveau, unite, pv_ht, tva, seuil").eq("client_id", clientId).order("nom").limit(400),
    supabase.from("lots").select("article_id, qte_rest, pu, date_reception, bloque, dlc").eq("client_id", clientId).order("date_reception", { ascending: false }).limit(1500),
    supabase.from("historique_prix").select("article_id, fournisseur_id, date_prix, pu").eq("client_id", clientId).order("date_prix", { ascending: false }).limit(300),
    supabase.from("fournisseurs").select("id, nom").eq("client_id", clientId),
    supabase.from("sites").select("id, nom, type").eq("client_id", clientId).order("nom"),
    supabase.from("charges_factures").select("id, date_facture, categorie, organisme, reference, periode, montant_da, site_id, note, source").eq("client_id", clientId).order("date_facture", { ascending: false }).limit(100),
    lireVentesPeriode(supabase, clientId, start30d, today),
  ]);

  const allArts = (sArtRes.data ?? []) as { id: string; code: string; nom: string; niveau: string; unite: string; pv_ht?: number | null; tva?: number | null; seuil?: number | null }[];
  const artById = new Map(allArts.map((a) => [a.id, a]));
  const fourById = new Map(((fourRes.data ?? []) as { id: string; nom: string }[]).map((f) => [f.id, f.nom]));
  const families = (famRes.data ?? []) as { id: string; produit_id: string | null }[];
  const famProds = new Set(families.map((f) => f.produit_id));
  const sProduits = allArts.filter((a) => famProds.has(a.id)).map((a) => ({ id: a.id, label: `${a.code} · ${a.nom}` }));

  const histRows = (histRes.data ?? []) as { article_id: string; fournisseur_id: string; date_prix: string; pu: number }[];
  const rawAlerts = computePriceAlerts(
    histRows.map((h) => ({ articleId: h.article_id, fournisseurId: h.fournisseur_id, datePrix: h.date_prix, pu: Number(h.pu) })),
  );
  const quickAlerts: QuickPriceAlert[] = rawAlerts.flatMap((al) => {
    const art = artById.get(al.articleId);
    if (!art || art.niveau === "produit") return [];
    const fNom = fourById.get(al.fournisseurId) ?? "Fournisseur";
    return [{
      articleId: al.articleId,
      label: `${art.code} · ${art.nom} (${fNom})`,
      ancienPu: al.previous,
      nouveauPu: al.latest,
      variationPct: al.deltaPct,
      sourceAncien: `Dernier prix ${fNom}`,
      sourceNouveau: `Réception du ${al.dateLatest} (${fNom})`,
    }];
  });

  const alertByArt = new Map(quickAlerts.map((a) => [a.articleId, a]));
  const latestByArt = new Map<string, { pu: number; date: string; fNom: string }>();
  const prevByArt = new Map<string, number>();
  for (const h of histRows) {
    if (!latestByArt.has(h.article_id)) {
      latestByArt.set(h.article_id, { pu: Number(h.pu), date: h.date_prix, fNom: fourById.get(h.fournisseur_id) ?? "Fournisseur" });
    } else if (!prevByArt.has(h.article_id)) {
      prevByArt.set(h.article_id, Number(h.pu));
    }
  }

  const lotRows = (lotsRes.data ?? []) as { article_id: string; qte_rest: number; pu: number; date_reception: string; bloque: boolean; dlc?: string | null }[];
  const stockQtyByArt = new Map<string, number>();
  for (const l of lotRows) {
    if (!l.bloque && Number(l.qte_rest) > 0) {
      stockQtyByArt.set(l.article_id, (stockQtyByArt.get(l.article_id) ?? 0) + Number(l.qte_rest));
    }
  }
  const latestPuFallback = new Map<string, number>();
  for (const [artId, entry] of latestByArt.entries()) {
    if (entry.pu > 0) latestPuFallback.set(artId, entry.pu);
  }
  // ML-06 : CUMP canonique depuis les lots actifs non bloqués non expirés,
  // repli dernier prix d'achat (jamais pv_ht), plus overhead serveur (charges/revenu).
  const activeLotRows = lotRows.filter(
    (l) => !l.bloque && Number(l.qte_rest ?? 0) > 0 && (!l.dlc || l.dlc >= today),
  );
  const lotCostByArt = computeCanonicalUnitCostMap({
    lots: activeLotRows,
    fallbackPuByArticle: latestPuFallback,
    asOf: today,
  });
  const lotPuByArt = new Map([...lotCostByArt.entries()].map(([id, entry]) => [id, entry.unitCostDa]));

  const [versionsRes, conversionsRes, costingLots] = await Promise.all([
    supabase.from("recette_versions").select("id,famille_id,version,active,rendement_qte,cuisson_perte_pct,ingredients").eq("client_id",clientId).limit(1000),
    supabase.from("conversions").select("unite_from,unite_to,facteur").eq("client_id",clientId).limit(1000),
    lireLotsPourArticles(supabase as unknown as ClientLots,clientId,allArts.map(a=>a.id)),
  ]);
  const liveMonthlyRevenueDa = Math.round((ventes30Res?.rows ?? []).reduce((s, v) => s + Number(v.totalTTC ?? 0), 0));
  const chargesMigrationMissing = Boolean(chargesRes.error && (chargesRes.error.code === "42P01" || /charges_factures/i.test(chargesRes.error.message ?? "")));
  const chargeBills = chargesMigrationMissing ? [] : ((chargesRes.data ?? []) as ChargeFactureRow[]);
  const effectiveOverheadPct = computeEffectiveOverheadPctFromDb({
    chargeBills30dDa: chargeBills.reduce((s, c) => s + Number(c.montant_da ?? 0), 0),
    monthlyRevenueDa: liveMonthlyRevenueDa,
    sigOverheadPct: 0,
  }).effectiveOverheadPct;
  const materialCosts = !versionsRes.error && !costingLots.erreur ? computeConnectedRecipeUnitCosts({ today, articles: allArts, families, versions: (versionsRes.data ?? []).map(v=>({...v,mo_min:0,energie:0,emballage:0,frais_generaux:0})) as ConnectedCostVersion[], lotsByArticle: costingLots.lots, hourlyRate: null, chargesPct: effectiveOverheadPct, costScope: "materials", conversions: (conversionsRes.data ?? []).map(c=>({from:c.unite_from,to:c.unite_to,factor:Number(c.facteur)})), fallbackUnitCostByArticle: lotPuByArt }) : {};
  const hubSites: WorkspaceSite[] = ((sitesRes.data ?? []) as { id: string; nom: string; type?: string | null }[]).map((s) => ({
    id: s.id,
    label: s.nom,
    type: s.type === "laboratoire" ? "laboratoire" : "boutique",
  }));
  const hubProducts: PricingProductItem[] = allArts
    .filter((a) => a.niveau === "produit")
    .map((a) => {
      const directCost = famProds.has(a.id) ? materialCosts[a.id] ?? 0 : lotPuByArt.get(a.id) ?? 0;
      return {
        id: a.id,
        code: a.code,
        nom: a.nom,
        unite: a.unite || "pcs",
        pvHt: Number(a.pv_ht ?? 0),
        tva: Number(a.tva ?? 0),
        directCostDa: directCost,
        costSource: directCost > 0 ? famProds.has(a.id) ? "Recette FEFO" : "Lot actif" : undefined,
      };
    });
  const hubMaterials: PricingMaterialItem[] = allArts
    .filter((a) => a.niveau !== "produit")
    .map((a) => ({
      id: a.id,
      code: a.code,
      nom: a.nom,
      niveau: a.niveau === "sous_recette" ? "sous_recette" : "matiere",
      unite: a.unite || "kg",
      unitCostDa: lotPuByArt.get(a.id) ?? latestByArt.get(a.id)?.pu ?? 0,
      stockQty: Math.round((stockQtyByArt.get(a.id) ?? 0) * 1000) / 1000,
      lastDate: latestByArt.get(a.id)?.date,
      previousCostDa: prevByArt.get(a.id) ?? null,
    }));
  const hubPriceHikes: PriceHikeItem[] = rawAlerts.flatMap((al) => {
    const art = artById.get(al.articleId);
    if (!art || art.niveau === "produit") return [];
    return [{ articleId: al.articleId, articleNom: art.nom, unite: art.unite || "u", oldPu: al.previous, newPu: al.latest, pct: al.deltaPct }];
  });
  const stockSuggestions = hubMaterials.map((m) => ({
    id: m.id,
    nom: m.nom,
    unite: m.unite,
    prixUnitaireDa: m.unitCostDa > 0 ? m.unitCostDa : null,
    availableQty: m.stockQty,
    seuil: Number(artById.get(m.id)?.seuil ?? 0),
  }));
  const siteOptions = hubSites.map((s) => ({ id: s.id, label: s.label }));
  const ingredients = allArts
    .filter((a) => a.niveau !== "produit")
    .map((a) => {
      const al = alertByArt.get(a.id);
      const lt = latestByArt.get(a.id);
      return {
        id: a.id,
        label: `${a.code} · ${a.nom}`,
        unite: a.unite || "u",
        defaultAncien: al?.ancienPu ?? lt?.pu ?? null,
        sourceAncien: al?.sourceAncien ?? (lt ? `Réception ${lt.date} (${lt.fNom})` : undefined),
        defaultNouveau: al?.nouveauPu ?? null,
        sourceNouveau: al?.sourceNouveau,
      };
    });

  return {
    catalogUnavailable: Boolean(sArtRes.error || lotsRes.error || sitesRes.error),
    allArts,
    sProduits,
    quickAlerts,
    hubSites,
    hubProducts,
    hubMaterials,
    hubPriceHikes,
    stockSuggestions,
    liveMonthlyRevenueDa,
    chargesMigrationMissing,
    chargeBills,
    siteOptions,
    ingredients,
  };
}

export async function loadRecettesModuleData(supabase: Awaited<ReturnType<typeof createClient>>, clientId: string) {
  const [artRes, lotRes, histRes, sigRes, cloudRes] = await Promise.all([
    supabase.from("articles").select("id, code, nom, niveau, unite, seuil").eq("client_id", clientId).order("nom").limit(200),
    supabase.from("lots").select("article_id, qte_rest, pu, bloque, dlc").eq("client_id", clientId).gt("pu", 0).order("date_reception", { ascending: false }).limit(1500),
    supabase.from("historique_prix").select("article_id, pu, date_prix").eq("client_id", clientId).order("date_prix", { ascending: false }).limit(500),
    supabase.from("sig_configurations").select("config_json").eq("client_id", clientId).maybeSingle(),
    loadFreeRecipesCloud(),
  ]);
  const today = jourLocal();
  const artRows = (artRes.data ?? []) as { id: string; code: string; nom: string; niveau: string; unite: string; seuil?: number }[];
  const lotRows = (lotRes.data ?? []) as { article_id: string; qte_rest: number; pu: number; bloque: boolean; dlc?: string | null }[];
  const histRows = (histRes.data ?? []) as { article_id: string; pu: number; date_prix: string }[];
  const qtyByArt = new Map<string, number>();
  for (const l of lotRows) {
    if (l.bloque || Number(l.qte_rest ?? 0) <= 0) continue;
    qtyByArt.set(l.article_id, (qtyByArt.get(l.article_id) ?? 0) + Number(l.qte_rest ?? 0));
  }
  const histPuFallback = new Map<string, number>();
  for (const h of histRows) {
    if (!histPuFallback.has(h.article_id) && Number(h.pu) > 0) {
      histPuFallback.set(h.article_id, Number(h.pu));
    }
  }
  const activeLotRows = lotRows.filter(
    (l) => !l.bloque && Number(l.qte_rest ?? 0) > 0 && (!l.dlc || l.dlc >= today),
  );
  const puByArtMap = computeCanonicalUnitCostMap({
    lots: activeLotRows,
    fallbackPuByArticle: histPuFallback,
    asOf: today,
  });
  const puByArt = new Map([...puByArtMap.entries()].map(([id, entry]) => [id, entry.unitCostDa]));
  const rawSig = (sigRes?.data as { config_json?: Record<string, unknown> | null } | null)?.config_json ?? null;
  const rawOverhead = Number(rawSig?.overheadRatePct ?? rawSig?.overhead_rate_pct ?? 0);
  const initialSigOverheadPct = Number.isFinite(rawOverhead) && rawOverhead > 0 ? Math.round(rawOverhead * 100) / 100 : null;
  const stockSuggestions = artRows
    .filter((a) => a.niveau === "matiere" || a.niveau === "sous_recette")
    .map((a) => ({
      id: a.id,
      nom: a.nom,
      unite: a.unite,
      prixUnitaireDa: puByArt.get(a.id) ?? null,
      availableQty: Math.round((qtyByArt.get(a.id) ?? 0) * 1000) / 1000,
      seuil: Number(a.seuil ?? 0),
    }));
  return { stockSuggestions, cloudRes, initialSigOverheadPct };
}

export async function loadClotureModuleData(supabase: Awaited<ReturnType<typeof createClient>>, clientId: string) {
  const loadClotures = async () => {
    const full = await supabase
      .from("clotures")
      .select("id, date_cloture, site_id, revision, lignes, caisse_bilan")
      .eq("client_id", clientId)
      .order("date_cloture", { ascending: false })
      .limit(60);
    if (full.error && /caisse_bilan|column|42703/i.test(`${full.error.code ?? ""} ${full.error.message ?? ""}`)) {
      return supabase
        .from("clotures")
        .select("id, date_cloture, site_id, revision, lignes")
        .eq("client_id", clientId)
        .order("date_cloture", { ascending: false })
        .limit(60);
    }
    return full;
  };
  const [sitesRes, artRes, clotRes] = await Promise.all([
    supabase.from("sites").select("id, nom").eq("client_id", clientId).order("nom"),
    supabase.from("articles").select("id, code, nom, pv_ht").eq("client_id", clientId).eq("niveau", "produit").order("nom"),
    loadClotures(),
  ]);
  const sites = ((sitesRes.data ?? []) as { id: string; nom: string }[]).map((s) => ({ id: s.id, label: s.nom }));
  const siteLabels = Object.fromEntries(((sitesRes.data ?? []) as { id: string; nom: string }[]).map((s) => [s.id, s.nom]));
  const clotures = ((clotRes.data ?? []) as { id: string; date_cloture: string; site_id: string; revision: number; lignes: { articleId: string; code?: string; name?: string; vendu: number }[]; caisse_bilan?: CashDrawerDeclaration | null }[])
    .map((c) => ({ id: c.id, date: c.date_cloture, siteId: c.site_id, revision: c.revision, lignes: c.lignes ?? [], caisseBilan: c.caisse_bilan ?? null }) as ClosingRecord);
  const dates = clotures.map((c) => c.date).filter(Boolean).sort();
  const today = jourLocal();
  const minDate = dates.length > 0 && dates[0] < today ? dates[0] : today;
  const maxDate = dates.length > 0 && dates[dates.length - 1] > today ? dates[dates.length - 1] : today;
  const [ventesPeriode, syntheseEntries] = await Promise.all([
    lireVentesPeriode(supabase, clientId, minDate, maxDate),
    Promise.all(
      sites.map(async (site) => {
        try {
          const { data, error } = await supabase.rpc("synthese_jour_caisse", {
            p_site_id: site.id,
            p_date: today,
            p_fond_initial: 0,
          });
          if (error || !data) return null;
          const parsed = parseSyntheseJourCaisse(data);
          return parsed ? ([site.id, parsed] as const) : null;
        } catch {
          return null;
        }
      }),
    ),
  ]);
  const dailySyntheseBySite: Record<string, DailyCashSynthese> = {};
  for (const item of syntheseEntries) {
    if (item) dailySyntheseBySite[item[0]] = item[1];
  }
  const venteRows = ventesPeriode?.rows ?? [];
  const sales: SaleRecord[] = venteRows.map((v) => ({
    siteId: v.siteId,
    date: v.date,
    lignes: v.lignes,
    totalTTC: v.totalTTC,
    modePaiement: v.modePaiement,
    paiementsDetail: v.paiementsDetail,
    venteACredit: v.venteACredit,
    timbreFiscalDa: v.timbreFiscalDa,
    source: v.source,
  }));
  const recon = computeReconciliation(clotures, sales);
  const cashRecon = computeCashReconciliation(clotures, sales);
  const articles = ((artRes.data ?? []) as { id: string; code: string; nom: string; pv_ht: number | null }[])
    .map((a) => ({ id: a.id, label: `${a.code} — ${a.nom} (${Number(a.pv_ht ?? 0).toLocaleString("fr-FR")} DA)` }));

  return {
    sites,
    siteLabels,
    articles,
    sales,
    recon,
    cashRecon,
    dailySyntheseBySite,
    syntheseDate: today,
    ventesTronquees: Boolean(ventesPeriode?.truncated),
    ventesChargees: venteRows.length,
  };
}
