/** Outils terrain locaux. Aucun paiement électronique n'est exécuté ici. */
import { dateIsoValide } from "./workspace-data.ts";
export const DZ_PACKAGING_PRESETS = [
  { id: "none", label: "Sans boîte (comptoir)", costDa: 0 },
  { id: "caissette_indiv", label: "Caissette + carton individuel", costDa: 15 },
  { id: "boite_500g", label: "Boîte 500 g + caissettes", costDa: 75 },
  { id: "boite_1kg", label: "Boîte 1 kg + ruban + caissettes", costDa: 140 },
  { id: "boite_layer", label: "Boîte haute Layer Cake + semelle", costDa: 260 },
  {
    id: "plateau_mariage",
    label: "Plateau mariage 50 pcs + film + ruban",
    costDa: 420,
  },
] as const;
export type DzClassicItem = {
  id: string;
  name: string;
  unit: string;
  typicalRawCostDa: number;
  typicalSellingPriceDa: number;
  defaultPackagingId: string;
  note: string;
};
export const ALGERIAN_CLASSICS_15: readonly DzClassicItem[] = [
  ["eclair", "Éclair au chocolat", 68, 140, "pcs", "caissette_indiv"],
  ["millefeuille", "Mille-feuille vanille", 62, 130, "pcs", "caissette_indiv"],
  [
    "tartelette",
    "Tartelette aux fruits frais",
    95,
    220,
    "pcs",
    "caissette_indiv",
  ],
  ["kalb-el-louz", "Kalb El Louz (part)", 48, 110, "pcs", "caissette_indiv"],
  ["baklawa", "Baklawa aux amandes (1 kg)", 1750, 3200, "kg", "boite_1kg"],
  ["makrout", "Makrout miel (1 kg)", 1150, 2100, "kg", "boite_1kg"],
  ["tcharek", "Tcharek M’seker amandes (1 kg)", 1620, 2900, "kg", "boite_1kg"],
  [
    "dziriettes",
    "Dziriettes miel & amandes (1 kg)",
    1820,
    3300,
    "kg",
    "boite_1kg",
  ],
  ["griwech", "Griwech sésame & miel (1 kg)", 520, 1200, "kg", "boite_1kg"],
  ["zlabia", "Zlabia Boufarik (1 kg)", 340, 800, "kg", "boite_500g"],
  ["croissant", "Croissant au beurre", 28, 60, "pcs", "none"],
  ["pain-choc", "Pain au chocolat", 34, 70, "pcs", "none"],
  [
    "layer-cake",
    "Layer Cake anniversaire (12 parts)",
    1650,
    3800,
    "gâteau",
    "boite_layer",
  ],
  ["bento", "Bento Cake personnalisé", 620, 1600, "gâteau", "boite_layer"],
  [
    "plateau-50",
    "Plateau mariage assorti (50 pcs)",
    3400,
    6200,
    "plateau",
    "plateau_mariage",
  ],
].map(([id, name, cost, price, unit, pkg]) => ({
  id: `dz-${id}`,
  name: String(name),
  typicalRawCostDa: Number(cost),
  typicalSellingPriceDa: Number(price),
  unit: String(unit),
  defaultPackagingId: String(pkg),
  note: "Exemple indicatif à adapter à vos achats, hors tarif officiel",
}));
const bounded = (n: number, min = 0, max = 5e7) =>
  Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : min;
export function computeClassicShock(
  item: DzClassicItem,
  overheadRatePct: number,
  customSellingPriceDa = item.typicalSellingPriceDa,
  customPackagingDa?: number,
) {
  const packagingDa = bounded(
      customPackagingDa ??
        DZ_PACKAGING_PRESETS.find((p) => p.id === item.defaultPackagingId)
          ?.costDa ??
        0,
    ),
    selling = bounded(customSellingPriceDa),
    rate = bounded(overheadRatePct, 0, 75),
    overheadDa = Math.round((selling * rate) / 100),
    direct = item.typicalRawCostDa + packagingDa,
    fullCostDa = Math.round(direct + overheadDa),
    netMarginDa = selling - fullCostDa,
    netMarginPct = selling
      ? Math.round((netMarginDa / selling) * 1000) / 10
      : 0,
    denom = 1 - (rate + 25) / 100,
    raw = denom > 0 ? direct / denom : Infinity,
    step = raw >= 1000 ? 50 : 10;
  return {
    item,
    packagingDa,
    overheadDa,
    fullCostDa,
    netMarginDa,
    netMarginPct,
    recommendedPriceDa: Number.isFinite(raw)
      ? Math.ceil(raw / step) * step
      : null,
    status: netMarginDa <= 0 ? "perte" : netMarginPct < 15 ? "serre" : "sain",
  };
}
export const QUICK_WEIGHT_GRAMS = [100, 250, 500, 750, 1000] as const;
export function convertGramsToArticleQty(grams: number, unit?: string) {
  if (!Number.isFinite(grams) || grams <= 0 || grams > 100000)
    throw new RangeError("Poids invalide (0–100 000 g).");
  const u = unit?.trim().toLowerCase();
  if (!["kg", "g", "gr"].includes(u ?? ""))
    throw new RangeError("Article non vendu au poids.");
  return u === "kg" ? Math.round(grams) / 1000 : Math.round(grams);
}
export const STARTER_FOCUS_STORAGE_KEY = "patisgest-starter-focus-v1",
  STARTER_FOCUS_EVENT = "patisgest-starter-focus-updated";
export const STARTER_FOCUS_HREFS = new Set([
  "/tableau-de-bord",
  "/caisse",
  "/cake-design",
  "/simulation",
]);
export function readStarterFocusMode() {
  try {
    return (
      typeof window !== "undefined" &&
      localStorage.getItem(STARTER_FOCUS_STORAGE_KEY) === "1"
    );
  } catch {
    return false;
  }
}
export function writeStarterFocusMode(enabled: boolean) {
  try {
    localStorage.setItem(STARTER_FOCUS_STORAGE_KEY, enabled ? "1" : "0");
    window.dispatchEvent(new Event(STARTER_FOCUS_EVENT));
    return true;
  } catch {
    return false;
  }
}
export type DrawerCashOutKind =
  "achat_marche" | "avance_ouvrier" | "retrait_patron";
export type DrawerCashOutEntry = {
  id: string;
  date: string;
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
export const DRAWER_CASHOUTS_STORAGE_PREFIX = "patisgest-drawer-cashouts-v1-",
  DRAWER_CASHOUTS_EVENT = "patisgest-drawer-cashouts-updated";
export function sanitizeDrawerCashOuts(raw: unknown): DrawerCashOutEntry[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  return raw.slice(0, 5000).flatMap((r) => {
    if (
      !r ||
      typeof r !== "object" ||
      typeof r.id !== "string" ||
      seen.has(r.id) ||
      !Object.hasOwn(DRAWER_CASHOUT_LABELS, r.kind) ||
      !Number.isFinite(r.amountDa) ||
      r.amountDa <= 0 ||
      r.amountDa > 5e7 ||
      typeof r.date !== "string" ||
      !dateIsoValide(r.date)
    )
      return [];
    seen.add(r.id);
    return [
      {
        id: r.id.slice(0, 64),
        date: r.date,
        createdAt: typeof r.createdAt === "string" ? r.createdAt : "",
        kind: r.kind as DrawerCashOutKind,
        amountDa: Math.round(r.amountDa * 100) / 100,
        label: String(r.label ?? "").slice(0, 120),
        workerId:
          typeof r.workerId === "string" ? r.workerId.slice(0, 64) : undefined,
        workerName:
          typeof r.workerName === "string"
            ? r.workerName.slice(0, 80)
            : undefined,
        siteId:
          typeof r.siteId === "string" ? r.siteId.slice(0, 64) : undefined,
      },
    ];
  });
}
export function loadDrawerCashOuts(scope: string) {
  try {
    return sanitizeDrawerCashOuts(
      JSON.parse(
        localStorage.getItem(DRAWER_CASHOUTS_STORAGE_PREFIX + scope) ?? "[]",
      ),
    );
  } catch {
    return [];
  }
}
export function saveDrawerCashOuts(
  scope: string,
  entries: DrawerCashOutEntry[],
) {
  try {
    const previous = localStorage.getItem(
      DRAWER_CASHOUTS_STORAGE_PREFIX + scope,
    );
    if (previous !== null) {
      const parsed = JSON.parse(previous);
      if (
        !Array.isArray(parsed) ||
        sanitizeDrawerCashOuts(parsed).length !== parsed.length
      )
        return false;
    }
    if (entries.length > 5000) return false;
    const clean = sanitizeDrawerCashOuts(entries);
    if (clean.length !== entries.length) return false;
    localStorage.setItem(
      DRAWER_CASHOUTS_STORAGE_PREFIX + scope,
      JSON.stringify(clean),
    );
    window.dispatchEvent(new Event(DRAWER_CASHOUTS_EVENT));
    return true;
  } catch {
    return false;
  }
}
export function summarizeDrawerCashOutsForDay(
  entries: readonly DrawerCashOutEntry[],
  day: string,
  siteId?: string,
) {
  const items = entries.filter(
      (e) => e.date === day && (!siteId || e.siteId === siteId),
    ),
    sum = (kind?: DrawerCashOutKind) =>
      Math.round(
        items
          .filter((e) => !kind || e.kind === kind)
          .reduce((n, e) => n + e.amountDa, 0) * 100,
      ) / 100;
  return {
    items,
    totalDa: sum(),
    achatMarcheDa: sum("achat_marche"),
    avanceOuvrierDa: sum("avance_ouvrier"),
    retraitPatronDa: sum("retrait_patron"),
  };
}
export function computeWorkerAdvancesForMonth(
  entries: readonly DrawerCashOutEntry[],
  month: string,
) {
  const byWorkerId: Record<string, number> = Object.create(null),
    byWorkerName: Record<string, number> = Object.create(null);
  let totalAdvancesDa = 0;
  for (const e of entries) {
    if (
      e.kind !== "avance_ouvrier" ||
      !/^\d{4}-\d{2}$/.test(month) ||
      !e.date.startsWith(month + "-")
    )
      continue;
    totalAdvancesDa += e.amountDa;
    if (e.workerId)
      byWorkerId[e.workerId] = (byWorkerId[e.workerId] ?? 0) + e.amountDa;
    else if (e.workerName) {
      const k = e.workerName.trim().toLowerCase();
      byWorkerName[k] = (byWorkerName[k] ?? 0) + e.amountDa;
    }
  }
  return { byWorkerId, byWorkerName, totalAdvancesDa };
}
export type OrderChannel =
  "whatsapp" | "instagram" | "comptoir" | "telephone" | "vitrine";
export type DepositPaymentMethod = "especes" | "baridimob" | "cib";
export type CakeDzMeta = {
  channel: OrderChannel;
  depositMethod: DepositPaymentMethod;
  pickupTime: string;
  modelPhotoDataUrl?: string;
};
export const ORDER_CHANNEL_LABELS: Record<OrderChannel, string> = {
    whatsapp: "WhatsApp",
    instagram: "Instagram",
    comptoir: "Boutique",
    telephone: "Téléphone",
    vitrine: "Vitrine en ligne",
  },
  DEPOSIT_METHOD_LABELS: Record<DepositPaymentMethod, string> = {
    especes: "Espèces",
    baridimob: "BaridiMob",
    cib: "CIB / Edahabia",
  };
export const CAKE_DZ_META_STORAGE_PREFIX = "patisgest-cake-dz-meta-v1-",
  CAKE_CAPACITY_STORAGE_PREFIX = "patisgest-cake-daily-cap-v1-",
  CAKE_DZ_META_EVENT = "patisgest-cake-dz-meta-updated";
export function sanitizeCakeDzMeta(raw: unknown): CakeDzMeta {
  const r = (raw && typeof raw === "object" ? raw : {}) as Partial<CakeDzMeta>;
  return {
    channel:
      r.channel && Object.hasOwn(ORDER_CHANNEL_LABELS, r.channel)
        ? r.channel
        : "whatsapp",
    depositMethod:
      r.depositMethod && Object.hasOwn(DEPOSIT_METHOD_LABELS, r.depositMethod)
        ? r.depositMethod
        : "especes",
    pickupTime:
      typeof r.pickupTime === "string" &&
      /^([01]\d|2[0-3]):[0-5]\d$/.test(r.pickupTime)
        ? r.pickupTime
        : "",
    modelPhotoDataUrl:
      typeof r.modelPhotoDataUrl === "string" &&
      r.modelPhotoDataUrl.length < 300000 &&
      /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(r.modelPhotoDataUrl)
        ? r.modelPhotoDataUrl
        : undefined,
  };
}
export function loadCakeDzMetaMap(scope: string): Record<string, CakeDzMeta> {
  try {
    const r = JSON.parse(
      localStorage.getItem(CAKE_DZ_META_STORAGE_PREFIX + scope) ?? "{}",
    );
    return Object.fromEntries(
      Object.entries(r)
        .slice(0, 500)
        .map(([k, v]) => [k, sanitizeCakeDzMeta(v)]),
    );
  } catch {
    return {};
  }
}
export function saveCakeDzMeta(scope: string, id: string, meta: CakeDzMeta) {
  try {
    const previous = localStorage.getItem(CAKE_DZ_META_STORAGE_PREFIX + scope);
    if (previous !== null) {
      const r = JSON.parse(previous);
      if (!r || typeof r !== "object" || Array.isArray(r)) return false;
    }
    const map = loadCakeDzMetaMap(scope);
    if (!Object.hasOwn(map, id) && Object.keys(map).length >= 500) return false;
    localStorage.setItem(
      CAKE_DZ_META_STORAGE_PREFIX + scope,
      JSON.stringify({ ...map, [id]: sanitizeCakeDzMeta(meta) }),
    );
    window.dispatchEvent(new Event(CAKE_DZ_META_EVENT));
    return true;
  } catch {
    return false;
  }
}
export type CakeScheduleItem = {
  id: string;
  client: string;
  eventDate: string;
  portions: number;
  totalDa: number;
  paidDa: number;
  balanceDa: number;
  status: string;
};
export function addDaysIso(iso: string, n: number) {
  const d = new Date(iso + "T12:00:00Z");
  if (Number.isNaN(d.getTime())) return iso;
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export function computeMorningPickupAlert(
  cakes: readonly CakeScheduleItem[],
  today: string,
) {
  const active = cakes.filter((c) => !["livre", "annule"].includes(c.status)),
    todayItems = active.filter((c) => c.eventDate === today),
    tomorrowItems = active.filter((c) => c.eventDate === addDaysIso(today, 1)),
    sum = (ls: typeof active) =>
      ls.reduce((n, c) => n + bounded(c.balanceDa), 0);
  return {
    todayItems,
    tomorrowItems,
    todayCount: todayItems.length,
    tomorrowCount: tomorrowItems.length,
    todayBalanceDa: sum(todayItems),
    tomorrowBalanceDa: sum(tomorrowItems),
  };
}
export function computeSeasonDailyCapacity(
  cakes: readonly CakeScheduleItem[],
  orders: number,
  parts: number,
  from: string,
) {
  const capOrders = bounded(orders, 1, 200),
    capParts = bounded(parts, 10, 20000),
    upcoming = cakes.filter(
      (c) => !["livre", "annule"].includes(c.status) && c.eventDate >= from,
    ),
    dates = [...new Set(upcoming.map((c) => c.eventDate))].sort(),
    days = dates.map((date) => {
      const ls = upcoming.filter((c) => c.eventDate === date),
        sum = (key: "portions" | "totalDa" | "paidDa" | "balanceDa") =>
          ls.reduce((n, c) => n + bounded(c[key]), 0),
        ordersCount = ls.length,
        totalPortions = sum("portions");
      return {
        date,
        ordersCount,
        totalPortions,
        totalRevenueDa: sum("totalDa"),
        totalPaidDa: sum("paidDa"),
        totalBalanceDa: sum("balanceDa"),
        loadPct: Math.round(
          Math.max(ordersCount / capOrders, totalPortions / capParts) * 100,
        ),
        isFull: ordersCount >= capOrders || totalPortions >= capParts,
        remainingOrders: Math.max(0, capOrders - ordersCount),
      };
    });
  return {
    days,
    totalOrders: upcoming.length,
    totalPaidDa: days.reduce((n, d) => n + d.totalPaidDa, 0),
    totalBalanceDa: days.reduce((n, d) => n + d.totalBalanceDa, 0),
    fullDaysCount: days.filter((d) => d.isFull).length,
  };
}
