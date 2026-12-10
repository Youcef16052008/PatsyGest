import type { FlowProductCandidate, FlowProductPlanRow } from "./types";
export type OvenTempBand = "haute" | "moyenne" | "basse";
export interface WaveScheduledBatch {
  productId: string;
  code: string;
  name: string;
  unit: string;
  batches: number;
  units: number;
  isFirmOrder: boolean;
  pickupDeadlineHour: number | null;
  tempBand: OvenTempBand;
  tempCelsius: number;
  labMinutes: number;
  deadlineRisk: boolean;
}
export interface BakingWaveSlot {
  id: "vague-1" | "vague-2" | "vague-3" | "vague-4";
  label: string;
  startHour: number;
  endHour: number;
  timeWindow: string;
  primaryTempBand: OvenTempBand;
  targetTempCelsius: number;
  trayCapacity: number;
  traysUsed: number;
  labMinutesUsed: number;
  changeoverMinutes: number;
  batches: WaveScheduledBatch[];
}
export interface OvernightPrepTask {
  productId: string;
  productName: string;
  totalUnits: number;
  unit: string;
  stepLabel: string;
  restingHours: number;
  recommendedStartJMinus1: string;
}
export interface WaveScheduleReport {
  targetDate: string;
  waves: BakingWaveSlot[];
  overnightPrep: OvernightPrepTask[];
  totalTraysScheduled: number;
  unscheduledTrays: number;
  deadlineRisksCount: number;
  changeoverMinutesOptimized: number;
  changeoverMinutesNaive: number;
  changeoverMinutesSaved: number;
}
const infer = (name: string, temp?: number, overnight?: boolean) => {
  const n = name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  let t = /croissant|feuillet|brioche|pain/.test(n)
    ? 200
    : /macaron|meringue|sable|baklawa|makrout/.test(n)
      ? 150
      : /eclair|choux|tartelette|flan/.test(n)
        ? 180
        : 175;
  let prep =
    /croissant|feuillet|brioche|pain|macaron|baklawa|entremet|mousse|fraisier|gateau/.test(
      n,
    );
  if (temp && temp >= 110 && temp <= 260) t = Math.round(temp);
  if (overnight !== undefined) prep = overnight;
  return {
    temp: t,
    band: (t >= 190 ? "haute" : t <= 160 ? "basse" : "moyenne") as OvenTempBand,
    prep,
  };
};
export function buildWaveSchedule(p: {
  targetDate: string;
  rows: readonly FlowProductPlanRow[];
  candidates: readonly FlowProductCandidate[];
  ovenTrayCapacity: number;
  pickupDeadlinesByProductId?: Readonly<Record<string, number>>;
}): WaveScheduleReport {
  const caps = [0.35, 0.3, 0.2, 0.15].map((x) =>
    Math.max(1, Math.round(Math.max(4, p.ovenTrayCapacity || 16) * x)),
  );
  caps[3] = Math.max(
    1,
    Math.max(4, p.ovenTrayCapacity || 16) - caps[0] - caps[1] - caps[2],
  );
  const config: [
    BakingWaveSlot["id"],
    string,
    number,
    number,
    string,
    OvenTempBand,
    number,
  ][] = [
    [
      "vague-1",
      "Vague 1 · Ouverture & Vif",
      5,
      7.5,
      "05:00 – 07:30",
      "haute",
      200,
    ],
    [
      "vague-2",
      "Vague 2 · Vitrine Matin",
      7.5,
      10.5,
      "07:30 – 10:30",
      "moyenne",
      175,
    ],
    [
      "vague-3",
      "Vague 3 · Commandes & Midi",
      10.5,
      14,
      "10:30 – 14:00",
      "moyenne",
      175,
    ],
    [
      "vague-4",
      "Vague 4 · Four Doux & Relance",
      14,
      16.5,
      "14:00 – 16:30",
      "basse",
      150,
    ],
  ];
  const waves = config.map(
    (c, i) =>
      ({
        id: c[0],
        label: c[1],
        startHour: c[2],
        endHour: c[3],
        timeWindow: c[4],
        primaryTempBand: c[5],
        targetTempCelsius: c[6],
        trayCapacity: caps[i],
        traysUsed: 0,
        labMinutesUsed: 0,
        changeoverMinutes: 0,
        batches: [],
      }) as BakingWaveSlot,
  );
  const cmap = new Map(p.candidates.map((c) => [c.id, c]));
  const jobs: {
    r: FlowProductPlanRow;
    c: FlowProductCandidate;
    t: number;
    band: OvenTempBand;
    qty: number;
    firm: boolean;
    deadline: number | null;
    prep: boolean;
  }[] = [];
  const overnightPrep: OvernightPrepTask[] = [];
  for (const r of p.rows) {
    const c = cmap.get(r.productId);
    if (!c || r.totalBatches <= 0) continue;
    const profile = infer(r.name, c.ovenTempCelsius, c.requiresOvernightPrep);
    if (profile.prep)
      overnightPrep.push({
        productId: r.productId,
        productName: r.name,
        totalUnits: r.totalUnits,
        unit: r.unit,
        stepLabel: "Préparation & repos au froid J-1",
        restingHours: 12,
        recommendedStartJMinus1: "J-1 · 16:00",
      });
    const firm = Math.max(0, r.firmOrderBatches - r.firmOrderUnmetBatches);
    if (firm)
      jobs.push({
        r,
        c,
        t: profile.temp,
        band: profile.band,
        qty: firm,
        firm: true,
        deadline:
          c.firmOrderDeadlineHour ??
          p.pickupDeadlinesByProductId?.[r.productId] ??
          11,
        prep: profile.prep,
      });
    if (r.optimalShowcaseBatches)
      jobs.push({
        r,
        c,
        t: profile.temp,
        band: profile.band,
        qty: r.optimalShowcaseBatches,
        firm: false,
        deadline: null,
        prep: profile.prep,
      });
  }
  jobs.sort(
    (a, b) =>
      Number(b.firm) - Number(a.firm) ||
      (a.deadline ?? 24) - (b.deadline ?? 24) ||
      b.t - a.t,
  );
  let unscheduled = 0;
  for (const j of jobs) {
    let rem = j.qty;
    const order =
      j.band === "haute"
        ? [0, 1, 2, 3]
        : j.band === "basse"
          ? [3, 2, 1, 0]
          : [1, 2, 0, 3];
    for (const i of order) {
      if (rem <= 0) break;
      const w = waves[i],
        per = Math.max(1, Math.round(j.c.ovenTraysPerBatch || 1)),
        n = Math.min(rem, Math.floor((w.trayCapacity - w.traysUsed) / per));
      if (n <= 0) continue;
      w.traysUsed += n * per;
      w.labMinutesUsed += n * j.c.labMinutesPerBatch;
      w.batches.push({
        productId: j.r.productId,
        code: j.r.code,
        name: j.r.name,
        unit: j.r.unit,
        batches: n,
        units: n * j.r.batchYield,
        isFirmOrder: j.firm,
        pickupDeadlineHour: j.deadline,
        tempBand: j.band,
        tempCelsius: j.t,
        labMinutes: n * j.c.labMinutesPerBatch,
        deadlineRisk: j.firm && j.deadline !== null && w.endHour > j.deadline,
      });
      rem -= n;
    }
    unscheduled += rem * Math.max(1, j.c.ovenTraysPerBatch || 1);
  }
  let changes = 0,
    risks = 0,
    total = 0;
  for (const w of waves) {
    w.batches.sort(
      (a, b) =>
        Number(b.isFirmOrder) - Number(a.isFirmOrder) ||
        b.tempCelsius - a.tempCelsius,
    );
    const bands = new Set(w.batches.map((x) => x.tempBand));
    w.changeoverMinutes = Math.max(0, bands.size - 1) * 15;
    changes += w.changeoverMinutes;
    risks += w.batches.filter((x) => x.deadlineRisk).length;
    total += w.traysUsed;
    if (w.batches[0]) {
      w.primaryTempBand = w.batches[0].tempBand;
      w.targetTempCelsius = w.batches[0].tempCelsius;
    }
  }
  const naive = [...jobs]
    .sort((a, b) => a.r.name.localeCompare(b.r.name, "fr"))
    .map((x) => x.band);
  let switches = 0;
  for (let i = 1; i < naive.length; i++)
    if (naive[i] !== naive[i - 1]) switches++;
  const naiveMin = switches * 15;
  return {
    targetDate: p.targetDate,
    waves,
    overnightPrep,
    totalTraysScheduled: total,
    unscheduledTrays: unscheduled,
    deadlineRisksCount: risks,
    changeoverMinutesOptimized: changes,
    changeoverMinutesNaive: naiveMin,
    changeoverMinutesSaved: Math.max(0, naiveMin - changes),
  };
}
