import Link from "next/link";
import type { ReactNode } from "react";

export type StatTone = "neutral" | "accent" | "success" | "warning" | "danger";

export interface StatCardProps {
  label: ReactNode;
  value: ReactNode;
  sublabel?: ReactNode;
  badge?: ReactNode;
  tone?: StatTone;
  href?: string;
  className?: string;
}

export function StatCard({
  label,
  value,
  sublabel,
  badge,
  tone = "neutral",
  href,
  className = "",
}: StatCardProps) {
  const inner = (
    <>
      <div className="ds-stat-head">
        <span className="ds-stat-label">{label}</span>
        {badge}
      </div>
      <div className="ds-stat-value ds-num">{value}</div>
      {sublabel && <div className="ds-stat-sub">{sublabel}</div>}
    </>
  );

  const classes = `ds-stat-card ${href ? "ds-stat-card-link" : ""} ${className}`.trim();

  if (href) {
    return (
      <Link href={href} data-tone={tone} className={classes}>
        {inner}
      </Link>
    );
  }

  return (
    <div data-tone={tone} className={classes}>
      {inner}
    </div>
  );
}
