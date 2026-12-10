export type FlowStrategyPreset =
  | "max_profit"
  | "vitrine_equilibree"
  | "cash_antigaspi";
export type FlowCalendarMode =
  | "auto"
  | "normal"
  | "weekend_dz"
  | "ramadan"
  | "aid";
export interface FlowStrategyConfig {
  preset: FlowStrategyPreset;
  minVarietyFloor: number;
  maxBatchesPerProduct: number;
  minMarginPct: number;
  runwayHorizonDays: number;
  costFloorMultiplier: number;
  calendarMode: FlowCalendarMode;
  enableAutoTrimFeedback: boolean;
  purchasingCashBudgetDa: number | null;
}
export const FLOW_STRATEGY_STORAGE_PREFIX = "patisgest:flow-strategy:v1:";
export const FLOW_STRATEGY_EVENT = "patisgest-flow-strategy-updated";
export const FLOW_STRATEGY_PRESETS: Record<
  FlowStrategyPreset,
  {
    label: string;
    shortDescription: string;
    defaults: Pick<
      FlowStrategyConfig,
      | "minVarietyFloor"
      | "maxBatchesPerProduct"
      | "minMarginPct"
      | "costFloorMultiplier"
      | "enableAutoTrimFeedback"
    >;
  }
> = {
  max_profit: {
    label: "Marge Maximale",
    shortDescription: "Maximise la marge sous contraintes.",
    defaults: {
      minVarietyFloor: 0,
      maxBatchesPerProduct: 10,
      minMarginPct: 45,
      costFloorMultiplier: 1.1,
      enableAutoTrimFeedback: true,
    },
  },
  vitrine_equilibree: {
    label: "Vitrine Équilibrée",
    shortDescription: "Réserve une fournée par référence phare.",
    defaults: {
      minVarietyFloor: 1,
      maxBatchesPerProduct: 6,
      minMarginPct: 45,
      costFloorMultiplier: 1.1,
      enableAutoTrimFeedback: true,
    },
  },
  cash_antigaspi: {
    label: "Cash Serré & Anti-Gaspi",
    shortDescription: "Limite les surplus et le cash immobilisé.",
    defaults: {
      minVarietyFloor: 0,
      maxBatchesPerProduct: 5,
      minMarginPct: 50,
      costFloorMultiplier: 1.15,
      enableAutoTrimFeedback: true,
    },
  },
};
export const DEFAULT_FLOW_STRATEGY_CONFIG: FlowStrategyConfig = {
  preset: "vitrine_equilibree",
  minVarietyFloor: 1,
  maxBatchesPerProduct: 6,
  minMarginPct: 45,
  runwayHorizonDays: 3,
  costFloorMultiplier: 1.1,
  calendarMode: "auto",
  enableAutoTrimFeedback: true,
  purchasingCashBudgetDa: null,
};
const clamp = (n: number, a: number, b: number) => Math.max(a, Math.min(b, n));
export function sanitizeFlowStrategyConfig(raw: unknown): FlowStrategyConfig {
  if (!raw || typeof raw !== "object")
    return { ...DEFAULT_FLOW_STRATEGY_CONFIG };
  const o = raw as Record<string, unknown>;
  const preset = (
    Object.hasOwn(FLOW_STRATEGY_PRESETS, String(o.preset))
      ? o.preset
      : DEFAULT_FLOW_STRATEGY_CONFIG.preset
  ) as FlowStrategyPreset;
  const modes: FlowCalendarMode[] = [
    "auto",
    "normal",
    "weekend_dz",
    "ramadan",
    "aid",
  ];
  const num = (v: unknown, def: number, min: number, max: number) =>
    Number.isFinite(Number(v)) ? Math.round(clamp(Number(v), min, max)) : def;
  const b = o.purchasingCashBudgetDa;
  const budget =
    b == null || b === ""
      ? null
      : Number.isFinite(Number(b)) && Number(b) > 0
        ? Math.round(clamp(Number(b), 500, 50_000_000))
        : null;
  return {
    preset,
    minVarietyFloor: num(
      o.minVarietyFloor,
      FLOW_STRATEGY_PRESETS[preset].defaults.minVarietyFloor,
      0,
      2,
    ),
    maxBatchesPerProduct: num(
      o.maxBatchesPerProduct,
      FLOW_STRATEGY_PRESETS[preset].defaults.maxBatchesPerProduct,
      1,
      20,
    ),
    minMarginPct: num(o.minMarginPct, 45, 20, 75),
    runwayHorizonDays: num(o.runwayHorizonDays, 3, 2, 7),
    costFloorMultiplier:
      Math.round(
        clamp(Number(o.costFloorMultiplier) || 1.1, 1.05, 1.35) * 100,
      ) / 100,
    calendarMode: modes.includes(o.calendarMode as FlowCalendarMode)
      ? (o.calendarMode as FlowCalendarMode)
      : "auto",
    enableAutoTrimFeedback:
      typeof o.enableAutoTrimFeedback === "boolean"
        ? o.enableAutoTrimFeedback
        : true,
    purchasingCashBudgetDa: budget,
  };
}
export function applyStrategyPreset(
  c: FlowStrategyConfig,
  p: FlowStrategyPreset,
): FlowStrategyConfig {
  return { ...c, preset: p, ...FLOW_STRATEGY_PRESETS[p].defaults };
}
export function loadFlowStrategyConfig(scope: string): FlowStrategyConfig {
  if (typeof window === "undefined") return { ...DEFAULT_FLOW_STRATEGY_CONFIG };
  try {
    const v = window.localStorage.getItem(FLOW_STRATEGY_STORAGE_PREFIX + scope);
    return v
      ? sanitizeFlowStrategyConfig(JSON.parse(v))
      : { ...DEFAULT_FLOW_STRATEGY_CONFIG };
  } catch {
    return { ...DEFAULT_FLOW_STRATEGY_CONFIG };
  }
}
export function saveFlowStrategyConfig(
  scope: string,
  c: FlowStrategyConfig,
): FlowStrategyConfig {
  const clean = sanitizeFlowStrategyConfig(c);
  if (typeof window !== "undefined")
    try {
      window.localStorage.setItem(
        FLOW_STRATEGY_STORAGE_PREFIX + scope,
        JSON.stringify(clean),
      );
      window.dispatchEvent(
        new CustomEvent(FLOW_STRATEGY_EVENT, { detail: { scopeKey: scope } }),
      );
    } catch {
      return clean;
    }
  return clean;
}
