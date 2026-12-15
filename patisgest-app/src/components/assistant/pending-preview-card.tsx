"use client";

import { dinars } from "@/lib/workspace-data";

type PendingRow = { label: string; value: string | number; isCurrency?: boolean };

interface PendingPreviewCardProps {
  testid: string;
  title: string;
  rows: PendingRow[];
  note: string;
}

/** Aperçu verrouillé : l'écriture locale est déjà soumise au service et ne peut pas
 *  être relancée tant que l'utilisateur n'a pas vérifié la référence. */
export function PendingPreviewCard({ testid, title, rows, note }: PendingPreviewCardProps) {
  return (
    <article
      data-testid={testid}
      className="rounded-xl border p-3.5"
      style={{ background: "var(--pg-subtle)", borderColor: "var(--pg-warn-line)" }}
    >
      <div className="text-[11px] font-extrabold uppercase tracking-wide" style={{ color: "var(--pg-warn-ink)" }}>
        {title}
      </div>
      <dl className="mt-2 space-y-1 text-[12px]">
        {rows.map((row) => (
          <div key={row.label} className="flex items-center justify-between gap-2">
            <dt style={{ color: "var(--pg-muted)" }}>{row.label}</dt>
            <dd className="max-w-[65%] break-all text-end font-semibold tabular-nums">
              {row.isCurrency ? dinars(Number(row.value)) : row.value}
            </dd>
          </div>
        ))}
      </dl>
      <p className="mt-2 text-[11px] leading-relaxed" style={{ color: "var(--pg-muted)" }}>{note}</p>
    </article>
  );
}
