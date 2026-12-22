import type {
  FlowBottleneckDiagnosis,
  FlowInstinctBaseline,
  FlowOptimizationInput,
  FlowOptimizationResult,
  FlowProductCandidate,
  FlowProductPlanRow,
  FlowResourceKind,
  FlowSharedBaseRollup,
} from "./types";
import { buildWaveSchedule } from "./wave-scheduler";
const round = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100,
  EPS = 1e-7;
interface Con {
  id: string;
  name: string;
  unit: string;
  kind: FlowResourceKind;
  cap: number;
  firm: number;
  cost: number;
  packSize?: number;
  packLabel?: string;
}
function solve(
  items: FlowProductCandidate[],
  caps: number[],
  resourceIds: string[],
  oven: number,
  lab: number,
  maxNodes: number,
) {
  let nodes = 0,
    best = 0,
    bx = items.map(() => 0),
    cur = items.map(() => 0),
    rem = caps.slice(),
    capped = false;
  const weights = items.map((p) => [
    ...resourceIds.map((id) =>
      p.consumptions
        .filter((c) => c.resourceId === id)
        .reduce((s, c) => s + Math.max(0, c.qtyPerBatch), 0),
    ),
    Math.max(0, p.ovenTraysPerBatch || 1),
    Math.max(0, p.labMinutesPerBatch || 0),
  ]);
  const dfs = (i: number, val: number) => {
    if (++nodes > maxNodes) {
      capped = true;
      return;
    }
    if (i === items.length) {
      if (val > best + EPS) {
        best = val;
        bx = cur.slice();
      }
      return;
    }
    let max = Math.max(
      0,
      Math.floor(
        items[i].showcaseTargetBatches - items[i].existingShowcaseBatches,
      ),
    );
    for (let c = 0; c < rem.length; c++)
      if (weights[i][c] > EPS)
        max = Math.min(max, Math.floor((rem[c] + EPS) / weights[i][c]));
    for (let q = max; q >= 0; q--) {
      cur[i] = q;
      for (let c = 0; c < rem.length; c++) rem[c] -= weights[i][c] * q;
      dfs(i + 1, val + q * Math.max(0, items[i].marginPerBatchDa));
      for (let c = 0; c < rem.length; c++) rem[c] += weights[i][c] * q;
      if (capped) return;
    }
    cur[i] = 0;
  };
  dfs(0, 0);
  return { alloc: bx, value: round(best), nodes, exact: !capped, weights };
}
export function optimizeProductionMix(
  input: FlowOptimizationInput,
): FlowOptimizationResult {
  const t0 =
      typeof performance !== "undefined" ? performance.now() : Date.now(),
    preset = input.strategyPreset ?? "max_profit",
    ids = input.resources.map((r) => r.id),
    resources: Con[] = input.resources.map((r) => ({
      id: r.id,
      name: r.name,
      unit: r.unit,
      kind: r.kind,
      cap: Math.max(0, r.available),
      firm: 0,
      cost: r.unitCostDa ?? 0,
      packSize: r.packSize,
      packLabel: r.packLabel,
    }));
  resources.push(
    {
      id: "__oven_trays__",
      name: "Capacité four (plaques)",
      unit: "plaques",
      kind: "oven_tray",
      cap: Math.max(0, input.ovenTrayCapacity),
      firm: 0,
      cost: 0,
    },
    {
      id: "__lab_minutes__",
      name: "Temps laboratoire",
      unit: "min",
      kind: "lab_minute",
      cap: Math.max(0, input.labMinuteCapacity),
      firm: 0,
      cost: 0,
    },
  );
  const wts = input.products.map((p) => [
    ...ids.map((id) =>
      p.consumptions
        .filter((c) => c.resourceId === id)
        .reduce((s, c) => s + Math.max(0, c.qtyPerBatch), 0),
    ),
    Math.max(0, p.ovenTraysPerBatch || 1),
    Math.max(0, p.labMinutesPerBatch || 0),
  ]);
  const firm = input.products.map((p) =>
    Math.max(0, Math.ceil(p.firmOrderBatches || 0)),
  );
  firm.forEach((q, i) =>
    wts[i].forEach((w, c) => (resources[c].firm += q * w)),
  );
  let feasible = true;
  for (const c of resources) if (c.firm > c.cap + EPS) feasible = false;
  const unmet = firm.map(() => 0);
  if (!feasible) {
    const rem = resources.map((c) => c.cap);
    input.products.forEach((_, i) => {
      let can = firm[i];
      for (let c = 0; c < rem.length; c++)
        if (wts[i][c] > EPS)
          can = Math.min(can, Math.floor((rem[c] + EPS) / wts[i][c]));
      can = Math.max(0, can);
      unmet[i] = firm[i] - can;
      for (let c = 0; c < rem.length; c++)
        rem[c] = Math.max(0, rem[c] - can * wts[i][c]);
    });
  }
  const caps = resources.map((c) => Math.max(0, c.cap - c.firm)),
    maxCap = input.maxBatchesPerProduct ?? 100,
    raw = input.products.map((p) =>
      Math.min(
        maxCap,
        Math.max(
          0,
          Math.floor(p.showcaseTargetBatches - p.existingShowcaseBatches),
        ),
      ),
    );
  const variety = raw.map(() => 0),
    rem = caps.slice();
  if (feasible) {
    for (
      let r = 0;
      r < Math.max(0, Math.min(2, input.minVarietyFloor ?? 0));
      r++
    ) {
      const priority = input.products
        .map((p, i) => i)
        .sort(
          (a, b) =>
            input.products[b].marginPerBatchDa -
            input.products[a].marginPerBatchDa,
        );
      for (const i of priority) {
        if (variety[i] >= raw[i]) continue;
        const fits = wts[i].every((w, c) => w <= rem[c] + EPS);
        if (fits) {
          variety[i]++;
          wts[i].forEach((w, c) => (rem[c] -= w));
        }
      }
    }
  }
  const residualProducts = input.products.map((p, i) => ({
    ...p,
    showcaseTargetBatches: Math.max(0, raw[i] - variety[i]),
    existingShowcaseBatches: 0,
  }));
  const solveBudget = Math.max(2000, input.maxNodes ?? 40000);
  const solved = solve(
    residualProducts,
    rem,
    ids,
    resources.at(-2)!.cap,
    resources.at(-1)!.cap,
    solveBudget,
  );
  const alloc = solved.alloc.map((x, i) => x + variety[i]);
  const equalAlloc = input.products.map(() => 0),
    equalRem = caps.slice();
  let progress = true;
  while (progress) {
    progress = false;
    for (let i = 0; i < input.products.length; i++) {
      if (
        equalAlloc[i] >= raw[i] ||
        !wts[i].every((w, c) => w <= equalRem[c] + EPS)
      )
        continue;
      equalAlloc[i]++;
      wts[i].forEach((w, c) => (equalRem[c] -= w));
      progress = true;
    }
  }
  const priceOrder = input.products
      .map((_, i) => i)
      .sort(
        (a, b) =>
          input.products[b].sellingPriceDa - input.products[a].sellingPriceDa,
      ),
    priceAlloc = input.products.map(() => 0),
    priceRem = caps.slice();
  for (const i of priceOrder) {
    let n = raw[i];
    for (let c = 0; c < priceRem.length; c++)
      if (wts[i][c] > EPS)
        n = Math.min(n, Math.floor((priceRem[c] + EPS) / wts[i][c]));
    n = Math.max(0, n);
    priceAlloc[i] = n;
    wts[i].forEach((w, c) => (priceRem[c] -= w * n));
  }
  const equal: FlowInstinctBaseline = {
      label: "Instinct équilibré (un peu de tout)",
      showcaseMarginDa: round(
        equalAlloc.reduce(
          (s, n, i) => s + n * input.products[i].marginPerBatchDa,
          0,
        ),
      ),
      totalBatches: equalAlloc.reduce((s, n) => s + n, 0),
    },
    price: FlowInstinctBaseline = {
      label: "Instinct prix fort",
      showcaseMarginDa: round(
        priceAlloc.reduce(
          (s, n, i) => s + n * input.products[i].marginPerBatchDa,
          0,
        ),
      ),
      totalBatches: priceAlloc.reduce((s, n) => s + n, 0),
    };
  const used = resources.map((c) => c.firm);
  const baseMap = new Map<string, FlowSharedBaseRollup>();
  let totalMargin = 0;
  const rows: FlowProductPlanRow[] = input.products.map((p, i) => {
    wts[i].forEach((w, c) => (used[c] += w * alloc[i]));
    const total = firm[i] - unmet[i] + alloc[i];
    totalMargin += total * p.marginPerBatchDa;
    for (const b of p.sharedBases ?? []) {
      const prev = baseMap.get(b.baseId);
      if (prev) {
        prev.totalQty = round(prev.totalQty + b.qtyPerBatch * total);
        if (!prev.products.includes(p.name)) prev.products.push(p.name);
      } else
        baseMap.set(b.baseId, {
          baseId: b.baseId,
          baseName: b.baseName,
          unit: b.unit,
          totalQty: round(b.qtyPerBatch * total),
          products: [p.name],
        });
    }
    return {
      productId: p.id,
      code: p.code,
      name: p.name,
      unit: p.unit,
      recipeId: p.recipeId ?? null,
      batchYield: p.batchYield,
      firmOrderBatches: firm[i],
      firmOrderUnmetBatches: unmet[i],
      showcaseCapBatches: raw[i],
      optimalShowcaseBatches: alloc[i],
      totalBatches: total,
      totalUnits: round(total * p.batchYield),
      showcaseMarginDa: round(alloc[i] * p.marginPerBatchDa),
      totalMarginDa: round(total * p.marginPerBatchDa),
      instinctShowcaseBatches: equalAlloc[i],
      deltaBatchesVsInstinct: alloc[i] - equalAlloc[i],
      varietyFloorBatches: variety[i],
      autoTrimPct: p.autoTrimPct ?? 0,
      demandExplanation: p.demandExplanation,
    };
  });
  const bottlenecks: FlowBottleneckDiagnosis[] = [];
  resources.forEach((c, i) => {
    const remaining = Math.max(0, c.cap - used[i]),
      blocked = input.products.some(
        (p, j) =>
          alloc[j] < raw[j] && p.marginPerBatchDa > 0 && wts[j][i] > EPS,
      ),
      isBinding =
        c.firm > c.cap ||
        (blocked &&
          remaining <
            Math.min(
              ...input.products.map((_, j) =>
                alloc[j] < raw[j] && wts[j][i] > EPS ? wts[j][i] : Infinity,
              ),
            ));
    const utilization = c.cap
      ? Math.round((used[i] / c.cap) * 100)
      : used[i] > 0
        ? 999
        : 0;
    if (!isBinding && utilization < 80) return;
    const step =
      c.kind === "oven_tray"
        ? 1
        : c.kind === "lab_minute"
          ? 60
          : c.packSize || 1;
    let gain = 0;
    if (isBinding && feasible) {
      const pert = caps.slice();
      pert[i] += step;
      const alt = solve(
        residualProducts,
        pert,
        ids,
        resources.at(-2)!.cap + (i === resources.length - 2 ? step : 0),
        resources.at(-1)!.cap + (i === resources.length - 1 ? step : 0),
        solveBudget,
      );
      gain = Math.max(0, round(alt.value - solved.value));
    }
    const deficit = Math.max(0, c.firm - c.cap),
      hint = deficit
        ? `Commandes fermes bloquées : il manque ${round(deficit)} ${c.unit} de ${c.name}.`
        : `Goulot actif (${utilization} % utilisé) : ajouter ${step} ${c.unit} peut débloquer des fournées.`;
    bottlenecks.push({
      resourceId: c.id,
      resourceName: c.name,
      kind: c.kind,
      unit: c.unit,
      available: round(c.cap),
      usedByFirmOrders: round(c.firm),
      usedTotal: round(used[i]),
      firmOrderDeficit: round(deficit),
      utilizationPct: utilization,
      isBinding,
      marginalUnlockStep: step,
      marginalUnlockGainDa: gain,
      compromiseHint: hint,
      ownerUnlockHint: gain
        ? `${hint} +${gain} DA de marge potentielle.`
        : hint,
    });
  });
  bottlenecks.sort(
    (a, b) =>
      b.firmOrderDeficit - a.firmOrderDeficit ||
      Number(b.isBinding) - Number(a.isBinding) ||
      b.marginalUnlockGainDa - a.marginalUnlockGainDa,
  );
  const waveSchedule = buildWaveSchedule({
    targetDate: input.targetDate,
    rows,
    candidates: input.products,
    ovenTrayCapacity: input.ovenTrayCapacity,
  });
  const t1 =
    typeof performance !== "undefined" ? performance.now() : Date.now();
  return {
    targetDate: input.targetDate,
    feasibleForFirmOrders: feasible,
    algorithm: solved.exact
      ? "exact-branch-and-bound"
      : "budget-capped-branch-and-bound",
    nodesExplored: solved.nodes,
    solveTimeMs: Math.max(0.1, round(t1 - t0)),
    optimalShowcaseMarginDa: round(
      alloc.reduce((s, n, i) => s + n * input.products[i].marginPerBatchDa, 0),
    ),
    optimalTotalMarginDa: round(totalMargin),
    instinctEqualShare: equal,
    instinctPriceGreedy: price,
    gainVsEqualInstinctDa: round(
      alloc.reduce((s, n, i) => s + n * input.products[i].marginPerBatchDa, 0) -
        equal.showcaseMarginDa,
    ),
    gainVsPriceInstinctDa: round(
      alloc.reduce((s, n, i) => s + n * input.products[i].marginPerBatchDa, 0) -
        price.showcaseMarginDa,
    ),
    ovenTraysUsed: round(used.at(-2) ?? 0),
    ovenTrayCapacity: input.ovenTrayCapacity,
    labMinutesUsed: round(used.at(-1) ?? 0),
    labMinuteCapacity: input.labMinuteCapacity,
    rows,
    bottlenecks,
    primaryBottleneck: bottlenecks[0] ?? null,
    sharedBases: [...baseMap.values()],
    strategyPreset: preset,
    waveSchedule,
  };
}
