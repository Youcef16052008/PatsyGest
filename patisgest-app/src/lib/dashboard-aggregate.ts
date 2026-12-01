/** Contrat JSON versionné de dashboard_multi_boutiques_resume. Aucune fausse vente. */
import type { MultiShopSale } from "./multi-boutique-analytics.ts";
export function parseDashboardAggregate(value: unknown): { rows: MultiShopSale[]; totalTickets: number } | null {
  if (!value || typeof value !== "object") return null;
  const data = value as Record<string, unknown>;
  if (data.version !== 1 || !Array.isArray(data.daily) || !Array.isArray(data.products) || !Number.isSafeInteger(Number(data.total_tickets)) || Number(data.total_tickets) < 0) return null;
  const rows: MultiShopSale[] = [];
  let tickets = 0;
  for (const input of data.daily) {
    if (!input || typeof input !== "object") return null;
    const r = input as Record<string, unknown>, count = Number(r.tickets), amount = Number(r.total_ttc);
    if (typeof r.site_id !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(String(r.date_vente)) || !Number.isSafeInteger(count) || count < 1 || !Number.isFinite(amount)) return null;
    tickets += count;
    rows.push({ siteId: r.site_id, date: String(r.date_vente), totalTTC: amount, ticketCount: count, modePaiement: typeof r.mode_paiement === "string" ? r.mode_paiement : null, shift: r.shift === "matin" || r.shift === "soir" ? r.shift : null, lignes: [] });
  }
  if (tickets !== Number(data.total_tickets)) return null;
  for (const input of data.products) {
    if (!input || typeof input !== "object") return null;
    const r = input as Record<string, unknown>, qty = Number(r.qty), amount = Number(r.total_ttc);
    if (typeof r.site_id !== "string" || typeof r.article_id !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(String(r.date_vente)) || !Number.isFinite(qty) || qty < 0 || !Number.isFinite(amount)) return null;
    rows.push({ siteId: r.site_id, date: String(r.date_vente), totalTTC: 0, ticketCount: 0, lignes: [{ articleId: r.article_id, qty, totalTTC: amount }] });
  }
  return { rows, totalTickets: tickets };
}
