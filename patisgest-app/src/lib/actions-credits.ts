"use server";

import { revalidatePath } from "next/cache";
import { canManageCreditsAdmin, canUseCredits, getSessionContext } from "./auth";
import type { CreditAccountType, CreditEntry, CreditPaymentEntry } from "./credits";
import { messageUtilisateur } from "./erreurs-db";
import { createClient } from "./supabase/server";

/** Modes acceptés par `enregistrer_reglement_credit` (migration 69). */
export type ModeReglement = "especes" | "carte" | "mobile" | "cheque_virement";
const MODES_REGLEMENT: readonly ModeReglement[] = ["especes", "carte", "mobile", "cheque_virement"];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type CreditRow = {
  id: string;
  nom_debiteur: string;
  telephone: string;
  type_compte: string;
  montant_total_da: number;
  montant_regle_da: number;
  date_echeance: string | null;
  note: string;
  statut: string;
  reglements: unknown;
  created_at: string;
};

function mapRow(r: CreditRow): CreditEntry {
  const regs = Array.isArray(r.reglements)
    ? (r.reglements as { montant_da?: number; montantDa?: number; note?: string; at?: string }[]).map(
        (x): CreditPaymentEntry => ({
          montantDa: Number(x.montant_da ?? x.montantDa ?? 0),
          note: String(x.note ?? ""),
          at: String(x.at ?? ""),
        }),
      )
    : [];
  return {
    id: r.id,
    nomDebiteur: r.nom_debiteur,
    telephone: r.telephone ?? "",
    typeCompte: r.type_compte === "cafe_entreprise" ? "cafe_entreprise" : "particulier",
    montantTotalDa: Number(r.montant_total_da) || 0,
    montantRegleDa: Number(r.montant_regle_da) || 0,
    dateEcheance: r.date_echeance,
    note: r.note ?? "",
    statut: r.statut === "solde" || r.statut === "annule" ? r.statut : "ouvert",
    reglements: regs,
    createdAt: r.created_at,
  };
}

export async function loadCreditsCloud(): Promise<{
  ok: boolean;
  tableAvailable: boolean;
  credits: CreditEntry[];
}> {
  const ctx = await getSessionContext();
  if (!ctx || ctx.mode !== "supabase" || !canUseCredits(ctx.role)) {
    return { ok: false, tableAvailable: false, credits: [] };
  }
  try {
    const db = await createClient();
    const { data, error } = await db
      .from("credits_clients")
      .select("id, nom_debiteur, telephone, type_compte, montant_total_da, montant_regle_da, date_echeance, note, statut, reglements, created_at")
      .eq("client_id", ctx.clientId)
      .order("created_at", { ascending: false })
      .limit(200);
    if (error) {
      if (error.code === "42P01" || error.code === "PGRST205") {
        return { ok: false, tableAvailable: false, credits: [] };
      }
      return { ok: false, tableAvailable: true, credits: [] };
    }
    return { ok: true, tableAvailable: true, credits: ((data ?? []) as CreditRow[]).map(mapRow) };
  } catch {
    return { ok: false, tableAvailable: false, credits: [] };
  }
}

export async function createCreditCloud(input: {
  nomDebiteur: string;
  telephone?: string;
  typeCompte: CreditAccountType;
  montantTotalDa: number;
  montantRegleDa?: number;
  dateEcheance?: string | null;
  note?: string;
}): Promise<{ ok: boolean; entry?: CreditEntry; erreur?: string }> {
  const ctx = await getSessionContext();
  if (!ctx || ctx.mode !== "supabase") return { ok: false, erreur: "Session Supabase requise." };
  if (!canUseCredits(ctx.role)) return { ok: false, erreur: "Carnet réservé au comptoir." };

  const nom = input.nomDebiteur.trim();
  const total = Math.round(Number(input.montantTotalDa) * 100) / 100;
  const regle = Math.max(0, Math.round((Number(input.montantRegleDa) || 0) * 100) / 100);
  if (!nom || !Number.isFinite(total) || total <= 0 || regle > total) {
    return { ok: false, erreur: "Nom et montant valide requis." };
  }

  try {
    const db = await createClient();
    const { data, error } = await db
      .from("credits_clients")
      .insert({
        client_id: ctx.clientId,
        nom_debiteur: nom.slice(0, 140),
        telephone: (input.telephone ?? "").trim().slice(0, 40),
        type_compte: input.typeCompte,
        montant_total_da: total,
        montant_regle_da: regle,
        date_echeance: input.dateEcheance || null,
        note: (input.note ?? "").trim().slice(0, 400),
        statut: regle >= total ? "solde" : "ouvert",
        reglements: regle > 0 ? [{ montant_da: regle, note: "Avance initiale", at: new Date().toISOString() }] : [],
        cree_par: ctx.authUserId,
      })
      .select("id, nom_debiteur, telephone, type_compte, montant_total_da, montant_regle_da, date_echeance, note, statut, reglements, created_at")
      .single();

    if (error) return { ok: false, erreur: messageUtilisateur(error, "Enregistrement refusé") };
    revalidatePath("/tableau-de-bord");
    revalidatePath("/caisse");
    return { ok: true, entry: mapRow(data as CreditRow) };
  } catch {
    return { ok: false, erreur: "Serveur inaccessible." };
  }
}

export async function payCreditCloud(
  creditId: string,
  montantDa: number,
  note = "",
  mode: ModeReglement = "especes",
  siteId?: string | null,
): Promise<{ ok: boolean; erreur?: string }> {
  const ctx = await getSessionContext();
  if (!ctx || ctx.mode !== "supabase") return { ok: false, erreur: "Session Supabase requise." };
  if (!canUseCredits(ctx.role)) return { ok: false, erreur: "Carnet réservé au comptoir." };
  if (!MODES_REGLEMENT.includes(mode)) return { ok: false, erreur: "Mode de règlement inconnu." };
  // Le site n'est pas décoratif : c'est lui qui rattache (ou non) l'espèce au
  // tiroir du jour. Un identifiant fourni mais mal formé est refusé plutôt
  // qu'ignoré, sinon le règlement compterait hors caisse sans le dire.
  if (siteId != null && siteId !== "" && !UUID_RE.test(siteId)) return { ok: false, erreur: "Site invalide." };
  try {
    const db = await createClient();
    // Seule une espèce rattachée à un site entre dans l'attendu du tiroir :
    // envoyer `p_site_id` avec un règlement carte gonflerait le fond de caisse.
    const siteTiroir = mode === "especes" && siteId ? siteId : null;
    const { error } = await db.rpc("enregistrer_reglement_credit", {
      p_credit_id: creditId,
      p_montant_da: montantDa,
      p_note: note,
      p_mode: mode,
      p_site_id: siteTiroir,
    });
    if (error) return { ok: false, erreur: messageUtilisateur(error, "Règlement refusé") };
    revalidatePath("/tableau-de-bord");
    revalidatePath("/caisse");
    return { ok: true };
  } catch {
    return { ok: false, erreur: "Serveur inaccessible." };
  }
}

/** Annulation / clôture exceptionnelle d'une dette — propriétaire uniquement. */
export async function cancelCreditCloud(creditId: string): Promise<{ ok: boolean; erreur?: string }> {
  const ctx = await getSessionContext();
  if (!ctx || ctx.mode !== "supabase") return { ok: false, erreur: "Session Supabase requise." };
  if (!canManageCreditsAdmin(ctx.role)) {
    return { ok: false, erreur: "Seul le propriétaire peut annuler ou modifier une dette." };
  }
  if (!UUID_RE.test(creditId)) return { ok: false, erreur: "Crédit invalide." };
  try {
    const db = await createClient();
    // RPC 69 et non un `update` direct : le statut d'une dette liée à un
    // ticket ne s'annule pas (il faut un avoir), et l'annulation d'une dette
    // déjà réglée doit être refusée. La RLS ne dit rien de ces règles.
    const { error } = await db.rpc("annuler_credit_client", { p_credit_id: creditId });
    if (error) return { ok: false, erreur: messageUtilisateur(error, "Annulation refusée") };
    revalidatePath("/tableau-de-bord");
    revalidatePath("/caisse");
    return { ok: true };
  } catch {
    return { ok: false, erreur: "Serveur inaccessible." };
  }
}

/** Modification du montant total d'une dette — propriétaire uniquement. */
export async function updateCreditTotalCloud(
  creditId: string,
  nouveauMontantDa: number,
  note?: string,
): Promise<{ ok: boolean; erreur?: string }> {
  const ctx = await getSessionContext();
  if (!ctx || ctx.mode !== "supabase") return { ok: false, erreur: "Session Supabase requise." };
  if (!canManageCreditsAdmin(ctx.role)) {
    return { ok: false, erreur: "Seul le propriétaire peut modifier le montant d’une dette." };
  }
  if (!UUID_RE.test(creditId)) return { ok: false, erreur: "Crédit invalide." };
  const total = Math.round(Number(nouveauMontantDa) * 100) / 100;
  if (!Number.isFinite(total) || total <= 0) return { ok: false, erreur: "Montant invalide." };
  if (note !== undefined && note.trim().length > 400) return { ok: false, erreur: "Note trop longue (400 caractères maximum)." };
  try {
    const db = await createClient();
    // Une seule RPC verrouille la ligne (`for update`) : lire puis écrire en
    // deux appels laissait une fenêtre où un règlement concurrent était écrasé
    // par un total calculé sur une valeur périmée.
    const { error } = await db.rpc("modifier_total_credit_client", {
      p_credit_id: creditId,
      p_nouveau_total_da: total,
      ...(note !== undefined ? { p_note: note.trim() } : {}),
    });
    if (error) return { ok: false, erreur: messageUtilisateur(error, "Modification refusée") };
    revalidatePath("/tableau-de-bord");
    revalidatePath("/caisse");
    return { ok: true };
  } catch {
    return { ok: false, erreur: "Serveur inaccessible." };
  }
}
