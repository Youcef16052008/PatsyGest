"use server";

import { revalidatePath } from "next/cache";
import * as legacy from "./legacy-actions";
import { logIgnoredError } from "../safe-error";
import { getSessionContext } from "../auth";
import { loadCreditsCloud } from "../actions-credits";
import { recordDailyProductionAction } from "../actions-stock";
import { loadFreeRecipesCloud } from "../actions-free-recipes";
import { loadOwnerPriceAlertsCloud } from "../actions-price-alerts";
import { cakeConnectedTotals } from "../cake-money";
import {
  computeConnectedRecipeUnitCosts,
  type ConnectedCostVersion,
} from "../connected-recipe-costs";
import { computeDailyProductionAnalytics, type DailyProductionEntry } from "../daily-production";
import { messageUtilisateur } from "../erreurs-db";
import { computeFreeRecipeSummary } from "../free-recipes";
import type { ImpactRecipeLine, ImpactRecipeVersion } from "../ingredient-impact";
import { lireLotsPourArticles, type ClientLots } from "../lots-batch";
import type { CashDrawerDeclaration, ClosingLine, ClosingRecord } from "../reconciliation";
import { createClient } from "../supabase/server";
import { normalizeAlgerianPhone, whatsappUrl } from "../whatsapp";
import { dinars, jourLocal, plusJours, serieVentes, type StockLot } from "../workspace-data";
import {
  lireArticles,
  lireLots,
  lirePages,
  lireProduction,
  lireVentesDashboard,
  resolveDefaultSiteId,
} from "../workspace-read";
import { lireModulesDesactives } from "../modules-access";
import {
  filterAssistantSnapshotByModules,
  isAssistantActionAllowed,
} from "../module-filter";
import { buildRichCockpitSummary as buildCockpitSummary, runAssistantEngine } from "./engine";
import type {
  AssistantActionKind,
  AssistantCakeItem,
  AssistantConfirmPayload,
  AssistantExecutionResult,
  AssistantLocale,
  AssistantRecipeIngredientNeed,
  AssistantRecipeSummary,
  AssistantResponse,
  AssistantSnapshot,
  CockpitSummary,
} from "./types";

type AssistantCreditRow = { id?: string; nom_debiteur: string; telephone: string | null; montant_total_da: number; montant_regle_da: number };
function assistantCreditRow(value: unknown): AssistantCreditRow | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  if (typeof row.nom_debiteur !== "string" || !row.nom_debiteur.trim() || (row.telephone != null && typeof row.telephone !== "string")) return null;
  if ((typeof row.montant_total_da !== "number" && typeof row.montant_total_da !== "string") || (typeof row.montant_regle_da !== "number" && typeof row.montant_regle_da !== "string")) return null;
  const total = Number(row.montant_total_da), paid = Number(row.montant_regle_da);
  if (!Number.isFinite(total) || !Number.isFinite(paid) || total < 0 || paid < 0) return null;
  return { nom_debiteur: row.nom_debiteur, telephone: typeof row.telephone === "string" ? row.telephone : null, montant_total_da: total, montant_regle_da: paid };
}
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IDEM_RE = /^[\w-]{8,64}$/;
const ALLOWED_KINDS = new Set<AssistantActionKind>([
  "production_plan",
  "production_faite",
  "entree_stock",
  "declarer_pertes",
  "encaisser_credit",
]);

function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/** Cache mémoire de repli uniquement si la migration 67 n'est pas encore appliquée. */
const MAX_IDEM_CACHE = 500;
const idempotencyCache = new Map<string, AssistantExecutionResult>();
const RPC_ABSENTE = new Set(["42883", "PGRST202"]);

function rememberIdempotencyLocal(key: string, result: AssistantExecutionResult) {
  if (idempotencyCache.size >= MAX_IDEM_CACHE) {
    const oldest = idempotencyCache.keys().next().value;
    if (oldest) idempotencyCache.delete(oldest);
  }
  idempotencyCache.set(key, result);
}

type AssistantDb = Awaited<ReturnType<typeof createClient>>;

async function readDurableIdempotency(
  db: AssistantDb,
  localKey: string,
  token: string,
): Promise<AssistantExecutionResult | null> {
  const local = idempotencyCache.get(localKey);
  if (local) return local;
  try {
    const { data, error } = await db.rpc("assistant_idempotency_lire", {
      p_token: token,
    });
    if (error) {
      if (typeof error.code === "string" && RPC_ABSENTE.has(error.code)) {
        return null;
      }
      return null;
    }
    if (data && typeof data === "object" && typeof data.ok === "boolean" && typeof data.message === "string") {
      return data as AssistantExecutionResult;
    }
  } catch {
    return null;
  }
  return null;
}

async function storeDurableIdempotency(
  db: AssistantDb,
  localKey: string,
  token: string,
  result: AssistantExecutionResult,
): Promise<void> {
  rememberIdempotencyLocal(localKey, result);
  try {
    await db.rpc("assistant_idempotency_ecrire", {
      p_token: token,
      p_result: result,
      p_ttl_seconds: 900,
    });
  } catch (ignoredErr) {
    // Cache mémoire local déjà rempli pour cette instance
    logIgnoredError("actions-assistant:idempotency-write", ignoredErr);
  }
}

async function requireOwnerSupabase() {
  const ctx = await getSessionContext();
  if (!ctx || ctx.mode !== "supabase" || ctx.role !== "proprietaire") {
    return null;
  }
  return ctx;
}

type RawIngredientJson = {
  articleId?: string;
  article_id?: string;
  code?: string;
  nom?: string;
  q?: number;
  qte?: number;
  u?: string;
  unite?: string;
  parage?: number;
  parage_pct?: number;
  subVersionId?: string;
  sub_version_id?: string;
};

async function lireSitesLectureSeule(db: AssistantDb, clientId: string) {
  const rows = await lirePages<{ id: string; nom: string; type: string }>((start, end) => db.from("sites").select("id, nom, type").eq("client_id", clientId).order("nom").order("id").range(start, end));
  return rows?.map((s) => ({ id: s.id, label: s.nom, type: s.type })) ?? null;
}

async function loadCloudAssistantSnapshot(
  clientId: string,
  shopName: string,
  disabledModules: ReadonlySet<string>,
): Promise<AssistantSnapshot | null> {
  const today = jourLocal();
  const db = await createClient();

  const stocksOn = !disabledModules.has("stocks");
  const prodOn = !disabledModules.has("production");
  const caisseOn = !disabledModules.has("caisse");
  const clotureOn = !disabledModules.has("cloture");
  const cakesOn = !disabledModules.has("cake-design");
  const recettesOn = !disabledModules.has("recettes");
  const achatsOn = !disabledModules.has("achats");

  const sitesPromise = lireSitesLectureSeule(db, clientId);
  const [
    fullArticles,
    lots,
    sites,
    orders,
    ventes,
    closeRes,
    cakesRes,
    creditsRes,
    alertsRes,
    famRes,
    verRes,
    paramsRes,
    convRes,
    freeRecipesRes,
    lotPricesRes,
    suppliersRes,
  ] = await Promise.all([
    stocksOn || caisseOn || recettesOn || prodOn ? lireArticles(db, clientId) : Promise.resolve([]),
    stocksOn ? lireLots(db, clientId, "proprietaire") : Promise.resolve([]),
    sitesPromise,
    prodOn ? sitesPromise.then((s) => lireProduction(db, clientId, s, today, "proprietaire")) : Promise.resolve([]),
    caisseOn ? lireVentesDashboard(db, clientId, plusJours(today, -30), today) : Promise.resolve(null),
    clotureOn
      ? db
          .from("clotures")
          .select("id, site_id, caisse_bilan, revision, date_cloture, lignes")
          .eq("client_id", clientId)
          .gte("date_cloture", plusJours(today, -14))
          .lte("date_cloture", today)
          .limit(120)
      : Promise.resolve({ data: [], error: null }),
    cakesOn
      ? (async () => {
          const r = await db
            .from("cakes")
            .select("id, numero, client_nom, telephone, date_event, nb_parts, prix_ht, tva_pct, acompte, frais_livraison_da, statut, notes")
            .eq("client_id", clientId)
            .not("statut", "in", "(livre,annule)")
            .order("date_event")
            .limit(30);
          if (r.error && (r.error.code === "42703" || r.error.code === "PGRST204")) {
            return db
              .from("cakes")
              .select("id, numero, client_nom, telephone, date_event, nb_parts, prix_ht, tva_pct, acompte, statut, notes")
              .eq("client_id", clientId)
              .not("statut", "in", "(livre,annule)")
              .order("date_event")
              .limit(30);
          }
          return r;
        })()
      : Promise.resolve({ data: [], error: null }),
    caisseOn ? loadCreditsCloud() : Promise.resolve({ credits: [] }),
    achatsOn ? loadOwnerPriceAlertsCloud() : Promise.resolve({ alerts: [] }),
    recettesOn
      ? db
          .from("recette_familles")
          .select("id, code, nom, produit_id")
          .eq("client_id", clientId)
          .limit(500)
      : Promise.resolve({ data: [], error: null }),
    recettesOn
      ? db
          .from("recette_versions")
          .select("id, famille_id, version, active, rendement_qte, rendement_unite, cuisson_perte_pct, mo_min, energie, emballage, frais_generaux, ingredients")
          .eq("client_id", clientId)
          .limit(1000)
      : Promise.resolve({ data: [], error: null }),
    recettesOn
      ? db
          .from("parametres_couts")
          .select("taux_horaire, charges_pct")
          .eq("client_id", clientId)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    recettesOn
      ? db
          .from("conversions")
          .select("unite_from, unite_to, facteur")
          .eq("client_id", clientId)
          .limit(500)
      : Promise.resolve({ data: [], error: null }),
    recettesOn ? loadFreeRecipesCloud() : Promise.resolve({ recipes: [] }),
    stocksOn || recettesOn
      ? db
          .from("lots")
          .select("id, article_id, pu, date_reception")
          .eq("client_id", clientId)
          .gt("pu", 0)
          .order("date_reception", { ascending: false })
          .limit(500)
      : Promise.resolve({ data: [], error: null }),
    achatsOn
      ? db
          .from("fournisseurs")
          .select("nom")
          .eq("client_id", clientId)
          .order("nom")
          .limit(100)
      : Promise.resolve({ data: [], error: null }),
  ]);

  if (!fullArticles || !lots || !sites) return null;
  if (prodOn && !orders) return null;
  if (caisseOn && (!ventes || ventes.truncated || ("ok" in creditsRes && !creditsRes.ok))) return null;
  if (clotureOn && closeRes.error) return null;
  if (cakesOn && cakesRes.error) return null;

  const puByLotId = new Map<string, number>();
  const latestPuByArticleId = new Map<string, number>();
  for (const row of (lotPricesRes.data ?? []) as { id: string; article_id: string; pu: number }[]) {
    const pu = Number(row.pu);
    if (!Number.isFinite(pu) || pu <= 0) continue;
    puByLotId.set(row.id, pu);
    if (!latestPuByArticleId.has(row.article_id)) {
      latestPuByArticleId.set(row.article_id, pu);
    }
  }

  const enrichedLots: (StockLot & { pu?: number })[] = lots.map((l) => ({
    ...l,
    pu: puByLotId.get(l.id) ?? latestPuByArticleId.get(l.articleId) ?? 0,
  }));

  const articlesById = new Map(fullArticles.map((a) => [a.id, a]));
  const articles = fullArticles.map((a) => {
    const pvHt = Number(a.pv_ht ?? 0);
    const tva = Number(a.tva ?? 0);
    const prixTTC = Math.round(pvHt * (1 + tva / 100) * 100) / 100;
    return {
      id: a.id,
      nom: a.nom,
      code: a.code,
      niveau: a.niveau,
      unite: a.unite,
      seuil: Number(a.seuil ?? 0),
      ...(a.alerteJours !== undefined ? { alerteJours: a.alerteJours } : {}),
      origine: a.origine,
      recetteActive: a.recetteActive,
      prixHT: pvHt,
      tva,
      prixTTC,
    };
  });

  // Coûts unitaires réels
  const costLots = await lireLotsPourArticles(
    db as unknown as ClientLots,
    clientId,
    fullArticles.map((a) => a.id),
  );
  const famRows = (famRes.data ?? []) as { id: string; code?: string | null; nom?: string | null; produit_id: string | null }[];
  const verRows = (verRes.data ?? []) as (ConnectedCostVersion & {
    rendement_unite?: string | null;
  })[];

  const costInput =
    !verRes.error && !costLots?.erreur
      ? {
          today,
          articles: fullArticles,
          families: famRows,
          versions: verRows,
          lotsByArticle: costLots?.lots ?? new Map(),
          hourlyRate: paramsRes?.data ? Number(paramsRes.data.taux_horaire) : null,
          chargesPct: Number(paramsRes?.data?.charges_pct ?? 0),
          conversions: (convRes?.data ?? []).map((c: { unite_from: string; unite_to: string; facteur: number }) => ({
            from: c.unite_from,
            to: c.unite_to,
            factor: Number(c.facteur),
          })),
        }
      : null;

  const unitCostsByArticleId: Record<string, number | null> = costInput
    ? computeConnectedRecipeUnitCosts(costInput)
    : {};
  for (const a of fullArticles) {
    if (a.origine === "revente" && unitCostsByArticleId[a.id] == null) {
      const pu = latestPuByArticleId.get(a.id);
      if (pu != null) unitCostsByArticleId[a.id] = pu;
    }
  }
  const liveStockCosts: Record<string, { pu: number; unite: string }> = {};
  for (const a of fullArticles) {
    const pu = latestPuByArticleId.get(a.id);
    if (pu != null && pu > 0) liveStockCosts[a.id] = { pu, unite: a.unite };
  }
  for (const r of freeRecipesRes.recipes ?? []) {
    if (!r.linkedArticleId) continue;
    const summary = computeFreeRecipeSummary(r, freeRecipesRes.recipes ?? [], liveStockCosts);
    unitCostsByArticleId[r.linkedArticleId] = summary.costsComplete ? summary.coutParPart : null;
  }

  // Recettes & ImpactRecipeVersion
  const famById = new Map(famRows.map((f) => [f.id, f]));
  const hourlyRate = paramsRes?.data ? Number(paramsRes.data.taux_horaire ?? 0) : 0;
  const chargesPct = Number(paramsRes?.data?.charges_pct ?? 0);

  const recipes: AssistantRecipeSummary[] = [];
  const impactVersions: ImpactRecipeVersion[] = [];

  for (const v of verRows) {
    if (!v.active) continue;
    const fam = famById.get(v.famille_id);
    if (!fam) continue;
    const product = fam.produit_id ? articlesById.get(fam.produit_id) : undefined;
    const rawIngs = Array.isArray(v.ingredients) ? (v.ingredients as RawIngredientJson[]) : [];
    const mappedIngs: AssistantRecipeIngredientNeed[] = [];
    const impactLines: ImpactRecipeLine[] = [];

    for (const ing of rawIngs) {
      const artId = String(ing.articleId ?? ing.article_id ?? "");
      const qty = Number(ing.q ?? ing.qte ?? 0);
      const parage = Number(ing.parage ?? ing.parage_pct ?? 0);
      const subId = ing.subVersionId ?? ing.sub_version_id;
      const art = artId ? articlesById.get(artId) : undefined;
      if (artId && Number.isFinite(qty) && qty > 0) {
        mappedIngs.push({
          articleId: artId,
          nom: art?.nom ?? ing.nom ?? artId,
          unite: ing.u ?? ing.unite ?? art?.unite ?? "kg",
          qtyPerBatch: qty,
          paragePct: Number.isFinite(parage) ? parage : 0,
        });
      }
      if ((artId || subId) && Number.isFinite(qty) && qty > 0) {
        impactLines.push({
          ...(artId ? { articleId: artId } : {}),
          ...(art?.code ? { code: art.code } : ing.code ? { code: ing.code } : {}),
          q: qty,
          u: ing.u ?? ing.unite ?? art?.unite,
          parage: Number.isFinite(parage) ? parage : 0,
          ...(subId ? { subVersionId: subId } : {}),
          nom: art?.nom ?? ing.nom,
        });
      }
    }

    const baseYield = Number(v.rendement_qte ?? 1) || 1;
    recipes.push({
      id: fam.id,
      versionId: v.id,
      nom: fam.nom || product?.nom || "Recette",
      productId: fam.produit_id ?? null,
      baseYield,
      ingredients: mappedIngs,
    });

    impactVersions.push({
      id: v.id,
      familleId: fam.id,
      familleCode: fam.code || product?.code || "",
      familleNom: fam.nom || product?.nom || "Recette",
      produitId: fam.produit_id ?? null,
      produitCode: product?.code,
      produitNom: product?.nom,
      pvHt: Number(product?.pv_ht ?? 0),
      version: Number(v.version ?? 1),
      active: true,
      rendementQte: baseYield,
      rendementUnite: v.rendement_unite || product?.unite || "pcs",
      cuissonPct: Number(v.cuisson_perte_pct ?? 0),
      moMin: Number(v.mo_min ?? 0),
      tauxHoraire: hourlyRate,
      chargesPct,
      emballage: Number(v.emballage ?? 0),
      energie: Number(v.energie ?? 0),
      fraisGeneraux: Number(v.frais_generaux ?? 0),
      ingredients: impactLines,
    });
  }

  // Clôtures
  type CloseRow = {
    id: string;
    site_id: string;
    date_cloture: string;
    revision: number | null;
    lignes: unknown;
    caisse_bilan: CashDrawerDeclaration | null;
  };
  const closings: ClosingRecord[] = ((closeRes?.data ?? []) as CloseRow[]).map((row) => {
    const rawLignes = Array.isArray(row.lignes) ? row.lignes : [];
    const lignes: ClosingLine[] = rawLignes
      .filter((l): l is Record<string, unknown> => Boolean(l && typeof l === "object"))
      .map((l) => ({
        articleId: String(l.articleId ?? l.article_id ?? ""),
        code: typeof l.code === "string" ? l.code : undefined,
        name: typeof l.name === "string" ? l.name : typeof l.nom === "string" ? l.nom : undefined,
        vendu: Number(l.vendu ?? 0),
        produit: l.produit != null ? Number(l.produit) : undefined,
        reporte: l.reporte != null ? Number(l.reporte) : undefined,
        jete: l.jete != null ? Number(l.jete) : undefined,
        casse: l.casse != null ? Number(l.casse) : undefined,
        offert: l.offert != null ? Number(l.offert) : undefined,
      }))
      .filter((l) => Boolean(l.articleId));
    return {
      id: row.id,
      date: String(row.date_cloture).slice(0, 10),
      siteId: row.site_id,
      revision: Number(row.revision ?? 1),
      lignes,
      caisseBilan: row.caisse_bilan ?? null,
    };
  });

  // Gâteaux
  type CakeRow = {
    id: string;
    numero: string;
    client_nom: string;
    telephone: string | null;
    date_event: string;
    nb_parts: number;
    prix_ht: number;
    tva_pct: number;
    acompte: number;
    frais_livraison_da?: number | null;
    statut: string;
    notes: string | null;
  };
  const cakes: AssistantCakeItem[] = ((cakesRes?.data ?? []) as CakeRow[]).map((c) => {
    const totals = cakeConnectedTotals(
      Number(c.prix_ht),
      Number(c.tva_pct ?? 0),
      Number(c.acompte),
      Number(c.frais_livraison_da ?? 0),
    );
    return {
      id: c.id,
      numero: c.numero,
      client: c.client_nom,
      telephone: c.telephone ?? "",
      eventDate: String(c.date_event).slice(0, 10),
      portions: Number(c.nb_parts ?? 0),
      prixTotalDa: totals.ttc,
      acompteDa: Number(c.acompte ?? 0),
      resteDa: totals.balance,
      statut: c.statut,
      notes: c.notes ?? "",
    };
  });

  // Ventes & séries
  const salesRows = ventes && !ventes.truncated ? ventes.rows : [];
  const sales = salesRows.map((r) => ({
    siteId: r.siteId,
    date: String(r.date).slice(0, 10),
    totalTTC: Number(r.totalTTC ?? 0),
    ticketCount: r.ticketCount,
    source: r.source,
    modePaiement: r.modePaiement,
    lignes: r.lignes.map((l) => ({ articleId: l.articleId, qty: l.qty })),
  }));
  const series = serieVentes(
    salesRows.map((r) => ({ date: r.date, totalTTC: r.totalTTC })),
    today,
    30,
  );

  // Bilan production du jour (synthèse depuis lots reçus aujourd'hui en boutique)
  const boutiqueSiteIds = sites.filter((s) => s.type === "boutique").map((s) => s.id);
  const boutiqueSet = new Set(boutiqueSiteIds);
  const dailyEntries: DailyProductionEntry[] = enrichedLots
    .filter((l) => boutiqueSet.has(l.siteId) && String(l.recu ?? "").slice(0, 10) === today)
    .map((l) => ({
      id: l.id,
      date: today,
      articleId: l.articleId,
      qtyProduced: l.qte,
      recordedAt: l.recu,
    }));

  const dailyProduction = computeDailyProductionAnalytics({
    date: today,
    products: articles
      .filter((a) => a.niveau === "produit")
      .map((a) => ({
        id: a.id,
        nom: a.nom,
        code: a.code,
        unite: a.unite,
        seuil: a.seuil,
        prixTTC: a.prixTTC,
      })),
    entries: dailyEntries,
    lots: enrichedLots,
    sales: salesRows.map((r) => ({
      date: r.date,
      totalTTC: r.totalTTC,
      lignes: r.lignes,
    })),
    boutiqueSiteIds,
  });

  const pendingPriceAlertsCount = (alertsRes.alerts ?? []).filter(
    (a) => a.traiteStatut === "en_attente",
  ).length;
  const suppliers = ((suppliersRes.data ?? []) as { nom?: string | null }[])
    .map((s) => String(s.nom ?? "").trim())
    .filter(Boolean);

  const rawSnapshot: AssistantSnapshot = {
    mode: "supabase",
    shopName,
    today,
    sites,
    articles,
    lots: enrichedLots,
    orders: orders ?? [],
    sales,
    series,
    closings,
    credits: creditsRes.credits ?? [],
    cakes,
    recipes,
    impactVersions,
    unitCostsByArticleId,
    dailyProduction,
    pendingPriceAlertsCount,
    suppliers,
  };
  return filterAssistantSnapshotByModules(rawSnapshot, disabledModules);
}

export async function getPatiCockpitRichAction(
  locale: AssistantLocale = "fr",
): Promise<{ ok: true; cockpit: CockpitSummary } | { ok: false; error: string }> {
  const ctx = await requireOwnerSupabase();
  if (!ctx) {
    return { ok: false, error: "Accès réservé au propriétaire (session Cloud requise)." };
  }
  const disabled = await lireModulesDesactives(ctx);
  if (disabled === null) {
    return { ok: false, error: "Autorisations des modules indisponibles." };
  }
  try {
    const snapshot = await loadCloudAssistantSnapshot(ctx.clientId, ctx.clientNom, disabled);
    if (!snapshot) {
      return { ok: false, error: "Impossible de charger les données réelles de la boutique." };
    }
    const cockpit = buildCockpitSummary(snapshot, locale);
    return { ok: true, cockpit };
  } catch {
    return { ok: false, error: "Serveur momentanément inaccessible." };
  }
}

export async function askPatiAssistantAction(input: {
  text: string;
  locale?: AssistantLocale;
}): Promise<{ ok: true; response: AssistantResponse; cockpit: CockpitSummary } | { ok: false; error: string }> {
  const ctx = await requireOwnerSupabase();
  if (!ctx) {
    return { ok: false, error: "Accès réservé au propriétaire (session Cloud requise)." };
  }
  const disabled = await lireModulesDesactives(ctx);
  if (disabled === null) {
    return { ok: false, error: "Autorisations des modules indisponibles." };
  }
  const cleanText = String(input?.text ?? "").trim().slice(0, 400);
  if (!cleanText) {
    return { ok: false, error: "Saisissez une question ou choisissez un raccourci." };
  }
  const locale: AssistantLocale = input.locale === "ar" ? "ar" : input.locale === "en" ? "en" : "fr";

  try {
    const snapshot = await loadCloudAssistantSnapshot(ctx.clientId, ctx.clientNom, disabled);
    if (!snapshot) {
      return { ok: false, error: "Impossible de lire les données de la boutique." };
    }
    const response = runAssistantEngine(cleanText, snapshot, locale);
    const cockpit = buildCockpitSummary(snapshot, locale);
    return { ok: true, response, cockpit };
  } catch {
    return { ok: false, error: "Serveur momentanément inaccessible." };
  }
}

function revalidateAllOperationalPages() {
  revalidatePath("/production");
  revalidatePath("/stocks");
  revalidatePath("/caisse");
  revalidatePath("/tableau-de-bord");
  revalidatePath("/cloture");
}

export async function confirmPatiAssistantAction(
  payload: AssistantConfirmPayload,
): Promise<AssistantExecutionResult> {
  const ctx = await requireOwnerSupabase();
  if (!ctx) {
    return { ok: false, message: "Action refusée : réservée au propriétaire connecté." };
  }
  if (!payload || !ALLOWED_KINDS.has(payload.kind)) {
    return { ok: false, message: "Type d'action non autorisé." };
  }
  const disabled = await lireModulesDesactives(ctx);
  if (!isAssistantActionAllowed(payload.kind, disabled)) {
    return { ok: false, message: "Action refusée : ce module est désactivé pour votre boutique." };
  }
  if (payload.kind === "entree_stock" && process.env.PATISGEST_ASSISTANT_STOCK_WRITES !== "1") return { ok: false, message: "Réception assistant non activée." };
  if (payload.kind === "declarer_pertes" && process.env.PATISGEST_ASSISTANT_LOSS_WRITES !== "1") return { ok: false, message: "Pertes assistant non activées." };
  if (payload.kind === "encaisser_credit" && process.env.PATISGEST_ASSISTANT_CREDIT_V68_WRITES !== "1" && process.env.PATISGEST_ASSISTANT_CREDIT_WRITES !== "1") return { ok: false, message: "Règlement assistant non activé." };
  if (!IDEM_RE.test(String(payload.idempotencyKey ?? ""))) {
    return { ok: false, message: "Clé d'idempotence invalide." };
  }
  if (!isValidIsoDate(String(payload.date ?? ""))) {
    return { ok: false, message: "Date invalide (AAAA-MM-JJ requis)." };
  }

  const idemKey = `${ctx.clientId}:${ctx.authUserId}:${payload.idempotencyKey}`;

  try {
    const db = await createClient();
    const cached = await readDurableIdempotency(db, idemKey, payload.idempotencyKey);
    if (cached) {
      return { ...cached, duplicate: true };
    }

    if (payload.kind === "production_plan") {
      if (!UUID_RE.test(String(payload.recipeVersionId ?? ""))) {
        return { ok: false, message: "Version de recette invalide." };
      }
      const qty = Number(payload.qty);
      if (!Number.isFinite(qty) || qty <= 0 || qty > 10_000) {
        return { ok: false, message: "Quantité à planifier invalide (max 10 000)." };
      }
      const siteId = await resolveDefaultSiteId(db, ctx.clientId, payload.siteId);
      if (!siteId) return { ok: false, message: "Site de production introuvable." };

      const { data, error } = await db.rpc("creer_of", {
        p_version_id: payload.recipeVersionId,
        p_site_id: siteId,
        p_qte_prevue: Math.round(qty * 10000) / 10000,
        p_date_prevue: payload.date,
        p_client_ref: payload.idempotencyKey,
      });
      if (error) {
        return { ok: false, message: messageUtilisateur(error, "Planification OF refusée") };
      }
      const r = data as { numero?: string; duplicate?: boolean } | null;
      const numLabel = r?.numero ? (r.numero.startsWith("OF") ? r.numero : `OF ${r.numero}`) : "OF";
      const result: AssistantExecutionResult = {
        ok: true,
        duplicate: Boolean(r?.duplicate),
        message: r?.duplicate
          ? `${numLabel} déjà enregistré (protégé contre les doublons).`
          : `${numLabel} planifié pour le ${payload.date} (${qty}).`,
      };
      await storeDurableIdempotency(db, idemKey, payload.idempotencyKey, result);
      revalidateAllOperationalPages();
      return result;
    }

    if (payload.kind === "production_faite") {
      if (!UUID_RE.test(String(payload.articleId ?? ""))) {
        return { ok: false, message: "Article produit invalide." };
      }
      const qty = Number(payload.qty);
      if (!Number.isFinite(qty) || qty <= 0 || qty > 10_000) {
        return { ok: false, message: "Quantité produite invalide (max 10 000)." };
      }
      const fd = new FormData();
      fd.set("articleId", String(payload.articleId));
      if (payload.siteId && UUID_RE.test(payload.siteId)) {
        fd.set("siteId", payload.siteId);
      }
      fd.set("qty", String(Math.round(qty * 10000) / 10000));
      fd.set("date", payload.date);
      fd.set("deductRawMaterials", "1");
      fd.set("clientRef", payload.idempotencyKey);
      const res = await recordDailyProductionAction({}, fd);
      if (res.erreur) {
        return { ok: false, message: res.erreur };
      }
      const result: AssistantExecutionResult = {
        ok: true,
        duplicate: Boolean(res.duplicate),
        message: res.succes || `Production de ${qty} enregistrée en boutique.`,
      };
      await storeDurableIdempotency(db, idemKey, payload.idempotencyKey, result);
      revalidateAllOperationalPages();
      return result;
    }

    if (payload.kind === "entree_stock") {
      if (!UUID_RE.test(String(payload.articleId ?? ""))) {
        return { ok: false, message: "Article invalide pour la réception." };
      }
      const qty = Number(payload.qty);
      if (!Number.isFinite(qty) || qty <= 0 || qty > 10_000) {
        return { ok: false, message: "Quantité de réception invalide (plafond de sécurité : 10 000)." };
      }
      const rawPu = payload.unitPriceDa == null ? 0 : Number(payload.unitPriceDa);
      if (!Number.isFinite(rawPu) || rawPu < 0 || rawPu > 500_000) {
        return { ok: false, message: "Prix unitaire invalide (plafond de sécurité : 500 000 DA)." };
      }
      const siteId = await resolveDefaultSiteId(db, ctx.clientId, payload.siteId);
      if (!siteId) return { ok: false, message: "Site de réception introuvable." };

      if (!UUID_RE.test(payload.idempotencyKey)) return { ok: false, message: "Référence de réception invalide." };
      if (rawPu <= 0 || Math.abs(Math.round(rawPu * 100) - rawPu * 100) > 1e-6) return { ok: false, message: "Prix unitaire de réception invalide (deux décimales requises)." };
      const receipt = await legacy.confirmPatiStockAction({ clientId: ctx.clientId, authUserId: ctx.authUserId, articleId: String(payload.articleId), siteId, quantity: Math.round(qty * 10000) / 10000, unitPriceDa: Math.round(rawPu * 100) / 100, idempotencyKey: payload.idempotencyKey });
      if (!receipt.ok) return { ok: false, message: receipt.error };
      const result: AssistantExecutionResult = { ok: true, duplicate: receipt.duplicate, message: receipt.duplicate ? "Réception déjà enregistrée : aucun doublon créé." : `Entrée stock enregistrée (+${qty}).` };
      await storeDurableIdempotency(db, idemKey, payload.idempotencyKey, result);
      revalidateAllOperationalPages();
      return result;
    }

    if (payload.kind === "declarer_pertes") {
      if (!UUID_RE.test(String(payload.articleId ?? ""))) {
        return { ok: false, message: "Article invalide pour la déclaration de perte." };
      }
      const qty = Number(payload.qty);
      if (!Number.isFinite(qty) || qty <= 0 || qty > 10_000) {
        return { ok: false, message: "Quantité de perte invalide (max 10 000)." };
      }
      const siteId = await resolveDefaultSiteId(db, ctx.clientId, payload.siteId);
      if (!siteId) return { ok: false, message: "Site introuvable." };

      if (!UUID_RE.test(payload.idempotencyKey)) return { ok: false, message: "Référence de perte invalide." };
      const lots = await db.from("lots").select("id, qte_rest").eq("client_id", ctx.clientId).eq("article_id", payload.articleId).eq("site_id", siteId).eq("bloque", false).gt("qte_rest", 0).limit(2);
      if (lots.error) return { ok: false, message: "Impossible de vérifier le lot. Aucune perte enregistrée." };
      if (lots.data?.length !== 1 || !UUID_RE.test(String(lots.data[0].id))) return { ok: false, message: "Un seul lot restant est requis : sélectionnez le lot dans Stocks." };
      if (Number(lots.data[0].qte_rest) < qty) return { ok: false, message: "Quantité supérieure au lot disponible. Aucune perte enregistrée." };
      const loss = await legacy.confirmPatiLossAction({ clientId: ctx.clientId, authUserId: ctx.authUserId, lotId: lots.data[0].id, quantity: Math.round(qty * 10000) / 10000, reason: "Perte / invendu (PâtiAssistant)", idempotencyKey: payload.idempotencyKey });
      if (!loss.ok) return { ok: false, message: loss.error };
      const result: AssistantExecutionResult = { ok: true, duplicate: loss.duplicate, message: loss.duplicate ? "Perte déjà enregistrée : aucun doublon créé." : `Perte / invendu de ${qty} enregistré.` };
      await storeDurableIdempotency(db, idemKey, payload.idempotencyKey, result);
      revalidateAllOperationalPages();
      return result;
    }

    if (payload.kind === "encaisser_credit") {
      if (!UUID_RE.test(String(payload.creditId ?? ""))) {
        return { ok: false, message: "Fiche crédit invalide." };
      }
      const amountDa = Math.round(Number(payload.amountDa) * 100) / 100;
      if (!Number.isFinite(amountDa) || amountDa <= 0 || amountDa > 100_000_000) {
        return { ok: false, message: "Montant d'encaissement invalide." };
      }

      const { data: creditRow } = await db
        .from("credits_clients")
        .select("id, nom_debiteur, telephone, montant_total_da, montant_regle_da")
        .eq("client_id", ctx.clientId)
        .eq("id", payload.creditId)
        .maybeSingle();

      const beforeCredit = assistantCreditRow(creditRow);
      if (!UUID_RE.test(payload.idempotencyKey)) return { ok: false, message: "Référence de règlement invalide." };
      if (Math.abs(Number(payload.amountDa) * 100 - Math.round(Number(payload.amountDa) * 100)) > 1e-6) return { ok: false, message: "Montant de règlement invalide (deux décimales requises)." };
      const creditResult = process.env.PATISGEST_ASSISTANT_CREDIT_V68_WRITES === "1"
        ? await legacy.confirmerReglementPati({ clientId: ctx.clientId, authUserId: ctx.authUserId, cle: payload.idempotencyKey, creditId: String(payload.creditId), montantDa: amountDa })
        : await legacy.confirmPatiCreditAction({ clientId: ctx.clientId, authUserId: ctx.authUserId, creditId: String(payload.creditId), amountDa, idempotencyKey: payload.idempotencyKey, siteId: payload.siteId ?? null });
      if (!creditResult.ok) return { ok: false, message: creditResult.error };

      let whatsappHref: string | undefined;
      let whatsappLabel: string | undefined;
      let refreshedCredit: AssistantCreditRow | null = null;
      try {
        const post = await db.from("credits_clients").select("id, nom_debiteur, telephone, montant_total_da, montant_regle_da").eq("client_id", ctx.clientId).eq("id", payload.creditId).maybeSingle();
        if (!post.error) refreshedCredit = assistantCreditRow(post.data);
      } catch (error) { logIgnoredError("pati-assistant:credit-receipt-read", error); }
      // Le rejeu d'une clé déjà appliquée ne doit jamais soustraire deux fois le montant.
      const cr = refreshedCredit ?? (!creditResult.duplicate ? beforeCredit : null);
      if (cr) {
        const total = Number(cr.montant_total_da), paid = Number(cr.montant_regle_da);
        const beforePaid = beforeCredit?.montant_regle_da;
        const paidAfter = refreshedCredit && creditResult.duplicate ? Math.max(paid, beforePaid ?? 0) : refreshedCredit && beforePaid !== undefined ? Math.max(paid, beforePaid + amountDa) : paid + (refreshedCredit ? 0 : amountDa);
        const remainingAfter = Number.isFinite(total) && Number.isFinite(paid) ? Math.max(0, Math.round((total - paidAfter) * 100) / 100) : null;
        if (remainingAfter !== null && normalizeAlgerianPhone(cr.telephone)) {
          const receiptMsg = remainingAfter <= 0
            ? `Salam ${cr.nom_debiteur}, nous confirmons la réception de ${dinars(amountDa, false)} chez ${ctx.clientNom}. Votre compte est désormais soldé. Baraka Allahou fik !`
            : `Salam ${cr.nom_debiteur}, nous confirmons la réception de ${dinars(amountDa, false)} chez ${ctx.clientNom}. Reste à régler : ${dinars(remainingAfter, false)}. Merci !`;
          const link = whatsappUrl(cr.telephone, receiptMsg);
          if (link) {
            whatsappHref = link;
            whatsappLabel = "Envoyer reçu WhatsApp";
          }
        }
      }

      const result: AssistantExecutionResult = {
        ok: true,
        duplicate: creditResult.duplicate,
        message: creditResult.duplicate ? "Règlement déjà enregistré : aucun doublon créé." : `Règlement de ${dinars(amountDa, false)} enregistré sur le carnet crédit.`,
        whatsappHref,
        whatsappLabel,
      };
      await storeDurableIdempotency(db, idemKey, payload.idempotencyKey, result);
      revalidateAllOperationalPages();
      return result;
    }

    return { ok: false, message: "Action non prise en charge." };
  } catch {
    return { ok: false, message: "Erreur serveur lors de l'exécution." };
  }
}

/** API historique de lecture, conservée pour le tiroir courant. */
export async function getPatiCockpitAction() { return legacy.getPatiCockpitAction(); }

export async function confirmPatiCreditAction(input: Parameters<typeof legacy.confirmPatiCreditAction>[0]) {
  if (process.env.PATISGEST_ASSISTANT_CREDIT_WRITES !== "1") return { ok: false as const, error: "Règlement assistant non activé.", uncertain: false };
  return legacy.confirmPatiCreditAction(input);
}

export async function confirmPatiLossAction(input: Parameters<typeof legacy.confirmPatiLossAction>[0]) {
  if (process.env.PATISGEST_ASSISTANT_LOSS_WRITES !== "1") return { ok: false as const, error: "Pertes assistant non activées.", uncertain: false };
  return legacy.confirmPatiLossAction(input);
}

export async function confirmPatiProductionAction(input: Parameters<typeof legacy.confirmPatiProductionAction>[0]) {
  if (process.env.PATISGEST_ASSISTANT_PRODUCTION_WRITES !== "1") return { ok: false as const, error: "Production assistant non activée.", uncertain: false };
  return legacy.confirmPatiProductionAction(input);
}

export async function confirmPatiStockAction(input: Parameters<typeof legacy.confirmPatiStockAction>[0]) {
  if (process.env.PATISGEST_ASSISTANT_STOCK_WRITES !== "1") return { ok: false as const, error: "Réception assistant non activée.", uncertain: false };
  return legacy.confirmPatiStockAction(input);
}

export async function confirmerReglementPati(input: Parameters<typeof legacy.confirmerReglementPati>[0]) { return legacy.confirmerReglementPati(input); }

export async function preparePatiLossAction(text: Parameters<typeof legacy.preparePatiLossAction>[0]) { return legacy.preparePatiLossAction(text); }

export async function preparePatiStockAction(text: Parameters<typeof legacy.preparePatiStockAction>[0]) { return legacy.preparePatiStockAction(text); }
