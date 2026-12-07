"use server";

import { cakeConnectedTotals } from "../cake-money";
import { getSessionContext } from "../auth";
import { lireModulesDesactives } from "../modules-access";
import { assistantModulesAutorises } from "./access";
import type { CreditEntry } from "../credits";
import type { CashDrawerDeclaration, ClosingLine, ClosingRecord } from "../reconciliation";
import { createClient } from "../supabase/server";
import { jourLocal, plusJours } from "../workspace-data";
import { lireArticles, lireLots, lirePages, lireSites, lireVentesPeriode } from "../workspace-read";
import { loadCloudCostAnalysis } from "./cloud-analysis";
import { buildCockpitSummary, type CockpitSummary } from "./engine";

type RawCredit = { id: string; nom_debiteur: string; telephone: string | null; type_compte: string; montant_total_da: number; montant_regle_da: number; date_echeance: string | null; note: string | null; statut: string; created_at: string };
type RawCake = { id: string; numero: string; client_nom: string; telephone: string | null; date_event: string; nb_parts: number; prix_ht: number; tva_pct: number; acompte: number; statut: string };
type RawClosing = { id: string; site_id: string; date_cloture: string; revision: number | null; lignes: unknown; caisse_bilan: CashDrawerDeclaration | null };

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
      lireArticles(db, ctx.clientId), lireLots(db, ctx.clientId, "proprietaire"), lireSites(db, ctx.clientId),
      lireVentesPeriode(db, ctx.clientId, from, today),
      lirePages<RawClosing>((start, end) => db.from("clotures").select("id,site_id,date_cloture,revision,lignes,caisse_bilan").eq("client_id", ctx.clientId).gte("date_cloture", from).lte("date_cloture", today).order("date_cloture").order("id").range(start, end).overrideTypes<RawClosing[], { merge: false }>()),
      lirePages<RawCredit>((start, end) => db.from("credits_clients").select("id,nom_debiteur,telephone,type_compte,montant_total_da,montant_regle_da,date_echeance,note,statut,created_at").eq("client_id", ctx.clientId).order("id").range(start, end).overrideTypes<RawCredit[], { merge: false }>()),
      lirePages<RawCake>((start, end) => db.from("cakes").select("id,numero,client_nom,telephone,date_event,nb_parts,prix_ht,tva_pct,acompte,statut").eq("client_id", ctx.clientId).gte("date_event", today).lte("date_event", plusJours(today, 1)).order("id").range(start, end).overrideTypes<RawCake[], { merge: false }>()),
    ]);
    // Refuser des indicateurs incomplets, même si une seule source a échoué.
    if (!articles || !lots || !sites || !sales || sales.truncated || !closings || !credits || !cakes) return { ok: false, error: "Données Cloud indisponibles ou incomplètes. Réessayez." };
    const analysis = await loadCloudCostAnalysis(db, ctx.clientId, today, articles, sites);
    const mappedCredits: CreditEntry[] = credits.map(c => ({ id: c.id, nomDebiteur: c.nom_debiteur, telephone: c.telephone ?? "", typeCompte: c.type_compte === "cafe_entreprise" ? "cafe_entreprise" : "particulier", montantTotalDa: Number(c.montant_total_da), montantRegleDa: Number(c.montant_regle_da), dateEcheance: c.date_echeance, note: c.note ?? "", statut: c.statut === "solde" || c.statut === "annule" ? c.statut : "ouvert", reglements: [], createdAt: c.created_at }));
    const mappedClosings: ClosingRecord[] = closings.map(c => ({ id: c.id, siteId: c.site_id, date: c.date_cloture.slice(0, 10), revision: c.revision ?? 1, lignes: Array.isArray(c.lignes) ? c.lignes as ClosingLine[] : [], caisseBilan: c.caisse_bilan }));
    return { ok: true, cockpit: buildCockpitSummary({ today, analysis, articles, lots, sites, sales: sales.rows, closings: mappedClosings, credits: mappedCredits, shopName: ctx.clientNom, cakes: cakes.map(c => ({ id: c.id, numero: c.numero, client: c.client_nom, telephone: c.telephone ?? "", date: c.date_event.slice(0, 10), parts: Number(c.nb_parts), balanceDa: cakeConnectedTotals(Number(c.prix_ht), Number(c.tva_pct), Number(c.acompte)).balance, status: c.statut })) }) };
  } catch { return { ok: false, error: "Impossible de charger les données Cloud." }; }
}

/** Même clé et mêmes paramètres = même règlement, même après une réponse perdue. */
export async function confirmerReglementPati(input: {
  clientId: string; authUserId: string; cle: string; creditId: string; montantDa: number;
}): Promise<{ ok: true; duplicate: boolean } | { ok: false; error: string }> {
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
