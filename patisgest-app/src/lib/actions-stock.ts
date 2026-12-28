"use server";

import { revalidatePath } from "next/cache";
import { canManagePrices, canWrite, getSessionContext } from "./auth";
import { requireAuthorizedContext } from "./server-guard";
import { messageUtilisateur } from "./erreurs-db";
import { evaluateEmployeePriceSubmission } from "./owner-price-guard";
import { createClient } from "./supabase/server";
import { resolveDefaultSiteId } from "./workspace-read";
import { parseArticleInput, parseReceptionInput, parseTransferInput } from "./stock-input";
import { convertStockUnitQuantityAndPrice, normalizeStockUnit } from "./document-photo-normalizer";
import { dateIsoValide, jourLocal } from "./workspace-data";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type StockState = { erreur?: string; succes?: string; duplicate?: boolean };

function message(error: { code?: string | null; message: string }): string {
  if (error.code === "23505") return "Ce code article existe déjà pour votre pâtisserie.";
  if (error.code === "42501") return "Votre rôle n'autorise pas cette écriture.";
  if (error.code === "23514") return "Quantité invalide : le stock ne peut pas être négatif.";
  return messageUtilisateur(error, "Enregistrement refusé");
}

/** Création d'un article — session réelle exigée, rôle propriétaire ou labo, RLS côté serveur. */
export async function createArticle(_prev: StockState, formData: FormData): Promise<StockState> {
  const ctx = await getSessionContext();
  if (!ctx || !canWrite(ctx.role)) return { erreur: "Accès refusé : rôle propriétaire ou laboratoire requis." };
  if (ctx.mode !== "supabase") return { erreur: "Session expirée. Veuillez vous reconnecter." };

  let input;
  try {
    input = parseArticleInput(formData);
  } catch (e) {
    return { erreur: e instanceof Error ? e.message : "Saisie invalide." };
  }

  const isOwner = canManagePrices(ctx.role);
  const suggestedTtc = Number(formData.get("prix_ttc") ?? 0);
  let insertedId: string | null = null;
  try {
    const supabase = await createClient();
    const rpcRes = await supabase.rpc("creer_article_catalogue", {
      p_code: input.code,
      p_nom: input.nom,
      p_niveau: input.niveau,
      p_unite: input.unite,
      p_seuil: input.seuil,
      p_pv_ht: isOwner ? input.pv_ht : 0,
      p_tva: isOwner ? input.tva : 0,
      p_allergenes: input.allergenes,
      p_traces: input.traces,
      p_origine: input.niveau === "produit" ? "revente" : null,
    });
    if (rpcRes.error) {
      if (rpcRes.error.code === "PGRST202" || rpcRes.error.code === "42883") {
        // Repli pré-migration 68 (sans RETURNING pour labo afin de respecter labo_sans_finance)
        const fallbackId = crypto.randomUUID();
        const { error: insErr } = await supabase.from("articles").insert({
          id: fallbackId,
          client_id: ctx.clientId,
          code: input.code,
          nom: input.nom,
          niveau: input.niveau,
          ...(input.niveau === "produit" ? { origine: "revente" } : {}),
          unite: input.unite,
          seuil: input.seuil,
          pv_ht: isOwner ? input.pv_ht : 0,
          tva: isOwner ? input.tva : 0,
          allergenes: input.allergenes,
          traces: input.traces,
        });
        if (insErr) return { erreur: message(insErr) };
        insertedId = fallbackId;
      } else {
        if (rpcRes.error.code === "P0001") return { erreur: messageUtilisateur(rpcRes.error, "Opération refusée") };
        return { erreur: message(rpcRes.error) };
      }
    } else {
      insertedId = (rpcRes.data as { id?: string } | null)?.id ?? null;
    }

    let notifFailed = false;
    if (!isOwner && Number.isFinite(suggestedTtc) && suggestedTtc > 0 && insertedId) {
      const alert = evaluateEmployeePriceSubmission({
        cibleType: "article",
        cibleId: insertedId,
        nomProduit: input.nom,
        categorie: input.niveau === "produit" ? "gateau_entier" : "autre",
        prixSaisiDa: Math.round(suggestedTtc * 100) / 100,
        coutEstimeDa: null,
        auteurNom: ctx.nom.split(" (")[0],
        auteurRole: ctx.role,
      });
      if (alert) {
        const { error: notifError } = await supabase.from("notifications_patron").insert({
          client_id: ctx.clientId,
          type: alert.type,
          severite: alert.severite,
          cible_type: "article",
          cible_id: insertedId,
          nom_produit: alert.nomProduit,
          categorie: alert.categorie,
          prix_saisi_da: alert.prixSaisiDa,
          cout_estime_da: alert.coutEstimeDa,
          prix_conseille_da: alert.prixConseilleDa,
          auteur_id: ctx.authUserId,
          auteur_nom: alert.auteurNom,
          message: alert.message,
        });
        if (notifError) notifFailed = true;
      }
    }
    revalidatePath("/stocks");
    revalidatePath("/tableau-de-bord");
    revalidatePath("/production");
    revalidatePath("/caisse");
    revalidatePath("/recettes");
    if (!isOwner && Number.isFinite(suggestedTtc) && suggestedTtc > 0) {
      return {
        succes: notifFailed
          ? `Article « ${input.nom} » créé sans prix, mais l’alerte de prix suggéré n’a pas pu être transmise au propriétaire : prévenez-le directement.`
          : `Article « ${input.nom} » créé (prix suggéré ${Math.round(suggestedTtc)} DA envoyé au propriétaire — non vendable en caisse avant validation).`,
      };
    }
    return { succes: `Article « ${input.nom} » créé${!isOwner ? " (sans prix tant que le propriétaire ne l’a pas validé)" : ""}.` };
  } catch {
    return { erreur: "Impossible de joindre votre espace pour le moment. Réessayez dans un instant." };
  }
}

/** Réception de lot atomique (lot + mouvement) via la fonction RPC de la base. */
export async function receiveLot(_prev: StockState, formData: FormData): Promise<StockState> {
  const ctx = await getSessionContext();
  if (!ctx || !canWrite(ctx.role)) return { erreur: "Accès refusé : rôle propriétaire ou laboratoire requis." };
  if (ctx.mode !== "supabase") return { erreur: "Session expirée. Veuillez vous reconnecter." };

  const supabase = await createClient();
  const rawSiteId = String(formData.get("siteId") ?? "").trim();
  const resolvedSiteId = await resolveDefaultSiteId(supabase, ctx.clientId, rawSiteId);
  if (resolvedSiteId && resolvedSiteId !== rawSiteId) {
    formData.set("siteId", resolvedSiteId);
  }

  let input;
  try {
    input = parseReceptionInput(formData);
  } catch (e) {
    return { erreur: e instanceof Error ? e.message : "Saisie invalide." };
  }

  try {
    const { error } = await supabase.rpc("receptionner_lot", {
      p_article_id: input.articleId,
      p_site_id: input.siteId,
      p_numero: input.numero,
      p_qte: input.qte,
      p_pu: input.pu,
      p_dlc: input.dlc,
      p_fournisseur_id: input.fournisseurId,
      p_ref: input.ref,
    });
    if (error) return { erreur: message(error) };
  } catch {
    return { erreur: "Impossible de joindre votre espace pour le moment. Réessayez dans un instant." };
  }

  revalidatePath("/stocks");
  revalidatePath("/tableau-de-bord");
  revalidatePath("/production");
  revalidatePath("/caisse");
  revalidatePath("/simulation");
  revalidatePath("/recettes");
  return { succes: `Lot ${input.numero} réceptionné (${input.qte}).` };
}

export type TransferState = { erreur?: string; succes?: string };

/**
 * Transfert de stock réel : FEFO au départ, lots miroirs à l'arrivée
 * (meme numero, DLC, PU), deux mouvements — tout dans une transaction
 * SQL (RPC transferer_article). Le stock insuffisant est refusé.
 *
 * B-007 : le formulaire fournit une `clientRef`. Si elle est présente, on
 * appelle `transferer_article_ref` (migration 37), qui rejoue le transfert en
 * cas de double envoi. Repli sur `transferer_article` (6 paramètres) si la RPC
 * n'est pas encore installée sur la base.
 */
export async function transferReal(_prev: TransferState, formData: FormData): Promise<TransferState> {
  const ctx = await getSessionContext();
  if (!ctx) return { erreur: "Session requise." };
  if (ctx.mode !== "supabase") return { erreur: "Session expirée. Veuillez vous reconnecter." };
  if (!canWrite(ctx.role)) return { erreur: "Réservé aux rôles propriétaire et labo." };

  let input;
  try {
    input = parseTransferInput(formData);
  } catch (e) {
    return { erreur: e instanceof Error ? e.message : "Saisie invalide." };
  }

  const responsableRaw = String(formData.get("responsable") ?? "").trim();
  if (responsableRaw.length > 80) {
    return { erreur: "Responsable : 80 caractères maximum." };
  }
  const demandesRaw = String(formData.get("demandesIds") ?? "").trim();
  const demandesIds = demandesRaw
    ? demandesRaw.split(",").map((s) => s.trim()).filter((s) => /^[0-9a-f-]{36}$/i.test(s))
    : [];
  const clientRef = String(formData.get("clientRef") ?? "").trim();
  if (clientRef.length > 64) {
    return { erreur: "Référence de transfert trop longue (64 caractères maximum)." };
  }

  try {
    const supabase = await createClient();
    const params = {
      p_article_id: input.articleId,
      p_from_site_id: input.fromSiteId,
      p_to_site_id: input.toSiteId,
      p_qte: input.qte,
      p_motif: input.motif,
      ...(responsableRaw ? { p_responsable: responsableRaw } : {}),
    };
    let rpcRes = clientRef
      ? await supabase.rpc("transferer_article_ref", { ...params, p_client_ref: clientRef })
      : await supabase.rpc("transferer_article", params);
    // Repli : la RPC idempotente (migration 37) pas encore installée sur cette base.
    if (rpcRes.error && (rpcRes.error.code === "PGRST202" || rpcRes.error.code === "42883")) {
      rpcRes = await supabase.rpc("transferer_article", params);
    }
    // Repli historique : schéma ancien sans paramètre `responsable`.
    if (rpcRes.error && (rpcRes.error.code === "PGRST202" || rpcRes.error.code === "42883") && responsableRaw) {
      rpcRes = await supabase.rpc("transferer_article", {
        p_article_id: input.articleId,
        p_from_site_id: input.fromSiteId,
        p_to_site_id: input.toSiteId,
        p_qte: input.qte,
        p_motif: [input.motif, `Resp. ${responsableRaw}`].filter(Boolean).join(" · ").slice(0, 120),
      });
    }
    const { data, error } = rpcRes;
    if (error) {
      if (error.code === "P0001") return { erreur: messageUtilisateur(error, "Opération refusée") };
      if (error.code === "42501") return { erreur: "Votre rôle n'autorise pas ce transfert." };
      return { erreur: messageUtilisateur(error, "Transfert refusé") };
    }
    const r = data as { transfert_id?: string; ref?: string; lots?: number } | null;
    let demandesNonMisesAJour = false;
    if (demandesIds.length > 0) {
      if (!r?.transfert_id) demandesNonMisesAJour = true;
      else {
        try {
        const suivi = await supabase.rpc("traiter_demandes_reassort", {
          p_ids: demandesIds,
          p_statut: "transferee",
          p_transfert_id: r.transfert_id,
        });
        demandesNonMisesAJour = Boolean(suivi.error);
        } catch { demandesNonMisesAJour = true; }
      }
    }
    revalidatePath("/transferts");
    revalidatePath("/planning");
    revalidatePath("/production");
    revalidatePath("/stocks");
    if (demandesNonMisesAJour) return { erreur: `Transfert ${r?.ref ?? ""} effectué, mais demandes non mises à jour. Ne recommencez pas le transfert ; vérifiez le suivi.` };
    return {
      succes:
        `Transfert enregistré (${r?.ref}) — ${r?.lots ?? 0} lot(s) éligible(s) déplacé(s) en FEFO` +
        (responsableRaw ? ` · responsable : ${responsableRaw}.` : "."),
    };
  } catch {
    return { erreur: "Impossible de joindre votre espace pour le moment. Réessayez dans un instant." };
  }
}

/**
 * Permet au propriétaire et au laboratoire de régler le seuil minimum d'alerte
 * d'un article directement depuis Stocks ou Achats.
 */
export async function updateArticleAlertAction(
  _prev: StockState,
  formData: FormData,
): Promise<StockState> {
  const ctx = await getSessionContext();
  if (!ctx || !canWrite(ctx.role)) {
    return { erreur: "Accès refusé : rôle propriétaire ou laboratoire requis." };
  }
  if (ctx.mode !== "supabase") return { erreur: "Session expirée. Veuillez vous reconnecter." };
  const articleId = String(formData.get("articleId") ?? "").trim();
  const seuil = Number(formData.get("seuil"));
  if (!articleId || !Number.isFinite(seuil) || seuil < 0 || seuil > 1e8) {
    return { erreur: "Article ou seuil minimum invalide (nombre positif ou nul attendu)." };
  }
  const alerteJoursRaw = formData.get("alerteJours");
  let alerteJours: number | null = null;
  if (alerteJoursRaw !== null && String(alerteJoursRaw).trim() !== "") {
    const parsed = Number(alerteJoursRaw);
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 365) {
      return { erreur: "Délai d’alerte DLC invalide (entier entre 0 et 365 jours attendu)." };
    }
    alerteJours = Math.round(parsed);
  }
  const cleanSeuil = Math.round(seuil * 10000) / 10000;
  try {
    const supabase = await createClient();
    const rpcRes = await supabase.rpc("definir_alerte_article", {
      p_article_id: articleId,
      p_seuil: cleanSeuil,
      p_alerte_jours: alerteJours,
    });
    if (rpcRes.error) {
      // Repli pré-migration 63 : RPC pas encore installée sur la base.
      if (rpcRes.error.code === "42883" || rpcRes.error.code === "PGRST202") {
        const { error } = await supabase
          .from("articles")
          .update({ seuil: cleanSeuil })
          .eq("client_id", ctx.clientId)
          .eq("id", articleId);
        if (error) return { erreur: message(error) };
      } else {
        if (rpcRes.error.code === "P0001") return { erreur: messageUtilisateur(rpcRes.error, "Opération refusée") };
        return { erreur: message(rpcRes.error) };
      }
    }
  } catch {
    return { erreur: "Impossible de joindre votre espace pour le moment. Réessayez dans un instant." };
  }
  revalidatePath("/stocks");
  revalidatePath("/achats");
  revalidatePath("/tableau-de-bord");
  return { succes: "Seuil d’alerte enregistré." };
}

/**
 * Mise en production du jour (gâteaux, tartes, viennoiseries) -> alimente directement
 * le stock Boutique pour la caisse, réservée au propriétaire et au laboratoire.
 */
export async function recordDailyProductionAction(
  _prev: StockState,
  formData: FormData,
): Promise<StockState> {
  const ctx = await getSessionContext();
  if (!ctx || !canWrite(ctx.role)) {
    return { erreur: "Accès refusé : la production du jour est réservée au propriétaire et au laboratoire." };
  }
  if (ctx.mode !== "supabase") return { erreur: "Session expirée. Veuillez vous reconnecter." };

  const articleId = String(formData.get("articleId") ?? "").trim();
  const rawSiteId = String(formData.get("siteId") ?? "").trim();
  const qty = Number(formData.get("qty"));
  const dlc = String(formData.get("dlc") ?? "").trim();
  const waveSlot = String(formData.get("waveSlot") ?? "").trim().slice(0, 12);
  const deductRaw = String(formData.get("deductRawMaterials") ?? "0") === "1";
  const dateRaw = String(formData.get("date") ?? "").trim() || jourLocal();
  const clientRefRaw = String(formData.get("clientRef") ?? "").trim().slice(0, 64);

  if (!UUID_RE.test(articleId) || !Number.isFinite(qty) || qty <= 0 || qty > 1e6) {
    return { erreur: "Produit ou quantité invalide." };
  }
  if (!dateIsoValide(dateRaw)) {
    return { erreur: "Date de production invalide (format AAAA-MM-JJ attendu)." };
  }
  if (dlc && !dateIsoValide(dlc)) {
    return { erreur: "DLC invalide (format AAAA-MM-JJ attendu)." };
  }

  const cleanQty = Math.round(qty * 10000) / 10000;
  try {
    const supabase = await createClient();
    const siteId = await resolveDefaultSiteId(supabase, ctx.clientId, rawSiteId);
    if (!siteId) {
      return { erreur: "Impossible de préparer le site boutique par défaut." };
    }

    const { data, error } = await supabase.rpc("produire_lot_du_jour", {
      p_article_id: articleId,
      p_site_id: siteId,
      p_qte: cleanQty,
      p_date_production: dateRaw,
      p_dlc: dlc || null,
      p_deduire_matieres: deductRaw,
      p_wave_slot: waveSlot,
      p_client_ref: clientRefRaw || null,
    });
    if (error) {
      if (error.code === "PGRST202" || error.code === "42883") {
        return {
          erreur: "Votre espace doit être mis à jour pour enregistrer la production du jour.",
        };
      }
      if (error.code === "P0001") return { erreur: messageUtilisateur(error, "Opération refusée") };
      return { erreur: message(error) };
    }

    const res = data as { via_of?: boolean; deduit_matieres?: boolean; duplicate?: boolean; numero?: string } | null;
    const viaOf = Boolean(res?.via_of ?? res?.deduit_matieres);
    revalidatePath("/production");
    revalidatePath("/caisse");
    revalidatePath("/stocks");
    revalidatePath("/tableau-de-bord");
    if (res?.duplicate) {
      return {
        succes: `Fournée ${waveSlot || "du jour"} déjà enregistrée (${res.numero ?? "lot"}) — aucun doublon créé.`,
        duplicate: true,
      };
    }
    return {
      succes: viaOf
        ? `Fournée ${waveSlot || "du jour"} : ${qty} ajouté(s) en boutique avec déduction FEFO des matières ✓`
        : `Fournée ${waveSlot || "du jour"} : ${qty} ajouté(s) en boutique (lot ${res?.numero ?? "créé"}).`,
    };
  } catch {
    return { erreur: "Impossible de joindre votre espace pour le moment. Réessayez dans un instant." };
  }
}

/**
 * Retire du comptoir les gâteaux restants (invendus de la veille ou abîmés).
 * Autorisé pour le Propriétaire et le Laboratoire : met qte_rest à 0 et bloque
 * les lots Boutique correspondants afin qu'ils disparaissent de la Caisse rapide.
 */
export async function discardBoutiqueStockAction(
  _prev: StockState,
  formData: FormData,
): Promise<StockState> {
  const ctx = await getSessionContext();
  if (!ctx || !canWrite(ctx.role)) {
    return { erreur: "Accès refusé : le retrait des gâteaux est réservé au propriétaire et au laboratoire." };
  }
  if (ctx.mode !== "supabase") return { erreur: "Session expirée. Veuillez vous reconnecter." };
  const articleId = String(formData.get("articleId") ?? "").trim();
  const siteId = String(formData.get("siteId") ?? "").trim();
  if (!articleId) return { erreur: "Produit introuvable." };
  const validSiteId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(siteId)
    ? siteId
    : null;
  try {
    const supabase = await createClient();
    const rpcRes = await supabase.rpc("retirer_stock_boutique_perte", {
      p_article_id: articleId,
      p_site_id: validSiteId,
      p_motif: "Invendus / retrait comptoir",
    });
    if (rpcRes.error) {
      // Repli pré-migration 63 : RPC pas encore installée sur la base.
      if (rpcRes.error.code === "42883" || rpcRes.error.code === "PGRST202") {
        let query = supabase
          .from("lots")
          .update({ qte_rest: 0, bloque: true })
          .eq("client_id", ctx.clientId)
          .eq("article_id", articleId)
          .gt("qte_rest", 0);
        if (validSiteId) {
          query = query.eq("site_id", validSiteId);
        }
        const { error } = await query;
        if (error) return { erreur: message(error) };
      } else {
        if (rpcRes.error.code === "P0001") return { erreur: messageUtilisateur(rpcRes.error, "Opération refusée") };
        return { erreur: message(rpcRes.error) };
      }
    }
  } catch {
    return { erreur: "Impossible de joindre votre espace pour le moment. Réessayez dans un instant." };
  }
  revalidatePath("/production");
  revalidatePath("/caisse");
  revalidatePath("/stocks");
  revalidatePath("/tableau-de-bord");
  return { succes: "Gâteaux retirés du comptoir et enregistrés en perte." };
}

type AutoStockDocItemInput = {
  designation: string;
  quantity: number;
  unit: string;
  unitPriceDa: number;
  matchedArticleId: string | null;
  shouldCreateArticle: boolean;
};

function normNameKey(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Réception automatique en stock depuis une photo analysée (IA Gemini ou OCR local)
 * ou une liste dictée : crée les matières premières manquantes dans `articles`
 * (sans `RETURNING` pour respecter la politique RLS `labo_sans_finance`), convertit
 * les unités (`g -> kg`, `ml -> L`) et réceptionne chaque lot via `receptionner_lot`.
 */
export async function autoStockFromDocumentAction(
  _prev: StockState,
  formData: FormData,
): Promise<StockState> {
  const ctx = await getSessionContext();
  if (!ctx || !canWrite(ctx.role)) {
    return { erreur: "Accès refusé : rôle propriétaire ou laboratoire requis." };
  }
  if (ctx.mode !== "supabase") return { erreur: "Session expirée. Veuillez vous reconnecter." };

  const rawItems = String(formData.get("items") ?? "").trim();
  const rawSiteId = String(formData.get("siteId") ?? "").trim();
  const baseRef = String(formData.get("baseRef") ?? "").trim().slice(0, 60) || "BL-AUTO";
  const supplierName = String(formData.get("supplierName") ?? "").trim().slice(0, 120);
  const dlcRaw = String(formData.get("dlc") ?? "").trim();
  const sourceLabel = String(formData.get("source") ?? "OCR local").trim().slice(0, 24) || "OCR local";
  const operationIdRaw = String(formData.get("operationId") ?? "").trim();
  const operationId = UUID_RE.test(operationIdRaw) ? operationIdRaw : null;

  if (dlcRaw && !dateIsoValide(dlcRaw)) {
    return { erreur: "DLC invalide (format AAAA-MM-JJ attendu)." };
  }

  let parsedItems: AutoStockDocItemInput[];
  try {
    const arr = JSON.parse(rawItems);
    if (!Array.isArray(arr) || arr.length === 0 || arr.length > 60) {
      return { erreur: "Liste de produits invalide (entre 1 et 60 lignes attendues)." };
    }
    parsedItems = arr
      .filter((x) => x && typeof x.designation === "string" && x.designation.trim().length > 0)
      .map((x) => ({
        designation: String(x.designation).trim().slice(0, 120),
        quantity: Number(x.quantity),
        unit: String(x.unit ?? "kg"),
        unitPriceDa: Number(x.unitPriceDa ?? 0),
        matchedArticleId:
          typeof x.matchedArticleId === "string" && UUID_RE.test(x.matchedArticleId.trim())
            ? x.matchedArticleId.trim()
            : null,
        shouldCreateArticle: Boolean(x.shouldCreateArticle),
      }))
      .filter((x) => Number.isFinite(x.quantity) && x.quantity > 0 && x.quantity <= 1e7);
  } catch {
    return { erreur: "Données de produits illisibles." };
  }

  if (parsedItems.length === 0) {
    return { erreur: "Ajoutez au moins un produit avec une quantité positive." };
  }

  const isOwner = canManagePrices(ctx.role);
  try {
    const supabase = await createClient();
    const siteId = await resolveDefaultSiteId(supabase, ctx.clientId, rawSiteId);
    if (!siteId) {
      return { erreur: "Site de réception introuvable." };
    }

    // Lecture du catalogue existant via la vue autorisée au rôle (pour convertir g -> kg, ml -> L)
    const tableArticles = ctx.role === "labo" ? "labo_articles" : "articles";
    const { data: existingRows } = await supabase
      .from(tableArticles)
      .select("id, nom, unite")
      .eq("client_id", ctx.clientId)
      .limit(1000);

    const byId = new Map<string, { id: string; nom: string; unite: string }>();
    const byName = new Map<string, { id: string; nom: string; unite: string }>();
    for (const row of (existingRows ?? []) as Array<{ id: string; nom: string; unite: string }>) {
      byId.set(row.id, row);
      byName.set(normNameKey(row.nom), row);
    }

    // Rapprochement optionnel du fournisseur existant (ne bloque jamais l'entrée en stock)
    let fournisseurId: string | null = null;
    if (supplierName && supplierName !== "Fournisseur" && supplierName !== "Fournisseur (OCR local)") {
      const { data: furnRows } = await supabase
        .from("fournisseurs")
        .select("id, nom")
        .eq("client_id", ctx.clientId)
        .limit(500);
      const furnKey = normNameKey(supplierName);
      const foundFurn = ((furnRows ?? []) as Array<{ id: string; nom: string }>).find(
        (f) => normNameKey(f.nom) === furnKey,
      );
      if (foundFurn) {
        fournisseurId = foundFurn.id;
      } else {
        const { data: createdFurn, error: furnErr } = await supabase
          .from("fournisseurs")
          .insert({ client_id: ctx.clientId, nom: supplierName })
          .select("id")
          .single();
        if (!furnErr && createdFurn?.id) fournisseurId = String(createdFurn.id);
      }
    }

    const rpcLines: Array<{
      designation: string;
      quantity: number;
      unit: string;
      storageUnit: string;
      unitPriceDa: number;
      matchedArticleId: string | null;
      shouldCreateArticle: boolean;
    }> = [];
    for (const it of parsedItems) {
      const rawUnit = String(it.unit ?? "kg").trim();
      const itemUnit = normalizeStockUnit(rawUnit);
      const matched =
        (!it.shouldCreateArticle && it.matchedArticleId ? byId.get(it.matchedArticleId) ?? null : null) ??
        byName.get(normNameKey(it.designation)) ??
        null;
      const storageUnit = matched
        ? matched.unite
        : itemUnit === "g"
          ? "kg"
          : itemUnit === "ml"
            ? "L"
            : itemUnit;
      const rawPu = isOwner && Number.isFinite(it.unitPriceDa) && it.unitPriceDa >= 0 ? it.unitPriceDa : 0;
      const converted = convertStockUnitQuantityAndPrice(it.quantity, rawUnit, storageUnit, rawPu);
      if (!converted.valid || converted.incompatible) {
        return {
          erreur:
            converted.error ??
            `Unité incompatible pour « ${it.designation} » (${rawUnit} → ${storageUnit}).`,
        };
      }
      rpcLines.push({
        designation: it.designation,
        quantity: converted.quantity,
        unit: itemUnit,
        storageUnit,
        unitPriceDa: converted.unitPriceDa,
        matchedArticleId: matched?.id ?? it.matchedArticleId,
        shouldCreateArticle: !matched && it.shouldCreateArticle,
      });
    }

    const { data: rpcData, error: rpcErr } = await supabase.rpc("auto_stocker_document", {
      p_site_id: siteId,
      p_lignes: rpcLines,
      p_fournisseur_id: fournisseurId,
      p_base_ref: baseRef,
      p_source: sourceLabel,
      p_dlc: dlcRaw || null,
      p_operation_id: operationId,
    });

    if (rpcErr) {
      if (rpcErr.code === "PGRST202" || rpcErr.code === "42883") {
        return {
          erreur: "Votre espace doit être mis à jour pour enregistrer les réceptions.",
        };
      }
      if (rpcErr.code === "P0001") return { erreur: messageUtilisateur(rpcErr, "Opération refusée") };
      return { erreur: message(rpcErr) };
    }

    const res = rpcData as { ok_count?: number; created_count?: number; duplicate?: boolean } | null;
    const okCount = Number(res?.ok_count ?? rpcLines.length);
    const createdCount = Number(res?.created_count ?? 0);

    revalidatePath("/stocks");
    revalidatePath("/tableau-de-bord");
    revalidatePath("/production");
    revalidatePath("/caisse");
    revalidatePath("/achats");
    revalidatePath("/recettes");

    if (res?.duplicate) {
      return { succes: `Réception documentaire déjà enregistrée (${okCount} matière(s)) — aucun doublon créé.` };
    }
    return {
      succes: `${okCount} matière(s) ajoutée(s) automatiquement au stock${createdCount > 0 ? ` (dont ${createdCount} nouvel article créé dans le catalogue)` : ""} !`,
    };
  } catch {
    return { erreur: "Impossible de joindre votre espace pour le moment. Réessayez dans un instant." };
  }
}

/**
 * Réception directe par colisage algérien (sacs 25/50 kg, plateaux 30 œufs, cartons 10 kg, bidons 5 L)
 * en mode Supabase : appelle atomiquement la RPC `receptionner_lot`.
 */
export async function receptionnerColisageAction(
  _prev: StockState,
  formData: FormData,
): Promise<StockState> {
  const ctx = await getSessionContext();
  if (!ctx || !canWrite(ctx.role)) {
    return { erreur: "Accès refusé : rôle propriétaire ou laboratoire requis." };
  }
  if (ctx.mode !== "supabase") return { erreur: "Session expirée. Veuillez vous reconnecter." };
  const articleId = String(formData.get("articleId") ?? "").trim();
  const rawSiteId = String(formData.get("siteId") ?? "").trim();
  const qte = Number(formData.get("qte"));
  const rawPu = Number(formData.get("pu") ?? 0);
  const sourceUnitRaw = String(formData.get("sourceUnit") ?? "").trim();
  const fournisseurIdRaw = String(formData.get("fournisseurId") ?? "").trim();
  const fournisseurId = UUID_RE.test(fournisseurIdRaw) ? fournisseurIdRaw : null;
  const dlc = String(formData.get("dlc") ?? "").trim();
  const refLabel = String(formData.get("ref") ?? "Colisage gros").trim().slice(0, 80);

  if (!UUID_RE.test(articleId) || !Number.isFinite(qte) || qte <= 0 || qte > 1e7) {
    return { erreur: "Article ou quantité de colisage invalide." };
  }
  if (dlc && !dateIsoValide(dlc)) {
    return { erreur: "DLC invalide (format AAAA-MM-JJ attendu)." };
  }
  const canPrices = canManagePrices(ctx.role);
  const inputPu = canPrices && Number.isFinite(rawPu) && rawPu >= 0 ? rawPu : 0;
  const numero = refLabel.startsWith("VRAC-") ? refLabel : `COL-${jourLocal().replace(/-/g, "")}-${crypto.randomUUID().slice(0, 4).toUpperCase()}`;

  let finalQte = Math.round(qte * 1_000_000) / 1_000_000;
  let finalPu = Math.round(inputPu * 10000) / 10000;
  let targetUnitLabel = sourceUnitRaw || "";

  try {
    const supabase = await createClient();
    const siteId = await resolveDefaultSiteId(supabase, ctx.clientId, rawSiteId);
    if (!siteId) return { erreur: "Site de réception introuvable." };

    // ML-03 : convertir la quantité et le PU dans l'unité réelle de stockage `articles.unite`
    const tableArticles = ctx.role === "labo" ? "labo_articles" : "articles";
    const { data: artRow, error: artErr } = await supabase
      .from(tableArticles)
      .select("unite, nom")
      .eq("client_id", ctx.clientId)
      .eq("id", articleId)
      .maybeSingle();
    if (artErr) return { erreur: message(artErr) };
    const storageUnit = String((artRow as { unite?: string } | null)?.unite ?? "").trim();
    if (storageUnit) {
      targetUnitLabel = storageUnit;
      if (sourceUnitRaw) {
        const conv = convertStockUnitQuantityAndPrice(qte, sourceUnitRaw, storageUnit, inputPu);
        if (!conv.valid || conv.incompatible) {
          return {
            erreur:
              conv.error ??
              `Colisage en ${sourceUnitRaw} incompatible avec l’article stocké en ${storageUnit}.`,
          };
        }
        finalQte = conv.quantity;
        finalPu = canPrices ? conv.unitPriceDa : 0;
      }
    }

    const { error } = await supabase.rpc("receptionner_lot", {
      p_article_id: articleId,
      p_site_id: siteId,
      p_numero: numero,
      p_qte: finalQte,
      p_pu: finalPu,
      p_dlc: dlc || null,
      p_fournisseur_id: fournisseurId,
      p_ref: refLabel,
    });
    if (error) return { erreur: message(error) };
  } catch {
    return { erreur: "Impossible de joindre votre espace pour le moment. Réessayez dans un instant." };
  }

  revalidatePath("/stocks");
  revalidatePath("/production");
  revalidatePath("/caisse");
  revalidatePath("/tableau-de-bord");
  return {
    succes: `Colisage enregistré en stock (${numero} · +${finalQte}${targetUnitLabel ? ` ${targetUnitLabel}` : ""}).`,
  };
}

/** Applique le lot complet et idempotent via la migration 76 ; aucun repli par article. */
export async function appliquerInventairePhysiqueAction(
  _prev: StockState,
  formData: FormData,
): Promise<StockState> {
  const ctx = await getSessionContext();
  if (!ctx || !canWrite(ctx.role)) {
    return { erreur: "Accès refusé : rôle propriétaire ou laboratoire requis." };
  }
  if (ctx.mode !== "supabase") return { erreur: "Session expirée. Veuillez vous reconnecter." };

  const rawAdjustments = String(formData.get("adjustments") ?? "").trim();
  const rawSiteId = String(formData.get("siteId") ?? "").trim();
  const operationId = String(formData.get("operationId") ?? "").trim();
  if (!UUID_RE.test(operationId)) return { erreur: "Référence d’inventaire obligatoire : rouvrez le formulaire." };
  if (rawSiteId && !UUID_RE.test(rawSiteId)) return { erreur: "Site d’inventaire invalide." };

  let list: { articleId: string; countedQty: number; varianceQty: number }[];
  try {
    const parsed: unknown = JSON.parse(rawAdjustments);
    if (!Array.isArray(parsed) || parsed.length === 0 || parsed.length > 200) return { erreur: "Liste d’ajustements invalide." };
    list = parsed.map((value: unknown) => {
      if (!value || typeof value !== "object") throw new Error("Ligne invalide");
      const row = value as Record<string, unknown>;
      if (typeof row.articleId !== "string" || !UUID_RE.test(row.articleId.trim()) || typeof row.countedQty !== "number" || !Number.isFinite(row.countedQty) || row.countedQty < 0 || row.countedQty >= 100_000_000 || typeof row.varianceQty !== "number" || !Number.isFinite(row.varianceQty) || row.varianceQty === 0 || Math.abs(row.varianceQty) >= 100_000_000 || Math.abs(Math.round(row.varianceQty * 10000) - row.varianceQty * 10000) > 1e-6) throw new Error("Ligne invalide");
      return { articleId: row.articleId.trim(), countedQty: row.countedQty, varianceQty: row.varianceQty };
    });
  } catch {
    return { erreur: "Données d’inventaire invalides : vérifiez les articles et les écarts (quatre décimales maximum)." };
  }
  if (new Set(list.map(a => a.articleId)).size !== list.length) return { erreur: "Un article ne peut être ajusté qu’une seule fois." };

  try {
    const supabase = await createClient();
    let siteId = rawSiteId || null;
    if (!siteId) {
      const { data, error } = await supabase.from("sites").select("id,type").eq("client_id", ctx.clientId).limit(10);
      if (error) return { erreur: "Impossible de vérifier le site d’inventaire." };
      const sites = (data ?? []) as { id: string; type?: string }[];
      const labs = sites.filter(s => s.type === "laboratoire");
      if (labs.length === 1) siteId = labs[0].id;
      else if (sites.length === 1) siteId = sites[0].id;
      if (!siteId || !UUID_RE.test(siteId)) return { erreur: "Choisissez le site physique de l’inventaire (aucun site unique)." };
    }
    const { data, error } = await supabase.rpc("appliquer_inventaire_physique_lot", {
      p_site_id: siteId,
      p_lignes: list.map(adj => ({ articleId: adj.articleId, delta: adj.varianceQty })),
      p_operation_id: operationId,
      p_motif: "Inventaire physique",
    });
    if (error) {
      if (error.code === "42883" || error.code === "PGRST202") return { erreur: "Votre espace doit être mis à jour pour enregistrer l’inventaire en une seule fois." };
      if (error.code === "P0001" || error.code === "23505") return { erreur: messageUtilisateur(error, "Opération refusée") };
      return { erreur: message(error) };
    }
    const result = data && typeof data === "object" ? data as { count?: number | string; duplicate?: boolean } : null;
    const count = Number(result?.count);
    if (!result || typeof result.duplicate !== "boolean" || !Number.isInteger(count) || count !== list.length) return { erreur: `Résultat d’inventaire non confirmé. Réessayez avec la même référence (${operationId}).` };
    revalidatePath("/stocks");
    revalidatePath("/production");
    revalidatePath("/caisse");
    revalidatePath("/tableau-de-bord");
    return { succes: result.duplicate ? `Inventaire physique déjà enregistré (${count} article(s)) — aucun doublon créé.` : `Inventaire physique enregistré en base : ${count} article(s) réajusté(s) ✓` };
  } catch {
    return { erreur: `Connexion interrompue. Vérifiez les stocks et réessayez avec la même référence (${operationId}).` };
  }
}

/** Adaptateur du panneau colisage ; les identifiants liés sont comparés à la session serveur. */
export async function receiveColisage(clientId: string, authUserId: string, siteId: string, input: { articleId: string; numero: string; site: string; qte: number; pu: number; dlc?: string }): Promise<{ ok: boolean; message: string }> {
  const ctx = await getSessionContext();
  if (!ctx || ctx.mode !== "supabase" || ctx.clientId !== clientId || ctx.authUserId !== authUserId) return { ok: false, message: "Session modifiée. Reconnectez-vous avant de réceptionner." };
  const fd = new FormData();
  fd.set("articleId", input.articleId); fd.set("siteId", siteId); fd.set("qte", String(input.qte)); fd.set("pu", String(input.pu));
  fd.set("ref", input.numero); if (input.dlc) fd.set("dlc", input.dlc);
  const res = await receptionnerColisageAction({}, fd);
  return { ok: !res.erreur, message: res.erreur ?? res.succes ?? "Réception non confirmée." };
}
