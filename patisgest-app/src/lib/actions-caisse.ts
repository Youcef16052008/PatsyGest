"use server";

import { revalidatePath } from "next/cache";
import { canSellAtPos, getSessionContext } from "./auth";
import { echecHttpReessayable, messageUtilisateur } from "./erreurs-db";
import { guardVendorFrozenPrices, parseCartSaleInput, PAYMENT_MODE_LABELS, type PaymentMode } from "./pos-cart";
import { createClient } from "./supabase/server";
import { parseSaleInput } from "./stock-input";
import { parseMontantFormulaire } from "./money-dz";
import { parseZCsv } from "./z-input";
import { sameSaleReplay, sameSaleSession } from "./sale-session";
import { estProprietaireSeul } from "./permissions";
import { normalizeDzPhone } from "./suite-pro-dz";
import { verifierAccesEquipe } from "./staff-access-server";
import { dateMetierPasFuture } from "./workspace-data.ts";
import { calculerTimbreFiscalDz } from "./fiscalite-dz";
import { parseSyntheseJourCaisse, type DailyCashSynthese } from "./daily-cash-truth";

export type SaleReceiptLine = {
  articleId: string;
  nom: string;
  qty: number;
  puHT?: number;
  tva?: number;
  totalHT?: number;
  totalTTC?: number;
  missing?: number;
  lots?: string[];
};

export type SaleState = {
  erreur?: string;
  succes?: string;
  ticket?: string;
  numero?: string;
  modePaiement?: PaymentMode;
  totalHT?: number;
  totalTTC?: number;
  timbreFiscalDa?: number;
  discountDa?: number;
  packagingDa?: number;
  packagingLabel?: string;
  splitDetails?: string;
  lots?: string[];
  lignesTicket?: SaleReceiptLine[];
  manquant?: number;
  duplicate?: boolean;
  reessayer?: boolean;
  authExpired?: boolean;
  enregistreeA?: string;
};

type SaleResult = {
  sale_id: string;
  numero?: string;
  duplicate: boolean;
  missing: number;
  totalHT: number;
  totalTTC: number;
  timbreFiscalDa?: number;
  modePaiement?: PaymentMode;
  lots: { lotId: string; numero: string; qty: number; articleId?: string }[];
};

function readTicketLines(raw: unknown): SaleReceiptLine[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((l) => {
    if (!l || typeof l !== "object") return [];
    const r = l as Record<string, unknown>;
    if (r.type === "remise" || r.type === "emballage") return [];
    const qty = Number(r.qty);
    if (!Number.isFinite(qty) || qty <= 0) return [];
    const lots = Array.isArray(r.lots)
      ? (r.lots as { numero?: string; qty?: number }[]).map((x) => `${x.numero ?? "lot"} × ${x.qty ?? 0}`)
      : [];
    return [
      {
        articleId: String(r.articleId ?? ""),
        nom: String(r.nom ?? r.code ?? "Produit"),
        qty,
        puHT: r.pu != null ? Number(r.pu) : undefined,
        tva: r.tva != null ? Number(r.tva) : undefined,
        totalHT: r.totalHT != null ? Number(r.totalHT) : undefined,
        totalTTC: r.totalTTC != null ? Number(r.totalTTC) : undefined,
        missing: r.missing != null ? Number(r.missing) : undefined,
        lots,
      },
    ];
  });
}

/**
 * Encaissement panier multiproduit (1 à 50 articles) via `vendre_panier` :
 * transaction unique, FEFO éligible (hors lots bloqués et hors lots périmés),
 * arrondi exact au centime par ligne, mode de règlement enregistré et
 * idempotence stricte par `ticket` (reprise hors-ligne sans doublon).
 */
export async function sellCart(_prev: SaleState, formData: FormData): Promise<SaleState> {
  const ctx = await getSessionContext();
  if (!ctx) return { erreur: "Session expirée ou requise. Reconnectez-vous pour synchroniser.", reessayer: true, authExpired: true };
  if (!canSellAtPos(ctx.role)) {
    return { erreur: "La caisse est réservée au comptoir (propriétaire et vendeur)." };
  }
  // Empêche un ancien onglet d'envoyer sa file après changement de session.
  // Ces valeurs ne sont pas une autorisation : la session et la RLS restent
  // contrôlées côté serveur, et les identifiants déclarés doivent correspondre.
  if (!sameSaleSession(ctx, formData.get("expectedClientId"), formData.get("expectedAuthUserId"))) {
    return { erreur: "La session a changé. Reconnectez-vous avec le compte d'origine pour reprendre ce ticket." };
  }

  // La lecture du panier précède le garde-fou de mode : une saisie malformée
  // doit être signalée même en mode local, sans jamais atteindre la base.
  let input;
  try {
    input = parseCartSaleInput(formData);
  } catch (e) {
    return { erreur: e instanceof Error ? e.message : "Panier invalide." };
  }

  if (ctx.mode !== "supabase") return { erreur: "Session expirée. Veuillez vous reconnecter." };

  try {
    const supabase = await createClient();
    const pTicket = input.ticket ?? crypto.randomUUID();

    const loyaltyRaw = String(formData.get("loyaltyTelephone") ?? "").trim();
    const loyaltyPhone = loyaltyRaw ? normalizeDzPhone(loyaltyRaw) : null;
    if (loyaltyRaw && !loyaltyPhone) return { erreur: "Téléphone fidélité invalide." };
    const creditMode = String(formData.get("creditMode") ?? "0") === "1";
    const credit = { nomDebiteur:String(formData.get("creditNom") ?? "").trim(), telephone:String(formData.get("creditTelephone") ?? "").trim(), typeCompte:String(formData.get("creditType") ?? "particulier") };
    if (creditMode && (!credit.nomDebiteur || credit.nomDebiteur.length > 140 || credit.telephone.length > 40 || !["particulier","cafe_entreprise"].includes(credit.typeCompte) || input.modePaiement !== "cheque_virement")) return {erreur:"Fiche crédit invalide."};
    if (creditMode && ctx.role === "vendeur") {
      const creditPhoneDigits = credit.telephone.replace(/\D/g, "");
      if (credit.nomDebiteur.length < 3 || creditPhoneDigits.length < 9) {
        return { erreur: "Vente à crédit vendeur : indiquez le nom complet et le téléphone valide d'un client autorisé." };
      }
    }
    if (loyaltyPhone || creditMode) { const access = await verifierAccesEquipe({role:ctx.role,demo:false}); if (!access.autorise) return {erreur:access.message}; }
    const ownerPin = String(formData.get("ownerPin") ?? "").trim();
    const frozenGuard = guardVendorFrozenPrices(input, { role: ctx.role, hasOwnerPin: Boolean(ownerPin) });
    if (!frozenGuard.ok) {
      return { erreur: frozenGuard.erreur };
    }
    const effectiveSplit =
      !creditMode && input.splitPayments.length >= 2
        ? input.splitPayments
        : [];
    const hasFrozenPrice = input.lignes.some((l) => l.puFige != null || l.prixTtcFige != null);
    const hasOriginalDate = Boolean(input.dateVenteOriginale);
    const needsCompleteRpc =
      input.discountDa > 0 ||
      input.packagingDa > 0 ||
      effectiveSplit.length >= 2 ||
      input.modePaiement === "carte" ||
      input.modePaiement === "mobile" ||
      Boolean(ownerPin) ||
      hasFrozenPrice ||
      hasOriginalDate ||
      (creditMode && ctx.role === "vendeur") ||
      input.modePaiement === "especes" ||
      (input.modePaiement === "cheque_virement" && !creditMode);

    let rpcRes;
    if (needsCompleteRpc) {
      const completeArgs = {
        p_site_id: input.siteId,
        p_lignes: input.lignes,
        p_ticket: pTicket,
        p_mode_paiement: creditMode ? "cheque_virement" : input.modePaiement,
        p_remise_da: input.discountDa,
        p_emballage_da: input.packagingDa,
        p_emballage_libelle: input.packagingLabel || null,
        p_paiements_detail: effectiveSplit,
        p_credit: creditMode ? credit : null,
        p_telephone: loyaltyPhone,
      };
      if (hasOriginalDate) {
        rpcRes = await supabase.rpc("vendre_panier_complet", {
          ...completeArgs,
          p_pin_patron: ownerPin || null,
          p_date_vente_originale: input.dateVenteOriginale,
        });
        if (rpcRes.error && (rpcRes.error.code === "PGRST202" || rpcRes.error.code === "42883")) {
          return { erreur: "Votre espace doit être mis à jour pour conserver la date de cette vente hors-ligne. Le reçu n’a pas été enregistré." };
        }
      } else {
        rpcRes = await supabase.rpc("vendre_panier_complet", {
          ...completeArgs,
          ...(ownerPin ? { p_pin_patron: ownerPin } : {}),
        });
      }

      if (rpcRes.error && (rpcRes.error.code === "PGRST202" || rpcRes.error.code === "42883")) {
        return {
          erreur:
            "Votre espace doit être mis à jour pour enregistrer ce type de vente (hors-ligne, remises, boîtes ou paiements mixtes).",
        };
      }
    } else {
      rpcRes = creditMode
        ? await supabase.rpc("vendre_panier_carnet", {
            p_site_id: input.siteId,
            p_lignes: input.lignes,
            p_ticket: pTicket,
            p_credit: credit,
            p_telephone: loyaltyPhone,
          })
        : await supabase.rpc(loyaltyPhone ? "vendre_panier_fidelite" : "vendre_panier", {
            p_site_id: input.siteId,
            p_lignes: input.lignes,
            p_ticket: pTicket,
            p_mode_paiement: input.modePaiement,
            ...(loyaltyPhone ? { p_telephone: loyaltyPhone } : {}),
          });

    }

    const { data, error, status } = rpcRes;
    if (error) {
      if (error.code === "P0001") return { erreur: messageUtilisateur(error, "Opération refusée") };
      if (error.code === "42501") {
        if (/remise|pin|prix|cr[eé]dit|sortie|plafond/i.test(error.message ?? "")) {
          return { erreur: error.message };
        }
        return { erreur: "Votre rôle n'autorise pas cette vente." };
      }
      if (error.code === "23505") return { erreur: "Conflit lors de la vente. Vérifiez l’historique avant toute reprise." };
      if (error.code === "PGRST202" || error.code === "42883") return { erreur: "Votre espace doit être mis à jour pour enregistrer cette vente." };
      return { erreur: messageUtilisateur(error, "Vente refusée"), reessayer: echecHttpReessayable(status) };
    }

    const result = data as SaleResult | null;
    if (!result || typeof result.sale_id !== "string" || !result.sale_id || typeof result.duplicate !== "boolean") {
      return { erreur: "Résultat de vente non confirmé. Vérifiez l'historique avant de reprendre.", reessayer: true };
    }
    revalidatePath("/caisse");
    revalidatePath("/cloture");
    revalidatePath("/tableau-de-bord");
    revalidatePath("/stocks");
    revalidatePath("/planning");

    const ventesReadSource = ctx.role === "vendeur" ? "vendeur_ventes" : "ventes";
    const lireVenteTicket = async (byTicket: boolean) => {
      const cols =
        ventesReadSource === "vendeur_ventes"
          ? "id, numero, total_ttc, lignes, mode_paiement, timbre_fiscal_da, created_at"
          : "id, numero, total_ht, total_ttc, lignes, mode_paiement, timbre_fiscal_da, created_at";
      const colsFallback =
        ventesReadSource === "vendeur_ventes"
          ? "id, numero, total_ttc, lignes, mode_paiement, created_at"
          : "id, numero, total_ht, total_ttc, lignes, mode_paiement, created_at";
      const build = (src: string, selectCols: string) => {
        const q = supabase.from(src).select(selectCols).eq("client_id", ctx.clientId);
        return byTicket
          ? q.eq("site_id", input.siteId).eq("ticket", pTicket).maybeSingle()
          : q.eq("id", result.sale_id).maybeSingle();
      };
      let primary = await build(ventesReadSource, cols);
      if (primary.error && primary.error.code === "42703") {
        primary = await build(ventesReadSource, colsFallback);
      }
      if (primary.error && ventesReadSource === "vendeur_ventes" && ["42P01", "PGRST205"].includes(primary.error.code ?? "")) {
        return build("ventes", "id, numero, total_ht, total_ttc, lignes, mode_paiement, created_at");
      }
      return primary;
    };

    const cashPortionForTimbre = creditMode
      ? 0
      : effectiveSplit.length >= 2
        ? effectiveSplit.filter((p) => p.mode === "especes").reduce((s, p) => s + p.amountDa, 0)
        : input.modePaiement === "especes"
          ? Number(result.totalTTC ?? 0)
          : 0;
    const computedTimbreFallback = calculerTimbreFiscalDz(
      cashPortionForTimbre,
      cashPortionForTimbre > 0 ? "especes" : "carte",
    ).montantDa;

    if (result.duplicate) {
      const { data: venteRaw } = await lireVenteTicket(true);
      const vente = venteRaw as {
        id: string;
        numero: string;
        total_ht?: number;
        total_ttc: number;
        timbre_fiscal_da?: number | null;
        lignes: unknown;
        mode_paiement?: string | null;
        created_at?: string;
      } | null;
      if (vente && vente.id === result.sale_id && sameSaleReplay(input, { lignes: vente.lignes, mode_paiement: vente.mode_paiement ?? null })) {
        const lignesTicket = readTicketLines(vente.lignes);
        const allLots = lignesTicket.flatMap((l) => l.lots ?? []);
        const timbreFiscalDa = Number(vente.timbre_fiscal_da ?? result.timbreFiscalDa ?? computedTimbreFallback);
        return {
          duplicate: true,
          succes: `Ticket ${vente.numero} déjà enregistré — aucun doublon créé.`,
          ticket: pTicket,
          numero: vente.numero,
          modePaiement: result.modePaiement ?? input.modePaiement,
          enregistreeA: vente.created_at,
          totalHT: Number(vente.total_ht ?? result.totalHT ?? 0),
          totalTTC: Number(vente.total_ttc ?? result.totalTTC ?? 0),
          ...(timbreFiscalDa > 0 ? { timbreFiscalDa } : {}),
          lots: allLots,
          lignesTicket,
        };
      }
      return { erreur: "Ticket existant non vérifié ou différent : contrôlez l'historique avant toute reprise.", reessayer: true };
    }

    const finalHT = Number(result.totalHT ?? 0);
    const finalTTC = Number(result.totalTTC ?? 0);

    const { data: venteRaw } = result.sale_id ? await lireVenteTicket(false) : { data: null };
    const vente = venteRaw as { numero?: string; lignes?: unknown; timbre_fiscal_da?: number | null; created_at?: string } | null;
    const timbreFiscalDa = Number(result.timbreFiscalDa ?? vente?.timbre_fiscal_da ?? computedTimbreFallback);

    const lignesTicket = readTicketLines(vente?.lignes);
    const lotsList = (result.lots ?? []).map((l) => `${l.numero} × ${l.qty}`);
    const lotsText = lotsList.join(", ");
    const missing = Number(result.missing ?? 0);
    const modeLabel = PAYMENT_MODE_LABELS[input.modePaiement];
    const splitDetails =
      input.splitPayments.length >= 2
        ? input.splitPayments.map((p) => `${PAYMENT_MODE_LABELS[p.mode]} ${Math.round(p.amountDa)} DA`).join(" + ")
        : undefined;
    return {
      succes:
        `Vente enregistrée (${input.lignes.length} produit${input.lignes.length > 1 ? "s" : ""}, ${splitDetails ?? modeLabel}) — ${finalTTC} DA` +
        (timbreFiscalDa > 0 ? ` (+ ${timbreFiscalDa} DA timbre LF 2026).` : ".") +
        (lotsText ? ` Lots : ${lotsText}.` : "") +
        (missing > 0 ? ` Manquant : ${missing} (signalé, stock jamais négatif).` : ""),
      ticket: pTicket,
      numero: vente?.numero ?? result.numero,
      modePaiement: input.modePaiement,
      enregistreeA: vente?.created_at,
      totalHT: finalHT,
      totalTTC: finalTTC,
      ...(timbreFiscalDa > 0 ? { timbreFiscalDa } : {}),
      ...(input.discountDa > 0 ? { discountDa: input.discountDa } : {}),
      ...(input.packagingDa > 0 ? { packagingDa: input.packagingDa } : {}),
      ...(input.packagingLabel ? { packagingLabel: input.packagingLabel } : {}),
      ...(splitDetails ? { splitDetails } : {}),
      lots: lotsList,
      lignesTicket,
      manquant: missing,
    };
  } catch {
    return { erreur: "Impossible de joindre votre espace pour le moment. Réessayez dans un instant.", reessayer: true };
  }
}

export type ZImportResult = {
  z_import_id: string;
  sale_id: string | null;
  duplicate: boolean;
  lines: number;
  totalHT: number;
  totalTTC: number;
  missing: number;
};

/**
 * Import de Z sécurisé : format strict revérifié côté serveur, codes articles
 * résolus et validés par la RPC `importer_z` (aucune ligne ignorée), FEFO éligible,
 * idempotence par (date, caisse, n° Z), confirmation exigée si un autre Z du
 * jour a le même total HT. Rôle propriétaire uniquement.
 */
export async function importZReal(_prev: SaleState, formData: FormData): Promise<SaleState> {
  const ctx = await getSessionContext();
  if (!ctx) return { erreur: "Session requise." };
  if (ctx.mode !== "supabase") return { erreur: "Session expirée. Veuillez vous reconnecter." };
  if (!estProprietaireSeul(ctx.role)) return { erreur: "L’import de Z est réservé au propriétaire." };

  const date = String(formData.get("date") ?? "").trim();
  const siteId = String(formData.get("siteId") ?? "").trim();
  const caisse = String(formData.get("caisse") ?? "").trim();
  const numeroZ = String(formData.get("numeroZ") ?? "").trim();
  const csv = String(formData.get("csv") ?? "");
  const confirm = formData.get("confirm") === "on";

  if (!dateMetierPasFuture(date)) {
    return { erreur: "Date de Z invalide." };
  }
  if (!/^[0-9a-f-]{36}$/i.test(siteId)) return { erreur: "Site invalide." };
  if (caisse.length < 1 || caisse.length > 80) return { erreur: "Caisse requise (80 max)." };
  if (numeroZ.length < 1 || numeroZ.length > 80) return { erreur: "Numéro Z requis (80 max)." };
  try {
    parseZCsv(csv);
  } catch (e) {
    return { erreur: e instanceof Error ? e.message : "Données Z invalides." };
  }

  try {
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("importer_z", {
      p_date: date,
      p_site_id: siteId,
      p_caisse: caisse,
      p_numero_z: numeroZ,
      p_csv: csv,
      p_confirm: confirm,
    });
    if (error) {
      if (error.code === "P0001") return { erreur: messageUtilisateur(error, "Opération refusée") };
      if (error.code === "42501") return { erreur: "Votre rôle n'autorise pas cet import." };
      if (error.code === "23505") return { erreur: "Ce Z a déjà été importé pour cette caisse et cette date." };
      return { erreur: messageUtilisateur(error, "Import refusé") };
    }
    const r = data as ZImportResult | null;
    if (r?.duplicate) return { erreur: "Ce Z a déjà été importé pour cette caisse et cette date." };
    revalidatePath("/caisse");
    revalidatePath("/cloture");
    revalidatePath("/stocks");
    return {
      succes:
        `Z importé — ${r?.lines} ligne(s), ${r?.totalTTC} DA.` +
        (Number(r?.missing ?? 0) > 0 ? ` Manquant : ${r?.missing} (signalé, stock jamais négatif).` : ""),
    };
  } catch {
    return { erreur: "Impossible de joindre votre espace pour le moment. Réessayez dans un instant." };
  }
}

// ---------------------------------------------------------------- avoirs

export type AvoirState = {
  erreur?: string;
  succes?: string;
  numero?: string;
  mode?: string;
  qte?: number;
  totalTtc?: number;
};

export type AvoirResult = {
  avoir_id?: string;
  id?: string;
  numero: string;
  mode: string;
  qte: number;
  article?: string;
  total_ttc?: number;
  lot_retour_cree?: boolean;
};

/**
 * US-06.4 & ML-12 — enregistrer un retour/avoir/échange (propriétaire uniquement, RT-04).
 *
 * Trois modes explicites :
 * `remise_en_stock` (la marchandise redevient vendable), `destruction` (perte tracée)
 * ou `echange` (neutre en trésorerie : 0 DA sorti de caisse).
 */
export async function createAvoir(_prev: AvoirState, formData: FormData): Promise<AvoirState> {
  const ctx = await getSessionContext();
  if (!ctx) return { erreur: "Session expirée. Reconnectez-vous." };
  if (ctx.mode !== "supabase") return { erreur: "Session expirée. Veuillez vous reconnecter." };
  if (!estProprietaireSeul(ctx.role)) return { erreur: "Seul le propriétaire peut enregistrer un avoir ou retour." };

  const venteId = String(formData.get("venteId") ?? "").trim();
  const articleId = String(formData.get("articleId") ?? "").trim();
  const mode = String(formData.get("mode") ?? "").trim();
  const motif = String(formData.get("motif") ?? "").trim();
  const qte = Number(String(formData.get("qte") ?? "").replace(",", "."));

  if (!venteId) return { erreur: "Choisissez la vente concernée." };
  if (articleId && !/^[0-9a-f-]{36}$/i.test(articleId)) {
    return { erreur: "Article de retour invalide." };
  }
  if (!Number.isFinite(qte) || qte <= 0) return { erreur: "Quantité rendue invalide." };
  if (motif.length < 3) return { erreur: "Indiquez le motif du retour (au moins 3 caractères)." };
  if (mode !== "remise_en_stock" && mode !== "destruction" && mode !== "echange") {
    return { erreur: "Précisez ce que devient la marchandise : remise en stock, destruction ou échange." };
  }

  try {
    const supabase = await createClient();
    let rpcRes = articleId
      ? await supabase.rpc("enregistrer_avoir_article", {
          p_vente_id: venteId,
          p_mode: mode,
          p_motif: motif,
          p_qte: qte,
          p_article_id: articleId,
        })
      : await supabase.rpc("enregistrer_avoir", {
          p_vente_id: venteId,
          p_mode: mode,
          p_motif: motif,
          p_qte: qte,
        });
    if (articleId && rpcRes.error && (rpcRes.error.code === "PGRST202" || rpcRes.error.code === "42883")) {
      rpcRes = await supabase.rpc("enregistrer_avoir", {
        p_vente_id: venteId,
        p_mode: mode,
        p_motif: motif,
        p_qte: qte,
      });
    }
    const { data, error } = rpcRes;
    if (error) {
      if (error.code === "P0001") return { erreur: messageUtilisateur(error, "Opération refusée") };
      if (error.code === "42501") return { erreur: "Votre rôle n'autorise pas cette opération." };
      return { erreur: messageUtilisateur(error, "Avoir refusé") };
    }
    const r = data as AvoirResult | null;
    if (!r || (!r.avoir_id && !r.id)) return { erreur: "Avoir non confirmé. Vérifiez avant de recommencer." };

    revalidatePath("/caisse");
    revalidatePath("/stocks");
    revalidatePath("/cloture");
    revalidatePath("/tracabilite");
    const artSuffix = r.article ? ` × ${r.article}` : "";
    return {
      succes:
        r.mode === "echange"
          ? `Échange ${r.numero} consigné — ${r.qte}${artSuffix} (0 DA remboursé en caisse).`
          : `Avoir ${r.numero} enregistré — ${r.qte}${artSuffix}${r.total_ttc != null ? ` (${r.total_ttc} DA)` : ""}. ` +
            (r.mode === "remise_en_stock"
              ? r.lot_retour_cree
                ? "Remis en stock dans un lot de retour dédié."
                : "Remis en stock dans son lot d’origine."
              : "Destruction consignée ; la perte reste comptée."),
      numero: r.numero,
      mode: r.mode,
      qte: r.qte,
      ...(Number.isFinite(Number(r.total_ttc)) ? { totalTtc: Number(r.total_ttc) } : {}),
    };
  } catch {
    return { erreur: "Impossible de joindre votre espace pour le moment. Réessayez dans un instant. L’avoir n’a pas été enregistré." };
  }
}

// ---------------------------------------------------------------- sécurité caisse (RT-02, RT-03, ML-15)

export type CashSecurityState = {
  erreur?: string;
  succes?: string;
  pinConfigure?: boolean;
  plafondRemiseVendeurPct?: number;
  plafondSortieVendeurDa?: number;
  plafondSortiesJourVendeurDa?: number;
  plafondCreditVendeurDa?: number;
  encaisserTimbreFiscal?: boolean;
};

type CashSecurityRpcResult = {
  plafond_remise_vendeur_pct: number;
  plafond_sortie_vendeur_da: number;
  plafond_sorties_jour_vendeur_da: number;
  plafond_credit_vendeur_da?: number;
  encaisser_timbre_fiscal: boolean;
  pin_configure: boolean;
};

/**
 * Configure le PIN patron, les plafonds anti-vol vendeur (remise & sorties tiroir)
 * et l'activation du timbre fiscal LF 2026 via la RPC `public.configurer_securite_caisse`.
 * Réservé au propriétaire uniquement. Le PIN n'est jamais renvoyé ni stocké en clair.
 */
export async function configurerSecuriteCaisseAction(
  _prev: CashSecurityState,
  formData: FormData,
): Promise<CashSecurityState> {
  const ctx = await getSessionContext();
  if (!ctx) return { erreur: "Session expirée. Reconnectez-vous." };
  if (ctx.mode !== "supabase") return { erreur: "Session expirée. Veuillez vous reconnecter." };
  if (!estProprietaireSeul(ctx.role)) {
    return { erreur: "La configuration de la sécurité caisse est réservée au propriétaire." };
  }

  const pinPatron = String(formData.get("pinPatron") ?? "").trim();
  const pinPatronConfirm = String(formData.get("pinPatronConfirm") ?? "").trim();
  if (pinPatron.length > 0) {
    if (pinPatron.length < 4 || pinPatron.length > 32) {
      return { erreur: "Le code PIN patron doit contenir entre 4 et 32 caractères." };
    }
    if (pinPatronConfirm.length > 0 && pinPatron !== pinPatronConfirm) {
      return { erreur: "La confirmation du code PIN patron ne correspond pas." };
    }
  }

  const parseNonNeg = (key: string, label: string, max: number): number | string => {
    // P2-6 : parsage mutualisé dans money-dz (parseMontantFormulaire) —
    // sémantique inchangée (virgule décimale DZ, milliers rejetés explicitement).
    const raw = String(formData.get(key) ?? "");
    const value = parseMontantFormulaire(raw);
    if (!raw.trim() || !Number.isFinite(value) || value < 0 || value > max) {
      return `${label} invalide (0 à ${max}).`;
    }
    return Math.round(value * 100) / 100;
  };

  const plafondRemise = parseNonNeg("plafondRemiseVendeurPct", "Plafond remise vendeur (%)", 100);
  if (typeof plafondRemise === "string") return { erreur: plafondRemise };

  const plafondSortie = parseNonNeg("plafondSortieVendeurDa", "Plafond sortie tiroir / opération (DA)", 10_000_000);
  if (typeof plafondSortie === "string") return { erreur: plafondSortie };

  const plafondSortiesJour = parseNonNeg(
    "plafondSortiesJourVendeurDa",
    "Plafond sorties tiroir / jour (DA)",
    50_000_000,
  );
  if (typeof plafondSortiesJour === "string") return { erreur: plafondSortiesJour };

  if (plafondSortiesJour < plafondSortie) {
    return {
      erreur: "Le plafond journalier des sorties tiroir doit être supérieur ou égal au plafond par opération.",
    };
  }

  const rawCreditPlafond = String(formData.get("plafondCreditVendeurDa") ?? "").trim();
  const plafondCredit = rawCreditPlafond
    ? parseNonNeg("plafondCreditVendeurDa", "Plafond crédit vendeur (DA)", 50_000_000)
    : 0;
  if (typeof plafondCredit === "string") return { erreur: plafondCredit };

  const encaisserTimbre =
    formData.get("encaisserTimbreFiscal") === "on" ||
    formData.get("encaisserTimbreFiscal") === "true";

  try {
    const supabase = await createClient();
    let rpcSec = await supabase.rpc("configurer_securite_caisse", {
      p_pin_patron: pinPatron || null,
      p_plafond_remise_vendeur_pct: plafondRemise,
      p_plafond_sortie_vendeur_da: plafondSortie,
      p_plafond_sorties_jour_vendeur_da: plafondSortiesJour,
      p_encaisser_timbre_fiscal: encaisserTimbre,
      p_plafond_credit_vendeur_da: plafondCredit,
    });
    if (rpcSec.error && (rpcSec.error.code === "PGRST202" || rpcSec.error.code === "42883")) {
      rpcSec = await supabase.rpc("configurer_securite_caisse", {
        p_pin_patron: pinPatron || null,
        p_plafond_remise_vendeur_pct: plafondRemise,
        p_plafond_sortie_vendeur_da: plafondSortie,
        p_plafond_sorties_jour_vendeur_da: plafondSortiesJour,
        p_encaisser_timbre_fiscal: encaisserTimbre,
      });
    }
    const { data, error } = rpcSec;

    if (error) {
      if (error.code === "PGRST202" || error.code === "42883") {
        return { erreur: "Votre espace doit être mis à jour pour régler la sécurité de la caisse." };
      }
      if (error.code === "42501") {
        return { erreur: "Configuration sécurité caisse réservée au propriétaire." };
      }
      if (error.code === "P0001") return { erreur: messageUtilisateur(error, "Opération refusée") };
      return { erreur: messageUtilisateur(error, "Configuration sécurité caisse refusée") };
    }

    const res = (data ?? null) as CashSecurityRpcResult | null;
    revalidatePath("/parametres");
    revalidatePath("/caisse");
    revalidatePath("/cloture");
    revalidatePath("/tableau-de-bord");

    return {
      succes: pinPatron
        ? "Sécurité caisse enregistrée et nouveau code PIN patron activé."
        : "Paramètres de sécurité caisse enregistrés.",
      pinConfigure: Boolean(res?.pin_configure ?? Boolean(pinPatron)),
      plafondRemiseVendeurPct: Number(res?.plafond_remise_vendeur_pct ?? plafondRemise),
      plafondSortieVendeurDa: Number(res?.plafond_sortie_vendeur_da ?? plafondSortie),
      plafondSortiesJourVendeurDa: Number(res?.plafond_sorties_jour_vendeur_da ?? plafondSortiesJour),
      plafondCreditVendeurDa: Number(res?.plafond_credit_vendeur_da ?? plafondCredit),
      encaisserTimbreFiscal: Boolean(res?.encaisser_timbre_fiscal ?? encaisserTimbre),
    };
  } catch {
    return { erreur: "Impossible de joindre votre espace pour le moment. Réessayez dans un instant." };
  }
}

/**
 * ML-10 : Charge la synthèse journalière canonique serveur (`synthese_jour_caisse`)
 * pour une boutique et une date donnée (notamment lors d'un changement de date en clôture).
 */
export async function chargerSyntheseJourCaisseAction(input: {
  siteId: string;
  date: string;
  fondInitialDa?: number;
}): Promise<{ ok: boolean; synthese?: DailyCashSynthese | null; erreur?: string }> {
  const ctx = await getSessionContext();
  if (!ctx || ctx.mode !== "supabase") return { ok: false, erreur: "Session expirée. Veuillez vous reconnecter." };
  if (ctx.role !== "proprietaire") return { ok: false, erreur: "Synthèse réservée au propriétaire." };

  const siteId = String(input.siteId ?? "").trim();
  const date = String(input.date ?? "").trim();
  if (!/^[0-9a-f-]{36}$/i.test(siteId)) return { ok: false, erreur: "Boutique invalide." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { ok: false, erreur: "Date invalide." };
  const fond = Number.isFinite(Number(input.fondInitialDa)) && Number(input.fondInitialDa) > 0 ? Number(input.fondInitialDa) : 0;

  try {
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("synthese_jour_caisse", {
      p_site_id: siteId,
      p_date: date,
      p_fond_initial: fond,
    });
    if (error) {
      return { ok: false, erreur: messageUtilisateur(error, "Synthèse serveur indisponible") };
    }
    return { ok: true, synthese: parseSyntheseJourCaisse(data) };
  } catch {
    return { ok: false, erreur: "Impossible de joindre votre espace pour le moment. Réessayez dans un instant." };
  }
}
