import type { ReactNode } from "react";

export interface PageHeaderProps {
  eyebrow?: string;
  title: string;
  description?: string;
  actions?: ReactNode;
  className?: string;
}

export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
  className = "",
}: PageHeaderProps) {
  return (
    <header className={`ds-page-header ${className}`.trim()}>
      <div className="ds-page-header-copy">
        {eyebrow && <p className="ds-page-header-eyebrow">{eyebrow}</p>}
        <h1 className="ds-page-header-title">{title}</h1>
        {description && <p className="ds-page-header-desc">{description}</p>}
      </div>
      {actions && <div className="ds-page-header-actions">{actions}</div>}
    </header>
  );
}
