"use client";

import { useState } from "react";
import Link from "next/link";
import { Icon } from "./workspace-icons";
import type {
  PaymentMixBreakdown,
  ProductCostItem,
  RevenueSlice,
} from "@/lib/dashboard-analytics";
import type { DailyProductionSummary } from "@/lib/daily-production";
import { dinars, quantite } from "@/lib/workspace-data";

const da = (n: number) => dinars(Math.round(n), false);

/* ── 1. Camembert / Donut des ventes par produit (avec % interactifs) ── */
export function RevenueDonutChart({
  slices,
  total7dDa,
}: {
  slices: RevenueSlice[];
  total7dDa: number;
}) {
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  if (slices.length === 0) {
    return (
      <section className="rounded-2xl border border-[var(--pg-border)] bg-[var(--pg-surface)] p-5">
        <div className="mb-3 flex items-baseline justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-[var(--pg-ink)]">
              Répartition du chiffre d’affaires
            </h2>
            <p className="text-xs text-[var(--pg-muted)]">Part en % par produit sur 7 jours</p>
          </div>
          <Link href="/caisse" className="text-xs font-medium text-[var(--pg-accent)] hover:underline">
            Ouvrir la caisse →
          </Link>
        </div>
        <p className="py-8 text-center text-sm text-[var(--pg-muted)]">
          Enregistrez vos premières ventes en caisse pour visualiser la répartition en pourcentage par produit.
        </p>
      </section>
    );
  }

  const radius = 58;
  const strokeWidth = 22;
  const circumference = 2 * Math.PI * radius;
  const activeSlice = slices.find((s) => s.id === hoveredId) ?? null;

  const segments = slices.reduce<
    { slice: RevenueSlice; dash: number; gap: number; offset: number; nextPct: number }[]
  >((acc, slice) => {
    const startPct = acc.length > 0 ? acc[acc.length - 1].nextPct : 0;
    const length = (Math.max(0.5, slice.pct) / 100) * circumference;
    const dash = Math.max(2, length - (slices.length > 1 ? 2 : 0));
    const gap = Math.max(0, circumference - dash);
    const offset = -(startPct / 100) * circumference;
    acc.push({ slice, dash, gap, offset, nextPct: startPct + slice.pct });
    return acc;
  }, []);

  return (
    <section className="rounded-2xl border border-[var(--pg-border)] bg-[var(--pg-surface)] p-5">
      <div className="mb-4 flex items-baseline justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold text-[var(--pg-ink)]">
            Répartition du CA par produit
          </h2>
          <p className="text-xs text-[var(--pg-muted)]">
            7 derniers jours · Survolez une part pour le détail
          </p>
        </div>
        <span className="text-xs font-semibold tabular-nums text-[var(--pg-ink)]">
          {da(total7dDa)}
        </span>
      </div>

      <div className="grid items-center gap-5 sm:grid-cols-[176px_minmax(0,1fr)]">
        <div className="relative mx-auto flex h-[176px] w-[176px] items-center justify-center">
          <svg
            viewBox="0 0 160 160"
            className="h-full w-full -rotate-90"
            role="img"
            aria-label="Diagramme circulaire de répartition du chiffre d'affaires sur 7 jours"
          >
            <circle
              cx="80"
              cy="80"
              r={radius}
              fill="none"
              stroke="var(--pg-border)"
              strokeWidth={strokeWidth}
              opacity={0.35}
            />
            {segments.map(({ slice, dash, gap, offset }) => {
              const isDimmed = hoveredId !== null && hoveredId !== slice.id;
              const isActive = hoveredId === slice.id;
              return (
                <circle
                  key={slice.id}
                  cx="80"
                  cy="80"
                  r={radius}
                  fill="none"
                  stroke={slice.color}
                  strokeWidth={isActive ? strokeWidth + 4 : strokeWidth}
                  strokeDasharray={`${dash} ${gap}`}
                  strokeDashoffset={offset}
                  strokeLinecap="butt"
                  opacity={isDimmed ? 0.35 : 1}
                  className="cursor-pointer transition-all duration-200"
                  onMouseEnter={() => setHoveredId(slice.id)}
                  onMouseLeave={() => setHoveredId(null)}
                />
              );
            })}
          </svg>
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-3 text-center">
            {activeSlice ? (
              <>
                <span
                  className="text-xl font-bold tabular-nums leading-none"
                  style={{ color: activeSlice.color }}
                >
                  {activeSlice.pct.toFixed(1)} %
                </span>
                <span className="mt-1 line-clamp-1 max-w-[100px] text-[11px] font-medium text-[var(--pg-ink)]">
                  {activeSlice.nom}
                </span>
                <span className="text-[11px] tabular-nums text-[var(--pg-muted)]">
                  {da(activeSlice.revenueDa)}
                </span>
              </>
            ) : (
              <>
                <span className="text-[11px] font-medium uppercase tracking-wider text-[var(--pg-muted)]">
                  Total 7j
                </span>
                <span className="mt-0.5 text-base font-bold tabular-nums text-[var(--pg-ink)]">
                  {da(total7dDa)}
                </span>
                <span className="text-[11px] text-[var(--pg-muted)]">
                  {slices.length} réf.
                </span>
              </>
            )}
          </div>
        </div>

        <ul className="space-y-2.5">
          {slices.map((slice) => {
            const isActive = hoveredId === slice.id;
            return (
              <li
                key={slice.id}
                role="button"
                tabIndex={0}
                aria-pressed={isActive}
                onFocus={() => setHoveredId(slice.id)}
                onBlur={() => setHoveredId(null)}
                onClick={() => setHoveredId(slice.id)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") { event.preventDefault(); setHoveredId(slice.id); }
                }}
                onMouseEnter={() => setHoveredId(slice.id)}
                onMouseLeave={() => setHoveredId(null)}
                className={`cursor-pointer rounded-xl px-2.5 py-2 transition-colors ${
                  isActive ? "bg-[var(--pg-bg)]" : "hover:bg-[var(--pg-bg)]/60"
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-sm">
                  <span className="flex min-w-0 items-center gap-2 font-medium text-[var(--pg-ink)]">
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: slice.color }}
                    />
                    <span className="truncate">{slice.nom}</span>
                  </span>
                  <span className="shrink-0 font-semibold tabular-nums text-[var(--pg-ink)]">
                    {slice.pct.toFixed(1)} %
                  </span>
                </div>
                <div className="mt-1 flex items-center justify-between gap-2 ps-4 text-xs tabular-nums text-[var(--pg-muted)]">
                  <span>{slice.qty > 0 ? `${quantite(slice.qty, slice.unite)} vendues` : "Autres"}</span>
                  <span className="font-medium text-[var(--pg-ink)]">{da(slice.revenueDa)}</span>
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}

/* ── 2. Diagramme Rentabilité & Marges par produit (Coût vs Prix + %) ── */
export function ProfitabilityChart({
  items,
  weightedMarginPct,
}: {
  items: ProductCostItem[];
  weightedMarginPct: number | null;
}) {
  const withData = items.filter((i) => i.prixVenteTtcDa > 0).slice(0, 7);

  return (
    <section className="rounded-2xl border border-[var(--pg-border)] bg-[var(--pg-surface)] p-5">
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold text-[var(--pg-ink)]">
            Rentabilité & marges par produit
          </h2>
          <p className="text-xs text-[var(--pg-muted)]">
            Comparaison coût de revient vs prix de vente (cible pâtisserie ≥ 55 %)
          </p>
        </div>
        <div className="flex items-center gap-3">
          {weightedMarginPct !== null && (
            <span
              className="text-xs font-semibold tabular-nums"
              style={{
                color:
                  weightedMarginPct >= 55
                    ? "var(--pg-ok-ink)"
                    : weightedMarginPct >= 40
                      ? "var(--pg-warn-ink)"
                      : "var(--pg-bad-ink)",
              }}
            >
              Marge moy. {weightedMarginPct.toFixed(1)} %
            </span>
          )}
          <Link href="/recettes" className="text-xs font-medium text-[var(--pg-accent)] hover:underline">
            Mes recettes & prix →
          </Link>
        </div>
      </div>

      {withData.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[var(--pg-border)] p-6 text-center">
          <p className="text-sm text-[var(--pg-muted)]">
            Ajoutez vos recettes et prix de vente pour analyser instantanément vos marges produit par produit.
          </p>
          <Link
            href="/recettes"
            className="mt-3 inline-flex items-center rounded-lg bg-[var(--pg-accent)] px-3.5 py-2 text-xs font-semibold text-white"
          >
            Créer mes recettes
          </Link>
        </div>
      ) : (
        <div className="space-y-3.5">
          {withData.map((item) => {
            const pct = item.margePct ?? 0;
            const costPct =
              item.foodCostPct != null ? Math.min(100, Math.max(0, item.foodCostPct)) : 0;
            const marginFillPct =
              item.margePct != null ? Math.min(100, Math.max(0, item.margePct)) : 0;
            const toneColor =
              item.status === "sain"
                ? "var(--pg-ok-ink)"
                : item.status === "vigilance"
                  ? "var(--pg-warn-ink)"
                  : item.status === "critique"
                    ? "var(--pg-bad-ink)"
                    : "var(--pg-muted)";

            return (
              <div key={item.articleId} className="space-y-1.5">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-sm">
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: toneColor }}
                    />
                    <span className="truncate font-medium text-[var(--pg-ink)]">{item.nom}</span>
                    <span className="text-[11px] text-[var(--pg-muted)]">
                      {item.origine === "revente" ? "Achat-revente" : "Fait maison"}
                    </span>
                  </div>
                  <div className="flex items-baseline gap-2.5 text-xs tabular-nums">
                    {item.coutUnitaireDa !== null ? (
                      <span className="text-[var(--pg-muted)]">
                        Coût {da(item.coutUnitaireDa)} · Prix{" "}
                        <strong className="text-[var(--pg-ink)]">{da(item.prixVenteTtcDa)}</strong>
                      </span>
                    ) : (
                      <span className="text-[var(--pg-muted)]">
                        Prix {da(item.prixVenteTtcDa)} · Coût non saisi
                      </span>
                    )}
                    <span className="min-w-[54px] text-end font-bold" style={{ color: toneColor }}>
                      {item.margePct !== null ? `${pct.toFixed(1)} %` : "—"}
                    </span>
                  </div>
                </div>

                {/* Barre segmentée : Coût (gris ardoise) + Marge (vert/ambre/rouge) */}
                <div
                  className="flex h-2.5 w-full overflow-hidden rounded-full bg-[var(--pg-border)]/45"
                  aria-label={`Coût ${costPct.toFixed(0)} % et marge ${marginFillPct.toFixed(0)} %`}
                >
                  {item.coutUnitaireDa !== null ? (
                    <>
                      <div
                        className="h-full bg-slate-500/60 transition-all duration-300"
                        style={{ width: `${costPct}%` }}
                        title={`Coût de revient : ${costPct.toFixed(1)} %`}
                      />
                      {marginFillPct > 0 && (
                        <div
                          className="h-full transition-all duration-300"
                          style={{ width: `${marginFillPct}%`, backgroundColor: toneColor }}
                          title={`Marge brute : ${marginFillPct.toFixed(1)} %`}
                        />
                      )}
                    </>
                  ) : (
                    <div className="h-full w-full bg-[var(--pg-border)]/40" />
                  )}
                </div>

                {(item.status === "critique" || item.status === "vigilance") &&
                  item.recommendedPriceDa !== null && (
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span style={{ color: toneColor }} className="font-medium">
                        {item.status === "critique"
                          ? "Marge critique"
                          : "Marge à renforcer"}{" "}
                        · Prix conseillé :{" "}
                        <strong className="tabular-nums">{da(item.recommendedPriceDa)}</strong>
                        {item.estimatedMonthlyGainDa != null && item.estimatedMonthlyGainDa > 0
                          ? ` (+${da(item.estimatedMonthlyGainDa)}/mois estimés)`
                          : ""}
                      </span>
                      <Link
                        href="/recettes"
                        className="inline-flex items-center gap-1 font-semibold text-[var(--pg-accent)] hover:underline"
                      >
                        <span>Ajuster</span>
                        <Icon name="arrow" size={13} />
                      </Link>
                    </div>
                  )}
              </div>
            );
          })}

          <div className="flex flex-wrap items-center gap-4 border-t border-[var(--pg-border)]/60 pt-3 text-[11px] text-[var(--pg-muted)]">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-3 rounded-sm bg-slate-500/60" /> Coût de revient
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-3 rounded-sm bg-[var(--pg-ok-ink)]" /> Marge saine (≥ 55 %)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-3 rounded-sm bg-[var(--pg-warn-ink)]" /> Vigilance (40–54 %)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-3 rounded-sm bg-[var(--pg-bad-ink)]" /> Critique (&lt; 40 %)
            </span>
          </div>
        </div>
      )}
    </section>
  );
}

/* ── 3. Mix Trésorerie & Modes d'encaissement (30 jours) ── */
export function TreasuryMixCard({ mix }: { mix: PaymentMixBreakdown }) {
  const segments = [
    { label: "Espèces", amount: mix.cashDa, pct: mix.cashPct, color: "var(--pg-ok-ink)" },
    { label: "Virement / Chèque", amount: mix.transferDa, pct: mix.transferPct, color: "var(--ds-chart-secondary)" },
    { label: "Carte", amount: mix.cardDa, pct: mix.cardPct, color: "var(--ds-chart-accent)" },
    { label: "Crédits clients ouverts", amount: mix.creditsDa, pct: mix.creditsPct, color: "var(--pg-warn-ink)" },
  ].filter((s) => s.amount > 0 || s.label === "Espèces");

  return (
    <section className="rounded-2xl border border-[var(--pg-border)] bg-[var(--pg-surface)] p-5">
      <div className="mb-4 flex items-baseline justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold text-[var(--pg-ink)]">
            Trésorerie & encaissements
          </h2>
          <p className="text-xs text-[var(--pg-muted)]">
            Répartition sur 30 jours et crédits clients actifs
          </p>
        </div>
        <span className="text-xs font-semibold tabular-nums text-[var(--pg-ink)]">
          {da(mix.totalTrackedDa)}
        </span>
      </div>

      {/* Barre empilée */}
      <div className="mb-4 flex h-3.5 w-full overflow-hidden rounded-full bg-[var(--pg-border)]/40">
        {mix.totalTrackedDa > 0 ? (
          segments.map((seg) =>
            seg.pct > 0 ? (
              <div
                key={seg.label}
                style={{ width: `${seg.pct}%`, backgroundColor: seg.color }}
                className="h-full transition-all duration-300"
                title={`${seg.label} : ${seg.pct.toFixed(1)} % (${da(seg.amount)})`}
              />
            ) : null,
          )
        ) : (
          <div className="h-full w-full bg-[var(--pg-border)]/35" />
        )}
      </div>

      <div
        className={`grid gap-2.5 ${
          segments.length === 3 ? "sm:grid-cols-3" : "sm:grid-cols-2"
        }`}
      >
        {segments.map((seg) => (
          <div
            key={seg.label}
            className="flex items-center justify-between gap-2 rounded-xl border border-[var(--pg-border)]/70 bg-[var(--pg-bg)]/50 px-3 py-2.5"
          >
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs font-medium text-[var(--pg-muted)]">
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: seg.color }}
                />
                <span className="truncate">{seg.label}</span>
              </div>
              <p className="mt-1 text-sm font-bold tabular-nums text-[var(--pg-ink)]">
                {da(seg.amount)}
              </p>
            </div>
            <span
              className="text-sm font-bold tabular-nums"
              style={{ color: seg.color }}
            >
              {seg.pct.toFixed(1)} %
            </span>
          </div>
        ))}
      </div>

      {(mix.cakeDepositsDa > 0 || mix.cakeBalanceDa > 0) && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--pg-border)]/70 pt-3 text-xs">
          <span className="text-[var(--pg-muted)]">
            Commandes gâteaux :{" "}
            <strong className="tabular-nums text-[var(--pg-ink)]">
              {da(mix.cakeDepositsDa)}
            </strong>{" "}
            d’acomptes encaissés
          </span>
          <span className="font-semibold tabular-nums text-[var(--ds-info-ink)]">
            Reste à encaisser : {da(mix.cakeBalanceDa)}
          </span>
        </div>
      )}
    </section>
  );
}

/* ── 4. Production du jour vs Ventes (Taux d'écoulement visuel) ── */
export function DailyProductionFlowChart({
  summary,
}: {
  summary: DailyProductionSummary;
}) {
  if (!summary || summary.rows.length === 0) return null;

  const overallPct = summary.sellThroughPct ?? 0;
  const overallColor =
    overallPct >= 75 ? "var(--pg-ok-ink)" : overallPct >= 45 ? "var(--pg-warn-ink)" : "var(--pg-bad-ink)";

  return (
    <section className="rounded-xl border border-[var(--pg-border)] bg-[var(--pg-surface)] p-5">
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-[var(--pg-ink)]">
            Écoulement de la production du jour
          </h2>
          <p className="text-xs text-[var(--pg-muted)]">
            {summary.totalProduced} fabriquées · {summary.totalSold} vendues ·{" "}
            {summary.totalRemaining} restantes ({da(summary.totalRemainingValueDa)} en vitrine)
          </p>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-sm font-bold tabular-nums" style={{ color: overallColor }}>
            {overallPct} % écoulé
          </span>
          <Link href="/production" className="inline-flex items-center gap-1 text-xs font-medium text-[var(--pg-accent)] hover:underline">
            <span>Production</span>
            <Icon name="arrow" size={13} />
          </Link>
        </div>
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        {summary.rows.slice(0, 6).map((row) => {
          const pct = row.sellThroughPct ?? 0;
          const color =
            row.currentBoutiqueStock <= 0
              ? "var(--pg-bad-ink)"
              : pct >= 70
                ? "var(--pg-ok-ink)"
                : pct >= 40
                  ? "var(--pg-warn-ink)"
                  : "var(--ds-chart-secondary)";
          return (
            <div
              key={row.articleId}
              className="rounded-xl border border-[var(--pg-border)]/70 bg-[var(--pg-bg)]/40 p-3"
            >
              <div className="flex items-baseline justify-between gap-2 text-sm">
                <span className="truncate font-medium text-[var(--pg-ink)]">{row.nom}</span>
                <span className="shrink-0 text-xs font-bold tabular-nums" style={{ color }}>
                  {pct} %
                </span>
              </div>
              <div className="my-2 h-2 w-full overflow-hidden rounded-full bg-[var(--pg-border)]/45">
                <div
                  className="h-full rounded-full transition-all duration-300"
                  style={{ width: `${Math.min(100, Math.max(4, pct))}%`, backgroundColor: color }}
                />
              </div>
              <div className="flex items-center justify-between text-[11px] tabular-nums text-[var(--pg-muted)]">
                <span>
                  Fabriqué : <strong className="text-[var(--pg-ink)]">{row.producedToday}</strong>
                </span>
                <span>
                  Vendu : <strong className="text-[var(--pg-ink)]">{row.soldToday}</strong>
                </span>
                <span>
                  Reste :{" "}
                  <strong
                    className={
                      row.currentBoutiqueStock <= 0
                        ? "text-[var(--pg-bad-ink)]"
                        : "text-[var(--pg-ink)]"
                    }
                  >
                    {row.keptRemaining} {row.unite}
                  </strong>
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
