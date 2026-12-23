"use server";

import { revalidatePath } from "next/cache";
import { getSessionContext } from "./auth";
import { createClient } from "./supabase/server";
import { messageUtilisateur } from "./erreurs-db";
import { lireModulesDesactives } from "./modules-access";
import { resolveDefaultSiteId } from "./workspace-read";
import { canDeleteDrawerCashOut } from "./permissions";
import {
  isSafeCompressedImageDataUrl,
  normalizeWorkerKey,
  type CakeDzMeta,
  type DrawerCashOutEntry,
  type DrawerCashOutKind,
  type ExpressAttendanceEntry,
  type ExpressAttendanceStatus,
  type WholesalerCategory,
  type WholesalerDebtEntry,
  type WholesalerPaymentMode,
} from "./dz-terrain-engine";
import type { PricingHubConfig } from "./pricing-hub-engine";

const MISSING_TABLE_CODES = new Set(["42P01", "42703", "PGRST204", "PGRST205"]);
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SAFE_ID_RE = /^[A-Za-z0-9._:-]{1,96}$/;

function isMissingTableError(err: { code?: string } | null | undefined): boolean {
  return Boolean(err?.code && MISSING_TABLE_CODES.has(err.code));
}

export type DzTerrainCloudSnapshot = {
  ok: boolean;
  tableAvailable: boolean;
  drawerCashOuts: DrawerCashOutEntry[];
  cakeMetaMap: Record<string, CakeDzMeta>;
  pricingConfig: PricingHubConfig | null;
  starterFocus: boolean | null;
  attendance: ExpressAttendanceEntry[];
  wholesalerDebts: WholesalerDebtEntry[];
  erreur?: string;
};

/**
 * Charge l'état terrain DZ synchronisé depuis Supabase en appliquant un
 * cloisonnement strict par rôle :
 *  - proprietaire : tout
 *  - vendeur      : sorties_tiroir + cake_dz_metadata (0 prix/salaires/grossistes)
 *  - labo         : pointages_express (présences seules, 0 salaire) + photo/heure gâteaux (0 mode paiement)
 */
export async function loadDzTerrainCloudAction(): Promise<DzTerrainCloudSnapshot> {
  const empty: DzTerrainCloudSnapshot = {
    ok: false,
    tableAvailable: false,
    drawerCashOuts: [],
    cakeMetaMap: {},
    pricingConfig: null,
    starterFocus: null,
    attendance: [],
    wholesalerDebts: [],
  };

  const ctx = await getSessionContext();
  if (!ctx || ctx.mode !== "supabase") return empty;

  try {
    const db = await createClient();
    const disabled = await lireModulesDesactives(ctx);
    const isOwner = ctx.role === "proprietaire";
    const isLabo = ctx.role === "labo";
    const caisseOn = disabled !== null && !disabled.has("caisse");
    const cakesOn = disabled !== null && !disabled.has("cake-design");
    const simulationOn = disabled !== null && !disabled.has("simulation");
    const achatsOn = disabled !== null && !disabled.has("achats");

    const [cashOutRes, cakeMetaRes, pricingRes, attendanceRes, debtsRes] = await Promise.all([
      (isOwner || ctx.role === "vendeur") && caisseOn
        ? db
            .from("sorties_tiroir")
            .select("id, site_id, date_sortie, categorie, montant_da, libelle, worker_id, worker_name, created_at")
            .eq("client_id", ctx.clientId)
            .order("created_at", { ascending: false })
            .limit(400)
        : Promise.resolve({ data: null, error: null }),
      cakesOn
        ? (async () => {
            const colsWithBrief = isLabo
              ? "cake_id, channel, pickup_time, model_photo_data_url, brief_json"
              : "cake_id, channel, deposit_method, pickup_time, model_photo_data_url, brief_json";
            const colsLegacy = isLabo
              ? "cake_id, channel, pickup_time, model_photo_data_url"
              : "cake_id, channel, deposit_method, pickup_time, model_photo_data_url";
            const r = await db.from("cake_dz_metadata").select(colsWithBrief).eq("client_id", ctx.clientId).limit(400);
            if (r.error && (r.error.code === "42703" || r.error.code === "PGRST204")) {
              return db.from("cake_dz_metadata").select(colsLegacy).eq("client_id", ctx.clientId).limit(400);
            }
            return r;
          })()
        : Promise.resolve({ data: null, error: null }),
      isOwner && simulationOn
        ? db
            .from("pricing_hub_configs")
            .select("payload, starter_focus")
            .eq("client_id", ctx.clientId)
            .maybeSingle()
        : Promise.resolve({ data: null, error: null }),
      // RT-06 : pointages_express est strictement réservé au propriétaire (jamais accessible au rôle labo).
      isOwner
        ? db
            .from("pointages_express")
            .select("id, date_pointage, worker_key, worker_name, statut, note, updated_at")
            .eq("client_id", ctx.clientId)
            .order("date_pointage", { ascending: false })
            .limit(1200)
        : Promise.resolve({ data: null, error: null }),
      isOwner && achatsOn
        ? db
            .from("dettes_grossistes")
            .select(
              "id, fournisseur_nom, telephone, categorie, montant_total_da, montant_regle_da, date_echeance, note, statut, reglements, created_at",
            )
            .eq("client_id", ctx.clientId)
            .order("created_at", { ascending: false })
            .limit(300)
        : Promise.resolve({ data: null, error: null }),
    ]);

    const anyMissing = [cashOutRes, cakeMetaRes, pricingRes, attendanceRes, debtsRes].some((r) =>
      isMissingTableError(r.error),
    );
    if (anyMissing) {
      return { ...empty, ok: false, tableAvailable: false, erreur: "Vos données restent sur cet appareil : la mise à jour de votre espace n’est pas encore active." };
    }

    const drawerCashOuts: DrawerCashOutEntry[] = ((cashOutRes.data ?? []) as Record<string, unknown>[]).map((r) => ({
      id: String(r.id),
      siteId: r.site_id ? String(r.site_id) : undefined,
      date: String(r.date_sortie).slice(0, 10),
      kind: r.categorie as DrawerCashOutKind,
      amountDa: Math.round(Number(r.montant_da) || 0),
      label: String(r.libelle ?? ""),
      workerId: r.worker_id ? String(r.worker_id) : undefined,
      workerName: r.worker_name ? String(r.worker_name) : undefined,
      createdAt: String(r.created_at ?? new Date().toISOString()),
    }));

    const cakeMetaMap: Record<string, CakeDzMeta> = {};
    for (const r of (cakeMetaRes.data ?? []) as unknown as Record<string, unknown>[]) {
      const cakeId = String(r.cake_id ?? "");
      if (!cakeId) continue;
      cakeMetaMap[cakeId] = {
        channel: (r.channel as CakeDzMeta["channel"]) ?? "whatsapp",
        depositMethod: isLabo ? "especes" : ((r.deposit_method as CakeDzMeta["depositMethod"]) ?? "especes"),
        pickupTime: String(r.pickup_time ?? "16:00"),
        modelPhotoDataUrl: isSafeCompressedImageDataUrl(r.model_photo_data_url) ? r.model_photo_data_url : undefined,
        ...(r.brief_json && typeof r.brief_json === "object" ? { briefJson: r.brief_json } : {}),
      };
    }

    const attendance: ExpressAttendanceEntry[] = ((attendanceRes.data ?? []) as Record<string, unknown>[]).map((r) => ({
      id: String(r.id),
      date: String(r.date_pointage).slice(0, 10),
      workerKey: String(r.worker_key),
      workerName: String(r.worker_name),
      status: r.statut as ExpressAttendanceStatus,
      note: r.note ? String(r.note) : undefined,
      updatedAt: String(r.updated_at ?? new Date().toISOString()),
    }));

    const wholesalerDebts: WholesalerDebtEntry[] = ((debtsRes.data ?? []) as Record<string, unknown>[]).map((r) => ({
      id: String(r.id),
      fournisseurNom: String(r.fournisseur_nom),
      telephone: String(r.telephone ?? ""),
      categorie: (r.categorie as WholesalerCategory) ?? "matieres",
      montantTotalDa: Number(r.montant_total_da) || 0,
      montantRegleDa: Number(r.montant_regle_da) || 0,
      dateEcheance: r.date_echeance ? String(r.date_echeance).slice(0, 10) : null,
      note: String(r.note ?? ""),
      statut: r.statut === "solde" || r.statut === "annule" ? r.statut : "ouvert",
      reglements: Array.isArray(r.reglements) ? (r.reglements as WholesalerDebtEntry["reglements"]) : [],
      createdAt: String(r.created_at ?? new Date().toISOString()),
    }));

    const pricingRow = pricingRes.data as { payload?: PricingHubConfig; starter_focus?: boolean } | null;

    return {
      ok: true,
      tableAvailable: true,
      drawerCashOuts,
      cakeMetaMap,
      pricingConfig: isOwner && pricingRow?.payload && typeof pricingRow.payload === "object" ? pricingRow.payload : null,
      starterFocus: isOwner && typeof pricingRow?.starter_focus === "boolean" ? pricingRow.starter_focus : null,
      attendance,
      wholesalerDebts,
    };
  } catch {
    return { ...empty, ok: false, tableAvailable: false, erreur: "Serveur indisponible — mode hors-ligne actif." };
  }
}

/** Enregistre ou met à jour une sortie tiroir (Propriétaire ou Vendeuse avec contrôle plafond/PIN SQL). */
export async function upsertDrawerCashOutCloudAction(
  entry: DrawerCashOutEntry,
  ownerPin?: string,
): Promise<{
  ok: boolean;
  tableAvailable?: boolean;
  erreur?: string;
}> {
  const ctx = await getSessionContext();
  if (!ctx || ctx.mode !== "supabase") return { ok: false, erreur: "Session expirée. Veuillez vous reconnecter." };
  if (ctx.role !== "proprietaire" && ctx.role !== "vendeur") {
    return { ok: false, erreur: "Sorties tiroir réservées à la boutique." };
  }
  const disabled = await lireModulesDesactives(ctx);
  if (disabled === null || disabled.has("caisse")) {
    return { ok: false, erreur: "Module Caisse indisponible ou désactivé." };
  }
  if (!SAFE_ID_RE.test(entry.id) || !ISO_DATE_RE.test(entry.date)) {
    return { ok: false, erreur: "Identifiant ou date invalide." };
  }
  const validKinds = new Set<DrawerCashOutKind>(["achat_marche", "avance_ouvrier", "retrait_patron"]);
  const amount = Math.round(Number(entry.amountDa) || 0);
  if (!validKinds.has(entry.kind) || amount <= 0 || amount > 50_000_000) {
    return { ok: false, erreur: "Montant ou catégorie invalide." };
  }
  if (ctx.role === "vendeur" && entry.kind === "retrait_patron") {
    return { ok: false, erreur: "Les retraits patron sont réservés au propriétaire." };
  }
  const cleanLabel = (entry.label ?? "").trim().slice(0, 120);
  if (ctx.role === "vendeur" && cleanLabel.length < 3) {
    return { ok: false, erreur: "Motif obligatoire (3 caractères minimum) pour toute sortie tiroir." };
  }

  try {
    const db = await createClient();
    const resolvedSiteId = await resolveDefaultSiteId(db, ctx.clientId, entry.siteId);
    if (!resolvedSiteId) {
      return { ok: false, erreur: "Aucune boutique configurée pour enregistrer cette sortie tiroir." };
    }
    const cleanPin = (ownerPin ?? "").trim();
    let error = null;
    if (ctx.role === "vendeur" || cleanPin) {
      const rpcRes = await db.rpc("enregistrer_sortie_tiroir_securisee", {
        p_id: entry.id,
        p_site_id: resolvedSiteId,
        p_date_sortie: entry.date,
        p_categorie: entry.kind,
        p_montant_da: amount,
        p_libelle: cleanLabel || entry.kind,
        p_worker_id: entry.workerId ? entry.workerId.slice(0, 64) : null,
        p_worker_name: entry.workerName ? entry.workerName.slice(0, 80) : null,
        p_pin_patron: cleanPin || null,
      });
      if (rpcRes.error && (rpcRes.error.code === "PGRST202" || rpcRes.error.code === "42883")) {
        if (ctx.role === "vendeur") return { ok: false, erreur: "Migration sécurité caisse requise : aucune sortie vendeur enregistrée.", tableAvailable: false };
        const fallbackRes = await db.from("sorties_tiroir").upsert(
          {
            id: entry.id,
            client_id: ctx.clientId,
            site_id: resolvedSiteId,
            date_sortie: entry.date,
            categorie: entry.kind,
            montant_da: amount,
            libelle: cleanLabel || entry.kind,
            worker_id: entry.workerId ? entry.workerId.slice(0, 64) : null,
            worker_name: entry.workerName ? entry.workerName.slice(0, 80) : null,
            auteur_id: ctx.authUserId,
          },
          { onConflict: "client_id,id" },
        );
        error = fallbackRes.error;
      } else {
        error = rpcRes.error;
      }
    } else {
      const directRes = await db.from("sorties_tiroir").upsert(
        {
          id: entry.id,
          client_id: ctx.clientId,
          site_id: resolvedSiteId,
          date_sortie: entry.date,
          categorie: entry.kind,
          montant_da: amount,
          libelle: cleanLabel || entry.kind,
          worker_id: entry.workerId ? entry.workerId.slice(0, 64) : null,
          worker_name: entry.workerName ? entry.workerName.slice(0, 80) : null,
          auteur_id: ctx.authUserId,
        },
        { onConflict: "client_id,id" },
      );
      error = directRes.error;
    }
    if (error) {
      const errMsg =
        error.code === "P0001" || error.code === "42501"
          ? error.message
          : isMissingTableError(error)
            ? "Mise à jour de votre espace nécessaire pour synchroniser avec le cloud."
            : messageUtilisateur(error, "Enregistrement refusé");
      return {
        ok: false,
        tableAvailable: !isMissingTableError(error),
        erreur: errMsg,
      };
    }
    revalidatePath("/caisse");
    revalidatePath("/cloture");
    revalidatePath("/simulation");
    revalidatePath("/tableau-de-bord");
    return { ok: true, tableAvailable: true };
  } catch {
    return { ok: false, erreur: "Réseau indisponible — conservé localement." };
  }
}

export async function deleteDrawerCashOutCloudAction(entryId: string): Promise<{
  ok: boolean;
  tableAvailable?: boolean;
  erreur?: string;
}> {
  const ctx = await getSessionContext();
  if (!ctx || ctx.mode !== "supabase") return { ok: false, erreur: "Session expirée. Veuillez vous reconnecter." };
  if (!canDeleteDrawerCashOut(ctx.role)) {
    return { ok: false, erreur: "Seul le propriétaire peut supprimer une sortie tiroir." };
  }
  const disabled = await lireModulesDesactives(ctx);
  if (disabled === null || disabled.has("caisse")) {
    return { ok: false, erreur: "Module Caisse indisponible ou désactivé." };
  }
  if (!SAFE_ID_RE.test(entryId)) return { ok: false, erreur: "Identifiant invalide." };

  try {
    const db = await createClient();
    const { data, error } = await db
      .from("sorties_tiroir")
      .delete()
      .eq("id", entryId)
      .eq("client_id", ctx.clientId)
      .select("id")
      .maybeSingle();
    if (error) {
      return {
        ok: false,
        tableAvailable: !isMissingTableError(error),
        erreur: messageUtilisateur(error, "Suppression refusée"),
      };
    }
    if (!data) {
      return { ok: false, tableAvailable: true, erreur: "Sortie introuvable." };
    }
    revalidatePath("/caisse");
    revalidatePath("/cloture");
    revalidatePath("/simulation");
    return { ok: true, tableAvailable: true };
  } catch {
    return { ok: false, erreur: "Réseau indisponible." };
  }
}

/** Synchronise canal WhatsApp/Instagram, mode d'acompte BaridiMob et photo modèle compressée. */
export async function upsertCakeDzMetaCloudAction(
  cakeId: string,
  meta: CakeDzMeta,
): Promise<{ ok: boolean; tableAvailable?: boolean; erreur?: string }> {
  const ctx = await getSessionContext();
  if (!ctx || ctx.mode !== "supabase") return { ok: false, erreur: "Session expirée. Veuillez vous reconnecter." };
  if (ctx.role !== "proprietaire" && ctx.role !== "vendeur") {
    return { ok: false, erreur: "Modification réservée au comptoir ou au propriétaire." };
  }
  const disabled = await lireModulesDesactives(ctx);
  if (disabled === null || disabled.has("cake-design")) {
    return { ok: false, erreur: "Module Commandes gâteaux indisponible ou désactivé." };
  }
  if (!SAFE_ID_RE.test(cakeId)) return { ok: false, erreur: "Commande invalide." };
  const validChannels = new Set(["whatsapp", "instagram", "comptoir", "vitrine"]);
  const validMethods = new Set(["especes", "baridimob", "cib"]);
  if (!validChannels.has(meta.channel) || !validMethods.has(meta.depositMethod)) {
    return { ok: false, erreur: "Canal ou mode d’acompte invalide." };
  }
  const photo = meta.modelPhotoDataUrl
    ? isSafeCompressedImageDataUrl(meta.modelPhotoDataUrl)
      ? meta.modelPhotoDataUrl
      : null
    : null;
  if (meta.modelPhotoDataUrl && !photo) {
    return { ok: false, erreur: "Format ou taille de photo non autorisé." };
  }

  try {
    const db = await createClient();
    const baseRecord = {
      client_id: ctx.clientId,
      cake_id: cakeId,
      channel: meta.channel,
      deposit_method: meta.depositMethod,
      pickup_time: (meta.pickupTime || "16:00").slice(0, 16),
      model_photo_data_url: photo,
      updated_by: ctx.authUserId,
      updated_at: new Date().toISOString(),
    };
    const withBrief =
      meta.briefJson && typeof meta.briefJson === "object"
        ? { ...baseRecord, brief_json: meta.briefJson }
        : baseRecord;
    let { error } = await db.from("cake_dz_metadata").upsert(withBrief, { onConflict: "client_id,cake_id" });
    if (error && (error.code === "42703" || error.code === "PGRST204") && "brief_json" in withBrief) {
      ({ error } = await db.from("cake_dz_metadata").upsert(baseRecord, { onConflict: "client_id,cake_id" }));
    }
    if (error) {
      return {
        ok: false,
        tableAvailable: !isMissingTableError(error),
        erreur: messageUtilisateur(error, "Synchronisation gâteau refusée"),
      };
    }
    // ML-17 : persiste aussi frais_livraison_da et caution_presentoir_da sur `cakes` en base (plus uniquement localStorage).
    if (meta.briefJson && typeof meta.briefJson === "object" && /^[0-9a-f-]{36}$/i.test(cakeId)) {
      const brief = meta.briefJson as Record<string, unknown>;
      const deliveryFee =
        brief.deliveryMode === "delivery" ? Math.max(0, Number(brief.deliveryFeeDa ?? 0) || 0) : 0;
      const standDeposit = Math.max(0, Number(brief.standDepositDa ?? 0) || 0);
      const standStatus =
        typeof brief.standStatus === "string" &&
        ["none", "en_cours", "rendu_rembourse", "non_rendu_retenu"].includes(brief.standStatus)
          ? brief.standStatus
          : standDeposit > 0
            ? "en_cours"
            : "none";
      const { error: feeErr } = await db.rpc("maj_cake_frais_caution", {
        p_id: cakeId,
        p_frais_livraison_da: deliveryFee,
        p_caution_presentoir_da: standDeposit,
        p_caution_statut: standStatus,
      });
      if (feeErr && feeErr.code !== "PGRST202" && feeErr.code !== "42883") {
        return {
          ok: false,
          tableAvailable: true,
          erreur: messageUtilisateur(feeErr, "Mise à jour frais/caution refusée"),
        };
      }
    }
    revalidatePath("/cake-design");
    revalidatePath("/production");
    revalidatePath("/planning");
    return { ok: true, tableAvailable: true };
  } catch {
    return { ok: false, erreur: "Réseau indisponible." };
  }
}

/** Sauvegarde la configuration Calcul & Prix + préférence Mode Essentiel (Propriétaire uniquement). */
export async function savePricingHubConfigCloudAction(input: {
  payload?: PricingHubConfig;
  starterFocus?: boolean;
}): Promise<{ ok: boolean; tableAvailable?: boolean; erreur?: string }> {
  const ctx = await getSessionContext();
  if (!ctx || ctx.mode !== "supabase") return { ok: false, erreur: "Session expirée. Veuillez vous reconnecter." };
  if (ctx.role !== "proprietaire") {
    return { ok: false, erreur: "Calcul & Prix est strictement réservé au propriétaire." };
  }
  const disabled = await lireModulesDesactives(ctx);
  if (disabled === null || disabled.has("simulation")) {
    return { ok: false, erreur: "Module Simulation indisponible ou désactivé." };
  }
  if (input.payload && JSON.stringify(input.payload).length > 250_000) {
    return { ok: false, erreur: "Configuration trop volumineuse." };
  }

  try {
    const db = await createClient();
    const record: Record<string, unknown> = {
      client_id: ctx.clientId,
      updated_by: ctx.authUserId,
      updated_at: new Date().toISOString(),
    };
    if (input.payload) record.payload = input.payload;
    if (typeof input.starterFocus === "boolean") record.starter_focus = input.starterFocus;

    const { error } = await db
      .from("pricing_hub_configs")
      .upsert(record, { onConflict: "client_id" });
    if (error) {
      return {
        ok: false,
        tableAvailable: !isMissingTableError(error),
        erreur: messageUtilisateur(error, "Sauvegarde refusée"),
      };
    }
    revalidatePath("/simulation");
    revalidatePath("/tableau-de-bord");
    return { ok: true, tableAvailable: true };
  } catch {
    return { ok: false, erreur: "Réseau indisponible." };
  }
}

/**
 * Pointage Express quotidien : strictement réservé au Propriétaire (RT-06).
 * Aucun montant de salaire ou d'avance n'est jamais accepté ou renvoyé ici.
 */
export async function upsertExpressAttendanceCloudAction(input: {
  date: string;
  workerKey?: string;
  workerName: string;
  status: ExpressAttendanceStatus;
  note?: string;
}): Promise<{ ok: boolean; entry?: ExpressAttendanceEntry; tableAvailable?: boolean; erreur?: string }> {
  const ctx = await getSessionContext();
  if (!ctx || ctx.mode !== "supabase") return { ok: false, erreur: "Session expirée. Veuillez vous reconnecter." };
  if (ctx.role !== "proprietaire") {
    return { ok: false, erreur: "Pointage strictement réservé au propriétaire." };
  }
  if (!ISO_DATE_RE.test(input.date)) return { ok: false, erreur: "Date invalide." };
  const valid = new Set<ExpressAttendanceStatus>(["present", "demi", "absent"]);
  if (!valid.has(input.status)) return { ok: false, erreur: "Statut de pointage invalide." };
  const workerName = input.workerName.trim().slice(0, 80);
  if (!workerName) return { ok: false, erreur: "Nom de l’ouvrier requis." };
  const workerKey = normalizeWorkerKey(input.workerKey || workerName);
  const id = `${input.date}::${workerKey}`;
  const updatedAt = new Date().toISOString();

  try {
    const db = await createClient();
    const { error } = await db.from("pointages_express").upsert(
      {
        id,
        client_id: ctx.clientId,
        date_pointage: input.date,
        worker_key: workerKey,
        worker_name: workerName,
        statut: input.status,
        note: (input.note ?? "").trim().slice(0, 160),
        auteur_id: ctx.authUserId,
        updated_at: updatedAt,
      },
      { onConflict: "client_id,date_pointage,worker_key" },
    );
    if (error) {
      return {
        ok: false,
        tableAvailable: !isMissingTableError(error),
        erreur: messageUtilisateur(error, "Pointage refusé"),
      };
    }
    revalidatePath("/tableau-de-bord");
    revalidatePath("/simulation");
    return {
      ok: true,
      tableAvailable: true,
      entry: {
        id,
        date: input.date,
        workerKey,
        workerName,
        status: input.status,
        note: (input.note ?? "").trim().slice(0, 160) || undefined,
        updatedAt,
      },
    };
  } catch {
    return { ok: false, erreur: "Réseau indisponible." };
  }
}

/** Crée ou met à jour une dette grossiste (Propriétaire uniquement). */
export async function upsertWholesalerDebtCloudAction(entry: WholesalerDebtEntry): Promise<{
  ok: boolean;
  tableAvailable?: boolean;
  erreur?: string;
}> {
  const ctx = await getSessionContext();
  if (!ctx || ctx.mode !== "supabase") return { ok: false, erreur: "Session expirée. Veuillez vous reconnecter." };
  if (ctx.role !== "proprietaire") {
    return { ok: false, erreur: "Le carnet grossistes est réservé au propriétaire." };
  }
  const disabled = await lireModulesDesactives(ctx);
  if (disabled === null || disabled.has("achats")) {
    return { ok: false, erreur: "Module Achats indisponible ou désactivé." };
  }
  if (!SAFE_ID_RE.test(entry.id) || !entry.fournisseurNom.trim()) {
    return { ok: false, erreur: "Nom du grossiste requis." };
  }
  const total = Math.round(Number(entry.montantTotalDa) * 100) / 100;
  if (!Number.isFinite(total) || total <= 0 || total > 100_000_000) {
    return { ok: false, erreur: "Montant invalide." };
  }
  const dateEcheance = entry.dateEcheance && ISO_DATE_RE.test(entry.dateEcheance) ? entry.dateEcheance : null;

  try {
    const db = await createClient();
    const { error } = await db.rpc("enregistrer_dette_grossiste", {
      p_id: entry.id,
      p_fournisseur_nom: entry.fournisseurNom.trim().slice(0, 120),
      p_telephone: (entry.telephone ?? "").trim().slice(0, 40),
      p_categorie: entry.categorie,
      p_montant_total_da: total,
      p_date_echeance: dateEcheance,
      p_note: (entry.note ?? "").trim().slice(0, 300),
    });
    if (error) {
      if (error.code === "PGRST202" || error.code === "42883") {
        return {
          ok: false,
          tableAvailable: false,
          erreur: "Votre espace doit être mis à jour pour enregistrer cette dette fournisseur sans perdre les règlements.",
        };
      }
      if (error.code === "P0001") {
        return { ok: false, tableAvailable: true, erreur: error.message };
      }
      return {
        ok: false,
        tableAvailable: !isMissingTableError(error),
        erreur: messageUtilisateur(error, "Enregistrement grossiste refusé"),
      };
    }
    revalidatePath("/tableau-de-bord");
    return { ok: true, tableAvailable: true };
  } catch {
    return { ok: false, erreur: "Réseau indisponible." };
  }
}

/** Enregistre un versement par tranche sur une dette grossiste (Propriétaire uniquement). */
export async function payWholesalerDebtCloudAction(input: {
  debtId: string;
  montantDa: number;
  mode: WholesalerPaymentMode;
  note?: string;
}): Promise<{ ok: boolean; tableAvailable?: boolean; erreur?: string }> {
  const ctx = await getSessionContext();
  if (!ctx || ctx.mode !== "supabase") return { ok: false, erreur: "Session expirée. Veuillez vous reconnecter." };
  if (ctx.role !== "proprietaire") return { ok: false, erreur: "Réservé au propriétaire." };
  const disabled = await lireModulesDesactives(ctx);
  if (disabled === null || disabled.has("achats")) {
    return { ok: false, erreur: "Module Achats indisponible ou désactivé." };
  }
  if (!SAFE_ID_RE.test(input.debtId)) return { ok: false, erreur: "Dette invalide." };
  const pay = Math.round(Number(input.montantDa) * 100) / 100;
  if (!Number.isFinite(pay) || pay <= 0 || pay > 100_000_000) return { ok: false, erreur: "Montant invalide." };

  try {
    const db = await createClient();
    const rpcRes = await db.rpc("enregistrer_paiement_dette_grossiste", {
      p_dette_id: input.debtId,
      p_montant_da: pay,
      p_mode: input.mode,
      p_note: (input.note ?? "").trim().slice(0, 140),
    });
    if (!rpcRes.error) {
      revalidatePath("/tableau-de-bord");
      return { ok: true, tableAvailable: true };
    }
    if (rpcRes.error.code !== "PGRST202" && rpcRes.error.code !== "42883") {
      return {
        ok: false,
        tableAvailable: !isMissingTableError(rpcRes.error),
        erreur: messageUtilisateur(rpcRes.error, "Règlement refusé"),
      };
    }
    // Repli pré-migration 66
    const { data: row, error: readErr } = await db
      .from("dettes_grossistes")
      .select("montant_total_da, montant_regle_da, statut, reglements")
      .eq("id", input.debtId)
      .eq("client_id", ctx.clientId)
      .maybeSingle();
    if (readErr) {
      return { ok: false, tableAvailable: !isMissingTableError(readErr), erreur: messageUtilisateur(readErr, "Lecture refusée") };
    }
    if (!row || row.statut !== "ouvert") return { ok: false, erreur: "Dette introuvable ou déjà soldée." };
    const total = Number(row.montant_total_da) || 0;
    const paid = Number(row.montant_regle_da) || 0;
    const applied = Math.min(Math.max(0, total - paid), pay);
    const nextPaid = Math.round((paid + applied) * 100) / 100;
    const prevRegs = Array.isArray(row.reglements) ? row.reglements : [];
    const nextRegs = [
      ...prevRegs,
      { montantDa: applied, mode: input.mode, note: (input.note ?? "").trim().slice(0, 140), at: new Date().toISOString() },
    ];
    const { error: updErr } = await db
      .from("dettes_grossistes")
      .update({
        montant_regle_da: nextPaid,
        statut: nextPaid >= total ? "solde" : "ouvert",
        reglements: nextRegs,
        updated_at: new Date().toISOString(),
      })
      .eq("id", input.debtId)
      .eq("client_id", ctx.clientId);
    if (updErr) return { ok: false, tableAvailable: true, erreur: messageUtilisateur(updErr, "Règlement refusé") };
    revalidatePath("/tableau-de-bord");
    return { ok: true, tableAvailable: true };
  } catch {
    return { ok: false, erreur: "Réseau indisponible." };
  }
}

export async function loadShopProfileCloudAction(): Promise<{
  ok: boolean;
  profile: Record<string, unknown> | null;
}> {
  const ctx = await getSessionContext();
  if (!ctx || ctx.mode !== "supabase") return { ok: false, profile: null };
  try {
    const db = await createClient();
    const { data, error } = await db
      .from("clients")
      .select("profil_metier_json")
      .eq("id", ctx.clientId)
      .maybeSingle();
    if (error) {
      if (isMissingTableError(error)) return { ok: true, profile: null };
      return { ok: false, profile: null };
    }
    const raw = (data as { profil_metier_json?: unknown } | null)?.profil_metier_json;
    return { ok: true, profile: raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null };
  } catch {
    return { ok: false, profile: null };
  }
}

export async function saveShopProfileCloudAction(profile: Record<string, unknown>): Promise<{ ok: boolean }> {
  const ctx = await getSessionContext();
  if (!ctx || ctx.mode !== "supabase" || ctx.role !== "proprietaire") return { ok: false };
  if (!profile || typeof profile !== "object" || Array.isArray(profile)) return { ok: false };
  try {
    if (JSON.stringify(profile).length > 32_768) return { ok: false };
    const db = await createClient();
    const { error } = await db
      .from("clients")
      .update({ profil_metier_json: profile })
      .eq("id", ctx.clientId);
    if (error) return { ok: false };
    revalidatePath("/parametres");
    revalidatePath("/tableau-de-bord");
    return { ok: true };
  } catch {
    return { ok: false };
  }
}
