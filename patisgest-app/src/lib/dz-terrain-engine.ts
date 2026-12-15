/**
 * Moteur pur « PâtisGest Algérie · Édition Terrain A à Z » :
 *  1. 15 Classiques Algériens pour le « Déclic Rentabilité » en 5 minutes
 *  2. Emballages & boîtes / plateaux DZ (boîte 500g, 1kg, Layer Cake, plateau mariage)
 *  3. Sorties tiroir rapides (Achat marché express, Avance ouvrier liée à la paie, Retrait patron)
 *  4. Enrichissement Commandes & Gâteaux (WhatsApp/Instagram, acomptes BaridiMob/CIB/Espèces,
 *     photo modèle client, alerte retraits du matin, plafond journalier Saisons Choc Ramadan/Aïd/Mariages)
 *  5. Préférence « Mode Essentiel » ACTIVÉE PAR DÉFAUT (focus Caisse + Commandes + Calcul & Prix)
 *  6. Pointage Express quotidien (Présent = 1 / Demi-journée = 0.5 / Absent = 0) relié à la paie
 *  7. Carnet Dettes Grossistes & Livraisons B2B (Cafés / Hôtels + retours invendus + WhatsApp FR/AR)
 *  8. Bilan du soir WhatsApp / Ticket Z 80 mm en 1 clic (FR & AR)
 *
 * 100 % déterministe, zéro IA, cache local hors-ligne + pont cloud Supabase.
 */

import { logIgnoredError } from "./safe-error";
import { jourLocal as todayAlgiersIso } from "./dz-date";
export type DzPackagingPreset = {
  id: string;
  label: string;
  costDa: number;
  detail: string;
};

export const DZ_PACKAGING_PRESETS: readonly DzPackagingPreset[] = [
  { id: "none", label: "Sans boîte (comptoir)", costDa: 0, detail: "Sachet simple / papier" },
  { id: "caissette_indiv", label: "Caissette + carton individuel", costDa: 15, detail: "Éclair, tartelette, mille-feuille" },
  { id: "boite_500g", label: "Boîte 500 g + caissettes", costDa: 75, detail: "Gâteaux secs / orientaux 500 g" },
  { id: "boite_1kg", label: "Boîte 1 kg + ruban + caissettes", costDa: 140, detail: "Baklawa, makrout, dziriettes 1 kg" },
  { id: "boite_layer", label: "Boîte haute Layer Cake + semelle", costDa: 260, detail: "Gâteau anniversaire / Bento Cake" },
  { id: "plateau_mariage", label: "Plateau mariage 50 pcs + film + ruban", costDa: 420, detail: "Plateaux fiançailles / mariages / Aïd" },
];

export type DzClassicItem = {
  id: string;
  name: string;
  category: "boulangerie" | "oriental" | "patisserie" | "viennoiserie" | "cake";
  unit: "pcs" | "kg" | "plateau" | "gâteau";
  typicalRawCostDa: number;
  defaultPackagingId: string;
  typicalSellingPriceDa: number;
  note: string;
};

/** 20 classiques algériens pré-calibrés (Boulangerie, Viennoiserie, Pâtisserie & Cake Shop DZ 2025–2026). */
export const ALGERIAN_CLASSICS_15: readonly DzClassicItem[] = [
  { id: "dz-baguette", name: "Baguette traditionnelle (250 g)", category: "boulangerie", unit: "pcs", typicalRawCostDa: 8.5, defaultPackagingId: "none", typicalSellingPriceDa: 15, note: "Farine T55 + eau + levure + sel (TVA 0 %)" },
  { id: "dz-pain-complet", name: "Pain complet / céréales", category: "boulangerie", unit: "pcs", typicalRawCostDa: 24, defaultPackagingId: "none", typicalSellingPriceDa: 50, note: "Farine complète + graines + levain (TVA 9 %)" },
  { id: "dz-khobz-dar", name: "Khobz Dar / Pain maison", category: "boulangerie", unit: "pcs", typicalRawCostDa: 32, defaultPackagingId: "none", typicalSellingPriceDa: 70, note: "Semoule fine + lait + huile + sésame / nigelle" },
  { id: "dz-matlouh", name: "Matlouh / Kesra traditionnelle", category: "boulangerie", unit: "pcs", typicalRawCostDa: 26, defaultPackagingId: "none", typicalSellingPriceDa: 60, note: "Semoule moyenne + levure · fort volume Ramadan" },
  { id: "dz-pain-sandwich", name: "Pain sandwich / Burger brioché", category: "boulangerie", unit: "pcs", typicalRawCostDa: 18, defaultPackagingId: "none", typicalSellingPriceDa: 40, note: "Forte demande B2B fast-foods & cafétérias" },
  { id: "dz-eclair", name: "Éclair au chocolat", category: "patisserie", unit: "pcs", typicalRawCostDa: 68, defaultPackagingId: "caissette_indiv", typicalSellingPriceDa: 140, note: "Beurre + chocolat couverture + crème" },
  { id: "dz-millefeuille", name: "Mille-feuille vanille", category: "patisserie", unit: "pcs", typicalRawCostDa: 62, defaultPackagingId: "caissette_indiv", typicalSellingPriceDa: 130, note: "Feuilletage + crème pâtissière + fondant" },
  { id: "dz-tartelette", name: "Tartelette aux fruits frais", category: "patisserie", unit: "pcs", typicalRawCostDa: 95, defaultPackagingId: "caissette_indiv", typicalSellingPriceDa: 220, note: "Pâte sucrée + crème diplomate + fruits" },
  { id: "dz-kalb-el-louz", name: "Kalb El Louz (part)", category: "oriental", unit: "pcs", typicalRawCostDa: 48, defaultPackagingId: "caissette_indiv", typicalSellingPriceDa: 110, note: "Semoule grosse + smen + sirop fleur d’oranger" },
  { id: "dz-baklawa", name: "Baklawa aux amandes (1 kg)", category: "oriental", unit: "kg", typicalRawCostDa: 1750, defaultPackagingId: "boite_1kg", typicalSellingPriceDa: 3200, note: "Amandes blanchies + pâte filo + miel pur" },
  { id: "dz-makrout", name: "Makrout el louz / miel (1 kg)", category: "oriental", unit: "kg", typicalRawCostDa: 1150, defaultPackagingId: "boite_1kg", typicalSellingPriceDa: 2100, note: "Semoule + ghars/amandes + miel + huile" },
  { id: "dz-tcharek", name: "Tcharek M’seker amandes (1 kg)", category: "oriental", unit: "kg", typicalRawCostDa: 1620, defaultPackagingId: "boite_1kg", typicalSellingPriceDa: 2900, note: "Farce amandes + sucre glace + beurre" },
  { id: "dz-dziriettes", name: "Dziriettes miel & amandes (1 kg)", category: "oriental", unit: "kg", typicalRawCostDa: 1820, defaultPackagingId: "boite_1kg", typicalSellingPriceDa: 3300, note: "Forte main-d’œuvre façonnage + amandes" },
  { id: "dz-griwech", name: "Griwech sésame & miel (1 kg)", category: "oriental", unit: "kg", typicalRawCostDa: 520, defaultPackagingId: "boite_1kg", typicalSellingPriceDa: 1200, note: "Forte demande Ramadan · friture + miel" },
  { id: "dz-zlabia", name: "Zlabia Boufarik (1 kg)", category: "oriental", unit: "kg", typicalRawCostDa: 340, defaultPackagingId: "boite_500g", typicalSellingPriceDa: 800, note: "Rush Ramadan avant el-maghreb" },
  { id: "dz-croissant", name: "Croissant au beurre", category: "viennoiserie", unit: "pcs", typicalRawCostDa: 28, defaultPackagingId: "none", typicalSellingPriceDa: 60, note: "Beurre de tourage + farine + levure" },
  { id: "dz-pain-choc", name: "Pain au chocolat", category: "viennoiserie", unit: "pcs", typicalRawCostDa: 34, defaultPackagingId: "none", typicalSellingPriceDa: 70, note: "Tourage + 2 bâtons chocolat" },
  { id: "dz-layer-cake", name: "Layer Cake anniversaire (12 parts)", category: "cake", unit: "gâteau", typicalRawCostDa: 1650, defaultPackagingId: "boite_layer", typicalSellingPriceDa: 3800, note: "Génoise + ganache montée + décor thème" },
  { id: "dz-bento", name: "Bento Cake personnalisé", category: "cake", unit: "gâteau", typicalRawCostDa: 620, defaultPackagingId: "boite_layer", typicalSellingPriceDa: 1600, note: "Best-seller Instagram / WhatsApp" },
  { id: "dz-plateau-50", name: "Plateau mariage assorti (50 pcs)", category: "oriental", unit: "plateau", typicalRawCostDa: 3400, defaultPackagingId: "plateau_mariage", typicalSellingPriceDa: 6200, note: "Assortiment 5 variétés + présentation prestige" },
];

export type ClassicShockResult = {
  item: DzClassicItem;
  packagingDa: number;
  overheadDa: number;
  fullCostDa: number;
  netMarginDa: number;
  netMarginPct: number;
  recommendedPriceDa: number;
  status: "perte" | "serre" | "sain";
};

export function computeClassicShock(
  item: DzClassicItem,
  overheadRatePct: number,
  customSellingPriceDa?: number,
  customPackagingDa?: number,
): ClassicShockResult {
  const pkg =
    customPackagingDa ??
    DZ_PACKAGING_PRESETS.find((p) => p.id === item.defaultPackagingId)?.costDa ??
    0;
  const selling = Math.max(0, Math.round(customSellingPriceDa ?? item.typicalSellingPriceDa));
  const rate = Math.max(0, Math.min(75, overheadRatePct));
  const overheadDa = Math.round((selling * rate) / 100);
  const fullCostDa = Math.round(item.typicalRawCostDa + pkg + overheadDa);
  const netMarginDa = selling - fullCostDa;
  const netMarginPct = selling > 0 ? Math.round((netMarginDa / selling) * 1000) / 10 : 0;

  const direct = item.typicalRawCostDa + pkg;
  const denom = Math.max(0.2, 1 - (rate + 25) / 100);
  const rawRec = direct / denom;
  const step = rawRec >= 1000 ? 50 : 10;
  const recommendedPriceDa = Math.ceil(rawRec / step) * step;

  const status: ClassicShockResult["status"] =
    netMarginDa <= 0 ? "perte" : netMarginPct < 15 ? "serre" : "sain";

  return {
    item,
    packagingDa: pkg,
    overheadDa,
    fullCostDa,
    netMarginDa,
    netMarginPct,
    recommendedPriceDa,
    status,
  };
}

// ============================================================================
// SORTIES TIROIR RAPIDES (Achat marché / Avance ouvrier / Retrait patron)
// ============================================================================

export type DrawerCashOutKind = "achat_marche" | "avance_ouvrier" | "retrait_patron";

export type DrawerCashOutEntry = {
  id: string;
  date: string; // YYYY-MM-DD
  createdAt: string;
  kind: DrawerCashOutKind;
  amountDa: number;
  label: string;
  workerId?: string;
  workerName?: string;
  siteId?: string;
};

export const DRAWER_CASHOUT_LABELS: Record<DrawerCashOutKind, string> = {
  achat_marche: "Achat marché express",
  avance_ouvrier: "Avance ouvrier",
  retrait_patron: "Retrait patron",
};

export const DRAWER_CASHOUTS_STORAGE_PREFIX = "patisgest-drawer-cashouts-v1-";
export const DRAWER_CASHOUTS_EVENT = "patisgest-drawer-cashouts-updated";

export function sanitizeDrawerCashOuts(raw: unknown): DrawerCashOutEntry[] {
  if (!Array.isArray(raw)) return [];
  const validKinds = new Set<DrawerCashOutKind>(["achat_marche", "avance_ouvrier", "retrait_patron"]);
  const out: DrawerCashOutEntry[] = [];
  for (const item of raw.slice(0, 500)) {
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    const amount = Number(r.amountDa);
    if (!Number.isFinite(amount) || amount <= 0 || amount > 50_000_000) continue;
    const kind = validKinds.has(r.kind as DrawerCashOutKind)
      ? (r.kind as DrawerCashOutKind)
      : "achat_marche";
    const date =
      typeof r.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(r.date)
        ? r.date
        : todayAlgiersIso();
    out.push({
      id: typeof r.id === "string" && r.id.trim() ? r.id.trim().slice(0, 64) : `dc-${out.length + 1}`,
      date,
      createdAt: typeof r.createdAt === "string" ? r.createdAt : new Date().toISOString(),
      kind,
      amountDa: Math.round(amount),
      label: typeof r.label === "string" && r.label.trim() ? r.label.trim().slice(0, 120) : DRAWER_CASHOUT_LABELS[kind],
      workerId: typeof r.workerId === "string" && r.workerId.trim() ? r.workerId.trim().slice(0, 64) : undefined,
      workerName: typeof r.workerName === "string" && r.workerName.trim() ? r.workerName.trim().slice(0, 80) : undefined,
      siteId: typeof r.siteId === "string" && r.siteId.trim() ? r.siteId.trim().slice(0, 64) : undefined,
    });
  }
  return out;
}

export function loadDrawerCashOuts(scopeKey: string): DrawerCashOutEntry[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(`${DRAWER_CASHOUTS_STORAGE_PREFIX}${scopeKey}`);
    return raw ? sanitizeDrawerCashOuts(JSON.parse(raw)) : [];
  } catch {
    return [];
  }
}

export function saveDrawerCashOuts(scopeKey: string, entries: DrawerCashOutEntry[]): void {
  if (typeof window === "undefined") return;
  try {
    const clean = sanitizeDrawerCashOuts(entries);
    window.localStorage.setItem(`${DRAWER_CASHOUTS_STORAGE_PREFIX}${scopeKey}`, JSON.stringify(clean));
    window.dispatchEvent(new CustomEvent(DRAWER_CASHOUTS_EVENT, { detail: { scopeKey } }));
  } catch (ignoredErr) {
    /* ignore storage quota errors */
    logIgnoredError("dz-terrain-engine", ignoredErr);
  }
}

const DRAWER_CASHOUTS_TOMBSTONES_PREFIX = "patisgest-drawer-cashouts-deleted-v1-";

export function loadDrawerCashOutTombstones(scopeKey: string): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(`${DRAWER_CASHOUTS_TOMBSTONES_PREFIX}${scopeKey}`);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string").slice(-300) : [];
  } catch {
    return [];
  }
}

export function markDrawerCashOutDeleted(scopeKey: string, id: string): void {
  if (typeof window === "undefined" || !id) return;
  try {
    const prev = loadDrawerCashOutTombstones(scopeKey);
    const next = [...new Set([...prev, id])].slice(-300);
    window.localStorage.setItem(`${DRAWER_CASHOUTS_TOMBSTONES_PREFIX}${scopeKey}`, JSON.stringify(next));
  } catch (ignoredErr) {
    logIgnoredError("dz-terrain-engine", ignoredErr);
  }
}

export function mergeDrawerCashOuts(
  cloudEntries: readonly DrawerCashOutEntry[],
  localEntries: readonly DrawerCashOutEntry[],
  tombstoneIds: readonly string[] = [],
): DrawerCashOutEntry[] {
  const deleted = new Set(tombstoneIds);
  const byId = new Map<string, DrawerCashOutEntry>();
  for (const e of localEntries) {
    if (!deleted.has(e.id)) byId.set(e.id, e);
  }
  for (const e of cloudEntries) {
    if (!deleted.has(e.id)) byId.set(e.id, e);
  }
  return [...byId.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 500);
}

/** Agrège les sorties tiroir d'un jour donné (pour la clôture du soir). */
export function summarizeDrawerCashOutsForDay(entries: readonly DrawerCashOutEntry[], day: string, siteId?: string) {
  let totalDa = 0;
  let achatMarcheDa = 0;
  let avanceOuvrierDa = 0;
  let retraitPatronDa = 0;
  const items: DrawerCashOutEntry[] = [];
  for (const e of entries) {
    if (e.date !== day || (siteId && e.siteId !== siteId)) continue;
    items.push(e);
    totalDa += e.amountDa;
    if (e.kind === "achat_marche") achatMarcheDa += e.amountDa;
    else if (e.kind === "avance_ouvrier") avanceOuvrierDa += e.amountDa;
    else retraitPatronDa += e.amountDa;
  }
  return { totalDa, achatMarcheDa, avanceOuvrierDa, retraitPatronDa, items };
}

/** Calcule le cumul des avances prises au tiroir par employé sur le mois YYYY-MM (pour Calcul & Prix → Équipe). */
export function computeWorkerAdvancesForMonth(
  entries: readonly DrawerCashOutEntry[],
  monthPrefix: string, // YYYY-MM
): { byWorkerId: Record<string, number>; byWorkerName: Record<string, number>; totalAdvancesDa: number } {
  const byWorkerId: Record<string, number> = {};
  const byWorkerName: Record<string, number> = {};
  let totalAdvancesDa = 0;
  for (const e of entries) {
    if (e.kind !== "avance_ouvrier") continue;
    if (!e.date.startsWith(monthPrefix)) continue;
    totalAdvancesDa += e.amountDa;
    if (e.workerId) {
      byWorkerId[e.workerId] = (byWorkerId[e.workerId] ?? 0) + e.amountDa;
    }
    if (e.workerName) {
      const k = e.workerName.trim().toLowerCase();
      byWorkerName[k] = (byWorkerName[k] ?? 0) + e.amountDa;
    }
  }
  return { byWorkerId, byWorkerName, totalAdvancesDa };
}

// ============================================================================
// COMMANDES & GÂTEAUX : WHATSAPP / INSTAGRAM / BARIDIMOB / SAISONS CHOC
// ============================================================================

export type OrderChannel = "whatsapp" | "instagram" | "comptoir" | "vitrine";
export type DepositPaymentMethod = "especes" | "baridimob" | "cib";

export type CakeDzMeta = {
  channel: OrderChannel;
  depositMethod: DepositPaymentMethod;
  pickupTime: string;
  modelPhotoDataUrl?: string;
  briefJson?: unknown;
};

export const ORDER_CHANNEL_LABELS: Record<OrderChannel, string> = {
  whatsapp: "WhatsApp",
  instagram: "Instagram",
  comptoir: "Comptoir",
  vitrine: "Vitrine en ligne",
};

export const DEPOSIT_METHOD_LABELS: Record<DepositPaymentMethod, string> = {
  especes: "Espèces",
  baridimob: "BaridiMob",
  cib: "Carte CIB / Edahabia",
};

export const CAKE_DZ_META_STORAGE_PREFIX = "patisgest-cake-dz-meta-v1-";
export const CAKE_CAPACITY_STORAGE_PREFIX = "patisgest-cake-daily-cap-v1-";
export const CAKE_DZ_META_EVENT = "patisgest-cake-dz-meta-updated";

export function isSafeCompressedImageDataUrl(url: unknown): url is string {
  return (
    typeof url === "string" &&
    url.length <= 360_000 &&
    /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(url)
  );
}

export function loadCakeDzMetaMap(scopeKey: string): Record<string, CakeDzMeta> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(`${CAKE_DZ_META_STORAGE_PREFIX}${scopeKey}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, CakeDzMeta>) : {};
  } catch {
    return {};
  }
}

export function saveCakeDzMetaMap(scopeKey: string, map: Record<string, CakeDzMeta>): Record<string, CakeDzMeta> {
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(`${CAKE_DZ_META_STORAGE_PREFIX}${scopeKey}`, JSON.stringify(map));
      window.dispatchEvent(new CustomEvent(CAKE_DZ_META_EVENT, { detail: { scopeKey } }));
    } catch (ignoredErr) {
      /* ignore quota */
      logIgnoredError("dz-terrain-engine", ignoredErr);
    }
  }
  return map;
}

export function saveCakeDzMeta(scopeKey: string, cakeId: string, meta: CakeDzMeta): Record<string, CakeDzMeta> {
  const current = loadCakeDzMetaMap(scopeKey);
  const next = { ...current, [cakeId]: meta };
  return saveCakeDzMetaMap(scopeKey, next);
}

export type CakeScheduleItem = {
  id: string;
  client: string;
  eventDate: string; // YYYY-MM-DD
  portions: number;
  totalDa: number;
  paidDa: number;
  balanceDa: number;
  status: string;
};

export type MorningPickupAlert = {
  todayCount: number;
  todayBalanceDa: number;
  tomorrowCount: number;
  tomorrowBalanceDa: number;
  todayItems: CakeScheduleItem[];
  tomorrowItems: CakeScheduleItem[];
};

export function addDaysIso(isoDate: string, deltaDays: number): string {
  const base = new Date(`${isoDate}T12:00:00Z`);
  if (Number.isNaN(base.getTime())) return isoDate;
  base.setUTCDate(base.getUTCDate() + deltaDays);
  return base.toISOString().slice(0, 10);
}

/** Alerte du matin : retraits prévus aujourd'hui et demain + reliquats exacts à encaisser. */
export function computeMorningPickupAlert(
  cakes: readonly CakeScheduleItem[],
  todayIso: string,
): MorningPickupAlert {
  const tomorrowIso = addDaysIso(todayIso, 1);
  const active = cakes.filter((c) => !["livre", "annule"].includes(c.status));
  const todayItems = active.filter((c) => c.eventDate === todayIso);
  const tomorrowItems = active.filter((c) => c.eventDate === tomorrowIso);
  return {
    todayCount: todayItems.length,
    todayBalanceDa: Math.round(todayItems.reduce((s, c) => s + Math.max(0, c.balanceDa), 0)),
    tomorrowCount: tomorrowItems.length,
    tomorrowBalanceDa: Math.round(tomorrowItems.reduce((s, c) => s + Math.max(0, c.balanceDa), 0)),
    todayItems,
    tomorrowItems,
  };
}

export type DayCapacityStatus = {
  date: string;
  ordersCount: number;
  totalPortions: number;
  totalRevenueDa: number;
  totalPaidDa: number;
  totalBalanceDa: number;
  loadPct: number;
  isFull: boolean;
  remainingOrders: number;
};

/** Calcule la charge journalière et les jours COMPLETS pour le mode « Saisons Choc » (Ramadan / Aïd / Mariages). */
export function computeSeasonDailyCapacity(
  cakes: readonly CakeScheduleItem[],
  maxOrdersPerDay: number,
  maxPortionsPerDay: number,
  fromIso: string,
): {
  days: DayCapacityStatus[];
  totalOrders: number;
  totalPaidDa: number;
  totalBalanceDa: number;
  fullDaysCount: number;
} {
  const capOrders = Math.max(1, Math.round(maxOrdersPerDay));
  const capPortions = Math.max(10, Math.round(maxPortionsPerDay));
  const byDate = new Map<string, CakeScheduleItem[]>();
  const upcoming = cakes.filter(
    (c) => !["livre", "annule"].includes(c.status) && c.eventDate >= fromIso,
  );

  for (const c of upcoming) {
    const arr = byDate.get(c.eventDate) ?? [];
    arr.push(c);
    byDate.set(c.eventDate, arr);
  }

  const days: DayCapacityStatus[] = [...byDate.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, list]) => {
      const ordersCount = list.length;
      const totalPortions = list.reduce((s, x) => s + Math.max(1, x.portions), 0);
      const totalRevenueDa = Math.round(list.reduce((s, x) => s + Math.max(0, x.totalDa), 0));
      const totalPaidDa = Math.round(list.reduce((s, x) => s + Math.max(0, x.paidDa), 0));
      const totalBalanceDa = Math.round(list.reduce((s, x) => s + Math.max(0, x.balanceDa), 0));
      const orderPct = (ordersCount / capOrders) * 100;
      const portionPct = (totalPortions / capPortions) * 100;
      const loadPct = Math.round(Math.max(orderPct, portionPct));
      const isFull = ordersCount >= capOrders || totalPortions >= capPortions;
      return {
        date,
        ordersCount,
        totalPortions,
        totalRevenueDa,
        totalPaidDa,
        totalBalanceDa,
        loadPct,
        isFull,
        remainingOrders: Math.max(0, capOrders - ordersCount),
      };
    });

  return {
    days,
    totalOrders: upcoming.length,
    totalPaidDa: Math.round(upcoming.reduce((s, c) => s + Math.max(0, c.paidDa), 0)),
    totalBalanceDa: Math.round(upcoming.reduce((s, c) => s + Math.max(0, c.balanceDa), 0)),
    fullDaysCount: days.filter((d) => d.isFull).length,
  };
}

// ============================================================================
// MODE « ESSENTIEL PAR DÉFAUT » (Activé dès le jour 1, 1 clic → Tout l'atelier)
// ============================================================================

export const STARTER_FOCUS_STORAGE_KEY = "patisgest-starter-focus-v2";
export const STARTER_FOCUS_EVENT = "patisgest-starter-focus-updated";

export const STARTER_FOCUS_HREFS = new Set([
  "/tableau-de-bord",
  "/caisse",
  "/cake-design",
  "/simulation",
]);

/**
 * Par défaut TRUE pour tout nouvel atelier algérien (calme dès la seconde 1).
 * Passe à false uniquement quand le propriétaire clique « Afficher tout l’atelier » ("0").
 */
export function readStarterFocusMode(): boolean {
  if (typeof window === "undefined") return true;
  try {
    const val = window.localStorage.getItem(STARTER_FOCUS_STORAGE_KEY);
    if (val === "0") return false;
    return true;
  } catch {
    return true;
  }
}

export function writeStarterFocusMode(enabled: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STARTER_FOCUS_STORAGE_KEY, enabled ? "1" : "0");
    window.dispatchEvent(new Event(STARTER_FOCUS_EVENT));
  } catch (ignoredErr) {
    /* ignore */
    logIgnoredError("dz-terrain-engine", ignoredErr);
  }
}

// ============================================================================
// CONVERSION POIDS RAPIDE CAISSE (grammes → kg ou g selon unité produit)
// ============================================================================

export const QUICK_WEIGHT_GRAMS = [100, 250, 500, 750, 1000] as const;

export function convertGramsToArticleQty(grams: number, articleUnit: string | undefined): number {
  const cleanGrams = Math.max(1, Math.min(100_000, Math.round(grams)));
  const u = (articleUnit ?? "").trim().toLowerCase();
  if (u === "g" || u === "gr") return cleanGrams;
  return Math.round((cleanGrams / 1000) * 1000) / 1000;
}

// ============================================================================
// POINTAGE EXPRESS (Présent = 1 / ½ journée = 0.5 / Absent = 0)
// Accessible Propriétaire + Chef Labo (Zéro donnée salaire ici)
// ============================================================================

export type ExpressAttendanceStatus = "present" | "demi" | "absent";

export type ExpressAttendanceEntry = {
  id: string; // `${date}::${workerKey}`
  date: string; // YYYY-MM-DD
  workerKey: string;
  workerName: string;
  status: ExpressAttendanceStatus;
  note?: string;
  updatedAt: string;
};

export const EXPRESS_ATTENDANCE_LABELS: Record<ExpressAttendanceStatus, string> = {
  present: "Présent",
  demi: "½ journée",
  absent: "Absent",
};

export const EXPRESS_ATTENDANCE_STORAGE_PREFIX = "patisgest-express-attendance-v1-";
export const EXPRESS_ATTENDANCE_EVENT = "patisgest-express-attendance-updated";

export function normalizeWorkerKey(workerIdOrName: string): string {
  return workerIdOrName
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9-_]/g, "")
    .slice(0, 64) || "ouvrier";
}

export function sanitizeExpressAttendance(raw: unknown): ExpressAttendanceEntry[] {
  if (!Array.isArray(raw)) return [];
  const valid = new Set<ExpressAttendanceStatus>(["present", "demi", "absent"]);
  const seen = new Map<string, ExpressAttendanceEntry>();
  for (const item of raw.slice(0, 1500)) {
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    const date = typeof r.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(r.date) ? r.date : null;
    if (!date) continue;
    const workerName = typeof r.workerName === "string" ? r.workerName.trim().slice(0, 80) : "";
    if (!workerName) continue;
    const workerKey =
      typeof r.workerKey === "string" && r.workerKey.trim()
        ? r.workerKey.trim().slice(0, 64)
        : normalizeWorkerKey(workerName);
    const status = valid.has(r.status as ExpressAttendanceStatus)
      ? (r.status as ExpressAttendanceStatus)
      : "present";
    const id = `${date}::${workerKey}`;
    seen.set(id, {
      id,
      date,
      workerKey,
      workerName,
      status,
      note: typeof r.note === "string" && r.note.trim() ? r.note.trim().slice(0, 160) : undefined,
      updatedAt: typeof r.updatedAt === "string" ? r.updatedAt : new Date().toISOString(),
    });
  }
  return [...seen.values()].sort((a, b) => b.date.localeCompare(a.date));
}

export function loadExpressAttendance(scopeKey: string): ExpressAttendanceEntry[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(`${EXPRESS_ATTENDANCE_STORAGE_PREFIX}${scopeKey}`);
    return raw ? sanitizeExpressAttendance(JSON.parse(raw)) : [];
  } catch {
    return [];
  }
}

export function saveExpressAttendance(scopeKey: string, entries: ExpressAttendanceEntry[]): void {
  if (typeof window === "undefined") return;
  try {
    const clean = sanitizeExpressAttendance(entries);
    window.localStorage.setItem(`${EXPRESS_ATTENDANCE_STORAGE_PREFIX}${scopeKey}`, JSON.stringify(clean));
    window.dispatchEvent(new CustomEvent(EXPRESS_ATTENDANCE_EVENT, { detail: { scopeKey } }));
  } catch (ignoredErr) {
    /* ignore */
    logIgnoredError("dz-terrain-engine", ignoredErr);
  }
}

export function mergeExpressAttendance(
  cloudEntries: readonly ExpressAttendanceEntry[],
  localEntries: readonly ExpressAttendanceEntry[],
): ExpressAttendanceEntry[] {
  const map = new Map<string, ExpressAttendanceEntry>();
  for (const e of localEntries) map.set(e.id, e);
  for (const e of cloudEntries) {
    const prev = map.get(e.id);
    if (!prev || e.updatedAt >= prev.updatedAt) {
      map.set(e.id, e);
    }
  }
  return [...map.values()].sort((a, b) => b.date.localeCompare(a.date));
}

export function attendanceWeight(status: ExpressAttendanceStatus): number {
  if (status === "present") return 1;
  if (status === "demi") return 0.5;
  return 0;
}

export type MonthlyWorkerAttendanceSummary = {
  byWorkerKey: Record<string, { workedDays: number; presentCount: number; halfCount: number; absentCount: number; entriesCount: number }>;
  byWorkerName: Record<string, { workedDays: number; presentCount: number; halfCount: number; absentCount: number; entriesCount: number }>;
  todayPresentCount: number;
  todayHalfCount: number;
  todayAbsentCount: number;
};

/** Calcule les jours réellement pointés par ouvrier sur YYYY-MM + présence du jour. */
export function computeMonthlyAttendanceSummary(
  entries: readonly ExpressAttendanceEntry[],
  monthPrefix: string,
  todayIso: string,
): MonthlyWorkerAttendanceSummary {
  const byWorkerKey: MonthlyWorkerAttendanceSummary["byWorkerKey"] = {};
  const byWorkerName: MonthlyWorkerAttendanceSummary["byWorkerName"] = {};
  let todayPresentCount = 0;
  let todayHalfCount = 0;
  let todayAbsentCount = 0;

  for (const e of entries) {
    if (e.date === todayIso) {
      if (e.status === "present") todayPresentCount++;
      else if (e.status === "demi") todayHalfCount++;
      else todayAbsentCount++;
    }
    if (!e.date.startsWith(monthPrefix)) continue;

    const w = attendanceWeight(e.status);
    const apply = (bucket: MonthlyWorkerAttendanceSummary["byWorkerKey"], key: string) => {
      const cur = bucket[key] ?? { workedDays: 0, presentCount: 0, halfCount: 0, absentCount: 0, entriesCount: 0 };
      cur.workedDays = Math.round((cur.workedDays + w) * 10) / 10;
      cur.entriesCount += 1;
      if (e.status === "present") cur.presentCount += 1;
      else if (e.status === "demi") cur.halfCount += 1;
      else cur.absentCount += 1;
      bucket[key] = cur;
    };

    apply(byWorkerKey, e.workerKey);
    apply(byWorkerName, e.workerName.trim().toLowerCase());
  }

  return { byWorkerKey, byWorkerName, todayPresentCount, todayHalfCount, todayAbsentCount };
}

// ============================================================================
// CARNET DETTES GROSSISTES & LIVRAISONS B2B (CAFÉS / HÔTELS / SALLES)
// ============================================================================

export type WholesalerCategory = "matieres" | "emballages" | "energie" | "materiel" | "autre";
export type WholesalerPaymentMode = "especes" | "baridimob" | "cheque";

export type WholesalerPaymentEntry = {
  montantDa: number;
  mode: WholesalerPaymentMode;
  note: string;
  at: string;
};

export type WholesalerDebtEntry = {
  id: string;
  fournisseurNom: string;
  telephone: string;
  categorie: WholesalerCategory;
  montantTotalDa: number;
  montantRegleDa: number;
  dateEcheance: string | null;
  note: string;
  statut: "ouvert" | "solde" | "annule";
  reglements: WholesalerPaymentEntry[];
  createdAt: string;
};

export const WHOLESALER_CATEGORY_LABELS: Record<WholesalerCategory, string> = {
  matieres: "Matières (beurre, amandes, farine)",
  emballages: "Boîtes, caissettes & rubans",
  energie: "Sonelgaz / Eau / Charges",
  materiel: "Matériel & maintenance four",
  autre: "Autre grossiste",
};

export const WHOLESALER_DEBTS_STORAGE_PREFIX = "patisgest-wholesaler-debts-v1-";
export const WHOLESALER_DEBTS_EVENT = "patisgest-wholesaler-debts-updated";

export function wholesalerDebtBalanceDa(entry: WholesalerDebtEntry): number {
  if (entry.statut !== "ouvert") return 0;
  return Math.max(0, Math.round((entry.montantTotalDa - entry.montantRegleDa) * 100) / 100);
}

export function sumOpenWholesalerDebtsDa(entries: readonly WholesalerDebtEntry[]): number {
  return Math.round(entries.reduce((sum, e) => sum + wholesalerDebtBalanceDa(e), 0));
}

export function sanitizeWholesalerDebts(raw: unknown): WholesalerDebtEntry[] {
  if (!Array.isArray(raw)) return [];
  const validCats = new Set<WholesalerCategory>(["matieres", "emballages", "energie", "materiel", "autre"]);
  const validModes = new Set<WholesalerPaymentMode>(["especes", "baridimob", "cheque"]);
  const out: WholesalerDebtEntry[] = [];
  for (const item of raw.slice(0, 300)) {
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    const nom = typeof r.fournisseurNom === "string" ? r.fournisseurNom.trim().slice(0, 120) : "";
    const total = Math.round((Number(r.montantTotalDa) || 0) * 100) / 100;
    const regle = Math.max(0, Math.min(total, Math.round((Number(r.montantRegleDa) || 0) * 100) / 100));
    if (!nom || total <= 0 || total > 100_000_000) continue;
    const regs = Array.isArray(r.reglements)
      ? (r.reglements as Record<string, unknown>[])
          .map((x) => ({
            montantDa: Math.max(0, Math.round((Number(x.montantDa) || 0) * 100) / 100),
            mode: validModes.has(x.mode as WholesalerPaymentMode)
              ? (x.mode as WholesalerPaymentMode)
              : ("especes" as WholesalerPaymentMode),
            note: typeof x.note === "string" ? x.note.trim().slice(0, 140) : "",
            at: typeof x.at === "string" ? x.at : new Date().toISOString(),
          }))
          .filter((x) => x.montantDa > 0)
      : [];
    const statut =
      r.statut === "annule"
        ? "annule"
        : regle >= total || r.statut === "solde"
          ? "solde"
          : "ouvert";
    out.push({
      id: typeof r.id === "string" && r.id.trim() ? r.id.trim().slice(0, 64) : `wd-${out.length + 1}`,
      fournisseurNom: nom,
      telephone: typeof r.telephone === "string" ? r.telephone.trim().slice(0, 40) : "",
      categorie: validCats.has(r.categorie as WholesalerCategory)
        ? (r.categorie as WholesalerCategory)
        : "matieres",
      montantTotalDa: total,
      montantRegleDa: regle,
      dateEcheance:
        typeof r.dateEcheance === "string" && /^\d{4}-\d{2}-\d{2}$/.test(r.dateEcheance)
          ? r.dateEcheance
          : null,
      note: typeof r.note === "string" ? r.note.trim().slice(0, 300) : "",
      statut,
      reglements: regs,
      createdAt: typeof r.createdAt === "string" ? r.createdAt : new Date().toISOString(),
    });
  }
  return out;
}

export function starterDemoWholesalerDebts(todayIso: string): WholesalerDebtEntry[] {
  return [
    {
      id: "demo-wd-1",
      fournisseurNom: "Grossiste Amandes & Fruits Secs Blida",
      telephone: "0551 42 18 90",
      categorie: "matieres",
      montantTotalDa: 68_000,
      montantRegleDa: 28_000,
      dateEcheance: addDaysIso(todayIso, 5),
      note: "25 kg amandes blanchies + 10 kg pistaches",
      statut: "ouvert",
      reglements: [{ montantDa: 28_000, mode: "baridimob", note: "Acompte BaridiMob", at: `${todayIso}T09:00:00Z` }],
      createdAt: `${todayIso}T08:00:00Z`,
    },
    {
      id: "demo-wd-2",
      fournisseurNom: "Emballages El Bahdja (Boîtes & Plateaux)",
      telephone: "0661 88 12 04",
      categorie: "emballages",
      montantTotalDa: 24_500,
      montantRegleDa: 10_000,
      dateEcheance: addDaysIso(todayIso, 9),
      note: "300 boîtes 1 kg + 50 plateaux mariage",
      statut: "ouvert",
      reglements: [{ montantDa: 10_000, mode: "especes", note: "Versé à la livraison", at: `${todayIso}T10:30:00Z` }],
      createdAt: `${todayIso}T10:00:00Z`,
    },
  ];
}

export function loadWholesalerDebts(scopeKey: string, todayIso?: string, seedDemo = false): WholesalerDebtEntry[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(`${WHOLESALER_DEBTS_STORAGE_PREFIX}${scopeKey}`);
    if (raw === null) {
      return seedDemo && todayIso ? starterDemoWholesalerDebts(todayIso) : [];
    }
    return sanitizeWholesalerDebts(JSON.parse(raw));
  } catch {
    return [];
  }
}

export function saveWholesalerDebts(scopeKey: string, entries: WholesalerDebtEntry[]): void {
  if (typeof window === "undefined") return;
  try {
    const clean = sanitizeWholesalerDebts(entries);
    window.localStorage.setItem(`${WHOLESALER_DEBTS_STORAGE_PREFIX}${scopeKey}`, JSON.stringify(clean));
    window.dispatchEvent(new CustomEvent(WHOLESALER_DEBTS_EVENT, { detail: { scopeKey } }));
  } catch (ignoredErr) {
    /* ignore */
    logIgnoredError("dz-terrain-engine", ignoredErr);
  }
}

export function applyWholesalerPayment(
  entry: WholesalerDebtEntry,
  amountDa: number,
  mode: WholesalerPaymentMode,
  note: string,
): WholesalerDebtEntry {
  const remaining = wholesalerDebtBalanceDa(entry);
  const pay = Math.max(0, Math.min(remaining, Math.round(amountDa * 100) / 100));
  if (pay <= 0) return entry;
  const nextPaid = Math.round((entry.montantRegleDa + pay) * 100) / 100;
  return {
    ...entry,
    montantRegleDa: nextPaid,
    statut: nextPaid >= entry.montantTotalDa ? "solde" : "ouvert",
    reglements: [
      ...entry.reglements,
      { montantDa: pay, mode, note: note.trim().slice(0, 140), at: new Date().toISOString() },
    ],
  };
}

/** Calcule le montant net d'une livraison B2B café/hôtel après déduction des retours invendus. */
export function computeB2bNetDeliveryDa(deliveredDa: number, returnedUnsoldDa: number): {
  deliveredDa: number;
  returnedUnsoldDa: number;
  netDueDa: number;
} {
  const delivered = Math.max(0, Math.round(deliveredDa * 100) / 100);
  const returned = Math.max(0, Math.min(delivered, Math.round(returnedUnsoldDa * 100) / 100));
  return {
    deliveredDa: delivered,
    returnedUnsoldDa: returned,
    netDueDa: Math.max(0, Math.round((delivered - returned) * 100) / 100),
  };
}

// ============================================================================
// BILAN DU SOIR WHATSAPP / TICKET Z 80 MM EN 1 CLIC (FR & AR)
// ============================================================================

export type DzEveningZTicketInput = {
  shopName: string;
  todayIso: string;
  revenueTodayDa: number;
  cashSalesDa: number;
  cardOrBaridiSalesDa: number;
  mobileSalesDa?: number;
  creditSalesDa?: number;
  fondInitialDa?: number;
  creditsReglesEspecesDa?: number;
  cakesEncaissementsEspecesDa?: number;
  cakesEncaissementsTtcDa?: number;
  cakesRemboursementsEspecesDa?: number;
  /** ML-10 : Net espèces des cautions présentoir (encaissées - restituées, hors CA). */
  cautionsNetEspecesDa?: number;
  avoirsEspecesDa?: number;
  timbreFiscalDa?: number;
  drawerMarketDa: number;
  drawerAdvancesDa: number;
  drawerOwnerDa: number;
  cashExpectedDa: number;
  /** Si true, `cashExpectedDa` est déjà l'attendu net serveur (évite toute double déduction ML-10). */
  cashExpectedAlreadyNet?: boolean;
  cashCountedDa: number | null;
  cashVarianceDa: number | null;
  tomorrowCakesCount: number;
  tomorrowCakesBalanceDa: number;
  openB2bCreditsDa: number;
  openWholesalerDebtsDa: number;
  todayPresentCount: number;
  todayHalfCount: number;
  todayAbsentCount: number;
  lang: "fr" | "ar";
};

function fmtDa(n: number): string {
  return `${Math.round(n).toLocaleString("fr-FR")} DA`;
}

export function buildDzEveningZTicket(input: DzEveningZTicketInput): {
  text: string;
  totalDrawerOutDa: number;
  netCashAfterOutsDa: number;
} {
  const totalDrawerOutDa = Math.round(
    input.drawerMarketDa + input.drawerAdvancesDa + input.drawerOwnerDa,
  );
  const netCashAfterOutsDa = input.cashExpectedAlreadyNet
    ? Math.max(0, Math.round(input.cashExpectedDa))
    : Math.max(
        0,
        Math.round(
          (input.fondInitialDa ?? 0) +
            input.cashExpectedDa +
            (input.creditsReglesEspecesDa ?? 0) +
            (input.cakesEncaissementsEspecesDa ?? 0) +
            (input.cautionsNetEspecesDa ?? 0) +
            (input.timbreFiscalDa ?? 0) -
            (input.avoirsEspecesDa ?? 0) -
            (input.cakesRemboursementsEspecesDa ?? 0) -
            totalDrawerOutDa,
        ),
      );
  const mobilePart = input.mobileSalesDa ?? 0;
  const creditPart = input.creditSalesDa ?? 0;
  const timbrePart = input.timbreFiscalDa ?? 0;
  const cakesTtcPart = input.cakesEncaissementsTtcDa ?? 0;
  const cautionsNetPart = input.cautionsNetEspecesDa ?? 0;

  if (input.lang === "ar") {
    const varianceLine =
      input.cashCountedDa === null
        ? "الجرد المسائي: لم يُسجل بعد"
        : `المعدود بالصندوق: ${fmtDa(input.cashCountedDa)} (الفارق: ${input.cashVarianceDa != null && input.cashVarianceDa >= 0 ? "+" : ""}${fmtDa(input.cashVarianceDa ?? 0)})`;
    const attendanceLine =
      input.todayPresentCount + input.todayHalfCount + input.todayAbsentCount > 0
        ? `الحضور اليوم: ${input.todayPresentCount} حاضر · ${input.todayHalfCount} نصف يوم · ${input.todayAbsentCount} غائب`
        : "الحضور اليوم: غير مسجل";
    const text = [
      `ملخص نهاية اليوم — ${input.shopName} (${input.todayIso})`,
      `1) مبيعات اليوم الصافية: ${fmtDa(input.revenueTodayDa)} (نقداً ${fmtDa(input.cashSalesDa)} | بريدي موب/بطاقة ${fmtDa(input.cardOrBaridiSalesDa)}${cakesTtcPart !== 0 ? ` | طلبات الكيك ${fmtDa(cakesTtcPart)}` : ""}${creditPart > 0 ? ` | كريدي ${fmtDa(creditPart)}` : ""})`,
      `2) مصاريف الصندوق: -${fmtDa(totalDrawerOutDa)} (سوق ${fmtDa(input.drawerMarketDa)} | تسبيق عمال ${fmtDa(input.drawerAdvancesDa)} | سحب المالك ${fmtDa(input.drawerOwnerDa)})`,
      `3) الصندوق المتوقع: ${fmtDa(netCashAfterOutsDa)}${timbrePart > 0 ? ` (بما في ذلك الطابع ${fmtDa(timbrePart)})` : ""}${cautionsNetPart !== 0 ? ` · ضمان الحامل ${cautionsNetPart > 0 ? "+" : ""}${fmtDa(cautionsNetPart)}` : ""} · ${varianceLine}`,
      `4) طلبات الغد: ${input.tomorrowCakesCount} طلب · الباقي للتحصيل: ${fmtDa(input.tomorrowCakesBalanceDa)}`,
      `5) الكريدي المفتوح: لنا ${fmtDa(input.openB2bCreditsDa)} | علينا للموردين ${fmtDa(input.openWholesalerDebtsDa)}`,
      `6) ${attendanceLine}`,
    ].join("\n");
    return { text, totalDrawerOutDa, netCashAfterOutsDa };
  }

  const varianceLine =
    input.cashCountedDa === null
      ? "Comptage soir : non saisi"
      : `Compté : ${fmtDa(input.cashCountedDa)} (Écart : ${input.cashVarianceDa != null && input.cashVarianceDa >= 0 ? "+" : ""}${fmtDa(input.cashVarianceDa ?? 0)})`;
  const attendanceLine =
    input.todayPresentCount + input.todayHalfCount + input.todayAbsentCount > 0
      ? `Équipe du jour : ${input.todayPresentCount} présent(s) · ${input.todayHalfCount} demi-j · ${input.todayAbsentCount} absent(s)`
      : "Équipe du jour : pointage non saisi";
  const paymentDetailStr = [
    `Espèces ${fmtDa(input.cashSalesDa)}`,
    mobilePart > 0
      ? `BaridiMob ${fmtDa(mobilePart)}`
      : null,
    input.cardOrBaridiSalesDa - mobilePart > 0
      ? `CIB/Virement ${fmtDa(input.cardOrBaridiSalesDa - mobilePart)}`
      : mobilePart === 0
        ? `BaridiMob/CIB ${fmtDa(input.cardOrBaridiSalesDa)}`
        : null,
    cakesTtcPart !== 0 ? `Gâteaux encaissés ${fmtDa(cakesTtcPart)}` : null,
    creditPart > 0 ? `Crédit non encaissé ${fmtDa(creditPart)}` : null,
  ]
    .filter(Boolean)
    .join(" | ");

  const text = [
    `Bilan du soir — ${input.shopName} (${input.todayIso})`,
    `1) CA Net TTC du jour : ${fmtDa(input.revenueTodayDa)} (${paymentDetailStr})`,
    `2) Sorties tiroir : -${fmtDa(totalDrawerOutDa)} (Marché ${fmtDa(input.drawerMarketDa)} | Avances ${fmtDa(input.drawerAdvancesDa)} | Patron ${fmtDa(input.drawerOwnerDa)})`,
    `3) Net tiroir attendu : ${fmtDa(netCashAfterOutsDa)}${timbrePart > 0 ? ` (incl. timbre LF 2026 ${fmtDa(timbrePart)})` : ""}${cautionsNetPart !== 0 ? ` · Cautions présentoir ${cautionsNetPart > 0 ? "+" : ""}${fmtDa(cautionsNetPart)}` : ""} · ${varianceLine}`,
    `4) Gâteaux demain : ${input.tomorrowCakesCount} retrait(s) · Reliquats à encaisser : ${fmtDa(input.tomorrowCakesBalanceDa)}`,
    `5) Crédits ouverts : À encaisser ${fmtDa(input.openB2bCreditsDa)} | Dettes grossistes ${fmtDa(input.openWholesalerDebtsDa)}`,
    `6) ${attendanceLine}`,
  ].join("\n");

  return { text, totalDrawerOutDa, netCashAfterOutsDa };
}

export function buildWhatsAppPayrollSlipMessage(params: {
  shopName: string;
  workerName: string;
  monthLabel: string;
  workedDays: number | null;
  grossDa: number;
  advancesDa: number;
  netToPayDa: number;
  lang: "fr" | "ar";
}): string {
  if (params.lang === "ar") {
    return [
      `وصل الأجرة الشهري — ${params.shopName}`,
      `العامل: ${params.workerName}`,
      `الشهر: ${params.monthLabel}`,
      ...(params.workedDays !== null ? [`أيام العمل المسجلة: ${params.workedDays} يوم`] : []),
      `الأجر الإجمالي: ${fmtDa(params.grossDa)}`,
      `التسبيقات المسحوبة من الصندوق: -${fmtDa(params.advancesDa)}`,
      `الصافي المستحق للدفع: ${fmtDa(params.netToPayDa)}`,
      `شكراً على مجهودك.`,
    ].join("\n");
  }
  return [
    `Reçu de paie — ${params.shopName}`,
    `Employé : ${params.workerName}`,
    `Période : ${params.monthLabel}`,
    ...(params.workedDays !== null ? [`Jours pointés : ${params.workedDays} j`] : []),
    `Salaire brut : ${fmtDa(params.grossDa)}`,
    `Avances prises au tiroir : -${fmtDa(params.advancesDa)}`,
    `Net restant à payer : ${fmtDa(params.netToPayDa)}`,
    `Merci pour votre travail.`,
  ].join("\n");
}
