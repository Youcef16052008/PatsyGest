import { useId, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";

export interface FieldProps { label: string; htmlFor?: string; hint?: string; error?: string | null; optionalLabel?: string; className?: string; children: ReactNode | ((ids: { id: string; describedBy?: string; invalid: boolean }) => ReactNode) }
export function Field({ label, htmlFor, hint, error, optionalLabel, className = "", children }: FieldProps) {
  const generatedId = useId(); const id = htmlFor ?? generatedId;
  const hintId = hint ? `${id}-hint` : undefined; const errorId = error ? `${id}-error` : undefined;
  const describedBy = [errorId, hintId].filter(Boolean).join(" ") || undefined;
  return <div className={`ds-field ${className}`.trim()}><label htmlFor={id} className="ds-label"><span>{label}</span>{optionalLabel && <span className="ds-label-optional">{optionalLabel}</span>}</label>
    {typeof children === "function" ? children({ id, describedBy, invalid: Boolean(error) }) : children}
    {error ? <p id={errorId} role="alert" className="ds-error"><span aria-hidden="true">!</span><span>{error}</span></p> : hint && <p id={hintId} className="ds-hint">{hint}</p>}
  </div>;
}
export function Input({ className = "", ...props }: InputHTMLAttributes<HTMLInputElement>) { return <input className={`ds-input ${className}`.trim()} {...props} />; }
export function Select({ className = "", ...props }: SelectHTMLAttributes<HTMLSelectElement>) { return <select className={`ds-input ${className}`.trim()} {...props} />; }
export function Textarea({ className = "", ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) { return <textarea className={`ds-input ${className}`.trim()} {...props} />; }
