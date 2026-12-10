import type { ButtonHTMLAttributes, ReactNode } from "react";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "destructive";
export type ButtonSize = "sm" | "md" | "lg";
const variants: Record<ButtonVariant, string> = { primary: "ds-btn-primary", secondary: "ds-btn-secondary", ghost: "ds-btn-ghost", destructive: "ds-btn-destructive" };
const sizes: Record<ButtonSize, string> = { sm: "ds-btn-sm", md: "", lg: "ds-btn-lg" };

export function buttonClasses({ variant = "primary", size = "md", fullWidth = false, className = "" }: { variant?: ButtonVariant; size?: ButtonSize; fullWidth?: boolean; className?: string } = {}) {
  return ["ds-btn", variants[variant], sizes[size], fullWidth ? "w-full" : "", className].filter(Boolean).join(" ");
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant; size?: ButtonSize; loading?: boolean; loadingLabel?: string; fullWidth?: boolean;
  leadingIcon?: ReactNode; trailingIcon?: ReactNode;
}

export function Button({ variant = "primary", size = "md", loading = false, loadingLabel, fullWidth = false, leadingIcon, trailingIcon, disabled, className = "", type = "button", children, ...rest }: ButtonProps) {
  return <button type={type} disabled={Boolean(disabled || loading)} aria-busy={loading || undefined} className={buttonClasses({ variant, size, fullWidth, className })} {...rest}>
    {loading ? <span className="ds-btn-spinner" aria-hidden="true" /> : leadingIcon}
    <span>{loading && loadingLabel ? loadingLabel : children}</span>{!loading && trailingIcon}
  </button>;
}
