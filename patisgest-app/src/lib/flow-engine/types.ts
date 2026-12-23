import type { FlowStrategyPreset } from "./strategy-config";
import type { WaveScheduleReport } from "./wave-scheduler";
export type FlowResourceKind =
  | "ingredient"
  | "oven_tray"
  | "lab_minute"
  | "capacity";
export interface FlowResource {
  id: string;
  name: string;
  unit: string;
  kind: FlowResourceKind;
  available: number;
  unitCostDa?: number;
  packSize?: number;
  packLabel?: string;
}
export interface FlowResourceConsumption {
  resourceId: string;
  qtyPerBatch: number;
}
export interface FlowBaseShare {
  baseId: string;
  baseName: string;
  unit: string;
  qtyPerBatch: number;
}
export interface FlowProductCandidate {
  id: string;
  code: string;
  name: string;
  unit: string;
  batchYield: number;
  sellingPriceDa: number;
  unitCostDa: number;
  marginPerBatchDa: number;
  firmOrderBatches: number;
  showcaseTargetBatches: number;
  existingShowcaseBatches: number;
  ovenTraysPerBatch: number;
  labMinutesPerBatch: number;
  consumptions: FlowResourceConsumption[];
  sharedBases?: FlowBaseShare[];
  recipeId?: string | null;
  ovenTempCelsius?: number;
  requiresOvernightPrep?: boolean;
  firmOrderDeadlineHour?: number | null;
  autoTrimPct?: number;
  demandExplanation?: string;
}
export interface FlowOptimizationInput {
  targetDate: string;
  resources: FlowResource[];
  products: FlowProductCandidate[];
  ovenTrayCapacity: number;
  labMinuteCapacity: number;
  maxNodes?: number;
  strategyPreset?: FlowStrategyPreset;
  minVarietyFloor?: number;
  maxBatchesPerProduct?: number;
}
export interface FlowProductPlanRow {
  productId: string;
  code: string;
  name: string;
  unit: string;
  recipeId: string | null;
  batchYield: number;
  firmOrderBatches: number;
  firmOrderUnmetBatches: number;
  showcaseCapBatches: number;
  optimalShowcaseBatches: number;
  totalBatches: number;
  totalUnits: number;
  showcaseMarginDa: number;
  totalMarginDa: number;
  instinctShowcaseBatches: number;
  deltaBatchesVsInstinct: number;
  varietyFloorBatches?: number;
  autoTrimPct?: number;
  demandExplanation?: string;
}
export interface FlowBottleneckDiagnosis {
  resourceId: string;
  resourceName: string;
  kind: FlowResourceKind;
  unit: string;
  available: number;
  usedByFirmOrders: number;
  usedTotal: number;
  firmOrderDeficit: number;
  utilizationPct: number;
  isBinding: boolean;
  marginalUnlockStep: number;
  marginalUnlockGainDa: number;
  exact: boolean;
  compromiseHint: string;
  ownerUnlockHint: string;
}
export interface FlowSharedBaseRollup {
  baseId: string;
  baseName: string;
  unit: string;
  totalQty: number;
  products: string[];
}
export interface FlowInstinctBaseline {
  label: string;
  showcaseMarginDa: number;
  totalBatches: number;
}
export interface FlowOptimizationResult {
  targetDate: string;
  feasibleForFirmOrders: boolean;
  algorithm: "exact-branch-and-bound" | "budget-capped-branch-and-bound";
  nodesExplored: number;
  solveTimeMs: number;
  optimalShowcaseMarginDa: number;
  optimalTotalMarginDa: number;
  instinctEqualShare: FlowInstinctBaseline;
  instinctPriceGreedy: FlowInstinctBaseline;
  gainVsEqualInstinctDa: number;
  gainVsPriceInstinctDa: number;
  ovenTraysUsed: number;
  ovenTrayCapacity: number;
  labMinutesUsed: number;
  labMinuteCapacity: number;
  rows: FlowProductPlanRow[];
  bottlenecks: FlowBottleneckDiagnosis[];
  primaryBottleneck: FlowBottleneckDiagnosis | null;
  sharedBases: FlowSharedBaseRollup[];
  strategyPreset: FlowStrategyPreset;
  waveSchedule: WaveScheduleReport;
}
export interface StockRunwayIngredientInput {
  articleId: string;
  code: string;
  name: string;
  unit: string;
  usableStock: number;
  safetyStock: number;
  confirmedOrdersNeed: number;
  avgDailyShowcaseBurn: number;
  leadTimeDays: number;
  unitCostDa: number;
  onOrderQty?: number;
  confidence?: "reliable" | "cold_start" | "missing_data";
  burnSource?:
    | "mouvements_30j"
    | "recettes_demo"
    | "cold_start"
    | "snapshot"
    | "missing_data";
}
export interface WholesalePackRounding {
  packLabel: string;
  packSize: number;
  packUnit: string;
  packCount: number;
  totalOrderQty: number;
  estimatedCostDa: number;
}
export interface StockRunwayItem {
  articleId: string;
  code: string;
  name: string;
  unit: string;
  usableStock: number;
  onOrderQty: number;
  safetyStock: number;
  confirmedOrdersNeed: number;
  showcaseBurnHorizon: number;
  projectedStockAtHorizon: number;
  /** La projection est couverte si la commande en cours arrive à temps. */
  coveredByOnOrder: boolean;
  daysOfRunway: number | null;
  leadTimeDays: number;
  severity: "critique" | "urgent" | "sain";
  shortfallQty: number;
  recommendedOrderQty: number;
  wholesalePack: WholesalePackRounding;
  reason: string;
}
export interface StockRunwayReport {
  horizonDays: number;
  items: StockRunwayItem[];
  urgentItems: StockRunwayItem[];
  totalEstimatedOrderDa: number;
  whatsappOrderText: string | null;
}
export interface ShowcaseRescueProductInput {
  articleId: string;
  name: string;
  unit: string;
  producedToday: number;
  soldToday: number;
  remainingToday: number;
  sellingPriceDa: number;
  unitCostDa: number;
  avgDailySales: number;
  consecutiveUnsoldDays: number;
  avgRecentUnsoldQty: number;
}
export type FlowConfidenceLevel = "reliable" | "cold_start" | "missing_data";
export interface ShowcaseRescueItem {
  articleId: string;
  name: string;
  unit: string;
  remainingToday: number;
  expectedLateSales: number;
  probableUnsoldQty: number;
  sellingPriceDa: number;
  unitCostDa: number;
  costFloorPriceDa: number;
  recommendedDiscountPct: number;
  recommendedPromoPriceDa: number;
  estimatedRescueCashDa: number;
  /** Aucun prix promotionnel ne peut être calculé sans coût ou prix fiable. */
  missingPricingData: boolean;
  confidence: FlowConfidenceLevel;
  marginPerPromoUnitDa: number;
  autoTrimTomorrowPct: number;
  consecutiveUnsoldDays: number;
  reason: string;
}
export interface ShowcaseRescueReport {
  currentHour: number;
  isRescueWindowActive: boolean;
  items: ShowcaseRescueItem[];
  totalProbableUnsoldUnits: number;
  totalRescuableCashDa: number;
  autoTrimCandidates: ShowcaseRescueItem[];
}
export type FlowDecisionSource =
  | "optimizer"
  | "bottleneck"
  | "stock_f2"
  | "rescue_f3"
  | "margin_f1";
export type FlowDecisionSeverity = "critique" | "urgent" | "opportunite";
export type FlowDecisionStatus = "propose" | "valide" | "ajuste" | "ignore";
export interface FlowDecisionCard {
  id: string;
  date: string;
  source: FlowDecisionSource;
  severity: FlowDecisionSeverity;
  title: string;
  constatChiffre: string;
  impactDa: number;
  confidence: FlowConfidenceLevel;
  primaryActionLabel: string;
  actionHref?: string;
  whatsappHref?: string;
  status: FlowDecisionStatus;
}
export interface FlowDecisionAuditEntry {
  decisionId: string;
  decisionKey?: string;
  siteId?: string | null;
  confidence?: FlowConfidenceLevel;
  date: string;
  recordedAt: string;
  source: FlowDecisionSource;
  title: string;
  impactDa: number;
  realizedDa?: number;
  status: Exclude<FlowDecisionStatus, "propose">;
  note?: string;
}
export interface FlowMonthlyRoiSummary {
  monthPrefix: string;
  validatedCount: number;
  adjustedCount: number;
  ignoredCount: number;
  validatedGainDa: number;
  bySourceDa: Record<FlowDecisionSource, number>;
  recentEntries: FlowDecisionAuditEntry[];
}
