import type { HTMLAttributes, ReactNode } from "react";

export type BadgeTone = "neutral" | "accent" | "success" | "warning" | "danger" | "info";
export type BadgeSize = "sm" | "md";

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
  size?: BadgeSize;
  children: ReactNode;
}

export function Badge({
  tone = "neutral",
  size = "sm",
  className = "",
  children,
  ...rest
}: BadgeProps) {
  return (
    <span
      data-tone={tone}
      data-size={size}
      className={`ds-badge ${className}`.trim()}
      {...rest}
    >
      {children}
    </span>
  );
}
