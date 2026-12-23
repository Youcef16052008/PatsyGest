/**
 * Pure deterministic domain engine for PâtisGest 4-Trades Zero-Paper Platform:
 *  - Adaptive Multi-Trade Shop Profile (Boulangerie, Viennoiserie, Pâtisserie, Cake Shop)
 *  - Trilingual FR / AR / EN secondary label overlay dictionary
 *  - Universal POS extensions (Categories, Markdowns, Split Payment, Combos, Mixed Box, Tare/Packaging)
 *  - Boulangerie (Baker's % & Pâtons divider, Multi-wave Fournées, Recurring B2B Bread Routes + Chapelure)
 *  - Viennoiserie (J-1 Tourage/Frozen vs J+0 Wave Baking)
 *  - Zero-Shrinkage Stock (Bulk Sac/Carton Colisage, Physical Inventory Reconciliation)
 *  - 1-Tap HACCP Preset Cold Units & Out-of-Range Evaluation
 *  - Cake Shop Zero-Paper (Structured Brief, Delivery Logistics, Stand Caution Tracker, Calendar Grid, J-2/J-1 WhatsApp Reminders)
 */
import { logIgnoredError } from "./safe-error";

export type ShopTrade = "boulangerie" | "viennoiserie" | "patisserie" | "cake_shop";
export type SecondaryLabelLang = "none" | "fr" | "ar" | "en";

export const ALL_SHOP_TRADES: readonly ShopTrade[] = [
  "boulangerie",
  "viennoiserie",
  "patisserie",
  "cake_shop",
] as const;

export const SHOP_TRADE_META: Record<
  ShopTrade,
  { fr: string; ar: string; en: string; descFr: string; descAr: string; descEn: string }
> = {
  boulangerie: {
    fr: "Boulangerie",
    ar: "مخبزة",
    en: "Bakery",
    descFr: "Fournées +50/+100/+200, % boulangers, sacs 25/50 kg et tournées B2B",
    descAr: "دفعات الخبز +50/+100/+200، نسب الخباز، أكياس 25/50 كغ وتوصيل المقاهي",
    descEn: "Batch waves +50/+100/+200, baker's %, 25/50 kg flour sacs & B2B routes",
  },
  viennoiserie: {
    fr: "Viennoiserie",
    ar: "معجنات وكرواسون",
    en: "Viennoiserie",
    descFr: "Cycle J-1 tourage / congélateur → J+0 cuisson, formules petit-déj et -50 %",
    descAr: "توريق وتجميد قبل بيوم ← خبز اليوم، عروض الفطور وتخفيضات آخر اليوم",
    descEn: "D-1 lamination/proofing → D0 wave baking, breakfast combos & markdowns",
  },
  patisserie: {
    fr: "Pâtisserie",
    ar: "حلويات تقليدية وعصرية",
    en: "Pâtisserie",
    descFr: "Boîtes panachées 500 g / 1 kg, tare boîtes, inventaire physique et HACCP 1 clic",
    descAr: "علب مشكّلة 500غ/1كغ، خصم وزن العلبة، جرد المخزون وتسجيل الثلاجات بنقرة",
    descEn: "Mixed 500g/1kg boxes, box tare, physical inventory count & 1-tap HACCP",
  },
  cake_shop: {
    fr: "Cake Shop",
    ar: "كيك ديزاين وطلبيات",
    en: "Cake Shop",
    descFr: "Brief structuré (saveurs, allergies, 4 photos), cautions présentoirs, livraison & calendrier",
    descAr: "تفاصيل الكيك (النكهات، الحساسية، 4 صور)، ضمان الحوامل، التوصيل والتقويم",
    descEn: "Structured cake brief, stand deposits, delivery tracking, calendar & A4 PDFs",
  },
};

export type ShopProfileConfig = {
  trades: ShopTrade[];
  secondaryLabel: SecondaryLabelLang;
  customLabels: Record<string, { fr?: string; ar?: string; en?: string }>;
};

export const DEFAULT_SHOP_PROFILE: ShopProfileConfig = {
  trades: ["boulangerie", "viennoiserie", "patisserie", "cake_shop"],
  secondaryLabel: "none",
  customLabels: {},
};

export const SHOP_PROFILE_STORAGE_PREFIX = "patisgest-shop-profile-v1-";
export const SHOP_PROFILE_EVENT = "patisgest-shop-profile-updated";

export function sanitizeShopProfile(raw: unknown): ShopProfileConfig {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_SHOP_PROFILE };
  const r = raw as Record<string, unknown>;
  const validTrades = new Set<ShopTrade>(ALL_SHOP_TRADES);
  const tradesRaw = Array.isArray(r.trades)
    ? r.trades.filter((t): t is ShopTrade => typeof t === "string" && validTrades.has(t as ShopTrade))
    : [];
  const trades: ShopTrade[] = tradesRaw.length > 0 ? [...new Set(tradesRaw)] : [...ALL_SHOP_TRADES];
  const sec = r.secondaryLabel;
  const secondaryLabel: SecondaryLabelLang =
    sec === "fr" || sec === "ar" || sec === "en" ? sec : "none";
  const customLabels: ShopProfileConfig["customLabels"] = {};
  if (r.customLabels && typeof r.customLabels === "object" && !Array.isArray(r.customLabels)) {
    for (const [k, v] of Object.entries(r.customLabels as Record<string, unknown>).slice(0, 300)) {
      if (!v || typeof v !== "object") continue;
      const entry = v as Record<string, unknown>;
      customLabels[k.trim().toLowerCase()] = {
        fr: typeof entry.fr === "string" ? entry.fr.trim().slice(0, 100) : undefined,
        ar: typeof entry.ar === "string" ? entry.ar.trim().slice(0, 100) : undefined,
        en: typeof entry.en === "string" ? entry.en.trim().slice(0, 100) : undefined,
      };
    }
  }
  return { trades, secondaryLabel, customLabels };
}

export function loadShopProfile(scopeKey: string): ShopProfileConfig {
  if (typeof window === "undefined") return { ...DEFAULT_SHOP_PROFILE };
  try {
    const raw = window.localStorage.getItem(`${SHOP_PROFILE_STORAGE_PREFIX}${scopeKey}`);
    return raw ? sanitizeShopProfile(JSON.parse(raw)) : { ...DEFAULT_SHOP_PROFILE };
  } catch {
    return { ...DEFAULT_SHOP_PROFILE };
  }
}

export function saveShopProfile(scopeKey: string, config: ShopProfileConfig): ShopProfileConfig {
  const clean = sanitizeShopProfile(config);
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(`${SHOP_PROFILE_STORAGE_PREFIX}${scopeKey}`, JSON.stringify(clean));
      window.dispatchEvent(new CustomEvent(SHOP_PROFILE_EVENT, { detail: { scopeKey } }));
    } catch (err) {
      logIgnoredError("four-trades-storage", err);
    }
  }
  return clean;
}

export function resolveTradePresets(trades: readonly ShopTrade[]) {
  const set = new Set<ShopTrade>(trades.length ? trades : ALL_SHOP_TRADES);
  const hasBoul = set.has("boulangerie");
  const hasVien = set.has("viennoiserie");
  const hasPat = set.has("patisserie");
  const hasCake = set.has("cake_shop");

  const productionPresets: number[] = hasBoul
    ? hasPat || hasVien
      ? [12, 20, 50, 100, 200]
      : [50, 100, 200]
    : hasVien && !hasPat && !hasCake
      ? [12, 24, 48]
      : [6, 12, 20];

  const cashBills: number[] =
    hasBoul || hasVien ? [50, 100, 200, 500, 1000, 2000] : [100, 200, 500, 1000, 2000];

  // Gestes quotidiens toujours présents, même en mode essentiel :
  // vendre, préparer, compter la caisse. La fermeture de caisse n'est jamais
  // un « outil avancé » — le vendeur en a besoin chaque soir.
  const essentialHrefs = new Set<string>([
    "/tableau-de-bord",
    "/caisse",
    "/simulation",
    "/cloture",
    "/stocks",
  ]);
  if (hasCake) essentialHrefs.add("/cake-design");
  if (hasBoul || hasVien) essentialHrefs.add("/production");
  if (hasPat && !hasCake && !hasBoul) essentialHrefs.add("/production");
  if (essentialHrefs.size < 5) essentialHrefs.add("/production");

  return {
    hasBoul,
    hasVien,
    hasPat,
    hasCake,
    productionPresets,
    cashBills,
    essentialHrefs,
  };
}

export function formatShopTradesTagline(
  trades: readonly ShopTrade[],
  locale: "fr" | "ar" | "en",
): string {
  const list = trades.length ? trades : ALL_SHOP_TRADES;
  const sep = locale === "ar" ? " · " : " · ";
  return list.map((t) => SHOP_TRADE_META[t][locale]).join(sep);
}

// ============================================================================
// TRILINGUAL SECONDARY PRODUCT / KITCHEN LABEL DICTIONARY (FR / AR / EN)
// ============================================================================

export const BUILTIN_PRODUCT_LABELS: readonly { match: string; fr: string; ar: string; en: string }[] = [
  { match: "baguette", fr: "Baguette", ar: "خبز باقيط", en: "Baguette" },
  { match: "pain complet", fr: "Pain complet", ar: "خبز كامل", en: "Whole wheat bread" },
  { match: "khobz dar", fr: "Khobz Dar", ar: "خبز الدار", en: "Traditional homemade bread" },
  { match: "matlouh", fr: "Matlouh", ar: "مطلوع", en: "Matlouh flatbread" },
  { match: "sandwich", fr: "Pain sandwich", ar: "خبز سندويش", en: "Sandwich roll" },
  { match: "croissant", fr: "Croissant au beurre", ar: "كرواسون بالزبدة", en: "Butter croissant" },
  { match: "pain au chocolat", fr: "Pain au chocolat", ar: "بان أو شوكولا", en: "Chocolate croissant" },
  { match: "brioche", fr: "Brioche", ar: "بريوش", en: "Brioche" },
  { match: "chausson", fr: "Chausson aux pommes", ar: "فطيرة التفاح", en: "Apple turnover" },
  { match: "éclair", fr: "Éclair au chocolat", ar: "إكلير بالشوكولاتة", en: "Chocolate éclair" },
  { match: "eclair", fr: "Éclair au chocolat", ar: "إكلير بالشوكولاتة", en: "Chocolate éclair" },
  { match: "mille-feuille", fr: "Mille-feuille", ar: "ميل فوي", en: "Mille-feuille" },
  { match: "millefeuille", fr: "Mille-feuille", ar: "ميل فوي", en: "Mille-feuille" },
  { match: "tartelette", fr: "Tartelette", ar: "تارتوليت", en: "Fruit tartlet" },
  { match: "tarte", fr: "Tarte", ar: "تارت", en: "Tart" },
  { match: "baklawa", fr: "Baklawa amandes", ar: "بقلاوة باللوز", en: "Almond baklava" },
  { match: "makrout", fr: "Makrout", ar: "مقروط", en: "Makrout" },
  { match: "kalb el louz", fr: "Kalb El Louz", ar: "قلب اللوز", en: "Kalb El Louz semolina cake" },
  { match: "tcharek", fr: "Tcharek M’seker", ar: "تشاراك مسكر", en: "Tcharek sugared pastry" },
  { match: "dziriettes", fr: "Dziriettes", ar: "دزيريات", en: "Dziriettes almond pastry" },
  { match: "griwech", fr: "Griwech", ar: "قريوش", en: "Griwech sesame honey pastry" },
  { match: "zlabia", fr: "Zlabia", ar: "زلابية", en: "Zlabia" },
  { match: "layer cake", fr: "Layer Cake", ar: "لاير كيك", en: "Layer cake" },
  { match: "bento", fr: "Bento Cake", ar: "بنتو كيك", en: "Bento cake" },
  { match: "cupcake", fr: "Cupcakes", ar: "كاب كيك", en: "Cupcakes" },
  { match: "anniversaire", fr: "Gâteau anniversaire", ar: "كيكة عيد ميلاد", en: "Birthday cake" },
  { match: "farine", fr: "Farine", ar: "فرينة / دقيق", en: "Flour" },
  { match: "beurre", fr: "Beurre", ar: "زبدة", en: "Butter" },
  { match: "sucre", fr: "Sucre", ar: "سكر", en: "Sugar" },
  { match: "amande", fr: "Amandes", ar: "لوز", en: "Almonds" },
  { match: "pistache", fr: "Pistaches", ar: "فستق", en: "Pistachios" },
  { match: "miel", fr: "Miel", ar: "عسل", en: "Honey" },
  { match: "chocolat", fr: "Chocolat", ar: "شوكولاتة", en: "Chocolate" },
  { match: "crème", fr: "Crème fraîche", ar: "كريمة طازجة", en: "Fresh cream" },
  { match: "levure", fr: "Levure", ar: "خميرة", en: "Yeast" },
  { match: "lait", fr: "Lait", ar: "حليب", en: "Milk" },
  { match: "œuf", fr: "Œufs", ar: "بيض", en: "Eggs" },
  { match: "oeuf", fr: "Œufs", ar: "بيض", en: "Eggs" },
  { match: "café", fr: "Café", ar: "قهوة", en: "Coffee" },
  { match: "jus", fr: "Jus", ar: "عصير", en: "Juice" },
  { match: "eau", fr: "Eau", ar: "ماء", en: "Water" },
];

export function resolveSecondaryLabel(
  productName: string,
  uiLocale: "fr" | "ar" | "en",
  secondaryLang: SecondaryLabelLang,
  customLabels?: ShopProfileConfig["customLabels"],
): string | null {
  if (secondaryLang === "none" || secondaryLang === uiLocale) return null;
  const key = productName.trim().toLowerCase();
  if (!key) return null;
  const custom = customLabels?.[key]?.[secondaryLang];
  if (custom && custom.toLowerCase() !== key) return custom;
  for (const item of BUILTIN_PRODUCT_LABELS) {
    if (key.includes(item.match)) {
      const candidate = item[secondaryLang];
      if (candidate.toLowerCase() !== key) return candidate;
    }
  }
  return null;
}

// ============================================================================
// UNIVERSAL POS EXTENSIONS (CATEGORIES, MARKDOWNS, SPLIT PAYMENT, COMBOS, BOX)
// ============================================================================

export type PosCategoryId =
  | "all"
  | "pains"
  | "viennoiserie"
  | "patisserie"
  | "cakes"
  | "boissons";

export const POS_CATEGORY_LABELS: Record<PosCategoryId, { fr: string; ar: string; en: string }> = {
  all: { fr: "Tout", ar: "الكل", en: "All" },
  pains: { fr: "Pains", ar: "الخبز", en: "Breads" },
  viennoiserie: { fr: "Viennoiserie", ar: "معجنات", en: "Viennoiserie" },
  patisserie: { fr: "Pâtisserie", ar: "حلويات", en: "Pâtisserie" },
  cakes: { fr: "Cakes & Gâteaux", ar: "كيكات", en: "Cakes" },
  boissons: { fr: "Boissons & Revente", ar: "مشروبات", en: "Drinks" },
};

export function inferPosCategory(name: string, unit?: string, code?: string): Exclude<PosCategoryId, "all"> {
  const s = `${name} ${code ?? ""}`.toLowerCase();
  if (/(baguette|pain complet|pain rond|khobz|matlouh|kesra|sandwich|batard|miche|semoule|pf-bag|pf-pcm)/.test(s)) {
    return "pains";
  }
  if (/(croissant|pain au choc|brioche|chausson|suisse|escargot|viennois|pf-cro|pf-pac|pf-bri)/.test(s)) {
    return "viennoiserie";
  }
  if (/(layer|bento|cupcake|anniversaire|mariage|number cake|wedding|pf-ann|pf-ben|pf-cup)/.test(s)) {
    return "cakes";
  }
  if (/(café|cafe|espresso|jus|eau|soda|canette|boisson|thé|the|bougie)/.test(s)) {
    return "boissons";
  }
  if (unit?.toLowerCase() === "l" || unit?.toLowerCase() === "ml") {
    return "boissons";
  }
  return "patisserie";
}

export type MarkdownResult = {
  grossTotalDa: number;
  discountDa: number;
  netTotalDa: number;
  effectivePct: number;
};

export function computePosMarkdown(
  grossTotalDa: number,
  discountPct: number,
  fixedDiscountDa = 0,
): MarkdownResult {
  const gross = Math.max(0, Math.round(grossTotalDa * 100) / 100);
  const pct = Math.max(0, Math.min(90, Number.isFinite(discountPct) ? discountPct : 0));
  const fixed = Math.max(0, Number.isFinite(fixedDiscountDa) ? fixedDiscountDa : 0);
  const pctAmount = Math.round(((gross * pct) / 100) * 100) / 100;
  const discountDa = Math.min(gross, Math.round((pctAmount + fixed) * 100) / 100);
  const netTotalDa = Math.max(0, Math.round((gross - discountDa) * 100) / 100);
  const effectivePct = gross > 0 ? Math.round((discountDa / gross) * 1000) / 10 : 0;
  return { grossTotalDa: gross, discountDa, netTotalDa, effectivePct };
}

export type SplitPaymentEntry = {
  mode: "especes" | "carte" | "mobile" | "cheque_virement";
  amountDa: number;
};

export function validateSplitPayment(
  netTotalDa: number,
  parts: readonly SplitPaymentEntry[],
): { valid: boolean; allocatedDa: number; remainingDa: number; error: string | null } {
  const total = Math.max(0, Math.round(netTotalDa * 100) / 100);
  const cleanParts = parts.filter((p) => Number.isFinite(p.amountDa) && p.amountDa > 0);
  const allocatedDa = Math.round(cleanParts.reduce((s, p) => s + p.amountDa, 0) * 100) / 100;
  const remainingDa = Math.round((total - allocatedDa) * 100) / 100;
  if (cleanParts.length < 2) {
    return { valid: false, allocatedDa, remainingDa, error: "Saisissez au moins 2 modes de paiement." };
  }
  if (Math.abs(remainingDa) > 0.5) {
    return {
      valid: false,
      allocatedDa,
      remainingDa,
      error:
        remainingDa > 0
          ? `Il reste ${remainingDa.toFixed(0)} DA à répartir.`
          : `Trop-perçu de ${Math.abs(remainingDa).toFixed(0)} DA sur le paiement mixte.`,
    };
  }
  return { valid: true, allocatedDa, remainingDa: 0, error: null };
}

export type PosPackagingOption = {
  id: string;
  labelFr: string;
  labelAr: string;
  labelEn: string;
  surchargeDa: number;
  tareGrams: number;
};

export const POS_PACKAGING_OPTIONS: readonly PosPackagingOption[] = [
  { id: "none", labelFr: "Sans boîte (0 DA)", labelAr: "بدون علبة", labelEn: "No box (0 DA)", surchargeDa: 0, tareGrams: 0 },
  { id: "boite_500g", labelFr: "Boîte 500 g (+75 DA · tare 50 g)", labelAr: "علبة 500غ (+75 دج)", labelEn: "500g Box (+75 DA · 50g tare)", surchargeDa: 75, tareGrams: 50 },
  { id: "boite_1kg", labelFr: "Boîte 1 kg (+140 DA · tare 80 g)", labelAr: "علبة 1كغ (+140 دج)", labelEn: "1kg Box (+140 DA · 80g tare)", surchargeDa: 140, tareGrams: 80 },
  { id: "boite_luxe", labelFr: "Boîte prestige (+220 DA · tare 110 g)", labelAr: "علبة فاخرة (+220 دج)", labelEn: "Prestige Box (+220 DA · 110g tare)", surchargeDa: 220, tareGrams: 110 },
  { id: "plateau_mariage", labelFr: "Plateau mariage (+420 DA · tare 200 g)", labelAr: "صينية أفراح (+420 دج)", labelEn: "Wedding Tray (+420 DA · 200g tare)", surchargeDa: 420, tareGrams: 200 },
];

export type MixedBoxComponent = {
  articleId: string;
  label: string;
  unit: string;
  unitPriceDa: number;
  grams: number;
};

export function computeMixedBoxSummary(
  components: readonly MixedBoxComponent[],
  packagingId: string,
  fixedBoxPriceDa: number | null = null,
): {
  totalGrams: number;
  grossWeightWithTareGrams: number;
  packagingDa: number;
  tareGrams: number;
  componentsTotalDa: number;
  finalBoxPriceDa: number;
  deductions: { articleId: string; qty: number }[];
} {
  const pkg = POS_PACKAGING_OPTIONS.find((p) => p.id === packagingId) ?? POS_PACKAGING_OPTIONS[0];
  const valid = components.filter((c) => Number.isFinite(c.grams) && c.grams > 0);
  const totalGrams = Math.round(valid.reduce((s, c) => s + c.grams, 0));
  const deductions = valid.map((c) => {
    const u = c.unit.toLowerCase();
    const qty = u === "g" || u === "gr" ? Math.round(c.grams) : Math.round((c.grams / 1000) * 1000) / 1000;
    return { articleId: c.articleId, qty };
  });
  const componentsTotalDa = Math.round(
    valid.reduce((s, c) => {
      const u = c.unit.toLowerCase();
      const qty = u === "g" || u === "gr" ? c.grams : c.grams / 1000;
      return s + qty * Math.max(0, c.unitPriceDa);
    }, 0) * 100,
  ) / 100;
  const finalBoxPriceDa =
    fixedBoxPriceDa != null && Number.isFinite(fixedBoxPriceDa) && fixedBoxPriceDa > 0
      ? Math.round((fixedBoxPriceDa + pkg.surchargeDa) * 100) / 100
      : Math.round((componentsTotalDa + pkg.surchargeDa) * 100) / 100;

  return {
    totalGrams,
    grossWeightWithTareGrams: totalGrams + pkg.tareGrams,
    packagingDa: pkg.surchargeDa,
    tareGrams: pkg.tareGrams,
    componentsTotalDa,
    finalBoxPriceDa,
    deductions,
  };
}

export type PosComboPreset = {
  id: string;
  nameFr: string;
  nameAr: string;
  nameEn: string;
  discountPct: number;
  /** Keywords matched against active shop articles to auto-build the combo. */
  items: { keyword: string; qty: number }[];
};

export const DEFAULT_POS_COMBOS: readonly PosComboPreset[] = [
  {
    id: "combo-petit-dej",
    nameFr: "Formule Petit-Déj (2 viennoiseries -15 %)",
    nameAr: "عرض فطور الصباح (2 معجنات -15٪)",
    nameEn: "Breakfast Deal (2 pastries -15%)",
    discountPct: 15,
    items: [
      { keyword: "croissant", qty: 1 },
      { keyword: "pain au chocolat", qty: 1 },
    ],
  },
  {
    id: "combo-box-6",
    nameFr: "Box 6 Viennoiseries (-15 %)",
    nameAr: "علبة 6 كرواسون/معجنات (-15٪)",
    nameEn: "Box of 6 Viennoiserie (-15%)",
    discountPct: 15,
    items: [
      { keyword: "croissant", qty: 3 },
      { keyword: "pain au chocolat", qty: 3 },
    ],
  },
  {
    id: "combo-3plus1",
    nameFr: "Offre 3 + 1 Offert (-25 %)",
    nameAr: "عرض 3 + 1 مجاناً (-25٪)",
    nameEn: "Buy 3 Get 1 Free (-25%)",
    discountPct: 25,
    items: [{ keyword: "croissant", qty: 4 }],
  },
  {
    id: "combo-famille-pains",
    nameFr: "Pack Famille (4 Baguettes + 1 Pain complet)",
    nameAr: "باقة العائلة (4 باقيط + 1 خبز كامل)",
    nameEn: "Family Bread Pack (4 Baguettes + 1 Whole Wheat)",
    discountPct: 10,
    items: [
      { keyword: "baguette", qty: 4 },
      { keyword: "pain complet", qty: 1 },
    ],
  },
];

// ============================================================================
// BOULANGERIE ENGINE: BAKER'S PERCENTAGES, WAVES & B2B RECURRING BREAD ROUTES
// ============================================================================

export type BakersFormulaInput = {
  flourKg: number;
  hydrationPct: number;
  saltPct: number;
  yeastPct: number;
  levainPct: number;
  fatOrOilPct: number;
  patonWeightGrams: number;
  bakingLossPct: number;
};

export type BakersFormulaResult = {
  flourKg: number;
  waterKg: number;
  saltKg: number;
  yeastKg: number;
  levainKg: number;
  fatOrOilKg: number;
  totalDoughKg: number;
  totalPercentage: number;
  patonsCount: number;
  remainderGrams: number;
  bakedPieceWeightGrams: number;
};

export function computeBakersFormula(input: BakersFormulaInput): BakersFormulaResult {
  const flourKg = Math.max(0.1, Number.isFinite(input.flourKg) ? input.flourKg : 0);
  const hydrationPct = Math.max(0, Math.min(120, input.hydrationPct || 0));
  const saltPct = Math.max(0, Math.min(10, input.saltPct || 0));
  const yeastPct = Math.max(0, Math.min(15, input.yeastPct || 0));
  const levainPct = Math.max(0, Math.min(60, input.levainPct || 0));
  const fatOrOilPct = Math.max(0, Math.min(50, input.fatOrOilPct || 0));
  const patonG = Math.max(20, Math.min(5000, input.patonWeightGrams || 250));
  const lossPct = Math.max(0, Math.min(40, input.bakingLossPct || 12));

  const r3 = (v: number) => Math.round(v * 1000) / 1000;
  const waterKg = r3((flourKg * hydrationPct) / 100);
  const saltKg = r3((flourKg * saltPct) / 100);
  const yeastKg = r3((flourKg * yeastPct) / 100);
  const levainKg = r3((flourKg * levainPct) / 100);
  const fatOrOilKg = r3((flourKg * fatOrOilPct) / 100);
  const totalDoughKg = r3(flourKg + waterKg + saltKg + yeastKg + levainKg + fatOrOilKg);
  const totalPercentage = Math.round((100 + hydrationPct + saltPct + yeastPct + levainPct + fatOrOilPct) * 10) / 10;
  const totalGrams = totalDoughKg * 1000;
  const patonsCount = Math.floor(totalGrams / patonG);
  const remainderGrams = Math.round(totalGrams - patonsCount * patonG);
  const bakedPieceWeightGrams = Math.round(patonG * (1 - lossPct / 100));

  return {
    flourKg: r3(flourKg),
    waterKg,
    saltKg,
    yeastKg,
    levainKg,
    fatOrOilKg,
    totalDoughKg,
    totalPercentage,
    patonsCount,
    remainderGrams,
    bakedPieceWeightGrams,
  };
}

export const FOURNEE_WAVES = ["05:00", "08:00", "12:00", "17:00"] as const;
export type FourneeWaveSlot = (typeof FOURNEE_WAVES)[number];

export type ViennoiserieStage = "j1_tourage" | "j1_frozen" | "j0_bake";

export type LabStageItem = {
  id: string;
  date: string;
  stage: ViennoiserieStage;
  waveSlot: FourneeWaveSlot;
  productName: string;
  qty: number;
  unit: string;
  done: boolean;
  note?: string;
};

export type B2bRouteItem = {
  productName: string;
  qty: number;
  unitPriceDa: number;
  returnedQty?: number;
};

export type B2bStandingRoute = {
  id: string;
  clientName: string;
  phone: string;
  zone: string;
  deliveryTime: string;
  activeDays: string[]; // ["Dim","Lun","Mar","Mer","Jeu","Ven","Sam"]
  items: B2bRouteItem[];
  lastDeliveredDate?: string;
};

export function computeB2bRouteFinancials(items: readonly B2bRouteItem[]): {
  deliveredDa: number;
  returnedDa: number;
  netDueDa: number;
  returnedPieces: number;
  chapelureYieldKg: number;
} {
  let deliveredDa = 0;
  let returnedDa = 0;
  let returnedPieces = 0;
  for (const it of items) {
    const qty = Math.max(0, it.qty || 0);
    const ret = Math.max(0, Math.min(qty, it.returnedQty || 0));
    const pu = Math.max(0, it.unitPriceDa || 0);
    deliveredDa += qty * pu;
    returnedDa += ret * pu;
    returnedPieces += ret;
  }
  deliveredDa = Math.round(deliveredDa * 100) / 100;
  returnedDa = Math.round(returnedDa * 100) / 100;
  const netDueDa = Math.max(0, Math.round((deliveredDa - returnedDa) * 100) / 100);
  // 1 stale baguette (~220g) yields ~0.16 kg dry breadcrumbs (chapelure)
  const chapelureYieldKg = Math.round(returnedPieces * 0.16 * 100) / 100;
  return { deliveredDa, returnedDa, netDueDa, returnedPieces, chapelureYieldKg };
}

// ============================================================================
// ZERO-SHRINKAGE STOCK: BULK COLISAGE & PHYSICAL INVENTORY RECONCILIATION
// ============================================================================

export type BulkColisagePreset = {
  id: string;
  labelFr: string;
  labelAr: string;
  labelEn: string;
  factor: number;
  baseUnit: "kg" | "L" | "pcs";
};

export const BULK_COLISAGE_PRESETS: readonly BulkColisagePreset[] = [
  { id: "unit", labelFr: "Unité simple (×1)", labelAr: "وحدة عادية (×1)", labelEn: "Single unit (×1)", factor: 1, baseUnit: "kg" },
  { id: "sac_50", labelFr: "Sac 50 kg (Farine / Semoule)", labelAr: "كيس 50 كغ (فرينة / سميد)", labelEn: "50 kg Sac (Flour / Semolina)", factor: 50, baseUnit: "kg" },
  { id: "sac_25", labelFr: "Sac 25 kg (Farine / Sucre)", labelAr: "كيس 25 كغ (فرينة / سكر)", labelEn: "25 kg Sac (Flour / Sugar)", factor: 25, baseUnit: "kg" },
  { id: "carton_10", labelFr: "Carton 10 kg (Beurre / Levure)", labelAr: "كرتون 10 كغ (زبدة / خميرة)", labelEn: "10 kg Carton (Butter / Yeast)", factor: 10, baseUnit: "kg" },
  { id: "carton_5", labelFr: "Carton 5 kg (Chocolat / Amandes)", labelAr: "كرتون 5 كغ (شوكولاتة / لوز)", labelEn: "5 kg Carton (Chocolate / Almonds)", factor: 5, baseUnit: "kg" },
  { id: "bidon_5l", labelFr: "Bidon 5 L (Huile / Crème)", labelAr: "بيدون 5 لتر (زيت / كريمة)", labelEn: "5 L Canister (Oil / Cream)", factor: 5, baseUnit: "L" },
  { id: "plateau_30", labelFr: "Plateau 30 œufs", labelAr: "طبق 30 بيضة", labelEn: "30-Egg Tray", factor: 30, baseUnit: "pcs" },
];

export function convertBulkColisage(
  packCount: number,
  factor: number,
  packPriceDa = 0,
): { totalBaseQty: number; unitCostDa: number } {
  const count = Math.max(0, Number.isFinite(packCount) ? packCount : 0);
  const mult = Math.max(0.001, Number.isFinite(factor) ? factor : 1);
  const totalBaseQty = Math.round(count * mult * 1000) / 1000;
  const price = Math.max(0, Number.isFinite(packPriceDa) ? packPriceDa : 0);
  const unitCostDa = price > 0 ? Math.round((price / mult) * 100) / 100 : 0;
  return { totalBaseQty, unitCostDa };
}

export type InventoryAuditLine = {
  articleId: string;
  nom: string;
  unite: string;
  theoreticalQty: number;
  countedQty: number;
  unitCostDa: number;
};

export type InventoryAuditSummary = {
  lines: (InventoryAuditLine & { varianceQty: number; varianceDa: number })[];
  totalShrinkageDa: number;
  totalSurplusDa: number;
  netVarianceDa: number;
  discrepanciesCount: number;
};

export function computeInventoryReconciliation(
  rows: readonly InventoryAuditLine[],
): InventoryAuditSummary {
  let totalShrinkageDa = 0;
  let totalSurplusDa = 0;
  let discrepanciesCount = 0;
  const lines = rows.map((r) => {
    const theo = Math.max(0, Number.isFinite(r.theoreticalQty) ? r.theoreticalQty : 0);
    const counted = Math.max(0, Number.isFinite(r.countedQty) ? r.countedQty : 0);
    const varianceQty = Math.round((counted - theo) * 10000) / 10000;
    const varianceDa = Math.round(varianceQty * Math.max(0, r.unitCostDa || 0) * 100) / 100;
    if (Math.abs(varianceQty) > 0.0001) discrepanciesCount++;
    if (varianceDa < 0) totalShrinkageDa += Math.abs(varianceDa);
    if (varianceDa > 0) totalSurplusDa += varianceDa;
    return { ...r, theoreticalQty: theo, countedQty: counted, varianceQty, varianceDa };
  });
  totalShrinkageDa = Math.round(totalShrinkageDa * 100) / 100;
  totalSurplusDa = Math.round(totalSurplusDa * 100) / 100;
  return {
    lines,
    totalShrinkageDa,
    totalSurplusDa,
    netVarianceDa: Math.round((totalSurplusDa - totalShrinkageDa) * 100) / 100,
    discrepanciesCount,
  };
}

// ============================================================================
// 1-TAP HACCP PRESET COLD UNITS
// ============================================================================

export type HaccpColdUnitPreset = {
  id: string;
  nameFr: string;
  nameAr: string;
  nameEn: string;
  minC: number;
  maxC: number;
  defaultTempC: number;
};

export const DEFAULT_HACCP_COLD_UNITS: readonly HaccpColdUnitPreset[] = [
  { id: "VIT-1", nameFr: "Vitrine réfrigérée 1", nameAr: "واجهة مبردة 1", nameEn: "Chilled Display 1", minC: 0, maxC: 4, defaultTempC: 3.0 },
  { id: "FRIG-LAB", nameFr: "Frigo laboratoire", nameAr: "ثلاجة المخبر", nameEn: "Lab Fridge", minC: 0, maxC: 4, defaultTempC: 2.5 },
  { id: "CH-FROIDE", nameFr: "Chambre froide positive", nameAr: "غرفة التبريد", nameEn: "Walk-in Cooler", minC: 0, maxC: 3, defaultTempC: 2.0 },
  { id: "CONG-18", nameFr: "Congélateur -18 °C", nameAr: "المجمد -18°", nameEn: "Freezer -18°C", minC: -25, maxC: -18, defaultTempC: -19.0 },
];

export function evaluateColdReading(
  tempC: number,
  minC: number,
  maxC: number,
): { status: "ok" | "alert"; reasonFr: string } {
  if (!Number.isFinite(tempC)) return { status: "alert", reasonFr: "Température invalide" };
  if (tempC > maxC) {
    return { status: "alert", reasonFr: `Dépassement seuil max (${tempC} °C > ${maxC} °C) — action corrective requise` };
  }
  if (tempC < minC) {
    return { status: "alert", reasonFr: `Sous le seuil min (${tempC} °C < ${minC} °C) — vérifier thermostat` };
  }
  return { status: "ok", reasonFr: "Conforme" };
}

// ============================================================================
// CAKE SHOP ZERO-PAPER: BRIEF, DELIVERY, STAND CAUTION & VISUAL CALENDAR
// ============================================================================

export type StructuredCakeBrief = {
  sponge: string;
  filling: string;
  cream: string;
  inscription: string;
  themeColors: string;
  allergies: string[];
  referencePhotos: string[]; // up to 4 compressed data URLs
  deliveryMode: "pickup" | "delivery";
  deliveryAddress: string;
  deliveryFeeDa: number;
  driverName: string;
  driverPhone: string;
  transportChecklist: string;
  standDescription: string;
  standDepositDa: number;
  standDueDate: string;
  standStatus: "none" | "en_cours" | "rendu_rembourse" | "non_rendu_retenu";
};

export const EMPTY_STRUCTURED_BRIEF: StructuredCakeBrief = {
  sponge: "",
  filling: "",
  cream: "",
  inscription: "",
  themeColors: "",
  allergies: [],
  referencePhotos: [],
  deliveryMode: "pickup",
  deliveryAddress: "",
  deliveryFeeDa: 0,
  driverName: "",
  driverPhone: "",
  transportChecklist: "",
  standDescription: "",
  standDepositDa: 0,
  standDueDate: "",
  standStatus: "none",
};

export const COMMON_CAKE_ALLERGIES = [
  "Arachides / Cacahuètes",
  "Fruits à coque (Amandes / Noisettes)",
  "Lactose / Lait",
  "Gluten",
  "Œufs",
] as const;

export const CAKE_BRIEF_STORAGE_PREFIX = "patisgest-cake-brief-v1-";
export const CAKE_BRIEF_EVENT = "patisgest-cake-brief-updated";

export function loadCakeBriefMap(scopeKey: string): Record<string, StructuredCakeBrief> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(`${CAKE_BRIEF_STORAGE_PREFIX}${scopeKey}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, StructuredCakeBrief>) : {};
  } catch {
    return {};
  }
}

export function saveCakeBrief(
  scopeKey: string,
  cakeId: string,
  brief: StructuredCakeBrief,
): Record<string, StructuredCakeBrief> {
  const current = loadCakeBriefMap(scopeKey);
  const next = { ...current, [cakeId]: { ...EMPTY_STRUCTURED_BRIEF, ...brief, referencePhotos: (brief.referencePhotos ?? []).slice(0, 4) } };
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(`${CAKE_BRIEF_STORAGE_PREFIX}${scopeKey}`, JSON.stringify(next));
      window.dispatchEvent(new CustomEvent(CAKE_BRIEF_EVENT, { detail: { scopeKey } }));
    } catch (err) {
      logIgnoredError("four-trades-storage", err);
    }
  }
  return next;
}

export function evaluateStandDeposit(
  brief: Pick<StructuredCakeBrief, "standDepositDa" | "standDueDate" | "standStatus">,
  todayIso: string,
): { active: boolean; overdue: boolean; daysOverdue: number } {
  if (!brief.standDepositDa || brief.standDepositDa <= 0 || brief.standStatus === "none") {
    return { active: false, overdue: false, daysOverdue: 0 };
  }
  if (brief.standStatus !== "en_cours") {
    return { active: false, overdue: false, daysOverdue: 0 };
  }
  if (!brief.standDueDate || !/^\d{4}-\d{2}-\d{2}$/.test(brief.standDueDate)) {
    return { active: true, overdue: false, daysOverdue: 0 };
  }
  const due = new Date(`${brief.standDueDate}T12:00:00Z`).getTime();
  const now = new Date(`${todayIso}T12:00:00Z`).getTime();
  const diffDays = Math.floor((now - due) / 86_400_000);
  return { active: true, overdue: diffDays > 0, daysOverdue: Math.max(0, diffDays) };
}

export type CalendarDayCell = {
  isoDate: string;
  dayNumber: number;
  inCurrentMonth: boolean;
  ordersCount: number;
  totalPortions: number;
  loadPct: number;
  isFull: boolean;
  isWeekend: boolean;
};

export function buildMonthCalendarGrid(
  year: number,
  monthZeroBased: number,
  orders: readonly { eventDate: string; portions: number; status: string }[],
  maxOrdersPerDay: number,
  maxPortionsPerDay: number,
): CalendarDayCell[] {
  const capOrders = Math.max(1, maxOrdersPerDay);
  const capPortions = Math.max(10, maxPortionsPerDay);
  const byDate = new Map<string, { count: number; portions: number }>();
  for (const o of orders) {
    if (["annule", "livre"].includes(o.status)) continue;
    const prev = byDate.get(o.eventDate) ?? { count: 0, portions: 0 };
    prev.count += 1;
    prev.portions += Math.max(1, o.portions || 1);
    byDate.set(o.eventDate, prev);
  }

  const first = new Date(Date.UTC(year, monthZeroBased, 1));
  // Algeria week starts Sunday (0)
  const startOffset = first.getUTCDay();
  const cells: CalendarDayCell[] = [];
  for (let i = 0; i < 42; i++) {
    const d = new Date(Date.UTC(year, monthZeroBased, 1 - startOffset + i));
    const isoDate = d.toISOString().slice(0, 10);
    const stat = byDate.get(isoDate) ?? { count: 0, portions: 0 };
    const loadPct = Math.round(Math.max((stat.count / capOrders) * 100, (stat.portions / capPortions) * 100));
    const dow = d.getUTCDay();
    cells.push({
      isoDate,
      dayNumber: d.getUTCDate(),
      inCurrentMonth: d.getUTCMonth() === monthZeroBased,
      ordersCount: stat.count,
      totalPortions: stat.portions,
      loadPct,
      isFull: stat.count >= capOrders || stat.portions >= capPortions,
      isWeekend: dow === 5 || dow === 6, // Friday / Saturday wedding rush in Algeria
    });
  }
  return cells;
}

export function buildCakeReminderWhatsAppText(params: {
  kind: "j2_balance" | "j1_pickup";
  lang: "fr" | "ar" | "en";
  client: string;
  numero: string;
  eventDate: string;
  pickupTime?: string;
  resteDa: number;
  deliveryMode?: "pickup" | "delivery";
}): string {
  const reste = `${Math.round(Math.max(0, params.resteDa)).toLocaleString("fr-FR")} DA`;
  const timeStr = params.pickupTime ? ` (${params.pickupTime})` : "";
  if (params.lang === "ar") {
    if (params.kind === "j2_balance") {
      return `السلام عليكم ${params.client}، تذكير لطلبيتكم رقم ${params.numero} ليوم ${params.eventDate}${timeStr}. المبلغ المتبقي: ${reste}. نرجو التأكيد عبر واتساب أو بريدي موب. شكراً لثقتكم!`;
    }
    const modeAr = params.deliveryMode === "delivery" ? "التوصيل" : "السحب من المحل";
    return `السلام عليكم ${params.client}، كيكتكم (${params.numero}) قيد التجهيز لـ ${modeAr} غداً ${params.eventDate}${timeStr}. الباقي عند الاستلام: ${reste}. مرحباً بكم!`;
  }
  if (params.lang === "en") {
    if (params.kind === "j2_balance") {
      return `Hello ${params.client}, friendly reminder for your cake order ${params.numero} scheduled on ${params.eventDate}${timeStr}. Remaining balance: ${reste}. Please confirm via WhatsApp or BaridiMob. Thank you!`;
    }
    const modeEn = params.deliveryMode === "delivery" ? "delivery" : "shop pickup";
    return `Hello ${params.client}, your cake (${params.numero}) is being prepared for ${modeEn} tomorrow ${params.eventDate}${timeStr}. Balance due: ${reste}. See you soon!`;
  }
  if (params.kind === "j2_balance") {
    return `Bonjour ${params.client}, petit rappel J-2 pour votre commande ${params.numero} prévue le ${params.eventDate}${timeStr}. Reliquat à prévoir : ${reste} (Espèces / BaridiMob). Merci de nous confirmer !`;
  }
  const modeFr = params.deliveryMode === "delivery" ? "la livraison" : "le retrait en boutique";
  return `Bonjour ${params.client}, votre gâteau (${params.numero}) est en préparation pour ${modeFr} demain ${params.eventDate}${timeStr}. Reste à régler : ${reste}. À demain !`;
}