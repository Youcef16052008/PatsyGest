
import { revalidatePath } from "next/cache";
import { cakeConnectedTotals } from "../cake-money";
import { getSessionContext } from "../auth";
import { lireModulesDesactives } from "../modules-access";
import { assistantModulesAutorises } from "./access";
import type { CreditEntry } from "../credits";
import type { CashDrawerDeclaration, ClosingLine, ClosingRecord } from "../reconciliation";
import { createClient } from "../supabase/server";
import { dateIsoValide, jourLocal, plusJours } from "../workspace-data";
import { lireArticles, lireLots, lirePages, lireVentesPeriode, type WorkspaceDB } from "../workspace-read";
import { loadCloudCostAnalysis } from "./cloud-analysis";
import { buildCockpitSummary, type CockpitSummary } from "./engine";
import { prepareStockPreview, type StockPreview } from "./stock-preview";
import { prepareLossPreview, type LossPreview } from "./loss-preview";

type RawCredit = { id: string; nom_debiteur: string; telephone: string | null; type_compte: string; montant_total_da: number; montant_regle_da: number; date_echeance: string | null; note: string | null; statut: string; created_at: string };
type RawCake = { id: string; numero: string; client_nom: string; telephone: string | null; date_event: string; nb_parts: number; prix_ht: number; tva_pct: number; acompte: number; frais_livraison_da?: number | null; statut: string };
type RawClosing = { id: string; site_id: string; date_cloture: string; revision: number | null; lignes: unknown; caisse_bilan: CashDrawerDeclaration | null };

/** Contrairement à lireSites, ne provisionne jamais un site pendant une lecture. */
async function lireSitesAssistant(db: WorkspaceDB, clientId: string) {
  type SiteRow = { id: string; nom: string; type: string };
  const rows = await lirePages<SiteRow>((start, end) => db.from("sites").select("id,nom,type").eq("client_id", clientId).order("id").range(start, end).overrideTypes<SiteRow[], { merge: false }>());
  return rows?.map(site => ({ id: site.id, label: site.nom, type: site.type })) ?? null;
}

/** Autorisation vérifiée côté serveur, périmètre tiré exclusivement de la session. */
export async function getPatiCockpitAction(): Promise<{ ok: true; cockpit: CockpitSummary } | { ok: false; error: string }> {
  const ctx = await getSessionContext();
  if (!ctx || ctx.mode !== "supabase" || ctx.role !== "proprietaire") return { ok: false, error: "Accès réservé au propriétaire connecté." };
  try {
    if (!assistantModulesAutorises(await lireModulesDesactives(ctx))) return { ok: false, error: "Modules requis désactivés ou indisponibles." };
    const db = await createClient();
    const today = jourLocal();
    const from = plusJours(today, -30);
    const [articles, lots, sites, sales, closings, credits, cakes] = await Promise.all([
      lireArticles(db, ctx.clientId), lireLots(db, ctx.clientId, "proprietaire"), lireSitesAssistant(db, ctx.clientId),
      lireVentesPeriode(db, ctx.clientId, from, today),
      lirePages<RawClosing>((start, end) => db.from("clotures").select("id,site_id,date_cloture,revision,lignes,caisse_bilan").eq("client_id", ctx.clientId).gte("date_cloture", from).lte("date_cloture", today).order("date_cloture").order("id").range(start, end).overrideTypes<RawClosing[], { merge: false }>()),
      lirePages<RawCredit>((start, end) => db.from("credits_clients").select("id,nom_debiteur,telephone,type_compte,montant_total_da,montant_regle_da,date_echeance,note,statut,created_at").eq("client_id", ctx.clientId).order("id").range(start, end).overrideTypes<RawCredit[], { merge: false }>()),
      lirePages<RawCake>(async (start, end) => { const cols = "id,numero,client_nom,telephone,date_event,nb_parts,prix_ht,tva_pct,acompte,statut"; const query = (fields: string) => db.from("cakes").select(fields).eq("client_id", ctx.clientId).gte("date_event", today).lte("date_event", plusJours(today, 1)).order("id").range(start, end).overrideTypes<RawCake[], { merge: false }>(); const res = await query(`${cols},frais_livraison_da`); return res.error && ["42703", "PGRST204"].includes(res.error.code ?? "") ? query(cols) : res; }),
    ]);
    // Refuser des indicateurs incomplets, même si une seule source a échoué.
    if (!articles || !lots || !sites || !sales || sales.truncated || !closings || !credits || !cakes) return { ok: false, error: "Données Cloud indisponibles ou incomplètes. Réessayez." };
    const analysis = await loadCloudCostAnalysis(db, ctx.clientId, today, articles, sites);
    const mappedCredits: CreditEntry[] = credits.map(c => ({ id: c.id, nomDebiteur: c.nom_debiteur, telephone: c.telephone ?? "", typeCompte: c.type_compte === "cafe_entreprise" ? "cafe_entreprise" : "particulier", montantTotalDa: Number(c.montant_total_da), montantRegleDa: Number(c.montant_regle_da), dateEcheance: c.date_echeance, note: c.note ?? "", statut: c.statut === "solde" || c.statut === "annule" ? c.statut : "ouvert", reglements: [], createdAt: c.created_at }));
    const mappedClosings: ClosingRecord[] = closings.map(c => ({ id: c.id, siteId: c.site_id, date: c.date_cloture.slice(0, 10), revision: c.revision ?? 1, lignes: Array.isArray(c.lignes) ? c.lignes as ClosingLine[] : [], caisseBilan: c.caisse_bilan }));
    return { ok: true, cockpit: buildCockpitSummary({ today, analysis, articles, lots, sites, sales: sales.rows, closings: mappedClosings, credits: mappedCredits, shopName: ctx.clientNom, cakes: cakes.map(c => ({ id: c.id, numero: c.numero, client: c.client_nom, telephone: c.telephone ?? "", date: c.date_event.slice(0, 10), parts: Number(c.nb_parts), balanceDa: cakeConnectedTotals(Number(c.prix_ht), Number(c.tva_pct), Number(c.acompte), Number(c.frais_livraison_da ?? 0)).balance, status: c.statut })) }) };
  } catch { return { ok: false, error: "Impossible de charger les données Cloud." }; }
}

/** Aucune solution de repli non idempotente : une RPC absente échoue fermée. */
export async function confirmPatiCreditAction(input: { clientId: string; authUserId: string; creditId: string; amountDa: number; idempotencyKey: string; siteId?: string | null }): Promise<{ ok: true; duplicate: boolean } | { ok: false; error: string; uncertain: boolean }> {
  if (process.env.PATISGEST_ASSISTANT_CREDIT_WRITES !== "1") return { ok: false, error: "Règlement assistant non activé.", uncertain: false };
  const ctx = await getSessionContext();
  if (!ctx || ctx.mode !== "supabase" || ctx.role !== "proprietaire" || ctx.clientId !== input?.clientId || ctx.authUserId !== input?.authUserId) return { ok: false, error: "Accès réservé au propriétaire connecté.", uncertain: false };
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!input || !uuid.test(input.creditId) || !uuid.test(input.idempotencyKey) || typeof input.amountDa !== "number" || !Number.isFinite(input.amountDa) || input.amountDa <= 0 || input.amountDa > 100_000_000 || Math.abs(Math.round(input.amountDa * 100) - input.amountDa * 100) > 1e-6) return { ok: false, error: "Données de règlement invalides.", uncertain: false };
  try {
    if (!assistantModulesAutorises(await lireModulesDesactives(ctx))) return { ok: false, error: "Modules requis désactivés ou indisponibles.", uncertain: false };
    const db = await createClient();
    const check = await db.from("credits_clients").select("id").eq("client_id", ctx.clientId).eq("id", input.creditId).maybeSingle();
    if (check.error) return { ok: false, error: "Impossible de vérifier le crédit.", uncertain: true };
    if (!check.data) return { ok: false, error: "Crédit introuvable dans votre établissement.", uncertain: false };
    if (input.siteId != null && (typeof input.siteId !== "string" || !uuid.test(input.siteId))) return { ok: false, error: "Boutique invalide pour encaisser le crédit.", uncertain: false };
    let siteId = input.siteId ?? null;
    // Les anciennes références ne contiennent pas de site : ne résoudre qu'une boutique unique,
    // jamais provisionner ni choisir arbitrairement une boutique d'un établissement multi-sites.
    if (!siteId) {
      const sites = await db.from("sites").select("id,type").eq("client_id", ctx.clientId).eq("type", "boutique").limit(2);
      if (sites.error) return { ok: false, error: "Impossible de vérifier la boutique.", uncertain: true };
      if (sites.data?.length !== 1 || !uuid.test(sites.data[0].id)) return { ok: false, error: "Boutique unique obligatoire pour encaisser le crédit.", uncertain: false };
      siteId = sites.data[0].id;
    }
    const result = await db.rpc("pati_encaisser_credit", { p_credit_id: input.creditId, p_montant_da: input.amountDa, p_cle: input.idempotencyKey, p_site_id: siteId });
    if (result.error) {
      // Une réponse PostgreSQL est transactionnelle ; un échec de transport peut
      // arriver après commit, donc seule la même clé doit être réessayée.
      const rejected = result.status >= 400 && result.status < 500 && result.status !== 408;
      return { ok: false, error: rejected ? "Règlement refusé ou fonction sécurisée indisponible. Vérifiez le crédit et la migration." : "Résultat inconnu. Réessayez avec la même référence.", uncertain: !rejected };
    }
    if (!result.data || typeof result.data !== "object" || typeof result.data.duplicate !== "boolean") return { ok: false, error: "Réponse illisible. Réessayez avec la même référence.", uncertain: true };
    revalidatePath("/tableau-de-bord");
    revalidatePath("/caisse");
    return { ok: true, duplicate: result.data.duplicate };
  } catch { return { ok: false, error: "Connexion interrompue. Réessayez avec la même référence.", uncertain: true }; }
}

/** Prépare la réception depuis le catalogue et les sites du propriétaire, sans écriture. */
export async function preparePatiStockAction(text: string): Promise<{ ok: true; preview: StockPreview } | { ok: false; error: string }> {
  const ctx = await getSessionContext();
  if (!ctx || ctx.mode !== "supabase" || ctx.role !== "proprietaire") return { ok: false, error: "Accès réservé au propriétaire connecté." };
  if (typeof text !== "string" || text.length > 400) return { ok: false, error: "Demande invalide." };
  try {
    if (!assistantModulesAutorises(await lireModulesDesactives(ctx))) return { ok: false, error: "Modules requis désactivés ou indisponibles." };
    const db = await createClient();
    const [articles, sites] = await Promise.all([lireArticles(db, ctx.clientId), lireSitesAssistant(db, ctx.clientId)]);
    if (!articles || !sites) return { ok: false, error: "Catalogue ou sites indisponibles." };
    const preview = prepareStockPreview(text, articles.filter(a => a.niveau === "matiere").map(a => ({ id: a.id, name: a.nom, unit: a.unite })), sites.filter(s => s.type === "laboratoire").map(s => ({ id: s.id, name: s.label })), crypto.randomUUID());
    return preview ? { ok: true, preview } : { ok: false, error: "Précisez une matière unique, une quantité avec unité, un prix par unité ou colis en DA et un seul laboratoire. Les conversions doivent être exactes." };
  } catch { return { ok: false, error: "Impossible de préparer la réception." }; }
}

/** Confirmation réservée au propriétaire ; ne jamais utiliser la RPC non idempotente en repli. */
export async function confirmPatiStockAction(input: { clientId: string; authUserId: string; articleId: string; siteId: string; quantity: number; unitPriceDa: number; idempotencyKey: string }): Promise<{ ok: true; duplicate: boolean } | { ok: false; error: string; uncertain: boolean }> {
  if (process.env.PATISGEST_ASSISTANT_STOCK_WRITES !== "1") return { ok: false, error: "Réception assistant non activée.", uncertain: false };
  const ctx = await getSessionContext();
  if (!ctx || ctx.mode !== "supabase" || ctx.role !== "proprietaire" || ctx.clientId !== input?.clientId || ctx.authUserId !== input?.authUserId) return { ok: false, error: "Accès réservé au propriétaire connecté.", uncertain: false };
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!input || !uuid.test(input.articleId) || !uuid.test(input.siteId) || !uuid.test(input.idempotencyKey) || typeof input.quantity !== "number" || !Number.isFinite(input.quantity) || input.quantity <= 0 || input.quantity >= 100_000_000 || Math.abs(Math.round(input.quantity * 10000) - input.quantity * 10000) > 1e-5 || typeof input.unitPriceDa !== "number" || !Number.isFinite(input.unitPriceDa) || input.unitPriceDa <= 0 || input.unitPriceDa > 100_000_000 || Math.abs(Math.round(input.unitPriceDa * 100) - input.unitPriceDa * 100) > 1e-6) return { ok: false, error: "Données de réception invalides.", uncertain: false };
  try {
    if (!assistantModulesAutorises(await lireModulesDesactives(ctx))) return { ok: false, error: "Modules requis désactivés ou indisponibles.", uncertain: false };
    const db = await createClient();
    const [article, site] = await Promise.all([
      db.from("articles").select("id").eq("client_id", ctx.clientId).eq("id", input.articleId).eq("niveau", "matiere").maybeSingle(),
      db.from("sites").select("id").eq("client_id", ctx.clientId).eq("id", input.siteId).eq("type", "laboratoire").maybeSingle(),
    ]);
    if (article.error || site.error) return { ok: false, error: "Impossible de vérifier la matière et le site.", uncertain: true };
    if (!article.data || !site.data) return { ok: false, error: "Matière ou laboratoire introuvable dans votre établissement.", uncertain: false };
    const result = await db.rpc("pati_receptionner_lot", { p_article_id: input.articleId, p_site_id: input.siteId, p_qte: input.quantity, p_pu: input.unitPriceDa, p_dlc: null, p_cle: input.idempotencyKey });
    if (result.error) {
      const rejected = result.status >= 400 && result.status < 500 && result.status !== 408;
      return { ok: false, error: rejected ? "Réception refusée ou fonction sécurisée indisponible." : "Résultat inconnu. Réessayez avec la même référence.", uncertain: !rejected };
    }
    if (!result.data || typeof result.data !== "object" || typeof result.data.duplicate !== "boolean") return { ok: false, error: "Réponse illisible. Réessayez avec la même référence.", uncertain: true };
    revalidatePath("/stocks"); revalidatePath("/tableau-de-bord"); revalidatePath("/production");
    return { ok: true, duplicate: result.data.duplicate };
  } catch { return { ok: false, error: "Connexion interrompue. Réessayez avec la même référence.", uncertain: true }; }
}

/** Confirme un lot de production déjà démarré ; aucune RPC non idempotente en repli. */
export async function confirmPatiProductionAction(input: { clientId: string; authUserId: string; ofId: string; quantity: number; lotNumber: string; expiryDate: string; idempotencyKey: string }): Promise<{ ok: true; duplicate: boolean } | { ok: false; error: string; uncertain: boolean }> {
  if (process.env.PATISGEST_ASSISTANT_PRODUCTION_WRITES !== "1") return { ok: false, error: "Production assistant non activée.", uncertain: false };
  const ctx = await getSessionContext();
  if (!ctx || ctx.mode !== "supabase" || ctx.role !== "proprietaire" || ctx.clientId !== input?.clientId || ctx.authUserId !== input?.authUserId) return { ok: false, error: "Accès réservé au propriétaire connecté.", uncertain: false };
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!input || !uuid.test(input.ofId) || !uuid.test(input.idempotencyKey) || typeof input.quantity !== "number" || !Number.isFinite(input.quantity) || input.quantity <= 0 || input.quantity >= 100_000_000 || Math.abs(Math.round(input.quantity * 1000) - input.quantity * 1000) > 1e-6 || typeof input.lotNumber !== "string" || !input.lotNumber.trim() || input.lotNumber !== input.lotNumber.trim() || input.lotNumber.length > 80 || typeof input.expiryDate !== "string" || !dateIsoValide(input.expiryDate)) return { ok: false, error: "Données de production invalides.", uncertain: false };
  try {
    if (!assistantModulesAutorises(await lireModulesDesactives(ctx))) return { ok: false, error: "Modules requis désactivés ou indisponibles.", uncertain: false };
    const db = await createClient();
    const check = await db.from("ordres_fabrication").select("id").eq("client_id", ctx.clientId).eq("id", input.ofId).maybeSingle();
    if (check.error) return { ok: false, error: "Impossible de vérifier l’ordre de fabrication.", uncertain: true };
    if (!check.data) return { ok: false, error: "Ordre introuvable dans votre établissement.", uncertain: false };
    const result = await db.rpc("pati_terminer_of", { p_of_id: input.ofId, p_qte: input.quantity, p_numero_lot: input.lotNumber, p_dlc: input.expiryDate, p_cle: input.idempotencyKey });
    if (result.error || !result.data || typeof result.data !== "object" || typeof result.data.duplicate !== "boolean") return { ok: false, error: "Résultat non confirmé. Vérifiez l’ordre et réessayez uniquement avec la même référence.", uncertain: true };
    revalidatePath("/production"); revalidatePath("/stocks"); revalidatePath("/tableau-de-bord");
    return { ok: true, duplicate: result.data.duplicate };
  } catch { return { ok: false, error: "Connexion interrompue. Réessayez avec la même référence.", uncertain: true }; }
}

/** Confirme une perte sur un lot précis et conserve la référence en cas d'incertitude. */
export async function confirmPatiLossAction(input: { clientId: string; authUserId: string; lotId: string; quantity: number; reason: string; idempotencyKey: string }): Promise<{ ok: true; duplicate: boolean } | { ok: false; error: string; uncertain: boolean }> {
  if (process.env.PATISGEST_ASSISTANT_LOSS_WRITES !== "1") return { ok: false, error: "Pertes assistant non activées.", uncertain: false };
  const ctx = await getSessionContext();
  if (!ctx || ctx.mode !== "supabase" || ctx.role !== "proprietaire" || ctx.clientId !== input?.clientId || ctx.authUserId !== input?.authUserId) return { ok: false, error: "Accès réservé au propriétaire connecté.", uncertain: false };
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!input || !uuid.test(input.lotId) || !uuid.test(input.idempotencyKey) || typeof input.quantity !== "number" || !Number.isFinite(input.quantity) || input.quantity <= 0 || input.quantity >= 100_000_000 || Math.abs(Math.round(input.quantity * 10000) - input.quantity * 10000) > 1e-5 || typeof input.reason !== "string" || !input.reason.trim() || input.reason !== input.reason.trim() || input.reason.length > 120) return { ok: false, error: "Données de perte invalides.", uncertain: false };
  try {
    if (!assistantModulesAutorises(await lireModulesDesactives(ctx))) return { ok: false, error: "Modules requis désactivés ou indisponibles.", uncertain: false };
    const db = await createClient();
    const check = await db.from("lots").select("id").eq("client_id", ctx.clientId).eq("id", input.lotId).maybeSingle();
    if (check.error) return { ok: false, error: "Impossible de vérifier le lot.", uncertain: true };
    if (!check.data) return { ok: false, error: "Lot introuvable dans votre établissement.", uncertain: false };
    const result = await db.rpc("pati_declarer_perte", { p_lot_id: input.lotId, p_qte: input.quantity, p_motif: input.reason, p_cle: input.idempotencyKey });
    if (result.error || !result.data || typeof result.data !== "object" || typeof result.data.duplicate !== "boolean") return { ok: false, error: "Résultat non confirmé. Vérifiez le lot et réessayez uniquement avec la même référence.", uncertain: true };
    revalidatePath("/stocks"); revalidatePath("/tableau-de-bord");
    return { ok: true, duplicate: result.data.duplicate };
  } catch { return { ok: false, error: "Connexion interrompue. Réessayez avec la même référence.", uncertain: true }; }
}

/** Aperçu d'une perte : lecture seule, périmètre du propriétaire et lot unique. */
export async function preparePatiLossAction(text: string): Promise<{ ok: true; preview: LossPreview } | { ok: false; error: string }> {
  const ctx = await getSessionContext();
  if (!ctx || ctx.mode !== "supabase" || ctx.role !== "proprietaire") return { ok: false, error: "Accès réservé au propriétaire connecté." };
  if (typeof text !== "string" || text.length > 400) return { ok: false, error: "Demande invalide." };
  try {
    if (!assistantModulesAutorises(await lireModulesDesactives(ctx))) return { ok: false, error: "Modules requis désactivés ou indisponibles." };
    const db = await createClient();
    const [articles, lots, sites] = await Promise.all([lireArticles(db, ctx.clientId), lireLots(db, ctx.clientId, "proprietaire"), lireSitesAssistant(db, ctx.clientId)]);
    if (!articles || !lots || !sites) return { ok: false, error: "Catalogue, lots ou sites indisponibles." };
    const preview = prepareLossPreview(text, articles, lots, sites, crypto.randomUUID());
    return preview ? { ok: true, preview } : { ok: false, error: "Précisez une quantité et un produit unique. Le produit doit avoir un seul lot restant ; sinon utilisez le module Stocks pour choisir le lot." };
  } catch { return { ok: false, error: "Impossible de préparer la perte." }; }
}

/** Même clé et mêmes paramètres = même règlement, même après une réponse perdue. */
export async function confirmerReglementPati(input: {
  clientId: string; authUserId: string; cle: string; creditId: string; montantDa: number;
}): Promise<{ ok: true; duplicate: boolean } | { ok: false; error: string }> {
  if (process.env.PATISGEST_ASSISTANT_CREDIT_V68_WRITES !== "1") return { ok: false, error: "Règlement assistant non activé." };
  const ctx = await getSessionContext();
  if (!ctx || ctx.mode !== "supabase" || ctx.role !== "proprietaire" ||
      ctx.clientId !== input?.clientId || ctx.authUserId !== input?.authUserId) {
    return { ok: false, error: "Session modifiée ou accès refusé. Actualisez avant de continuer." };
  }
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuid.test(input.cle) || !uuid.test(input.creditId) || typeof input.montantDa !== "number" ||
      !Number.isFinite(input.montantDa) || input.montantDa <= 0 || input.montantDa > 100000000 ||
      Math.abs(input.montantDa * 100 - Math.round(input.montantDa * 100)) > 1e-6) {
    return { ok: false, error: "Règlement invalide." };
  }
  try {
    if (!assistantModulesAutorises(await lireModulesDesactives(ctx))) return { ok: false, error: "Modules requis désactivés ou indisponibles." };
    const db = await createClient();
    const { data, error } = await db.rpc("pati_regler_credit", {
      p_client_attendu: ctx.clientId, p_utilisateur_attendu: ctx.authUserId,
      p_cle: input.cle, p_credit_id: input.creditId, p_montant_da: input.montantDa,
    });
    if (error || !data || typeof data !== "object" || typeof data.duplicate !== "boolean") {
      return { ok: false, error: "Résultat non confirmé. Vérifiez le carnet ou réessayez avec le même aperçu." };
    }
    return { ok: true, duplicate: data.duplicate };
  } catch {
    return { ok: false, error: "Résultat non confirmé. Vérifiez le carnet ou réessayez avec le même aperçu." };
  }
}
