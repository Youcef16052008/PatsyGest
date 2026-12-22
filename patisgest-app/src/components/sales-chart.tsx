"use client";
import { useId, useState } from "react";
import { dateLisible, dinars, type VentesJour } from "@/lib/workspace-data";
import { Badge } from "./ui";
import { Notice } from "./workspace-ui";

export default function SalesChart({ series }: { series: VentesJour[] | null }) {
  const id = useId();
  const periods = (series?.length ?? 0) >= 30 ? [7, 14, 30] : [7, 14];
  const [period, setPeriod] = useState(7);
  const [chartType, setChartType] = useState<"bars" | "line">("bars");
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const jours = series?.slice(-period) ?? [];
  const prevJours =
    series && series.length >= period * 2
      ? series.slice(-period * 2, -period)
      : [];

  const somme = jours.reduce((s, d) => s + Math.round(d.ttc * 100), 0) / 100;
  const totalTickets = jours.reduce((s, d) => s + d.tickets, 0);
  const moyenne = jours.length > 0 ? somme / jours.length : 0;
  const prevSomme = prevJours.reduce((s, d) => s + Math.round(d.ttc * 100), 0) / 100;
  const deltaPct =
    prevSomme > 0 ? Math.round(((somme - prevSomme) / prevSomme) * 1000) / 10 : null;

  const maxVal = Math.max(...jours.map((d) => d.ttc), 0);
  const max = Math.max(1, maxVal);
  const peakIdx = maxVal > 0 ? jours.findIndex((d) => d.ttc === maxVal) : -1;
  const step = Math.pow(10, Math.floor(Math.log10(max)));
  const ceiling = Math.ceil(max / step) * step;
  const avgY = 141 - (128 * moyenne) / ceiling;

  const plot = jours.map((d, i) => [
    (i * 548) / Math.max(1, jours.length - 1),
    141 - (128 * d.ttc) / ceiling,
  ]);
  const points = plot.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(" ");
  const labels = jours.filter((_, i) => [0, Math.floor((jours.length - 1) / 2), jours.length - 1].includes(i));
  const barWidth = Math.max(8, Math.min(34, Math.floor(460 / Math.max(1, jours.length))));

  const activeDay = hoveredIdx != null ? jours[hoveredIdx] ?? null : null;

  return (
    <section
      className="pg-card pg-card-pad pg-chart-card rounded-xl border border-[var(--pg-border)] bg-[var(--pg-surface)] p-5"
      aria-labelledby={`${id}-title`}
    >
      <div className="pg-card-head">
        <div>
          <h2 id={`${id}-title`} className="text-base font-semibold text-[var(--pg-ink)]">
            Évolution du chiffre d’affaires
          </h2>
          <p className="text-xs text-[var(--pg-muted)]">
            Ventes encaissées sur les {period} derniers jours · Moy. {dinars(Math.round(moyenne), false)}/j
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <div className="pg-segment" role="group" aria-label="Style de graphique">
            <button type="button" aria-pressed={chartType === "bars"} onClick={() => setChartType("bars")}>
              Barres
            </button>
            <button type="button" aria-pressed={chartType === "line"} onClick={() => setChartType("line")}>
              Courbe
            </button>
          </div>
          <div className="pg-segment" role="group" aria-label="Période des ventes">
            {periods.map((p) => (
              <button
                key={p}
                type="button"
                aria-pressed={p === period}
                onClick={() => {
                  setPeriod(p);
                  setHoveredIdx(null);
                }}
              >
                {p} j
              </button>
            ))}
          </div>
        </div>
      </div>

      {!series ? (
        <Notice kind="warning">Les ventes de la période sont indisponibles.</Notice>
      ) : (
        <>
          <div className="mt-2 mb-3 flex flex-wrap items-baseline justify-between gap-3">
            <div className="flex flex-wrap items-baseline gap-2.5">
              <strong className="text-2xl font-extrabold tabular-nums text-[var(--pg-ink)]">
                {activeDay ? dinars(activeDay.ttc, false) : dinars(somme, false)}
              </strong>
              {activeDay ? (
                <span className="text-xs font-medium text-[var(--pg-muted)]">
                  {dateLisible(activeDay.day, "medium")} · {activeDay.tickets} ticket
                  {activeDay.tickets > 1 ? "s" : ""}
                  {activeDay.tickets > 0
                    ? ` · Moy. ${dinars(Math.round(activeDay.ttc / activeDay.tickets), false)}`
                    : ""}
                </span>
              ) : (
                <span className="text-xs text-[var(--pg-muted)]">
                  Total {period}j · {totalTickets} ticket{totalTickets > 1 ? "s" : ""}
                </span>
              )}
            </div>

            {!activeDay && deltaPct !== null && (
              <Badge tone={deltaPct >= 0 ? "success" : "danger"}>
                {deltaPct >= 0 ? "▲ +" : "▼ "}
                {deltaPct.toFixed(1)} % vs {period}j préc.
              </Badge>
            )}
          </div>

          <figure
            className="pg-chart"
            aria-label={`Évolution des ventes sur ${period} jours : ${dinars(somme)} au total`}
          >
            <div className="pg-chart-axis" aria-hidden="true">
              {[1, 0.75, 0.5, 0.25, 0].map((x) => (
                <span key={x}>
                  {new Intl.NumberFormat("fr-FR", { notation: "compact", maximumFractionDigits: 1 }).format(
                    ceiling * x,
                  )}
                </span>
              ))}
            </div>
            <svg viewBox="-12 0 572 145" preserveAspectRatio="none" aria-hidden="true">
              <defs>
                <linearGradient id={`${id}-fill`} x2="0" y2="1">
                  <stop stopColor="var(--ds-chart-primary)" stopOpacity=".24" />
                  <stop offset="1" stopColor="var(--ds-chart-primary)" stopOpacity=".02" />
                </linearGradient>
              </defs>
              {[13, 45, 77, 109, 141].map((y) => (
                <path
                  className="pg-chart-gridline"
                  key={y}
                  d={`M0 ${y}H548`}
                  vectorEffect="non-scaling-stroke"
                />
              ))}
              {/* Ligne de moyenne quotidienne en pointillés */}
              {moyenne > 0 && (
                <line
                  x1="0"
                  y1={avgY}
                  x2="548"
                  y2={avgY}
                  stroke="var(--ds-chart-accent)"
                  strokeWidth="1.4"
                  strokeDasharray="5 4"
                  vectorEffect="non-scaling-stroke"
                  opacity={0.85}
                />
              )}

              {chartType === "bars" ? (
                jours.map((d, i) => {
                  const xCenter = ((i + 0.5) * 548) / Math.max(1, jours.length);
                  const h = Math.max(d.ttc > 0 ? 4 : 0, (128 * d.ttc) / ceiling);
                  const y = 141 - h;
                  const isToday = i === jours.length - 1;
                  const isPeak = i === peakIdx && d.ttc > 0;
                  const isHovered = hoveredIdx === i;
                  const fill = isPeak
                    ? "var(--ds-chart-primary)"
                    : isToday
                      ? "var(--ds-chart-secondary)"
                      : "var(--ds-chart-muted)";
                  return (
                    <rect
                      key={d.day}
                      x={xCenter - barWidth / 2}
                      y={y}
                      width={barWidth}
                      height={h}
                      rx={4}
                      fill={fill}
                      opacity={hoveredIdx !== null ? (isHovered ? 1 : 0.38) : isToday || isPeak ? 0.95 : 0.55}
                      className="cursor-pointer transition-opacity duration-150"
                      onMouseEnter={() => setHoveredIdx(i)}
                      onMouseLeave={() => setHoveredIdx(null)}
                    >
                      <title>{`${dateLisible(d.day, "short")} : ${dinars(d.ttc)} (${d.tickets} tickets)`}</title>
                    </rect>
                  );
                })
              ) : (
                <>
                  <polygon fill={`url(#${id}-fill)`} points={`0,141 ${points} 548,141`} />
                  <polyline
                    points={points}
                    fill="none"
                    stroke="var(--ds-chart-primary)"
                    strokeWidth="2.4"
                    strokeLinejoin="round"
                    vectorEffect="non-scaling-stroke"
                  />
                  {plot.map(([x, y], i) => (
                    <circle
                      key={jours[i]?.day ?? x}
                      cx={x}
                      cy={y}
                      r={hoveredIdx === i ? "5.2" : "3.6"}
                      fill={i === peakIdx ? "var(--ds-chart-accent)" : "var(--ds-chart-primary)"}
                      className="cursor-pointer"
                      onMouseEnter={() => setHoveredIdx(i)}
                      onMouseLeave={() => setHoveredIdx(null)}
                    >
                      <title>{`${dateLisible(jours[i]?.day, "short")} : ${dinars(jours[i]?.ttc ?? 0)}`}</title>
                    </circle>
                  ))}
                </>
              )}
            </svg>
            <figcaption>
              {labels.map((d) => (
                <span key={d.day}>{dateLisible(d.day, "short")}</span>
              ))}
            </figcaption>
          </figure>

          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--pg-muted)]">
            <div className="flex flex-wrap items-center gap-3">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2.5 rounded-sm" style={{ backgroundColor: "var(--ds-chart-primary)" }} /> Pic ({peakIdx >= 0 ? dinars(jours[peakIdx].ttc, false) : "—"})
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2.5 rounded-sm" style={{ backgroundColor: "var(--ds-chart-secondary)" }} /> Aujourd’hui
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-0.5 w-3 border-t-2 border-dashed" style={{ borderColor: "var(--ds-chart-accent)" }} /> Moyenne/j
              </span>
            </div>
          </div>

          <details className="pg-chart-data mt-2">
            <summary>Détail par jour</summary>
            <div className="pg-table-wrap">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Date</th>
                    <th scope="col">Tickets</th>
                    <th scope="col">Ventes</th>
                  </tr>
                </thead>
                <tbody>
                  {jours.map((j) => (
                    <tr key={j.day}>
                      <td>{dateLisible(j.day)}</td>
                      <td className="tabular-nums">{j.tickets}</td>
                      <td className="tabular-nums">{dinars(j.ttc)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </>
      )}
    </section>
  );
}
