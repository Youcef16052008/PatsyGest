"use server";

import { revalidatePath } from "next/cache";
import { getSessionContext } from "./auth";
import { createClient } from "./supabase/server";
import { messageUtilisateur } from "./erreurs-db";
import { lireModulesDesactives } from "./modules-access";
import { verifierAccesEquipe } from "./staff-access-server";
import { OFFLINE_OP_KINDS, type OfflineQueuedOp, type OfflineOpAck } from "./offline-ops-queue";
import type { MonthlyFinanceConfig } from "./monthly-finance";
import type { CustomerCrmRecord, SigMonthlySnapshot, SignedTransferSlip, StaffAttendanceAdvanceEntry, SupplierDebtEntry, VitrineRestockAlert } from "./suite-pro-dz";
import { jourLocal, plusJours } from "./workspace-data";

export type SuiteProCloudData = {
  config: MonthlyFinanceConfig | null; targets: Record<string, number>; bankBalanceDa: number;
  history: SigMonthlySnapshot[]; attendance: StaffAttendanceAdvanceEntry[];
  debts: SupplierDebtEntry[]; alerts: VitrineRestockAlert[]; transfers: SignedTransferSlip[]; crm: CustomerCrmRecord[];
};
export type SuiteProLoadResult = { ok: boolean; tableAvailable: boolean; data?: SuiteProCloudData; erreur?: string };
const missing = (e: { code?: string }) => ["42P01", "42703", "PGRST202", "PGRST204", "PGRST205", "42883"].includes(e.code ?? "");
const UUID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;

/** L'identité déclarée est comparée à la session, jamais utilisée comme autorisation. */
export async function applySuiteProOperation(op: OfflineQueuedOp): Promise<OfflineOpAck & { tableAvailable?: boolean }> {
  const ctx = await getSessionContext();
  if (!ctx || ctx.mode !== "supabase" || ctx.clientId !== op.scopeKey || ctx.authUserId !== op.authUserId) return { ok: false, authExpired: true, erreur: "Reconnectez le compte d’origine pour synchroniser cette opération." };
  if (!UUID.test(op.id) || !OFFLINE_OP_KINDS.includes(op.kind) || !op.payload || JSON.stringify(op.payload).length > 200000) return { ok: false, erreur: "Opération invalide." };
  const ownerOnly = ["sig_config", "sig_snapshot", "pointage", "dette", "crm"].includes(op.kind);
  if (ownerOnly && ctx.role !== "proprietaire") return { ok: false, erreur: "Réservé au propriétaire." };
  if (op.kind === "transfert" && ctx.role === "vendeur") return { ok: false, erreur: "Départ réservé au laboratoire." };
  if (op.kind === "cloture" && (ctx.role === "labo" || (op.payload.type === "produits" && ctx.role !== "proprietaire"))) return { ok: false, erreur: "Rôle non autorisé à clôturer." };
  if (op.kind === "reception" && op.payload.type === "achat" && ctx.role === "vendeur") return { ok: false, erreur: "Achats réservés au laboratoire." };
  if (op.kind === "alerte_vitrine" && ((op.payload.action === "statut" && ctx.role === "vendeur") || (op.payload.action !== "statut" && ctx.role === "labo"))) return { ok: false, erreur: "Action non autorisée pour ce rôle." };
  const access = await verifierAccesEquipe({ role: ctx.role, demo: false });
  if (!access.autorise) return { ok: false, erreur: access.message };
  const disabled = await lireModulesDesactives(ctx);
  const moduleName =
    op.kind === "cloture"
      ? "cloture"
      : op.kind === "transfert"
        ? "transferts"
        : op.kind === "reception"
          ? op.payload.type === "achat"
            ? "achats"
            : ctx.role === "vendeur"
              ? "stocks"
              : "transferts"
          : op.kind === "alerte_vitrine"
            ? op.payload.action === "statut"
              ? "production"
              : "caisse"
            : op.kind === "crm"
              ? "caisse"
              : op.kind === "dette"
                ? "achats"
                : op.kind === "sig_config" || op.kind === "sig_snapshot"
                  ? "simulation"
                  : null;
  if (disabled === null || (moduleName && disabled.has(moduleName))) return { ok: false, erreur: "Module indisponible ou désactivé." };
  try {
    const db = await createClient();
    const { data, error } = await db.rpc("suite_pro_appliquer_operation", { p_operation_id: op.id, p_kind: op.kind, p_payload: op.payload, p_expected_client: ctx.clientId, p_expected_user: ctx.authUserId });
    if (error) return { ok: false, tableAvailable: !missing(error), permanent: error.code === "P0001" || error.code === "23505" || error.code === "23514" || error.code === "42501", transient: missing(error) || ["08006", "57014", "PGRST000", "PGRST001"].includes(error.code ?? ""), authExpired: error.code === "PGRST301", erreur: missing(error) ? "Opération conservée sur cet appareil : synchronisation impossible pour le moment." : messageUtilisateur(error, "Opération refusée") };
    const ack = data as OfflineOpAck | null;
    if (!ack?.ok || ack.operationId !== op.id) return { ok: false, transient: true, erreur: "Accusé serveur non confirmé. L’opération reste en attente." };
    for (const path of ["/tableau-de-bord", "/cloture", "/stocks", "/production", "/transferts", "/achats", "/caisse"]) revalidatePath(path);
    return { ok: true, operationId: op.id, tableAvailable: true };
  } catch { return { ok: false, erreur: "Réseau indisponible : opération conservée pour une nouvelle tentative." }; }
}

export async function loadSuiteProCloud(expectedClientId: string, expectedAuthUserId: string): Promise<SuiteProLoadResult> {
  const ctx = await getSessionContext();
  if (!ctx || ctx.mode !== "supabase" || ctx.clientId !== expectedClientId || ctx.authUserId !== expectedAuthUserId) return { ok: false, tableAvailable: false, erreur: "Session modifiée." };
  const access = await verifierAccesEquipe({ role: ctx.role, demo: false });
  if (!access.autorise) return { ok: false, tableAvailable: true, erreur: access.message };
  const disabled = await lireModulesDesactives(ctx);
  if (disabled === null) return { ok: false, tableAvailable: true, erreur: "Autorisations indisponibles." };
  try {
    const db = await createClient(), owner = ctx.role === "proprietaire", today = jourLocal();
    // Collections bornées par date, paginées sans troncature silencieuse.
    async function all(table: string, since?: { field: string; date: string }) {
      const rows: Record<string, unknown>[] = [];
      const MAX_PAGES = 50;
      for (let pageIdx = 0; pageIdx < MAX_PAGES; pageIdx++) {
        const start = pageIdx * 500;
        let query = db.from(table).select("*").eq("client_id", ctx!.clientId);
        if (since) query = query.gte(since.field, since.date);
        const res = await query.order("id").range(start, start + 499);
        if (res.error) throw res.error;
        rows.push(...(res.data ?? []));
        if ((res.data?.length ?? 0) < 500) return rows;
      }
      return rows;
    }
    const [configRes, histRes, attendance, debts, alerts, transfers, crm, sitesRes, articlesRes] = await Promise.all([
      owner && !disabled.has("simulation") ? db.from("sig_configurations").select("*").eq("client_id", ctx.clientId).maybeSingle() : null,
      owner && !disabled.has("simulation") ? db.from("sig_snapshots").select("data").eq("client_id", ctx.clientId).order("mois", { ascending: false }).limit(12) : null,
      owner ? all("pointages_avances", { field: "date_pointage", date: `${today.slice(0, 7)}-01` }) : [],
      owner && !disabled.has("achats") ? all("dettes_fournisseurs") : [],
      !disabled.has("caisse") || !disabled.has("production") ? all("alertes_vitrine", { field: "created_at", date: plusJours(today, -60) }) : [],
      !disabled.has("transferts") ? all("bons_transfert_signes", { field: "created_at", date: plusJours(today, -60) }) : [],
      owner && !disabled.has("caisse") ? all("crm_clients") : [],
      db.from("sites").select("id,nom").eq("client_id", ctx.clientId),
      db.from(ctx.role === "labo" ? "labo_articles" : "articles").select("id,nom").eq("client_id", ctx.clientId),
    ]);
    for (const res of [configRes, histRes, sitesRes, articlesRes]) if (res?.error) throw res.error;
    const labels = new Map((sitesRes.data ?? []).map(s => [s.id, s.nom]));
    const names = new Map((articlesRes.data ?? []).map(a => [a.id, a.nom]));
    const conf = configRes?.data;
    return { ok: true, tableAvailable: true, data: {
      config: conf?.config?.version === 1 ? conf.config as MonthlyFinanceConfig : null,
      targets: conf?.objectifs ?? {}, bankBalanceDa: Number(conf?.solde_banque_da ?? 0),
      history: (histRes?.data ?? []).map(r => r.data as SigMonthlySnapshot),
      attendance: attendance.map(r => ({ id: String(r.id), date: String(r.date_pointage), siteId: String(r.site_id), employeNom: String(r.employe_nom), role: r.role_employe as StaffAttendanceAdvanceEntry["role"], statut: r.statut as StaffAttendanceAdvanceEntry["statut"], salaireJourDa: Number(r.salaire_jour_da), avanceDa: Number(r.avance_da), prisAuTiroir: Boolean(r.pris_au_tiroir), note: String(r.note ?? "") })),
      debts: debts.map(r => r.data as SupplierDebtEntry),
      alerts: alerts.map(r => ({ id: String(r.id), siteId: String(r.site_id), siteLabel: labels.get(r.site_id) ?? "Boutique", articleId: String(r.article_id), articleNom: names.get(r.article_id) ?? "Produit", qtyRequested: Number(r.quantite), currentStock: Number(r.stock_signale), statut: r.statut as VitrineRestockAlert["statut"], createdAt: String(r.created_at), createdBy: "Équipe boutique" })),
      transfers: transfers.map(r => r.data as SignedTransferSlip),
      crm: crm.map(r => ({ id: String(r.id), nom: String(r.nom), telephone: String(r.telephone), visites: Number(r.visites), totalDepenseDa: Number(r.total_depense_da), points: Number(r.points), evenementLabel: String(r.evenement_label ?? ""), evenementDate: r.evenement_date as string | null, dernierAchat: r.dernier_achat as string | undefined })),
    } };
  } catch (e) {
    const error = e as { code?: string; message?: string };
    return { ok: false, tableAvailable: !missing(error), erreur: missing(error) ? "Suite Pro fonctionne sur cet appareil : la synchronisation cloud sera disponible après mise à jour de votre espace." : "Lecture cloud indisponible ; le cache local reste disponible." };
  }
}

export async function loadActualPurchases30Days(today: string): Promise<{ ok: boolean; bySite: Record<string, number>; erreur?: string }> {
  const ctx = await getSessionContext();
  if (!ctx || ctx.mode !== "supabase" || ctx.role !== "proprietaire") return { ok: false, bySite: {} };
  const disabled = await lireModulesDesactives(ctx);
  if (disabled === null || disabled.has("achats")) return { ok: false, bySite: {}, erreur: "Module Achats désactivé." };
  try {
    const db = await createClient();
    const { data, error } = await db.rpc("achats_reels_30_jours", { p_jusqua: today });
    if (error) return { ok: false, bySite: {}, erreur: missing(error) ? "Achats réels indisponibles pour le moment." : messageUtilisateur(error, "Achats indisponibles") };
    if (!Array.isArray(data)) return { ok: false, bySite: {}, erreur: "Agrégat achats non confirmé." };
    return { ok: true, bySite: Object.fromEntries(data.map(r => [String(r.site_id), Number(r.montant_da)])) };
  } catch { return { ok: false, bySite: {}, erreur: "Lecture des achats indisponible." }; }
}

export async function getCakeTrackingCode(cakeId: string): Promise<{ code?: string; erreur?: string }> {
  const ctx = await getSessionContext();
  if (!ctx || ctx.mode !== "supabase" || ctx.role === "labo" || !UUID.test(cakeId)) return { erreur: "Suivi indisponible." };
  const disabled = await lireModulesDesactives(ctx);
  if (!disabled || disabled.has("cake-design")) return { erreur: "Module indisponible." };
  const access = await verifierAccesEquipe({ role: ctx.role, demo: false });
  if (!access.autorise) return { erreur: access.message };
  try {
    const db = await createClient();
    const { data, error } = await db.from("cakes").select("code_suivi").eq("client_id", ctx.clientId).eq("id", cakeId).maybeSingle();
    return !error && /^[a-f0-9]{32}$/.test(data?.code_suivi ?? "") ? { code: data!.code_suivi } : { erreur: "Commande introuvable ou suivi indisponible." };
  } catch { return { erreur: "Suivi inaccessible pour le moment." }; }
}
