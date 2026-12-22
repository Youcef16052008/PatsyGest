"use client";

import { SERIES_COLORS, shortDayLabel } from "./multi-boutique-helpers";

export type MultiSeriesPoint = {
  date: string;
  values: Record<string, number>;
};

export function MultiSeriesChart({
  series,
  legend,
  height = 180,
  stacked = false,
}: {
  series: MultiSeriesPoint[];
  legend: { id: string; label: string; color?: string }[];
  height?: number;
  stacked?: boolean;
}) {
  if (series.length === 0) {
    return (
      <div className="text-xs text-slate-500 italic p-4 text-center">
        Aucune donnée sur la période sélectionnée.
      </div>
    );
  }

  const keys = legend.map((l) => l.id);
  const colorMap = new Map<string, string>();
  legend.forEach((l, idx) => {
    colorMap.set(l.id, l.color || SERIES_COLORS[idx % SERIES_COLORS.length]);
  });

  const width = 640;
  const paddingX = 40;
  const paddingY = 24;
  const chartW = width - paddingX * 2;
  const chartH = height - paddingY * 2;

  let maxVal = 1;
  if (stacked) {
    for (const p of series) {
      const sum = keys.reduce((acc, k) => acc + (p.values[k] || 0), 0);
      if (sum > maxVal) maxVal = sum;
    }
  } else {
    for (const p of series) {
      for (const k of keys) {
        const v = p.values[k] || 0;
        if (v > maxVal) maxVal = v;
      }
    }
  }

  const stepX = chartW / Math.max(1, series.length - 1);

  return (
    <div className="w-full overflow-x-auto">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full text-xs text-slate-500 overflow-visible"
        style={{ minWidth: 420 }}
      >
        <line
          x1={paddingX}
          y1={paddingY + chartH}
          x2={paddingX + chartW}
          y2={paddingY + chartH}
          stroke="currentColor"
          strokeOpacity="0.2"
        />
        <line
          x1={paddingX}
          y1={paddingY}
          x2={paddingX + chartW}
          y2={paddingY}
          stroke="currentColor"
          strokeOpacity="0.1"
          strokeDasharray="4 4"
        />

        {keys.map((k) => {
          const color = colorMap.get(k) || "#2563eb";
          const points = series.map((p, idx) => {
            const x = paddingX + idx * stepX;
            const y = paddingY + chartH - ((p.values[k] || 0) / maxVal) * chartH;
            return `${x},${y}`;
          });
          return (
            <polyline
              key={k}
              fill="none"
              stroke={color}
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              points={points.join(" ")}
            />
          );
        })}

        {series.map((p, idx) => {
          if (idx % Math.ceil(series.length / 6) !== 0 && idx !== series.length - 1) return null;
          const x = paddingX + idx * stepX;
          return (
            <text
              key={p.date}
              x={x}
              y={height - 4}
              textAnchor="middle"
              className="fill-slate-400 text-[10px]"
            >
              {shortDayLabel(p.date)}
            </text>
          );
        })}
      </svg>
    </div>
  );
}
