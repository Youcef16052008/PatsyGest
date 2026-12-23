"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { getTourStepsForRoute, pickCopy } from "@/lib/guided-tour";
import type { Role } from "@/lib/permissions";
import { START_TOUR_EVENT } from "./guided-onboarding-card";
import { useLocale } from "./locale-provider";
import { useGuidePreferences } from "@/lib/use-guide-preferences";
import { useOptionalSuitePro } from "./suite-pro-provider";

type RectBox = { top: number; left: number; width: number; height: number };

export const GUIDE_SETTINGS_HREF = "/parametres#guide-interactif";

export default function GuidedTourOverlay({
  role,
  scopeKey,
  accountCreatedAtIso = null,
}: {
  role: Role;
  scopeKey?: string;
  accountCreatedAtIso?: string | null;
}) {
  const pathname = usePathname() || "/tableau-de-bord";
  const { locale } = useLocale();
  const suite = useOptionalSuitePro();
  const accountScope =
    scopeKey ?? (suite ? `${suite.identity.clientId}:${suite.identity.authUserId}` : "demo");
  const { prefs, visibility } = useGuidePreferences(accountScope, accountCreatedAtIso);
  const [openPath, setOpenPath] = useState<string | null>(null);
  const [stepIndex, setStepIndex] = useState(0);
  const [rect, setRect] = useState<RectBox | null>(null);

  const open = openPath === pathname && visibility.visible;
  const steps = useMemo(() => getTourStepsForRoute(pathname, role), [pathname, role]);
  const activeStep = open ? steps[Math.min(stepIndex, Math.max(0, steps.length - 1))] ?? null : null;

  const startTour = useCallback(() => {
    if (!visibility.visible) return;
    setStepIndex(0);
    setOpenPath(pathname);
  }, [pathname, visibility.visible]);

  const closeTour = useCallback(() => {
    setOpenPath(null);
    setRect(null);
  }, []);

  const goNext = useCallback(() => {
    setStepIndex((idx) => {
      if (idx + 1 >= steps.length) {
        setOpenPath(null);
        setRect(null);
        return 0;
      }
      return idx + 1;
    });
  }, [steps.length]);

  const goPrev = useCallback(() => {
    setStepIndex((idx) => Math.max(0, idx - 1));
  }, []);

  // Listen for custom tour start event from GuidedOnboardingCard
  useEffect(() => {
    const handler = () => startTour();
    window.addEventListener(START_TOUR_EVENT, handler);
    return () => window.removeEventListener(START_TOUR_EVENT, handler);
  }, [startTour]);

  // Un guide masqué depuis Paramètres referme immédiatement une visite ouverte.
  useEffect(() => {
    if (!visibility.visible && openPath !== null) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- fermeture synchronisée sur une préférence externe
      setOpenPath(null);
      setRect(null);
    }
  }, [visibility.visible, openPath]);

  // Keyboard navigation
  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        closeTour();
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        if (locale === "ar") goPrev();
        else goNext();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        if (locale === "ar") goNext();
        else goPrev();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, closeTour, goNext, goPrev, locale]);

  // Measure target element bounding rect
  useEffect(() => {
    if (!open || !activeStep) return;

    function measure() {
      if (!activeStep) return;
      const el = document.querySelector<HTMLElement>(`[data-tour="${activeStep.target}"]`);
      if (!el) {
        setRect(null);
        return;
      }
      el.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" });
      const box = el.getBoundingClientRect();
      if (box.width > 0 && box.height > 0) {
        const pad = 6;
        setRect({
          top: Math.max(4, box.top - pad),
          left: Math.max(4, box.left - pad),
          width: box.width + pad * 2,
          height: box.height + pad * 2,
        });
      } else {
        setRect(null);
      }
    }

    const frame = window.requestAnimationFrame(measure);
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [open, activeStep]);

  const fabLabel = locale === "ar" ? "دليل" : "Guide";
  const pointerText =
    activeStep?.actionHint === "look"
      ? locale === "ar"
        ? "↓ انظر هنا"
        : locale === "en"
          ? "↓ Look here"
          : "↓ Regardez ici"
      : locale === "ar"
        ? "↓ اضغط هنا"
        : locale === "en"
          ? "↓ Click here"
          : "↓ Cliquez ici";

  const isLast = stepIndex >= steps.length - 1;
  const progressRatio = steps.length > 0 ? (stepIndex + 1) / steps.length : 1;

  // Position popover card safely within viewport
  const cardTop = rect
    ? rect.top + rect.height + 16 + 190 < (typeof window !== "undefined" ? window.innerHeight : 800)
      ? rect.top + rect.height + 16
      : Math.max(16, rect.top - 196)
    : undefined;

  // 30 jours maximum en mode auto ; au-delà, plus aucun bouton Guide.
  if (!visibility.visible) return null;

  return (
    <>
      {!open && (
        <div className="pg-tour-fab-wrap" data-guide-mode={prefs.mode} data-guide-days={visibility.daysUsed}>
          <button
            type="button"
            onClick={startTour}
            className="pg-tour-fab"
            aria-label={
              locale === "ar"
                ? "بدء الجولة التفاعلية"
                : locale === "en"
                  ? "Start guided tour"
                  : "Lancer la visite guidée"
            }
          >
            <span aria-hidden="true">✦</span> {fabLabel}
          </button>
          <Link
            href={GUIDE_SETTINGS_HREF}
            className="pg-tour-settings-link"
            aria-label={locale === "ar" ? "إعدادات الدليل" : locale === "en" ? "Guide settings" : "Réglages du guide"}
            title={locale === "ar" ? "إعدادات الدليل" : locale === "en" ? "Guide settings" : "Réglages du guide"}
          >
            ⚙
          </Link>
        </div>
      )}

      {open && activeStep && (
        <div
          className="pg-tour-root"
          role="dialog"
          aria-modal="true"
          aria-label={pickCopy(activeStep.title, locale)}
        >
          <div
            className={`pg-tour-scrim${rect ? " has-spotlight" : ""}`}
            onClick={closeTour}
            aria-hidden="true"
          />

          {rect && (
            <>
              <div
                className="pg-tour-spotlight"
                style={{
                  top: `${rect.top}px`,
                  left: `${rect.left}px`,
                  width: `${rect.width}px`,
                  height: `${rect.height}px`,
                }}
                aria-hidden="true"
              />
              <div
                className="pg-tour-pointer"
                style={{
                  top: `${Math.max(8, rect.top - 36)}px`,
                  left: `${Math.min(
                    Math.max(12, rect.left + rect.width / 2 - 58),
                    (typeof window !== "undefined" ? window.innerWidth : 1024) - 140,
                  )}px`,
                }}
                aria-hidden="true"
              >
                {pointerText}
              </div>
            </>
          )}

          <div
            className="pg-tour-card"
            style={cardTop !== undefined ? { top: `${cardTop}px` } : undefined}
          >
            <div className="pg-tour-progress" aria-hidden="true">
              <div
                className="pg-tour-progress-bar"
                style={{ transform: `scaleX(${progressRatio})` }}
              />
            </div>

            <div className="pg-tour-card-head">
              <span className="pg-tour-step-count">
                {stepIndex + 1} / {steps.length}
              </span>
              <button
                type="button"
                onClick={closeTour}
                className="pg-tour-close"
                aria-label={locale === "ar" ? "إغلاق" : locale === "en" ? "Close" : "Fermer"}
              >
                ×
              </button>
            </div>

            <h3 className="pg-tour-title">{pickCopy(activeStep.title, locale)}</h3>
            <p className="pg-tour-desc">{pickCopy(activeStep.description, locale)}</p>

            <div className="pg-tour-actions">
              <button
                type="button"
                onClick={goPrev}
                disabled={stepIndex === 0}
                className="pg-button pg-button-secondary text-xs"
              >
                {locale === "ar" ? "رجوع" : locale === "en" ? "Back" : "Retour"}
              </button>
              <button
                type="button"
                onClick={goNext}
                className="pg-guide-primary-btn text-xs"
              >
                {isLast
                  ? locale === "ar"
                    ? "إنهاء"
                    : locale === "en"
                      ? "Finish"
                      : "Terminer"
                  : locale === "ar"
                    ? "التالي"
                    : locale === "en"
                      ? "Next"
                      : "Suivant"}
              </button>
            </div>

            <div className="pg-tour-card-foot">
              <Link href={GUIDE_SETTINGS_HREF} className="pg-text-link text-xs" onClick={closeTour}>
                {locale === "ar" ? "إعدادات الدليل" : locale === "en" ? "Guide settings" : "Réglages du guide"}
              </Link>
            </div>
          </div>
        </div>
      )}
    </>
  );
}