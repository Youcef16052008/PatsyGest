import { logIgnoredError } from "../safe-error";
import type { AssistantActionPreview, AssistantResponse } from "./types";

/** Historique local limité ; aucun aperçu exécutable n'est conservé. */
export type HistoryMessage = { id: string; role: "user" | "assistant"; text: string; href?: string; hrefLabel?: string; feedback?: "up" | "down" };
export const HISTORY_PREFIX = "patisgest.assistant.history.v1.";
export const MAX_HISTORY = 30;

export function safeAssistantWhatsappHref(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 4000) return undefined;
  try {
    const u = new URL(value);
    return u.protocol === "https:" && (u.hostname === "wa.me" || u.hostname === "api.whatsapp.com") && !u.username && !u.password && !u.port ? u.href : undefined;
  } catch (error) { logIgnoredError("pati-assistant-history-link", error); return undefined; }
}

export function safeAssistantWhatsappLabel(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() && value.length <= 80 ? value.trim() : undefined;
}

export function assistantWhatsappDetails(response: Pick<AssistantResponse, "links" | "rows">): { href: string; hrefLabel?: string } | null {
  for (const link of response.links) {
    const href = link.kind === "whatsapp" ? safeAssistantWhatsappHref(link.href) : undefined;
    if (href) { const hrefLabel = safeAssistantWhatsappLabel(link.label); return { href, ...(hrefLabel ? { hrefLabel } : {}) }; }
  }
  for (const row of response.rows) {
    const href = safeAssistantWhatsappHref(row.whatsappHref);
    if (href) { const hrefLabel = safeAssistantWhatsappLabel(row.whatsappLabel); return { href, ...(hrefLabel ? { hrefLabel } : {}) }; }
  }
  return null;
}

export function parseHistory(raw: string | null): HistoryMessage[] {
  if (!raw || raw.length > 100_000) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.slice(-MAX_HISTORY).flatMap((item: unknown) => {
      if (!item || typeof item !== "object") return [];
      const m = item as Record<string, unknown>;
      if (typeof m.id !== "string" || m.id.length > 100 || (m.role !== "user" && m.role !== "assistant") || typeof m.text !== "string" || m.text.length > 10_000) return [];
      const href = safeAssistantWhatsappHref(m.href);
      const hrefLabel = href ? safeAssistantWhatsappLabel(m.hrefLabel) : undefined;
      return [{ id: m.id, role: m.role, text: m.text, ...(href ? { href } : {}), ...(hrefLabel ? { hrefLabel } : {}), ...(m.feedback === "up" || m.feedback === "down" ? { feedback: m.feedback } : {}) }];
    });
  } catch { return []; }
}


/** Référence Cloud incertaine : session scopée uniquement, jamais l’historique patron en localStorage. */
export const CLOUD_PENDING_PREFIX = "patisgest_pati_history_pending_v1";
const cloudKinds = new Set(["production_plan", "production_faite", "entree_stock", "declarer_pertes", "encaisser_credit"]);
const boundedString = (value: unknown, max: number): value is string => typeof value === "string" && value.length <= max;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ref = /^[\w-]{8,64}$/;
const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
export function parseCloudPending(raw: string | null): AssistantActionPreview | null {
  if (!raw || raw.length > 15_000) return null;
  try {
    const v: unknown = JSON.parse(raw);
    if (!v || typeof v !== "object") return null;
    const p = v as Record<string, unknown>;
    if (typeof p.kind !== "string" || !cloudKinds.has(p.kind) || typeof p.idempotencyKey !== "string" || !ref.test(p.idempotencyKey) || !boundedString(p.title, 500) || !p.title || !boundedString(p.summary, 3000) || !p.summary || typeof p.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(p.date) || Number.isNaN(new Date(`${p.date}T00:00:00Z`).getTime()) || new Date(`${p.date}T00:00:00Z`).toISOString().slice(0, 10) !== p.date) return null;
    for (const field of ["articleId", "recipeId", "recipeVersionId", "siteId", "creditId"]) if (p[field] != null && (typeof p[field] !== "string" || !uuid.test(p[field]))) return null;
    for (const field of ["articleNom", "siteLabel", "unite", "debiteur", "telephone"]) if (p[field] != null && !boundedString(p[field], 200)) return null;
    for (const field of ["qty", "amountDa"]) if (p[field] != null && (!finite(p[field]) || (p[field] as number) <= 0)) return null;
    for (const field of ["unitPriceDa", "estimatedCostDa", "remainingAfterDa"]) if (p[field] != null && (!finite(p[field]) || (p[field] as number) < 0)) return null;
    if (!Array.isArray(p.warnings) || !Array.isArray(p.shortages) || !Array.isArray(p.details)) return null;
    if (p.kind === "production_plan" && (typeof p.recipeVersionId !== "string" || !uuid.test(p.recipeVersionId))) return null;
    if ((p.kind === "production_faite" || p.kind === "entree_stock" || p.kind === "declarer_pertes") && (typeof p.articleId !== "string" || !uuid.test(p.articleId))) return null;
    if ((p.kind === "production_plan" || p.kind === "production_faite" || p.kind === "entree_stock" || p.kind === "declarer_pertes") && (!finite(p.qty) || p.qty <= 0 || p.qty > 10000)) return null;
    if (p.kind === "entree_stock" && (!finite(p.unitPriceDa) || p.unitPriceDa <= 0 || p.unitPriceDa > 500000)) return null;
    if (p.kind === "encaisser_credit" && (typeof p.creditId !== "string" || !uuid.test(p.creditId) || !finite(p.amountDa) || p.amountDa <= 0 || p.amountDa > 100000000)) return null;
    const warnings = p.warnings.filter((w): w is string => boundedString(w, 1000)).slice(0, 20);
    const shortages = p.shortages.filter((w): w is AssistantActionPreview["shortages"][number] => Boolean(w && typeof w === "object" && typeof w.articleId === "string" && uuid.test(w.articleId) && boundedString(w.nom, 200) && boundedString(w.unite, 32) && finite(w.required) && finite(w.available) && finite(w.missing))).slice(0, 50);
    const details = p.details.filter((w): w is AssistantActionPreview["details"][number] => Boolean(w && typeof w === "object" && boundedString(w.label, 200) && boundedString(w.value, 1000) && (w.isCurrency == null || typeof w.isCurrency === "boolean"))).slice(0, 30);
    const optional = (key: string) => p[key] == null ? {} : { [key]: p[key] };
    return { kind: p.kind, idempotencyKey: p.idempotencyKey, title: p.title, summary: p.summary, date: p.date, ...optional("articleId"), ...optional("articleNom"), ...optional("recipeId"), ...optional("recipeVersionId"), ...optional("siteId"), ...optional("siteLabel"), ...optional("qty"), ...optional("unite"), ...optional("unitPriceDa"), ...optional("estimatedCostDa"), ...optional("creditId"), ...optional("debiteur"), ...optional("telephone"), ...optional("amountDa"), ...optional("remainingAfterDa"), warnings, shortages, details } as AssistantActionPreview;
  } catch { return null; }
}
