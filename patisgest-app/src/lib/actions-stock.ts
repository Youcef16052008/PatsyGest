"use server";

import { revalidatePath } from "next/cache";
import { canManagePrices, canWrite, getSessionContext } from "./auth";
import { messageUtilisateur } from "./erreurs-db";
import { evaluateEmployeePriceSubmission } from "./owner-price-guard";
import { createClient } from "./supabase/server";
import { resolveDefaultSiteId } from "./workspace-read";
import { parseArticleInput, parseReceptionInput, parseTransferInput } from "./stock-input";
import { convertStockUnitQuantityAndPrice, normalizeStockUnit } from "./document-photo-normalizer";
import { dateIsoValide, jourLocal } from "./workspace-data";

export type StockState = { erreur?: string; succes?: string };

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
    /* RPC 69 et non un INSERT : c'est la base qui décide qu'un labo ne fixe
       aucun prix. Faire confiance à `isOwner` et envoyer `pv_ht: 0` côté
       client laissait la valeur réelle dépendre du formulaire ; le trigger
       d'alerte de prix, lui, n'a de sens que si un prix a bien été ignoré. */
    const { data, error } = await supabase
      .rpc("creer_article_catalogue", {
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
      })
      .single();
    if (error) return { erreur: message(error) };
    insertedId = (data as { id?: string } | null)?.id ?? null;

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
    return { erreur: "Supabase est inaccessible depuis ce serveur." };
  }
}

/** Réception de lot atomique (lot + mouvement) via la fonction RPC de la base. */
export async function receiveLot(_prev: StockState, formData: FormData): Promise<StockState> {
  const ctx = await getSessionContext();
  if (!ctx || !canWrite(ctx.role)) return { erreur: "Accès refusé : rôle propriétaire ou laboratoire requis." };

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
    return { erreur: "Supabase est inaccessible depuis ce serveur." };
  }

  revalidatePath("/stocks");
  revalidatePath("/tableau-de-bord");
  revalidatePath("/production");
  revalidatePath("/caisse");
  return { succes: `Lot ${input.numero} réceptionné (${input.qte}).` };
}

/** Réception du panneau colisage : revalider la session à chaque appel, pas au rendu. */
export async function receiveColisage(
  expectedClientId: string,
  expectedAuthUserId: string,
  siteId: string,
  input: { articleId: string; numero: string; qte: number; pu: number; dlc?: string },
): Promise<{ ok: boolean; message: string }> {
  const ctx = await getSessionContext();
  if (!ctx || ctx.mode !== "supabase" || !canWrite(ctx.role) ||
      ctx.clientId !== expectedClientId || ctx.authUserId !== expectedAuthUserId) {
    return { ok: false, message: "Session modifiée ou accès refusé. Actualisez avant de continuer." };
  }
  if (!input || typeof input !== "object") return { ok: false, message: "Réception invalide." };
  const form = new FormData();
  form.set("siteId", siteId);
  form.set("articleId", String(input.articleId ?? ""));
  form.set("numero", String(input.numero ?? ""));
  form.set("qte", String(input.qte ?? ""));
  form.set("pu", String(canManagePrices(ctx.role) ? input.pu ?? "" : 0));
  form.set("dlc", String(input.dlc ?? ""));
  form.set("ref", "vrac-colisage");
  const result = await receiveLot({}, form);
  return result.erreur ? { ok: false, message: result.erreur } : { ok: true, message: result.succes ?? "Lot réceptionné." };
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
      if (error.code === "P0001") return { erreur: error.message };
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
    return { erreur: "Supabase est inaccessible depuis ce serveur." };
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
      if (rpcRes.error.code === "42883" || rpcRes.error.code === "PGRST202") return { erreur: "Migration SQL 63 requise pour modifier le seuil en sécurité." };
      if (rpcRes.error.code === "P0001") return { erreur: rpcRes.error.message };
      return { erreur: message(rpcRes.error) };
    }
  } catch {
    return { erreur: "Supabase est inaccessible depuis ce serveur." };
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
  const articleId = String(formData.get("articleId") ?? "").trim();
  const rawSiteId = String(formData.get("siteId") ?? "").trim();
  const qty = Number(formData.get("qty"));
  const dlc = String(formData.get("dlc") ?? "").trim();
  const waveSlot = String(formData.get("waveSlot") ?? "").trim().slice(0, 12);
  const deductRaw = String(formData.get("deductRawMaterials") ?? "0") === "1";
  const datePrevue = String(formData.get("date") ?? "").trim() || jourLocal();
  if (!dateIsoValide(datePrevue) || (dlc && !dateIsoValide(dlc))) return { erreur: "Date de production ou DLC invalide." };
  const dateStr = datePrevue.replace(/-/g, "");
  if (!articleId || !Number.isFinite(qty) || qty <= 0 || qty > 1e6) {
    return { erreur: "Produit ou quantité invalide." };
  }
  const numero = `PROD-${dateStr}-${crypto.randomUUID().slice(0, 4).toUpperCase()}`;
  const cleanQty = Math.round(qty * 10000) / 10000;
  try {
    const supabase = await createClient();
    const siteId = await resolveDefaultSiteId(supabase, ctx.clientId, rawSiteId);
    if (!siteId) {
      return { erreur: "Impossible de préparer le site boutique par défaut." };
    }

    // Estimer le coût unitaire réel (uniquement côté propriétaire pour respecter labo_sans_finance)
    let estimatedUnitCostDa = 0;
    if (canManagePrices(ctx.role)) {
      try {
        const { data: prevLots } = await supabase
          .from("lots")
          .select("pu")
          .eq("client_id", ctx.clientId)
          .eq("article_id", articleId)
          .gt("pu", 0)
          .order("created_at", { ascending: false })
          .limit(1);
        const lastPu = Number((prevLots?.[0] as { pu?: number } | undefined)?.pu ?? 0);
        if (Number.isFinite(lastPu) && lastPu > 0) {
          estimatedUnitCostDa = Math.round(lastPu * 100) / 100;
        }
      } catch {
        estimatedUnitCostDa = 0;
      }
    }

    // La déduction des matières et la création du lot sont une seule transaction.
    // Ne jamais recevoir un lot sans matières si la fabrication échoue.
    let producedViaOf = false;
    if (deductRaw) {
      if (!dlc) return { erreur: "Une DLC est nécessaire pour la fabrication avec déduction des matières." };
      const { data: famRows, error: familyError } = await supabase.from("recette_familles")
        .select("id").eq("client_id", ctx.clientId).eq("produit_id", articleId).limit(1);
      if (familyError) return { erreur: message(familyError) };
      const familleId = (famRows?.[0] as { id?: string } | undefined)?.id;
      if (!familleId) return { erreur: "Une recette active est nécessaire pour déduire les matières." };
      const verTable = ctx.role === "labo" ? "labo_recette_versions" : "recette_versions";
      const { data: verRows, error: versionError } = await supabase.from(verTable).select("id")
        .eq("client_id", ctx.clientId).eq("famille_id", familleId).eq("active", true).limit(1);
      if (versionError) return { erreur: message(versionError) };
      const versionId = (verRows?.[0] as { id?: string } | undefined)?.id;
      if (!versionId) return { erreur: "Une recette active est nécessaire pour déduire les matières." };
      const { error } = await supabase.rpc("produire_fournee_rapide", {
        p_version_id: versionId, p_site_id: siteId, p_qte: cleanQty,
        p_date: datePrevue, p_numero_lot: numero, p_dlc: dlc || null,
      });
      if (error) return { erreur: error.code === "P0001" ? error.message : message(error) };
      producedViaOf = true;
    }

    if (!producedViaOf) {
      const refLabel = waveSlot
        ? `Fournée ${waveSlot} · Production ${dateStr}`
        : `Production du jour ${dateStr}`;
      const { error } = await supabase.rpc("receptionner_lot", {
        p_article_id: articleId,
        p_site_id: siteId,
        p_numero: numero,
        p_qte: cleanQty,
        p_pu: estimatedUnitCostDa,
        p_dlc: dlc || null,
        p_fournisseur_id: null,
        p_ref: refLabel.slice(0, 80),
      });
      if (error) return { erreur: message(error) };
    }
    revalidatePath("/production");
    revalidatePath("/caisse");
    revalidatePath("/stocks");
    revalidatePath("/tableau-de-bord");
    return {
      succes: producedViaOf
        ? `Fournée ${waveSlot || "du jour"} : ${qty} ajouté(s) en boutique avec déduction FEFO des matières ✓`
        : `Fournée ${waveSlot || "du jour"} : ${qty} ajouté(s) en boutique (lot ${numero}).`,
    };
  } catch {
    return { erreur: "Supabase est inaccessible depuis ce serveur." };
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
      if (rpcRes.error.code === "42883" || rpcRes.error.code === "PGRST202") return { erreur: "Migration SQL 63 requise pour retirer le stock en sécurité." };
      if (rpcRes.error.code === "P0001") return { erreur: rpcRes.error.message };
      return { erreur: message(rpcRes.error) };
    }
  } catch {
    return { erreur: "Supabase est inaccessible depuis ce serveur." };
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

  const rawItems = String(formData.get("items") ?? "").trim();
  const rawSiteId = String(formData.get("siteId") ?? "").trim();
  const baseRef = String(formData.get("baseRef") ?? "").trim().slice(0, 60) || "BL-AUTO";
  const supplierName = String(formData.get("supplierName") ?? "").trim().slice(0, 120);
  const dlcRaw = String(formData.get("dlc") ?? "").trim();
  const sourceLabel = String(formData.get("source") ?? "OCR local").trim().slice(0, 24) || "OCR local";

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
          typeof x.matchedArticleId === "string" &&
          /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x.matchedArticleId.trim())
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

    // Lecture du catalogue existant via la vue autorisée au rôle (évite labo_sans_finance)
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

    let okCount = 0;
    let createdCount = 0;
    const errors: string[] = [];

    for (let i = 0; i < parsedItems.length; i++) {
      const it = parsedItems[i];
      const itemUnit = normalizeStockUnit(it.unit);
      let target = !it.shouldCreateArticle && it.matchedArticleId ? byId.get(it.matchedArticleId) ?? null : null;

      if (!target) {
        const existingByName = byName.get(normNameKey(it.designation));
        if (existingByName) {
          target = existingByName;
        } else {
          const newId = crypto.randomUUID();
          const storageUnit = itemUnit === "g" ? "kg" : itemUnit === "ml" ? "L" : itemUnit;
          const defaultSeuil = storageUnit === "kg" || storageUnit === "L" ? 5 : 10;
          const code = `MAT-${newId.slice(0, 6).toUpperCase()}`;

          const { error: insertErr } = await supabase.from("articles").insert({
            id: newId,
            client_id: ctx.clientId,
            code,
            nom: it.designation,
            niveau: "matiere",
            unite: storageUnit,
            seuil: defaultSeuil,
            pv_ht: 0,
            tva: isOwner ? 9 : 0,
            allergenes: [],
            traces: [],
          });
          if (insertErr) {
            errors.push(`${it.designation} : ${message(insertErr)}`);
            continue;
          }
          target = { id: newId, nom: it.designation, unite: storageUnit };
          byId.set(newId, target);
          byName.set(normNameKey(it.designation), target);
          createdCount++;
        }
      }

      const rawPu = isOwner && Number.isFinite(it.unitPriceDa) && it.unitPriceDa >= 0 ? it.unitPriceDa : 0;
      const converted = convertStockUnitQuantityAndPrice(it.quantity, itemUnit, target.unite, rawPu);
      const numero = `${baseRef}-${i + 1}`.slice(0, 80);
      const refText = `${sourceLabel} ${supplierName || baseRef}`.trim().slice(0, 80);

      const { error: rpcErr } = await supabase.rpc("receptionner_lot", {
        p_article_id: target.id,
        p_site_id: siteId,
        p_numero: numero,
        p_qte: converted.quantity,
        p_pu: converted.unitPriceDa,
        p_dlc: dlcRaw || null,
        p_fournisseur_id: fournisseurId,
        p_ref: refText,
      });

      if (rpcErr) {
        errors.push(`${it.designation} : ${message(rpcErr)}`);
      } else {
        okCount++;
      }
    }

    revalidatePath("/stocks");
    revalidatePath("/tableau-de-bord");
    revalidatePath("/production");
    revalidatePath("/caisse");
    revalidatePath("/achats");
    revalidatePath("/recettes");

    if (errors.length > 0) {
      return {
        erreur: `${okCount} lot(s) enregistré(s)${createdCount > 0 ? ` (${createdCount} article(s) créé(s))` : ""}. Erreurs : ${errors.join(" · ")}`,
      };
    }
    return {
      succes: `${okCount} matière(s) ajoutée(s) automatiquement au stock${createdCount > 0 ? ` (dont ${createdCount} nouvel article créé dans le catalogue)` : ""} !`,
    };
  } catch {
    return { erreur: "Supabase est inaccessible depuis ce serveur." };
  }
}
