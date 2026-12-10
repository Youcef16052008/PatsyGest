"use client";
import { useAppearance } from "@/components/appearance";

export default function MaisonPistacheThemeToggle() {
  const { mode, selectMode } = useAppearance();
  return <div className="mp-theme-toggle" role="group" aria-label="Thème de l’interface">
    <button type="button" className="mp-theme-btn" aria-pressed={mode === "light"} onClick={() => selectMode("light")}><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg><span>Clair</span></button>
    <button type="button" className="mp-theme-btn" aria-pressed={mode === "dark"} onClick={() => selectMode("dark")}><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg><span>Sombre</span></button>
  </div>;
}
