import { logIgnoredError } from "../safe-error";

/** Historique local limité ; aucun aperçu exécutable n'est conservé. */
export type HistoryMessage = { id: string; role: "user" | "assistant"; text: string; href?: string; feedback?: "up" | "down" };
export const HISTORY_PREFIX = "patisgest.assistant.history.v1.";
export const MAX_HISTORY = 30;

export function parseHistory(raw: string | null): HistoryMessage[] {
  if (!raw || raw.length > 100_000) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.slice(-MAX_HISTORY).flatMap((item: unknown) => {
      if (!item || typeof item !== "object") return [];
      const m = item as Record<string, unknown>;
      if (typeof m.id !== "string" || m.id.length > 100 || (m.role !== "user" && m.role !== "assistant") || typeof m.text !== "string" || m.text.length > 10_000) return [];
      let href: string | undefined;
      if (typeof m.href === "string") {
        try { const u = new URL(m.href); if (u.protocol === "https:" && u.hostname === "wa.me" && !u.username && !u.password && !u.port) href = u.href; } catch (error) { logIgnoredError("pati-assistant-history-link", error); }
      }
      return [{ id: m.id, role: m.role, text: m.text, ...(href ? { href } : {}), ...(m.feedback === "up" || m.feedback === "down" ? { feedback: m.feedback } : {}) }];
    });
  } catch { return []; }
}
