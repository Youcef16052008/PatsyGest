"use server";
import { getSessionContext } from "./auth";
import { createClient } from "./supabase/server";
import {
  sanitizeFlowAuditLog,
  sanitizeFlowStrategyConfig,
  type FlowDecisionAuditEntry,
  type FlowStrategyConfig,
} from "./flow-engine";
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
          "decision_id,decision_date,source,title,impact_da,realized_da,status,note,recorded_at",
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
            decision_date: /^\d{4}-\d{2}-\d{2}$/.test(clean.date)
              ? clean.date
              : new Date().toISOString().slice(0, 10),
            source: clean.source,
            title: clean.title.slice(0, 180),
            impact_da: Math.min(1e8, clean.impactDa),
            realized_da: clean.realizedDa ?? null,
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
