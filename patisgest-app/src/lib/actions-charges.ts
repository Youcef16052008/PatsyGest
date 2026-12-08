"use server";

import { revalidatePath } from "next/cache";
import { canWrite, getSessionContext } from "./auth";
import { estProprietaireSeul } from "./permissions";
import { messageUtilisateur } from "./erreurs-db";
import { createClient } from "./supabase/server";
import { resolveDefaultSiteId } from "./workspace-read";

export type ChargeFactureState = { erreur?: string; succes?: string; id?: string };

const CATEGORIES_AUTORISEES = new Set(["gaz", "electricite", "eau", "loyer", "autre"]);
const SOURCES_AUTORISEES = new Set(["photo_ia", "manuel"]);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function texte(fd: FormData, cle: string, max: number): string {
  return String(fd.get(cle) ?? "").trim().slice(0, max);
}

function validerChargeInput(fd: FormData) {
  const categorie = texte(fd, "categorie", 30);
  if (!CATEGORIES_AUTORISEES.has(categorie)) {
    throw new Error("Catégorie de facture invalide (gaz, électricité, eau, loyer ou autre).");
  }
  const organisme = texte(fd, "organisme", 120);
  if (!organisme) {
    throw new Error("Indiquez l'organisme ou le fournisseur (ex : Sonelgaz, SEAAL).");
  }
  const montantDa = Number(String(fd.get("montantDa") ?? "").replace(",", "."));
  if (!Number.isFinite(montantDa) || montantDa <= 0 || montantDa > 100_000_000) {
    throw new Error("Indiquez un montant en DA positif et cohérent.");
  }
  const dateFacture = texte(fd, "dateFacture", 10);
  if (!DATE_RE.test(dateFacture)) {
    throw new Error("Date de facture invalide (format AAAA-MM-JJ requis).");
  }
  const reference = texte(fd, "reference", 80);
  const periode = texte(fd, "periode", 80);
  const noteBrute = texte(fd, "note", 500);
  const note = noteBrute.length > 0 ? noteBrute : null;
  const rawSiteId = texte(fd, "siteId", 64);
  const siteId = rawSiteId && UUID_RE.test(rawSiteId) ? rawSiteId : null;
  const rawSource = texte(fd, "source", 20);
  const source = SOURCES_AUTORISEES.has(rawSource) ? rawSource : "manuel";

  return {
    categorie,
    organisme,
    montantDa: Math.round(montantDa * 100) / 100,
    dateFacture,
    reference,
    periode,
    note,
    siteId,
    source,
  };
}

function erreurCharge(error: { code?: string | null; message: string }, contexte: string): string {
  if (error.code === "42P01" || error.code === "PGRST205") {
    return "Table charges_factures absente en base : appliquez la migration 64 pour enregistrer les factures de charges.";
  }
  if (error.code === "42501") {
    return "Votre rôle n'autorise pas cette opération sur les factures de charges.";
  }
  return messageUtilisateur(error, contexte);
}

/** Enregistre une facture de charge (gaz, électricité, eau, loyer, autre) en base Supabase. */
export async function createExpenseBillAction(
  _prev: ChargeFactureState,
  formData: FormData,
): Promise<ChargeFactureState> {
  const ctx = await getSessionContext();
  if (!ctx || !canWrite(ctx.role)) {
    return { erreur: "Accès refusé : rôle propriétaire ou laboratoire requis." };
  }
  if (ctx.mode !== "supabase") {
    return { erreur: "Enregistrement SQL indisponible en mode démonstration." };
  }

  let input;
  try {
    input = validerChargeInput(formData);
  } catch (e) {
    return { erreur: e instanceof Error ? e.message : "Saisie de facture invalide." };
  }

  try {
    const supabase = await createClient();
    // La RPC exige un site : sans champ (ou valeur mal formée) on retombe sur
    // la boutique par défaut, comme la réception de lot, plutôt que d'inventer
    // une facture rattachée à aucune caisse.
    const siteId = input.siteId ?? (await resolveDefaultSiteId(supabase, ctx.clientId, null));
    if (!siteId) return { erreur: "Aucun site configuré : créez une boutique avant d'enregistrer une facture." };
    /* RPC 69 : le site est vérifié dans la base (même établissement ET site
       autorisé pour ce membre) et la date par défaut est celle d'Alger, pas
       celle du serveur. Un INSERT direct laissait ces deux règles au client. */
    const { data, error } = await supabase
      .rpc("creer_charge_facture", {
        p_site_id: siteId,
        p_date_facture: input.dateFacture,
        p_categorie: input.categorie,
        p_organisme: input.organisme,
        p_reference: input.reference ?? "",
        p_periode: input.periode ?? "",
        p_montant_da: input.montantDa,
        p_note: input.note ?? null,
        p_source: input.source,
      })
      .single();

    if (error) return { erreur: erreurCharge(error, "Impossible d'enregistrer la facture de charge") };
    revalidatePath("/stocks");
    revalidatePath("/tableau-de-bord");
    return {
      succes: `Facture ${input.organisme} (${input.montantDa.toLocaleString("fr-FR")} DA) enregistrée dans vos charges.`,
      id: (data as { id?: string } | null)?.id,
    };
  } catch {
    return { erreur: "Base de données indisponible pour enregistrer cette facture." };
  }
}

/** Modifie une facture de charge existante (propriétaire uniquement). */
export async function updateExpenseBillAction(
  _prev: ChargeFactureState,
  formData: FormData,
): Promise<ChargeFactureState> {
  const ctx = await getSessionContext();
  if (!ctx || !estProprietaireSeul(ctx.role)) {
    return { erreur: "Accès refusé : seul le propriétaire peut modifier une facture de charge." };
  }
  if (ctx.mode !== "supabase") {
    return { erreur: "Modification SQL indisponible en mode démonstration." };
  }

  const id = texte(formData, "id", 64);
  if (!UUID_RE.test(id)) {
    return { erreur: "Identifiant de facture invalide." };
  }

  let input;
  try {
    input = validerChargeInput(formData);
  } catch (e) {
    return { erreur: e instanceof Error ? e.message : "Saisie de facture invalide." };
  }

  try {
    const supabase = await createClient();
    const { data, error } = await supabase
      .from("charges_factures")
      .update({
        site_id: input.siteId,
        date_facture: input.dateFacture,
        categorie: input.categorie,
        organisme: input.organisme,
        reference: input.reference,
        periode: input.periode,
        montant_da: input.montantDa,
        note: input.note,
      })
      .eq("id", id)
      .eq("client_id", ctx.clientId)
      .select("id");

    if (error) return { erreur: erreurCharge(error, "Impossible de modifier cette facture") };
    if (!data || data.length === 0) return { erreur: "Facture de charge introuvable." };
    revalidatePath("/stocks");
    revalidatePath("/tableau-de-bord");
    return { succes: `Facture ${input.organisme} mise à jour.`, id };
  } catch {
    return { erreur: "Base de données indisponible pour modifier cette facture." };
  }
}

/** Supprime une facture de charge (propriétaire uniquement). */
export async function deleteExpenseBillAction(
  _prev: ChargeFactureState,
  formData: FormData,
): Promise<ChargeFactureState> {
  const ctx = await getSessionContext();
  if (!ctx || !estProprietaireSeul(ctx.role)) {
    return { erreur: "Accès refusé : seul le propriétaire peut supprimer une facture de charge." };
  }
  if (ctx.mode !== "supabase") {
    return { erreur: "Suppression SQL indisponible en mode démonstration." };
  }

  const id = texte(formData, "id", 64);
  if (!UUID_RE.test(id)) {
    return { erreur: "Identifiant de facture invalide." };
  }

  try {
    const supabase = await createClient();
    const { data, error } = await supabase
      .from("charges_factures")
      .delete()
      .eq("id", id)
      .eq("client_id", ctx.clientId)
      .select("id");

    if (error) return { erreur: erreurCharge(error, "Impossible de supprimer cette facture") };
    if (!data || data.length === 0) return { erreur: "Facture de charge introuvable." };
    revalidatePath("/stocks");
    revalidatePath("/tableau-de-bord");
    return { succes: "Facture supprimée.", id };
  } catch {
    return { erreur: "Base de données indisponible pour supprimer cette facture." };
  }
}
