import type { HTMLAttributes, ReactNode } from "react";
export function Card({ className = "", children, ...props }: HTMLAttributes<HTMLElement>) { return <section className={`ds-card ${className}`.trim()} {...props}>{children}</section>; }
export function CardHeader({ title, description, kicker, actions, className = "" }: { title: string; description?: string; kicker?: string; actions?: ReactNode; className?: string }) {
  return <div className={`ds-card-header ${className}`.trim()}><div className="min-w-0">{kicker && <p className="ds-card-kicker">{kicker}</p>}<h2>{title}</h2>{description && <p className="ds-card-description">{description}</p>}</div>{actions && <div className="ds-card-actions">{actions}</div>}</div>;
}
export function CardBody({ className = "", children }: { className?: string; children: ReactNode }) { return <div className={`ds-card-body ${className}`.trim()}>{children}</div>; }
export function CardFooter({ className = "", children }: { className?: string; children: ReactNode }) { return <div className={`ds-card-footer ${className}`.trim()}>{children}</div>; }
