import { estLotEligible, type StockLot } from "./workspace-data.ts";

export type DailyProductionEntry = {
  id: string;
  date: string; // YYYY-MM-DD (Africa/Algiers)
  articleId: string;
  qtyProduced: number;
  note?: string;
  recordedAt: string;
  recordedBy?: string;
};

export type DailyProductInput = {
  id: string;
  nom: string;
  code: string;
  unite: string;
  seuil: number;
  prixTTC: number;
};

export type DailySaleInput = {
  date: string;
  totalTTC: number;
  lignes: { articleId: string; qty: number; totalTTC?: number }[];
};

export type DailyProductAnalytics = {
  articleId: string;
  nom: string;
  code: string;
  unite: string;
  seuil: number;
  prixTTC: number;
  producedToday: number;
  soldToday: number;
  currentBoutiqueStock: number;
  /** Quantité conservée / restante en boutique après ventes du jour. */
  keptRemaining: number;
  revenueTodayDa: number;
  remainingValueDa: number;
  sellThroughPct: number | null;
};

export type DailyProductionSummary = {
  date: string;
  totalProduced: number;
  totalSold: number;
  totalRemaining: number;
  totalRevenueDa: number;
  totalRemainingValueDa: number;
  sellThroughPct: number | null;
  outOfStockCount: number;
  rows: DailyProductAnalytics[];
};

const round4 = (n: number) => Math.round(n * 10000) / 10000;
const round2 = (n: number) => Math.round(n * 100) / 100;

export function normalizeAlertSettings(
  seuilRaw: number,
  alerteJoursRaw: number,
): { seuil: number; alerteJours: number } {
  if (!Number.isFinite(seuilRaw) || seuilRaw < 0 || seuilRaw > 1e8) {
    throw new Error("Le seuil minimum doit être un nombre positif ou nul.");
  }
  const jours = Math.round(alerteJoursRaw);
  if (!Number.isFinite(alerteJoursRaw) || jours < 0 || jours > 365) {
    throw new Error("Le délai d’alerte DLC doit être compris entre 0 et 365 jours.");
  }
  return { seuil: round4(seuilRaw), alerteJours: jours };
}

/**
 * Calcule le bilan journalier de la boutique (renouvelé chaque jour `date`).
 * - `producedToday` : uniquement ce qui a été saisi pour `date`
 * - `soldToday` & `revenueTodayDa` : uniquement les ventes de `date`
 * - `currentBoutiqueStock` : stock éligible actuel en boutique (non bloqué, non périmé)
 */
export function computeDailyProductionAnalytics(params: {
  date: string;
  products: readonly DailyProductInput[];
  entries: readonly DailyProductionEntry[];
  lots: readonly StockLot[];
  sales: readonly DailySaleInput[];
  boutiqueSiteIds: readonly string[];
}): DailyProductionSummary {
  const { date, products, entries, lots, sales, boutiqueSiteIds } = params;
  const targetDay = date.slice(0, 10);
  const boutiqueSet = new Set(boutiqueSiteIds);

  const producedByArticle = new Map<string, number>();
  for (const entry of entries) {
    if (entry.date.slice(0, 10) !== targetDay) continue;
    if (!Number.isFinite(entry.qtyProduced) || entry.qtyProduced <= 0) continue;
    producedByArticle.set(
      entry.articleId,
      round4((producedByArticle.get(entry.articleId) ?? 0) + entry.qtyProduced),
    );
  }

  const soldByArticle = new Map<string, { qty: number; revenueDa: number }>();
  for (const sale of sales) {
    if (sale.date.slice(0, 10) !== targetDay) continue;
    for (const line of sale.lignes) {
      if (!Number.isFinite(line.qty) || line.qty <= 0) continue;
      const cur = soldByArticle.get(line.articleId) ?? { qty: 0, revenueDa: 0 };
      const lineRev =
        line.totalTTC != null && Number.isFinite(line.totalTTC) ? line.totalTTC : 0;
      soldByArticle.set(line.articleId, {
        qty: round4(cur.qty + line.qty),
        revenueDa: round2(cur.revenueDa + lineRev),
      });
    }
  }

  const stockByArticle = new Map<string, number>();
  for (const lot of lots) {
    if (boutiqueSet.size > 0 && !boutiqueSet.has(lot.siteId)) continue;
    if (!estLotEligible(lot, targetDay)) continue;
    stockByArticle.set(
      lot.articleId,
      round4((stockByArticle.get(lot.articleId) ?? 0) + lot.qte),
    );
  }

  const rows: DailyProductAnalytics[] = products
    .map((p) => {
      const producedToday = producedByArticle.get(p.id) ?? 0;
      const soldInfo = soldByArticle.get(p.id) ?? { qty: 0, revenueDa: 0 };
      const soldToday = soldInfo.qty;
      const currentBoutiqueStock = stockByArticle.get(p.id) ?? 0;
      const keptRemaining = currentBoutiqueStock;
      const revenueTodayDa =
        soldInfo.revenueDa > 0
          ? round2(soldInfo.revenueDa)
          : round2(soldToday * Math.max(0, p.prixTTC));
      const remainingValueDa = round2(keptRemaining * Math.max(0, p.prixTTC));
      const denominator = Math.max(producedToday, round4(soldToday + keptRemaining));
      const sellThroughPct =
        denominator > 0 ? Math.min(100, Math.round((soldToday / denominator) * 100)) : null;

      return {
        articleId: p.id,
        nom: p.nom,
        code: p.code,
        unite: p.unite,
        seuil: p.seuil,
        prixTTC: p.prixTTC,
        producedToday,
        soldToday,
        currentBoutiqueStock,
        keptRemaining,
        revenueTodayDa,
        remainingValueDa,
        sellThroughPct,
      };
    })
    .sort((a, b) => a.nom.localeCompare(b.nom, "fr"));

  const totalProduced = round4(rows.reduce((s, r) => s + r.producedToday, 0));
  const totalSold = round4(rows.reduce((s, r) => s + r.soldToday, 0));
  const totalRemaining = round4(rows.reduce((s, r) => s + r.keptRemaining, 0));
  const totalRevenueDa = round2(rows.reduce((s, r) => s + r.revenueTodayDa, 0));
  const totalRemainingValueDa = round2(rows.reduce((s, r) => s + r.remainingValueDa, 0));
  const totalBase = Math.max(totalProduced, round4(totalSold + totalRemaining));
  const sellThroughPct =
    totalBase > 0 ? Math.min(100, Math.round((totalSold / totalBase) * 100)) : null;
  const outOfStockCount = rows.filter((r) => r.currentBoutiqueStock <= 0).length;

  return {
    date: targetDay,
    totalProduced,
    totalSold,
    totalRemaining,
    totalRevenueDa,
    totalRemainingValueDa,
    sellThroughPct,
    outOfStockCount,
    rows,
  };
}

export const DAILY_PROD_STORAGE_KEY_PREFIX = "patisgest.daily_prod.v1.";
export const ALERT_DAYS_STORAGE_KEY_PREFIX = "patisgest.alert_days.v1.";

export function sanitizeAlertDaysMap(raw: string | null | undefined): Record<string, number> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed)) {
      const n = Number(v);
      if (typeof k === "string" && k.length <= 100 && Number.isFinite(n) && n >= 0 && n <= 365) {
        out[k] = Math.round(n);
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function sanitizeDailyProdEntries(raw: string | null | undefined): DailyProductionEntry[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (x): x is DailyProductionEntry =>
        Boolean(x) &&
        typeof x === "object" &&
        typeof x.id === "string" &&
        typeof x.date === "string" &&
        /^\d{4}-\d{2}-\d{2}$/.test(x.date) &&
        typeof x.articleId === "string" &&
        typeof x.qtyProduced === "number" &&
        Number.isFinite(x.qtyProduced) &&
        x.qtyProduced > 0,
    );
  } catch {
    return [];
  }
}

export type ProdLotRow = {
  id: string;
  article_id: string;
  numero: string;
  qte_init: number | string;
  date_reception?: string | null;
  created_at?: string | null;
};

/**
 * Convertit les lots `PROD-AAAAMMJJ-XXXX` lus en base en entrées « Production du jour »
 * afin que tous les appareils voient le même compteur « Fabriqué ce jour », même une fois
 * les lots entièrement vendus (`qte_rest = 0`).
 */
export function entriesFromProdLots(rows: readonly ProdLotRow[]): DailyProductionEntry[] {
  const out: DailyProductionEntry[] = [];
  for (const row of rows) {
    const qty = Number(row.qte_init);
    if (!row.id || !row.article_id || !Number.isFinite(qty) || qty <= 0) continue;
    const m = /^PROD-(\d{4})(\d{2})(\d{2})-/i.exec(String(row.numero ?? ""));
    const parsedFromNum = m ? `${m[1]}-${m[2]}-${m[3]}` : "";
    const fallbackDate = String(row.date_reception ?? row.created_at ?? "").slice(0, 10);
    const date = /^\d{4}-\d{2}-\d{2}$/.test(parsedFromNum)
      ? parsedFromNum
      : /^\d{4}-\d{2}-\d{2}$/.test(fallbackDate)
        ? fallbackDate
        : "";
    if (!date) continue;
    out.push({
      id: row.id,
      date,
      articleId: row.article_id,
      qtyProduced: qty,
      note: row.numero,
      recordedAt: row.created_at ?? `${date}T00:00:00Z`,
    });
  }
  return out;
}