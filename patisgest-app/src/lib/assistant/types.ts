import type { CreditEntry } from "../credits";
import type { DailyProductionSummary } from "../daily-production";
import type { ImpactRecipeVersion } from "../ingredient-impact";
import type { ClosingRecord, SaleRecord } from "../reconciliation";
import type {
  ProductionItem,
  StockArticle,
  StockLot,
  VentesJour,
  WorkspaceSite,
} from "../workspace-data";

export type AssistantLocale = "fr" | "ar" | "en";

export type DateRangeKey = "today" | "yesterday" | "tomorrow" | "week" | "month";

export type AssistantIntent =
  | "brief_matin"
  | "bilan_periode"
  | "etat_stock"
  | "alertes_urgentes"
  | "credits_impayes"
  | "commandes_gateaux"
  | "rentabilite_marges"
  | "commande_fournisseur"
  | "controle_ecarts"
  | "impact_prix"
  | "action_relance_client"
  | "action_production_plan"
  | "action_production_faite"
  | "action_entree_stock"
  | "action_declarer_pertes"
  | "action_encaisser_credit"
  | "action_interdite"
  | "inconnu";

export type PackagingUnit =
  | "kg"
  | "g"
  | "L"
  | "ml"
  | "pcs"
  | "sac"
  | "carton"
  | "plateau"
  | "boite"
  | "bidon";

export interface CatalogItemRef {
  id: string;
  nom: string;
  code?: string;
  niveau?: "matiere" | "sous_recette" | "produit" | string;
  unite?: string;
}

export interface RecipeCatalogRef {
  id: string;
  versionId?: string;
  nom: string;
  productId: string | null;
  baseYield?: number;
}

export interface ClientCatalogRef {
  id: string;
  nom: string;
  telephone?: string;
  balanceDa?: number;
}

export interface AssistantCatalogIndex {
  articles: readonly CatalogItemRef[];
  recipes: readonly RecipeCatalogRef[];
  clients: readonly ClientCatalogRef[];
}

export interface ExtractedQuantity {
  rawValue: number;
  unit: PackagingUnit | null;
  /** Taille explicite d'un colis (ex: "2 sacs 25 kg" -> 25). */
  explicitPackSize?: number | null;
  /** Quantité normalisée dans l'unité de stockage cible (si convertible). */
  normalizedQty: number;
  normalizedUnit: string | null;
  packagingNote: string | null;
}

export type AssistantPriceBasis = "total" | "per_pack" | "per_storage_unit";

export interface ParsedCommand {
  rawText: string;
  normalizedText: string;
  intent: AssistantIntent;
  confidence: number; // 0..1
  dateRange: DateRangeKey;
  targetDate: string; // YYYY-MM-DD (Africa/Algiers)
  quantity: ExtractedQuantity | null;
  amountDa: number | null;
  /** Indique si le montant est exprimé comme un prix unitaire (ex: "à 1400 DA"). */
  amountIsUnitPrice: boolean;
  /** RT-10 : précise si le montant saisi correspond au total, au colis ou à l'unité de stockage. */
  priceBasis?: AssistantPriceBasis;
  matchedArticle: CatalogItemRef | null;
  matchedRecipe: RecipeCatalogRef | null;
  matchedClient: ClientCatalogRef | null;
  articleQuery: string | null;
  forbiddenReason: string | null;
}

export interface AssistantCakeItem {
  id: string;
  numero: string;
  client: string;
  telephone: string;
  eventDate: string;
  portions: number;
  prixTotalDa: number;
  acompteDa: number;
  resteDa: number;
  statut: string;
  notes: string;
}

export interface AssistantRecipeIngredientNeed {
  articleId: string;
  nom: string;
  unite: string;
  qtyPerBatch: number;
  paragePct: number;
}

export interface AssistantRecipeSummary {
  id: string;
  versionId: string;
  nom: string;
  productId: string | null;
  baseYield: number;
  ingredients: AssistantRecipeIngredientNeed[];
}

export interface AssistantSnapshot {
  mode: "supabase" | "demo";
  shopName: string;
  today: string; // YYYY-MM-DD (Africa/Algiers)
  sites: WorkspaceSite[];
  articles: (StockArticle & { prixTTC?: number; prixHT?: number; tva?: number })[];
  lots: (StockLot & { pu?: number })[];
  orders: ProductionItem[];
  sales: (SaleRecord & { totalTTC: number; ticketCount?: number })[];
  series: VentesJour[];
  closings: ClosingRecord[];
  credits: CreditEntry[];
  cakes: AssistantCakeItem[];
  recipes: AssistantRecipeSummary[];
  impactVersions: ImpactRecipeVersion[];
  unitCostsByArticleId: Record<string, number | null>;
  dailyProduction: DailyProductionSummary | null;
  pendingPriceAlertsCount: number;
  suppliers: string[];
}

export type AssistantKpiTone = "neutral" | "success" | "warning" | "danger";

export interface AssistantKpi {
  label: string;
  value: string;
  hint?: string;
  tone?: AssistantKpiTone;
  isCurrency?: boolean;
}

export interface AssistantLink {
  label: string;
  href: string;
  external?: boolean;
  kind?: "nav" | "whatsapp";
}

export interface AssistantDetailRow {
  title: string;
  subtitle?: string;
  value?: string;
  tone?: AssistantKpiTone;
  isCurrency?: boolean;
  whatsappHref?: string;
  whatsappLabel?: string;
  prefillCommand?: string;
  prefillLabel?: string;
}

export type AssistantActionKind =
  | "production_plan"
  | "production_faite"
  | "entree_stock"
  | "declarer_pertes"
  | "encaisser_credit";

export interface AssistantShortageItem {
  articleId: string;
  nom: string;
  required: number;
  available: number;
  missing: number;
  unite: string;
}

export interface AssistantActionPreview {
  kind: AssistantActionKind;
  idempotencyKey: string;
  title: string;
  summary: string;
  articleId?: string;
  articleNom?: string;
  recipeId?: string;
  recipeVersionId?: string;
  siteId?: string;
  siteLabel?: string;
  qty?: number;
  unite?: string;
  unitPriceDa?: number | null;
  estimatedCostDa?: number | null;
  date: string;
  creditId?: string;
  debiteur?: string;
  telephone?: string;
  amountDa?: number;
  remainingAfterDa?: number;
  shortages: AssistantShortageItem[];
  warnings: string[];
  details: { label: string; value: string; isCurrency?: boolean }[];
}

export interface AssistantResponse {
  id: string;
  intent: AssistantIntent;
  confidence: number;
  title: string;
  summary: string;
  sourceLabel: string;
  periodLabel: string;
  kpis: AssistantKpi[];
  rows: AssistantDetailRow[];
  links: AssistantLink[];
  quickSuggestions: string[];
  pendingAction: AssistantActionPreview | null;
  isUnknown?: boolean;
  isForbidden?: boolean;
}

export interface AssistantConfirmPayload {
  kind: AssistantActionKind;
  idempotencyKey: string;
  articleId?: string;
  recipeId?: string;
  recipeVersionId?: string;
  siteId?: string;
  fournisseurId?: string | null;
  qty?: number;
  unitPriceDa?: number | null;
  date: string;
  creditId?: string;
  amountDa?: number;
  note?: string;
}

export interface AssistantExecutionResult {
  ok: boolean;
  duplicate?: boolean;
  message: string;
  whatsappHref?: string;
  whatsappLabel?: string;
}

export interface CockpitSummary {
  shopName: string;
  today: string;
  mode: "supabase" | "demo";
  sourceLabel: string;
  kpis: {
    todayRevenueDa: number;
    todayTickets: number;
    openCreditsDa: number;
    overdueCreditsCount: number;
    urgentAlertsCount: number;
    cashVarianceDa: number | null;
  };
  urgencies: AssistantDetailRow[];
  upcomingCakes: AssistantDetailRow[];
  topDebtors: AssistantDetailRow[];
  suggestedProduction: AssistantDetailRow[];
  supplierWhatsappHref: string | null;
  supplierItemsCount: number;
  /** Cartes du haut du flux (brief matin, alertes…) — porté du snapshot Drive. */
  flowTopCards?: AssistantDetailRow[];
}

/** Contrat historique des consommateurs de lecture déterministe. */
export interface ParsedIntent { intent: AssistantIntent; confidence: number }
