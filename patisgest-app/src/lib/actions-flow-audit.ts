"use server";
import { getSessionContext } from "./auth";
import { createClient } from "./supabase/server";
import { jourLocal } from "./dz-date";
import { daToCents } from "./money-dz.ts";
import {
  sanitizeFlowAuditLog,
  sanitizeFlowStrategyConfig,
  type FlowDecisionAuditEntry,
  type FlowStrategyConfig,
} from "./flow-engine/index.ts";
const missing = new Set(["42P01", "42703", "PGRST204", "PGRST205"]);
const authorized = async () => {
  const ctx = await getSessionContext();
  return ctx && ctx.mode === "supabase" && ctx.role === "proprietaire"
    ? ctx
    : null;
};
export async function loadFlowAuditCloud() {
  const ctx = await authorized();
  if (!ctx)
    return {
      ok: false,
      tableAvailable: false,
      entries: [] as FlowDecisionAuditEntry[],
    };
  try {
    const db = await createClient(),
      r = await db
        .from("flow_decision_audit")
        .select(
          "decision_id,decision_key,site_id,confidence_level,decision_date,source,title,impact_da,realized_da,status,note,recorded_at",
        )
        .eq("client_id", ctx.clientId)
        .order("decision_date", { ascending: false })
        .limit(200);
    if (r.error)
      return {
        ok: false,
        tableAvailable: !missing.has(r.error.code),
        entries: [] as FlowDecisionAuditEntry[],
      };
    const entries = (r.data ?? []).map((x) => ({
      decisionId: String(x.decision_id),
      decisionKey: x.decision_key,
      siteId: x.site_id,
      confidence: x.confidence_level,
      date: String(x.decision_date).slice(0, 10),
      recordedAt: String(x.recorded_at),
      source: x.source,
      title: String(x.title),
      impactDa: Number(x.impact_da),
      realizedDa: x.realized_da == null ? undefined : Number(x.realized_da),
      status: x.status,
      note: x.note ? String(x.note) : undefined,
    }));
    return {
      ok: true,
      tableAvailable: true,
      entries: sanitizeFlowAuditLog(entries),
    };
  } catch {
    return {
      ok: false,
      tableAvailable: false,
      entries: [] as FlowDecisionAuditEntry[],
    };
  }
}
export async function upsertFlowDecisionCloud(entry: FlowDecisionAuditEntry) {
  const ctx = await authorized();
  if (!ctx) return { ok: false, tableAvailable: false };
  const [clean] = sanitizeFlowAuditLog([entry]);
  if (!clean) return { ok: false, tableAvailable: true };
  try {
    const db = await createClient(),
      r = await db
        .from("flow_decision_audit")
        .upsert(
          {
            client_id: ctx.clientId,
            decision_id: clean.decisionId.slice(0, 120),
            decision_key: (clean.decisionKey || clean.decisionId).slice(0, 160),
            site_id: clean.siteId ?? null,
            confidence_level: clean.confidence ?? null,
            estimated_impact_cents: daToCents(Math.min(1e8, clean.impactDa)),
            realized_impact_cents: clean.realizedDa == null ? null : daToCents(Math.min(1e8, clean.realizedDa)),
            decision_date: /^\d{4}-\d{2}-\d{2}$/.test(clean.date)
              ? clean.date
              : jourLocal(),
            source: clean.source,
            title: clean.title.slice(0, 180),
            impact_da: Math.min(1e8, clean.impactDa),
            realized_da: clean.realizedDa == null ? null : Math.min(1e8, clean.realizedDa),
            status: clean.status,
            note: clean.note ?? null,
            recorded_at: clean.recordedAt || new Date().toISOString(),
            updated_at: new Date().toISOString(),
          },
          { onConflict: "client_id,decision_id" },
        );
    return r.error
      ? { ok: false, tableAvailable: !missing.has(r.error.code) }
      : { ok: true, tableAvailable: true };
  } catch {
    return { ok: false, tableAvailable: false };
  }
}
export async function loadFlowStrategyCloud() {
  const ctx = await authorized();
  if (!ctx)
    return {
      ok: false,
      tableAvailable: false,
      config: null as FlowStrategyConfig | null,
    };
  try {
    const db = await createClient(),
      r = await db
        .from("flow_strategy_configs")
        .select("config")
        .eq("client_id", ctx.clientId)
        .maybeSingle();
    if (r.error)
      return {
        ok: false,
        tableAvailable: !missing.has(r.error.code),
        config: null,
      };
    return {
      ok: true,
      tableAvailable: true,
      config: r.data?.config ? sanitizeFlowStrategyConfig(r.data.config) : null,
    };
  } catch {
    return { ok: false, tableAvailable: false, config: null };
  }
}
export async function saveFlowStrategyCloud(config: FlowStrategyConfig) {
  const ctx = await authorized();
  if (!ctx) return { ok: false, tableAvailable: false };
  try {
    const db = await createClient(),
      r = await db
        .from("flow_strategy_configs")
        .upsert(
          {
            client_id: ctx.clientId,
            config: sanitizeFlowStrategyConfig(config),
            updated_at: new Date().toISOString(),
          },
          { onConflict: "client_id" },
        );
    return r.error
      ? { ok: false, tableAvailable: !missing.has(r.error.code) }
      : { ok: true, tableAvailable: true };
  } catch {
    return { ok: false, tableAvailable: false };
  }
}

/** Le contexte et les chiffres financiers ne sont jamais accessibles au labo. */
export async function loadFlowContextCloud(siteId: string | null = null) {
  const ctx = await authorized();
  if (!ctx) return { ok: false as const, data: null };
  if (siteId !== null && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(siteId))
    return { ok: false as const, data: null };
  try {
    const db = await createClient();
    const { data, error } = await db.rpc("patisgest_flow_context_snapshot", { p_site_id: siteId });
    if (error || !data || typeof data !== "object" || Array.isArray(data))
      return { ok: false as const, data: null };
    return { ok: true as const, data: data as Record<string, unknown> };
  } catch {
    return { ok: false as const, data: null };
  }
}

/** Les impacts estimés et réalisés restent distincts, y compris en cas d'erreur. */
export async function loadFlowRoiMensuelCloud(month: string, siteId: string | null = null) {
  const ctx = await authorized();
  if (!ctx || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month) ||
      (siteId !== null && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(siteId)))
    return { ok: false as const, data: null };
  try {
    const db = await createClient();
    const { data, error } = await db.rpc("patisgest_flow_roi_mensuel", { p_mois: month, p_site_id: siteId });
    if (error || !data || typeof data !== "object" || Array.isArray(data))
      return { ok: false as const, data: null };
    const row = data as Record<string, unknown>;
    const fields = ["decisions_total", "decisions_appliquees", "decisions_ignorees", "impact_estime_da", "impact_realise_da", "pertes_evitees_da"] as const;
    if (fields.some((field) => row[field] == null || !Number.isFinite(Number(row[field]))))
      return { ok: false as const, data: null };
    return { ok: true as const, data: {
      month,
      decisionsTotal: Number(row.decisions_total),
      decisionsApplied: Number(row.decisions_appliquees),
      decisionsIgnored: Number(row.decisions_ignorees),
      estimatedDa: Number(row.impact_estime_da),
      realizedDa: Number(row.impact_realise_da),
      savedDa: Number(row.pertes_evitees_da),
    } };
  } catch {
    return { ok: false as const, data: null };
  }
}
