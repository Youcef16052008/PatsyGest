"use server";

import { revalidatePath } from "next/cache";
import { getSessionContext } from "./auth";
import { createClient } from "./supabase/server";
import { messageUtilisateur } from "./erreurs-db";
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
import { canDeleteDrawerCashOut } from "./permissions";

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
    const isOwner = ctx.role === "proprietaire";
    const isSeller = ctx.role === "vendeur";
    const isLabo = ctx.role === "labo";

    const [cashOutRes, cakeMetaRes, pricingRes, attendanceRes, debtsRes] = await Promise.all([
      isOwner || isSeller
        ? db
            .from("sorties_tiroir")
            .select("id, site_id, date_sortie, categorie, montant_da, libelle, worker_id, worker_name, created_at")
            .eq("client_id", ctx.clientId)
            .order("created_at", { ascending: false })
            .limit(400)
        : Promise.resolve({ data: null, error: null }),
      db
        .from("cake_dz_metadata")
        .select(
          isLabo
            ? "cake_id, channel, pickup_time, model_photo_data_url"
            : "cake_id, channel, deposit_method, pickup_time, model_photo_data_url",
        )
        .eq("client_id", ctx.clientId)
        .limit(400),
      isOwner
        ? db
            .from("pricing_hub_configs")
            .select("payload, starter_focus")
            .eq("client_id", ctx.clientId)
            .maybeSingle()
        : Promise.resolve({ data: null, error: null }),
      isOwner || isLabo
        ? db
            .from("pointages_express")
            .select("id, date_pointage, worker_key, worker_name, statut, note, updated_at")
            .eq("client_id", ctx.clientId)
            .order("date_pointage", { ascending: false })
            .limit(1200)
        : Promise.resolve({ data: null, error: null }),
      isOwner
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
      return { ...empty, ok: false, tableAvailable: false, erreur: "Migration 65 non encore appliquée — cache local actif." };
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

/** Enregistre ou met à jour une sortie tiroir (Propriétaire ou Vendeuse uniquement). */
export async function upsertDrawerCashOutCloudAction(entry: DrawerCashOutEntry): Promise<{
  ok: boolean;
  tableAvailable?: boolean;
  erreur?: string;
}> {
  const ctx = await getSessionContext();
  if (!ctx || ctx.mode !== "supabase") return { ok: false, erreur: "Session Supabase requise." };
  if (ctx.role !== "proprietaire" && ctx.role !== "vendeur") {
    return { ok: false, erreur: "Sorties tiroir réservées à la boutique." };
  }
  if (!SAFE_ID_RE.test(entry.id) || !ISO_DATE_RE.test(entry.date)) {
    return { ok: false, erreur: "Identifiant ou date invalide." };
  }
  const validKinds = new Set<DrawerCashOutKind>(["achat_marche", "avance_ouvrier", "retrait_patron"]);
  const amount = Math.round(Number(entry.amountDa) || 0);
  if (!validKinds.has(entry.kind) || amount <= 0 || amount > 50_000_000) {
    return { ok: false, erreur: "Montant ou catégorie invalide." };
  }

  try {
    const db = await createClient();
    const { error } = await db.from("sorties_tiroir").upsert(
      {
        id: entry.id,
        client_id: ctx.clientId,
        site_id: (entry.siteId ?? "default").slice(0, 64),
        date_sortie: entry.date,
        categorie: entry.kind,
        montant_da: amount,
        libelle: (entry.label || entry.kind).trim().slice(0, 120),
        worker_id: entry.workerId ? entry.workerId.slice(0, 64) : null,
        worker_name: entry.workerName ? entry.workerName.slice(0, 80) : null,
        auteur_id: ctx.authUserId,
      },
      { onConflict: "id" },
    );
    if (error) {
      return {
        ok: false,
        tableAvailable: !isMissingTableError(error),
        erreur: isMissingTableError(error) ? "Migration 65 requise pour la synchro cloud." : messageUtilisateur(error, "Enregistrement refusé"),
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
  if (!ctx || ctx.mode !== "supabase") return { ok: false, erreur: "Session Supabase requise." };
  // RLS `sorties_tiroir_delete_owner_only` (migration 66) refuse déjà le
  // vendeur ; on le refuse aussi ici, explicitement, avec un message clair :
  // une sortie de tiroir masque un manquant, elle ne se supprime pas au comptoir.
  if (!canDeleteDrawerCashOut(ctx.role)) {
    return { ok: false, erreur: "Seul le propriétaire peut retirer une sortie de tiroir." };
  }
  if (!SAFE_ID_RE.test(entryId)) return { ok: false, erreur: "Identifiant invalide." };

  try {
    const db = await createClient();
    const { error } = await db
      .from("sorties_tiroir")
      .delete()
      .eq("id", entryId)
      .eq("client_id", ctx.clientId);
    if (error) {
      return {
        ok: false,
        tableAvailable: !isMissingTableError(error),
        erreur: messageUtilisateur(error, "Suppression refusée"),
      };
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
  if (!ctx || ctx.mode !== "supabase") return { ok: false, erreur: "Session Supabase requise." };
  if (ctx.role !== "proprietaire" && ctx.role !== "vendeur") {
    return { ok: false, erreur: "Modification réservée au comptoir ou au propriétaire." };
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
    const { error } = await db.from("cake_dz_metadata").upsert(
      {
        client_id: ctx.clientId,
        cake_id: cakeId,
        channel: meta.channel,
        deposit_method: meta.depositMethod,
        pickup_time: (meta.pickupTime || "16:00").slice(0, 16),
        model_photo_data_url: photo,
        updated_by: ctx.authUserId,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "client_id,cake_id" },
    );
    if (error) {
      return {
        ok: false,
        tableAvailable: !isMissingTableError(error),
        erreur: messageUtilisateur(error, "Synchronisation gâteau refusée"),
      };
    }
    revalidatePath("/cake-design");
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
  if (!ctx || ctx.mode !== "supabase") return { ok: false, erreur: "Session Supabase requise." };
  if (ctx.role !== "proprietaire") {
    return { ok: false, erreur: "Calcul & Prix est strictement réservé au propriétaire." };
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
 * Pointage Express quotidien : Propriétaire ET Chef Labo autorisés.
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
  if (!ctx || ctx.mode !== "supabase") return { ok: false, erreur: "Session Supabase requise." };
  if (ctx.role !== "proprietaire" && ctx.role !== "labo") {
    return { ok: false, erreur: "Pointage réservé au propriétaire et au chef labo." };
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
  if (!ctx || ctx.mode !== "supabase") return { ok: false, erreur: "Session Supabase requise." };
  if (ctx.role !== "proprietaire") {
    return { ok: false, erreur: "Le carnet grossistes est réservé au propriétaire." };
  }
  if (!SAFE_ID_RE.test(entry.id) || !entry.fournisseurNom.trim()) {
    return { ok: false, erreur: "Nom du grossiste requis." };
  }
  const total = Math.round(Number(entry.montantTotalDa) * 100) / 100;
  const regle = Math.max(0, Math.round(Number(entry.montantRegleDa) * 100) / 100);
  if (!Number.isFinite(total) || total <= 0 || total > 100_000_000 || regle > total) {
    return { ok: false, erreur: "Montant invalide." };
  }

  try {
    const db = await createClient();
    const { error } = await db.from("dettes_grossistes").upsert(
      {
        id: entry.id,
        client_id: ctx.clientId,
        fournisseur_nom: entry.fournisseurNom.trim().slice(0, 120),
        telephone: (entry.telephone ?? "").trim().slice(0, 40),
        categorie: entry.categorie,
        montant_total_da: total,
        montant_regle_da: regle,
        date_echeance: entry.dateEcheance && ISO_DATE_RE.test(entry.dateEcheance) ? entry.dateEcheance : null,
        note: (entry.note ?? "").trim().slice(0, 300),
        statut: entry.statut,
        reglements: entry.reglements,
        auteur_id: ctx.authUserId,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "id" },
    );
    if (error) {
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
  if (!ctx || ctx.mode !== "supabase") return { ok: false, erreur: "Session Supabase requise." };
  if (ctx.role !== "proprietaire") return { ok: false, erreur: "Réservé au propriétaire." };
  if (!SAFE_ID_RE.test(input.debtId)) return { ok: false, erreur: "Dette invalide." };
  const pay = Math.round(Number(input.montantDa) * 100) / 100;
  if (!Number.isFinite(pay) || pay <= 0 || pay > 100_000_000) return { ok: false, erreur: "Montant invalide." };

  try {
    const db = await createClient();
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
