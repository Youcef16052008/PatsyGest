"use client";
import { useId, useRef, type KeyboardEvent, type ReactNode } from "react";
import { resolveNextTabId } from "@/lib/ui-tabs";

export interface TabOption<T extends string = string> { id: T; label: string; shortLabel?: string; title?: string; icon?: ReactNode; count?: number; disabled?: boolean; testId?: string }
export interface TabsProps<T extends string> { tabs: readonly TabOption<T>[]; value: T; onChange: (id: T) => void; ariaLabel: string; variant?: "underline" | "segmented"; idPrefix?: string; panelIdPrefix?: string; fullWidth?: boolean; className?: string }

export function Tabs<T extends string>({ tabs, value, onChange, ariaLabel, variant = "underline", idPrefix, panelIdPrefix, fullWidth = false, className = "" }: TabsProps<T>) {
  const generatedId = useId();
  const prefix = idPrefix ?? `ds-tab-${generatedId}`;
  const panelPrefix = panelIdPrefix ?? `${prefix}-panel`;
  const refs = useRef(new Map<string, HTMLButtonElement | null>());
  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, currentId: T) {
    const dir = typeof document !== "undefined" && document.documentElement.dir === "rtl" ? "rtl" : "ltr";
    const nextId = resolveNextTabId(tabs, currentId, event.key, dir);
    if (!nextId) return;
    event.preventDefault(); onChange(nextId as T); refs.current.get(nextId)?.focus();
  }
  const listClass = `${variant === "segmented" ? "ds-tabs-segmented" : "ds-tabs-underline"}${fullWidth ? " ds-tabs-full" : ""} ${className}`.trim();
  return <div role="tablist" aria-label={ariaLabel} className={listClass}>{tabs.map((tab) => {
    const selected = tab.id === value;
    return <button key={tab.id} ref={(node) => { refs.current.set(tab.id, node); }} id={`${prefix}-${tab.id}`} type="button" role="tab" aria-selected={selected} aria-controls={`${panelPrefix}-${tab.id}`} tabIndex={selected ? 0 : -1} disabled={tab.disabled} data-testid={tab.testId} title={tab.title} onClick={() => onChange(tab.id)} onKeyDown={(event) => onKeyDown(event, tab.id)} className={variant === "segmented" ? "ds-tab-segmented" : "ds-tab-underline"}>
      {tab.icon}{tab.shortLabel ? <><span className="ds-tab-long-label">{tab.label}</span><span className="ds-tab-short-label">{tab.shortLabel}</span></> : <span>{tab.label}</span>}
      {typeof tab.count === "number" && tab.count > 0 && <span className="ds-tab-count" aria-label={`${tab.count} éléments`}>{tab.count}</span>}
    </button>;
  })}</div>;
}
