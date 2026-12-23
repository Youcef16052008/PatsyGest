"use server";

import { revalidatePath } from "next/cache";
import { canManageCreditsAdmin, canUseCredits, getSessionContext } from "./auth";
import type { CreditAccountType, CreditEntry, CreditPaymentEntry } from "./credits";
import { messageUtilisateur } from "./erreurs-db";
import { createClient } from "./supabase/server";
import { resolveDefaultSiteId } from "./workspace-read";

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

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export type ModeReglement = "especes" | "carte" | "mobile" | "cheque_virement";
const CREDIT_PAYMENT_MODES = new Set(["especes", "carte", "mobile", "cheque_virement"]);

export async function createCreditCloud(input: {
  nomDebiteur: string;
  telephone?: string;
  typeCompte: CreditAccountType;
  montantTotalDa: number;
  montantRegleDa?: number;
  dateEcheance?: string | null;
  note?: string;
  siteId?: string | null;
  modeReglementInitial?: "especes" | "carte" | "mobile" | "cheque_virement";
}): Promise<{ ok: boolean; entry?: CreditEntry; erreur?: string }> {
  const ctx = await getSessionContext();
  if (!ctx || ctx.mode !== "supabase") return { ok: false, erreur: "Session expirée. Veuillez vous reconnecter." };
  if (!canUseCredits(ctx.role)) return { ok: false, erreur: "Carnet réservé au comptoir." };

  const nom = input.nomDebiteur.trim();
  const total = Math.round(Number(input.montantTotalDa) * 100) / 100;
  const regle = Math.max(0, Math.round((Number(input.montantRegleDa) || 0) * 100) / 100);
  if (input.typeCompte !== "particulier" && input.typeCompte !== "cafe_entreprise") {
    return { ok: false, erreur: "Type de compte invalide." };
  }
  if (!nom || !Number.isFinite(total) || total <= 0 || total > 100_000_000 || regle > total) {
    return { ok: false, erreur: "Nom et montant valide requis." };
  }
  const dateEcheance = input.dateEcheance?.trim() || null;
  if (dateEcheance && !ISO_DATE_RE.test(dateEcheance)) {
    return { ok: false, erreur: "Date d’échéance invalide (AAAA-MM-JJ attendu)." };
  }
  const rawSiteId = input.siteId && UUID_RE.test(input.siteId.trim()) ? input.siteId.trim() : null;
  const modeInitial =
    input.modeReglementInitial && CREDIT_PAYMENT_MODES.has(input.modeReglementInitial)
      ? input.modeReglementInitial
      : "especes";

  try {
    const db = await createClient();
    const resolvedSiteId =
      regle > 0
        ? await resolveDefaultSiteId(db, ctx.clientId, rawSiteId)
        : rawSiteId;
    if (regle > 0 && !resolvedSiteId) {
      return { ok: false, erreur: "Aucune boutique configurée pour enregistrer l’avance initiale." };
    }
    const { data, error } = await db
      .from("credits_clients")
      .insert({
        client_id: ctx.clientId,
        nom_debiteur: nom.slice(0, 140),
        telephone: (input.telephone ?? "").trim().slice(0, 40),
        type_compte: input.typeCompte,
        montant_total_da: total,
        montant_regle_da: regle,
        date_echeance: dateEcheance,
        note: (input.note ?? "").trim().slice(0, 400),
        statut: regle >= total ? "solde" : "ouvert",
        reglements:
          regle > 0
            ? [
                {
                  montant_da: regle,
                  mode: modeInitial,
                  ...(resolvedSiteId ? { site_id: resolvedSiteId } : {}),
                  note: "Avance initiale",
                  at: new Date().toISOString(),
                },
              ]
            : [],
        cree_par: ctx.authUserId,
      })
      .select("id, nom_debiteur, telephone, type_compte, montant_total_da, montant_regle_da, date_echeance, note, statut, reglements, created_at")
      .single();

    if (error) return { ok: false, erreur: messageUtilisateur(error, "Enregistrement refusé") };
    revalidatePath("/tableau-de-bord");
    revalidatePath("/caisse");
    revalidatePath("/cloture");
    return { ok: true, entry: mapRow(data as CreditRow) };
  } catch {
    return { ok: false, erreur: "Serveur inaccessible." };
  }
}

export async function payCreditCloud(
  creditId: string,
  montantDa: number,
  note = "",
  mode: "especes" | "carte" | "mobile" | "cheque_virement" = "especes",
  siteId?: string | null,
): Promise<{ ok: boolean; erreur?: string }> {
  const ctx = await getSessionContext();
  if (!ctx || ctx.mode !== "supabase") return { ok: false, erreur: "Session expirée. Veuillez vous reconnecter." };
  if (!canUseCredits(ctx.role)) return { ok: false, erreur: "Carnet réservé au comptoir." };
  if (!UUID_RE.test(creditId)) return { ok: false, erreur: "Crédit invalide." };
  const amount = Math.round(Number(montantDa) * 100) / 100;
  if (!Number.isFinite(amount) || amount <= 0 || amount > 100_000_000) {
    return { ok: false, erreur: "Montant invalide." };
  }
  if (!CREDIT_PAYMENT_MODES.has(mode)) {
    return { ok: false, erreur: "Mode de règlement invalide (espèces, carte, BaridiMob ou virement)." };
  }
  const cleanSiteId = siteId && UUID_RE.test(siteId.trim()) ? siteId.trim() : null;
  if (!cleanSiteId) {
    return {
      ok: false,
      erreur: "Boutique obligatoire pour enregistrer un règlement de crédit dans le tiroir actif.",
    };
  }
  try {
    const db = await createClient();
    const { error } = await db.rpc("enregistrer_reglement_credit", {
      p_credit_id: creditId,
      p_montant_da: amount,
      p_note: note.trim().slice(0, 200),
      p_mode: mode,
      p_site_id: cleanSiteId,
    });
    if (error) {
      if (error.code === "P0001") return { ok: false, erreur: messageUtilisateur(error, "Opération refusée") };
      return { ok: false, erreur: messageUtilisateur(error, "Règlement refusé") };
    }
    revalidatePath("/tableau-de-bord");
    revalidatePath("/caisse");
    revalidatePath("/cloture");
    return { ok: true };
  } catch {
    return { ok: false, erreur: "Serveur inaccessible." };
  }
}

/** Annulation / clôture exceptionnelle d'une dette — propriétaire uniquement (RPC atomique FOR UPDATE). */
export async function cancelCreditCloud(creditId: string): Promise<{ ok: boolean; erreur?: string }> {
  const ctx = await getSessionContext();
  if (!ctx || ctx.mode !== "supabase") return { ok: false, erreur: "Session expirée. Veuillez vous reconnecter." };
  if (!canManageCreditsAdmin(ctx.role)) {
    return { ok: false, erreur: "Seul le propriétaire peut annuler ou modifier une dette." };
  }
  if (!UUID_RE.test(creditId)) return { ok: false, erreur: "Crédit invalide." };
  try {
    const db = await createClient();
    const { error } = await db.rpc("annuler_credit_client", {
      p_credit_id: creditId,
    });
    if (error) {
      if (error.code === "P0001") return { ok: false, erreur: messageUtilisateur(error, "Opération refusée") };
      return { ok: false, erreur: messageUtilisateur(error, "Annulation refusée") };
    }
    revalidatePath("/tableau-de-bord");
    revalidatePath("/caisse");
    revalidatePath("/cloture");
    return { ok: true };
  } catch {
    return { ok: false, erreur: "Serveur inaccessible." };
  }
}

/** Modification du montant total d'une dette — propriétaire uniquement (RPC atomique FOR UPDATE). */
export async function updateCreditTotalCloud(
  creditId: string,
  nouveauMontantDa: number,
  note?: string,
): Promise<{ ok: boolean; erreur?: string }> {
  const ctx = await getSessionContext();
  if (!ctx || ctx.mode !== "supabase") return { ok: false, erreur: "Session expirée. Veuillez vous reconnecter." };
  if (!canManageCreditsAdmin(ctx.role)) {
    return { ok: false, erreur: "Seul le propriétaire peut modifier le montant d’une dette." };
  }
  if (!UUID_RE.test(creditId)) return { ok: false, erreur: "Crédit invalide." };
  const total = Math.round(Number(nouveauMontantDa) * 100) / 100;
  if (!Number.isFinite(total) || total <= 0 || total > 100_000_000) {
    return { ok: false, erreur: "Montant invalide." };
  }
  try {
    const db = await createClient();
    const { error } = await db.rpc("modifier_total_credit_client", {
      p_credit_id: creditId,
      p_nouveau_total_da: total,
      p_note: note !== undefined ? note.trim().slice(0, 400) : null,
    });
    if (error) {
      if (error.code === "P0001") return { ok: false, erreur: messageUtilisateur(error, "Opération refusée") };
      return { ok: false, erreur: messageUtilisateur(error, "Modification refusée") };
    }
    revalidatePath("/tableau-de-bord");
    revalidatePath("/caisse");
    return { ok: true };
  } catch {
    return { ok: false, erreur: "Serveur inaccessible." };
  }
}
