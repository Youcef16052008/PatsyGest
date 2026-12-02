/**
 * Guide Étape 3 — Normaliseur de documents scannés (Gemini Vision).
 *
 * Purement fonctionnel : reçoit le JSON déjà extrait par la route serveur
 * `api/analyze-document-photo` (Gemini Vision) et le normalise en objets
 * métier PâtisGest (articles de stock / charges), plus un parseur de saisie
 * textuelle naturelle (« 20kg de farine, 50kg de miel… »).
 *
 * Aucune dépendance navigateur : utilisable côté serveur comme côté client.
 */

/** Types de documents reconnus par l'IA et normalisés ici. */
export const DOCUMENT_TYPES = [
  "livraison",
  "electricite",
  "gaz",
  "eau",
  "loyer",
  "autre",
] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];

const DOCUMENT_TYPE_ALIASES: Record<string, DocumentType> = {
  facture: "livraison",
  bon: "livraison",
  bon_livraison: "livraison",
  bon_de_livraison: "livraison",
  livraison: "livraison",
  fournisseur: "livraison",
  achat: "livraison",
  stock: "livraison",
  electricite: "electricite",
  électricite: "electricite",
  electricity: "electricite",
  sonelgaz: "electricite",
  facture_electricite: "electricite",
  gaz: "gaz",
  butane: "gaz",
  but: "gaz",
  gaz_but: "gaz",
  eau: "eau",
  water: "eau",
  ade: "eau",
  loyer: "loyer",
  rent: "loyer",
  bail: "loyer",
  autre: "autre",
  autre_facture: "autre",
  ticket: "autre",
  recu: "autre",
};

/** Normalise un type de document renvoyé par l'IA (ou saisi librement). */
export function normalizeDocumentType(raw: unknown): DocumentType {
  if (typeof raw !== "string") return "autre";
  const key = raw
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, "_");
  if ((DOCUMENT_TYPES as readonly string[]).includes(key)) return key as DocumentType;
  const squashed = key.replace(/_/g, "");
  for (const [alias, type] of Object.entries(DOCUMENT_TYPE_ALIASES)) {
    if (alias.replace(/_/g, "") === squashed) return type;
  }
  // Heuristique finale : le texte brut contient un mot-clé connu.
  const plain = squashed.replace(/_/g, " ");
  if (/sonelgaz|électricit|electricit/.test(plain)) return "electricite";
  if (/\bgaz\b|butane/.test(plain)) return "gaz";
  if (/\beau\b|\bagea\b/.test(plain)) return "eau";
  if (/loyer|bail|rent/.test(plain)) return "loyer";
  if (/facture|bon|livraison|achat|fournisseur/.test(plain)) return "livraison";
  return "autre";
}

const UNIT_ALIASES: Record<string, string> = {
  kg: "kg", kgs: "kg", kilo: "kg", kilos: "kg", kilogramme: "kg", kilogrammes: "kg",
  g: "g", gr: "g", grs: "g", grammes: "g", gramme: "g",
  l: "L", lt: "L", ltr: "L", litre: "L", litres: "L", liter: "L", liters: "L",
  ml: "ml", cl: "cl",
  pcs: "pcs", pc: "pcs", pce: "pcs", piece: "pcs", pieces: "pcs", pièce: "pcs", pièces: "pcs", unit: "pcs", unités: "pcs", unite: "pcs", unité: "pcs",
  bo: "pcs", boîte: "pcs", boites: "pcs", boîtes: "pcs",
};

/** Normalise une unité mesurée (insensible à la casse, aux pluriels et aux abréviations). */
export function normalizeStockUnit(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const key = raw.trim().toLowerCase();
  if (!key) return null;
  if (UNIT_ALIASES[key]) return UNIT_ALIASES[key];
  const squashed = key.replace(/[.\s]/g, "");
  return UNIT_ALIASES[squashed] ?? null;
}

/** Ligne de livraison extraite par l'IA d'un bon/facture fournisseur. */
export type NormalizedDeliveryItem = {
  nom: string;
  qty: number;
  unite: string;
  prixUnitaireDa?: number | null;
};

/** Facture de charges extraite par l'IA (utilitaire, loyer…). */
export type NormalizedBillInfo = {
  provider: string;
  montantDa: number;
  periode?: string;
};

/** Résultat normalisé complet attendu par l'UI d'intake photo. */
export type NormalizedDocument = {
  documentType: DocumentType;
  supplierOrProvider: string;
  totalDa?: number | null;
  date?: string | null;
  items: NormalizedDeliveryItem[];
  bill?: NormalizedBillInfo | null;
};

const toFiniteNumber = (value: unknown): number | null => {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = Number(value.replace(/\s/g, "").replace(",", "."));
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
};

const toText = (value: unknown, max: number): string =>
  typeof value === "string" ? value.trim().slice(0, max) : "";

/**
 * Normalise la sortie brute de Gemini Vision en objet métier.
 * Accepte aussi bien un objet complet (facture) qu'un objet partiel.
 */
export function normalizeAnalyzedDocument(raw: unknown): NormalizedDocument {
  const source = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const documentType = normalizeDocumentType(source["documentType"] ?? source["type"]);
  const supplierOrProvider =
    toText(source["supplierOrProvider"] ?? source["supplier"] ?? source["provider"] ?? source["fournisseur"], 120) ||
    (documentType === "electricite" ? "Sonelgaz" : documentType === "gaz" ? "Fournisseur de gaz" : documentType === "eau" ? "AGP" : documentType === "loyer" ? "Propriétaire" : "Fournisseur");
  const totalDa = toFiniteNumber(source["totalDa"] ?? source["montant"] ?? source["total"]);
  const dateRaw = toText(source["date"], 32);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(dateRaw) ? dateRaw : null;

  const rawItems = Array.isArray(source["items"])
    ? source["items"]
    : Array.isArray(source["lines"])
      ? source["lines"]
      : Array.isArray(source["lignes"])
        ? source["lignes"]
        : [];
  const items: NormalizedDeliveryItem[] = [];
  for (const entry of rawItems) {
    const row = (entry && typeof entry === "object" ? entry : {}) as Record<string, unknown>;
    const nom = toText(row["nom"] ?? row["name"] ?? row["designation"] ?? row["label"], 120);
    const qty = toFiniteNumber(row["qty"] ?? row["quantite"] ?? row["qte"]);
    if (!nom || qty === null || qty <= 0) continue;
    const unite = normalizeStockUnit(row["unite"] ?? row["unit"] ?? row["unité"]) ?? "pcs";
    const prixUnitaireDa = toFiniteNumber(row["prixUnitaireDa"] ?? row["prix"] ?? row["pu"] ?? row["prixUnitaire"]);
    items.push({ nom, qty, unite, prixUnitaireDa: prixUnitaireDa !== null && prixUnitaireDa >= 0 ? prixUnitaireDa : null });
  }

  let bill: NormalizedBillInfo | null = null;
  if (documentType !== "livraison") {
    const montant =
      toFiniteNumber(source["montantDa"] ?? source["amountDa"] ?? source["montant"] ?? totalDa) ?? 0;
    if (montant > 0 || supplierOrProvider) {
      bill = {
        provider: supplierOrProvider,
        montantDa: montant > 0 ? montant : 0,
        periode: toText(source["periode"] ?? source["period"], 32) || undefined,
      };
    }
  }

  return { documentType, supplierOrProvider, totalDa: totalDa !== null ? totalDa : null, date, items, bill };
}

/* ── Saisie textuelle naturelle (dictée, texte libre) ─────────────────────── */

export type NaturalDeliveryCatalogEntry = {
  id: string;
  nom: string;
  unite: string;
};

export type NaturalDeliveryItem = {
  nom: string;
  qty: number;
  unite: string;
  matchedArticleId: string | null;
  shouldCreate: boolean;
};

const WORD_NUMBERS: Record<string, number> = {
  un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10,
  douze: 12, quinze: 15, vingt: 20, trente: 30, quarante: 40, cinquante: 50, cent: 100,
};

const STOPWORDS = new Set([
  "de", "du", "des", "le", "la", "les", "un", "une", "et", "pour", "avec", "kg", "g", "l", "ml", "cl",
  "pcs", "piece", "pieces", "pièce", "pièces", "litre", "litres", "kilo", "kilos", "de la", "du",
]);

const UNIT_TOKEN_MAP: Record<string, string> = {
  kg: "kg", kgs: "kg", kilo: "kg", kilos: "kg",
  g: "g", gr: "g", grs: "g", grammes: "g",
  l: "L", lt: "L", litre: "L", litres: "L",
  ml: "ml", cl: "cl",
  pcs: "pcs", pieces: "pcs", pièces: "pcs", piece: "pcs",
};

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  const m = a.length, n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i += 1) {
    const curr = [i];
    for (let j = 1; j <= n; j += 1) {
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = curr;
  }
  return prev[n];
}

function normalizeName(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Cherche l'article du catalogue le plus proche d'un nom extrait (seuil de tolérance inclus). */
function matchCatalog(nom: string, catalog: readonly NaturalDeliveryCatalogEntry[]): string | null {
  const target = normalizeName(nom);
  if (!target) return null;
  let best: { id: string; distance: number } | null = null;
  for (const entry of catalog) {
    const candidate = normalizeName(entry.nom);
    if (!candidate) continue;
    if (candidate === target || candidate.includes(target) || target.includes(candidate)) {
      return entry.id;
    }
    const words = candidate.split(" ").filter(Boolean);
    const targetWords = target.split(" ").filter(Boolean);
    const shared = targetWords.filter((w) => w.length > 2 && words.some((c) => c.startsWith(w) || w.startsWith(c))).length;
    if (shared > 0) {
      const distance = Math.abs(candidate.length - target.length) * 0.1;
      if (!best || distance < best.distance) best = { id: entry.id, distance };
      continue;
    }
    const distance = levenshtein(target, candidate);
    const tolerance = target.length <= 5 ? 1 : target.length <= 10 ? 2 : 3;
    if (distance <= tolerance && (!best || distance < best.distance)) best = { id: entry.id, distance };
  }
  return best?.id ?? null;
}

/**
 * Parse une saisie textuelle naturelle de livraison :
 * « 20kg de farine, 50kg de miel, 30 kg de beurre, 100L de creme liquide »
 * → une ligne par produit, avec l'article du catalogue assorti ou à créer.
 */
export function parseNaturalDeliveryText(
  text: string,
  catalog: readonly NaturalDeliveryCatalogEntry[],
): NaturalDeliveryItem[] {
  if (typeof text !== "string" || !text.trim()) return [];
  const segments = text
    .split(/[;,\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const items: NaturalDeliveryItem[] = [];
  for (const segment of segments) {
    const match = segment.match(/(\d+(?:[.,]\d+)?)\s*(kg|kgs?|kilos?|g|grs?|grammes?|l|lt|litres?|ml|cl|pcs|pieces?|pi[èe]ces?)\b/i);
    if (!match) continue;
    const qty = Number(match[1].replace(",", "."));
    if (!Number.isFinite(qty) || qty <= 0 || qty > 1e6) continue;
    const unite = UNIT_TOKEN_MAP[match[2].toLowerCase()] ?? "pcs";
    const before = segment.slice(0, match.index ?? 0);
    const after = segment.slice((match.index ?? 0) + match[0].length);
    const rawName = `${before} ${after}`
      .replace(/\b(de|du|des|la|le|les|d'|x|pour|avec)\b/gi, " ")
      .replace(/\d+[.,]?\d*/g, " ")
      .replace(/[^a-zA-ZÀ-ÿ' -]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (!rawName) continue;
    const nom = rawName
      .split(" ")
      .filter((w) => w && !STOPWORDS.has(w.toLowerCase()))
      .join(" ")
      .trim();
    if (!nom) continue;
    const matched = matchCatalog(nom, catalog);
    items.push({ nom, qty, unite, matchedArticleId: matched, shouldCreate: matched === null });
  }
  return items;
}