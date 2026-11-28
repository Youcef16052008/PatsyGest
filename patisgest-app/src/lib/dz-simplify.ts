/**
 * Utilitaires de simplification métier pour les pâtisseries algériennes (DA, FR/AR).
 */

export const ALGERIAN_BILLS_DA = [200, 500, 1000, 2000] as const;

export type CashChangeResult =
  | { status: "invalid"; diffDa: 0; changeDa: 0; missingDa: 0 }
  | { status: "exact"; diffDa: 0; changeDa: 0; missingDa: 0 }
  | { status: "change"; diffDa: number; changeDa: number; missingDa: 0 }
  | { status: "short"; diffDa: number; changeDa: 0; missingDa: number };

/**
 * Calcule le rendu de monnaie exact en Dinar Algérien (DA).
 */
export function computeCashChange(totalDa: number, receivedDa: number): CashChangeResult {
  if (!Number.isFinite(totalDa) || !Number.isFinite(receivedDa) || totalDa <= 0 || receivedDa < 0) {
    return { status: "invalid", diffDa: 0, changeDa: 0, missingDa: 0 };
  }
  const total = Math.round(totalDa * 100) / 100;
  const received = Math.round(receivedDa * 100) / 100;
  const diff = Math.round((received - total) * 100) / 100;
  if (Math.abs(diff) < 0.01) {
    return { status: "exact", diffDa: 0, changeDa: 0, missingDa: 0 };
  }
  if (diff > 0) {
    return { status: "change", diffDa: diff, changeDa: diff, missingDa: 0 };
  }
  const missing = Math.abs(diff);
  return { status: "short", diffDa: diff, changeDa: 0, missingDa: missing };
}

export type PastryCategoryId = "gateaux" | "viennoiserie" | "traditionnel" | "boissons" | "autres";

export const PASTRY_CATEGORIES: readonly { id: PastryCategoryId; labelFr: string; labelAr: string }[] = [
  { id: "gateaux", labelFr: "Gâteaux", labelAr: "حلويات" },
  { id: "viennoiserie", labelFr: "Viennoiserie", labelAr: "مخبوزات" },
  { id: "traditionnel", labelFr: "Traditionnel", labelAr: "تقليدي" },
  { id: "boissons", labelFr: "Boissons", labelAr: "مشروبات" },
  { id: "autres", labelFr: "Autres", labelAr: "أخرى" },
] as const;

const CATEGORY_PATTERNS: readonly { id: Exclude<PastryCategoryId, "autres">; pattern: RegExp }[] = [
  {
    id: "traditionnel",
    pattern:
      /(baklawa|baqlawa|makrout|maqrut|tcharek|tcharak|kalb\s*el\s*louz|qalb\s*ellouz|dziriette|mchewek|griwech|zlabia|samsa|bradje|mbesses|khfaf|sfenj|ghribia|tammina|halwa|بقلاوة|مقروط|تشاراك|قلب\s*اللوز|دزيريات|مشوك|قريوش|زلابية|غريبية|صامصة)/iu,
  },
  {
    id: "viennoiserie",
    pattern:
      /(croissant|pain\s*(au\s*)?chocolat|chocolatine|brioche|pain\s*suisse|chausson|palmier|viennois|baguette|(?<![a-zA-ZÀ-ÿ])pains?(?![a-zA-ZÀ-ÿ])|كرواسون|بريوش|خبز|شوسون|بان\s*شوكولا)/iu,
  },
  {
    id: "boissons",
    pattern:
      /(caf[eé]|expresso|cappuccino|(?<![a-zA-ZÀ-ÿ])th[eé]s?(?![a-zA-ZÀ-ÿ])|atay|(?<![a-zA-ZÀ-ÿ])jus(?![a-zA-ZÀ-ÿ])|citronnade|(?<![a-zA-ZÀ-ÿ])eaux?(?![a-zA-ZÀ-ÿ])|soda|boisson|lait|chocolat\s*chaud|قهوة|شاي|أتاي|عصير|ماء|مشروب|حليب)/iu,
  },
  {
    id: "gateaux",
    pattern:
      /(g[aâ]teau|tarte(?:lette)?|mille[\s-]?feuille|éclair|eclair|paris[\s-]?brest|op[eé]ra|fraisier|for[eê]t\s*noire|cheesecake|brownie|fondant|muffin|cupcake|macaron|b[uû]che|entremets|layer\s*cake|bento|choux|flan|تارت|حلوى|قاطو|كعكة|ميلفوي|إيكلير|براوني|ماكارون|تشيز\s*كيك)/iu,
  },
];

/**
 * Classe automatiquement un libellé de produit (FR ou AR, Unicode) dans une famille comptoir.
 */
export function classifyPastryCategory(label: string): PastryCategoryId {
  const clean = label.normalize("NFC").trim();
  if (!clean) return "autres";
  for (const entry of CATEGORY_PATTERNS) {
    if (entry.pattern.test(clean)) return entry.id;
  }
  return "autres";
}

/**
 * Génère un code article court et unique à partir du nom du produit.
 */
export function generateSimpleArticleCode(name: string, existingCodes: Iterable<string> = []): string {
  const normalized = name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, " ")
    .trim();

  const words = normalized.split(/\s+/).filter(Boolean);
  let prefix = "ART";
  if (words.length >= 2) {
    prefix = `${words[0].slice(0, 2)}${words[1].slice(0, 2)}`.slice(0, 4);
  } else if (words.length === 1) {
    prefix = words[0].slice(0, 4).padEnd(3, "X");
  }

  const used = new Set(Array.from(existingCodes, (c) => c.trim().toUpperCase()));
  for (let i = 1; i <= 999; i++) {
    const candidate = `${prefix}-${String(i).padStart(2, "0")}`;
    if (!used.has(candidate)) return candidate;
  }
  return `${prefix}-${Date.now().toString(36).toUpperCase().slice(-4)}`;
}

/**
 * Génère un numéro de lot d'achat rapide au format ACH-AAAAMMJJ-XX.
 */
export function generateQuickLotNumber(date: Date | string = new Date()): string {
  const d = typeof date === "string" ? new Date(date) : date;
  const valid = Number.isNaN(d.getTime()) ? new Date() : d;
  const yyyy = valid.getFullYear();
  const mm = String(valid.getMonth() + 1).padStart(2, "0");
  const dd = String(valid.getDate()).padStart(2, "0");
  const suffix = String(Math.floor(Math.random() * 90) + 10);
  return `ACH-${yyyy}${mm}${dd}-${suffix}`;
}

/**
 * Convertit un prix total payé en DA et une quantité en prix unitaire (arrondi à 2 décimales).
 */
export function computeUnitPriceFromTotal(totalDa: number, qty: number): number {
  if (!Number.isFinite(totalDa) || !Number.isFinite(qty) || totalDa < 0 || qty <= 0) {
    return 0;
  }
  return Math.round((totalDa / qty) * 100) / 100;
}
