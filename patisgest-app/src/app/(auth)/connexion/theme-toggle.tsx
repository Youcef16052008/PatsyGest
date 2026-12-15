"use client";

import { useAppearance } from "@/components/appearance";
import { useLocale } from "@/components/locale-provider";

export default function MaisonPistacheThemeToggle() {
  const { mode, selectMode } = useAppearance();
  const { locale } = useLocale();
  const isAr = locale === "ar";
  const isEn = locale === "en";

  return (
    <div
      className="mp-theme-toggle"
      role="group"
      aria-label={isAr ? "مظهر الواجهة" : isEn ? "Interface theme" : "Thème de l’interface"}
    >
      <button
        type="button"
        className="mp-theme-btn"
        aria-pressed={mode === "light"}
        onClick={() => selectMode("light")}
      >
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2" />
          <path d="M12 20v2" />
          <path d="m4.93 4.93 1.41 1.41" />
          <path d="m17.66 17.66 1.41 1.41" />
          <path d="M2 12h2" />
          <path d="M20 12h2" />
          <path d="m6.34 17.66-1.41 1.41" />
          <path d="m19.07 4.93-1.41 1.41" />
        </svg>
        <span>{isAr ? "فاتح" : isEn ? "Light" : "Clair"}</span>
      </button>

      <button
        type="button"
        className="mp-theme-btn"
        aria-pressed={mode === "dark"}
        onClick={() => selectMode("dark")}
      >
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
        </svg>
        <span>{isAr ? "داكن" : isEn ? "Dark" : "Sombre"}</span>
      </button>
    </div>
  );
}
