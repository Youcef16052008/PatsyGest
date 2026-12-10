import type { ReactNode } from "react";
export type FeedbackTone = "info" | "success" | "warning" | "error";
export function FeedbackBanner({ tone = "info", title, children, action, className = "" }: { tone?: FeedbackTone; title?: string; children: ReactNode; action?: ReactNode; className?: string }) {
  const icon = tone === "success" ? "✓" : tone === "error" ? "!" : tone === "warning" ? "△" : "i";
  return <div className={`ds-banner ${className}`.trim()} data-tone={tone} role={tone === "error" ? "alert" : "status"}><span className="ds-banner-icon" aria-hidden="true">{icon}</span><div className="ds-banner-copy">{title && <p className="ds-banner-title">{title}</p>}<div>{children}</div></div>{action && <div className="ds-banner-action">{action}</div>}</div>;
}
