"use client";

import { logIgnoredError } from "../lib/safe-error.ts";
import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import {
  lienGuide,
  progressionOnboarding,
  type CleOnboarding,
  type ProgressionOnboarding,
} from "@/lib/onboarding";
import {
  ROLE_QUICK_STEPS,
  computeDemoOnboardingCounts,
  pickCopy,
} from "@/lib/guided-tour";
import { translateUIClient as translateUI } from "@/lib/i18n-client";
import type { Role } from "@/lib/permissions";
import { useLocale } from "./locale-provider";
import { useGuidePreferences } from "@/lib/use-guide-preferences";
import { useOptionalSuitePro } from "./suite-pro-provider";

export const GUIDE_SETTINGS_HREF = "/parametres#guide-interactif";

export const DEMO_GUIDE_STEPS_KEY = "patisgest.demo_guide_steps.v1";
const GUIDE_DISMISSED_KEY = "patisgest.guide_dismissed.v1";
const GUIDE_EVENT = "patisgest-demo-guide-updated";
export const START_TOUR_EVENT = "patisgest-start-tour";

const EMPTY_JSON = "[]";

function subscribeGuideStore(callback: () => void) {
  if (typeof window === "undefined") return () => {};
  const handler = () => callback();
  window.addEventListener("storage", handler);
  window.addEventListener(GUIDE_EVENT, handler);
  return () => {
    window.removeEventListener("storage", handler);
    window.removeEventListener(GUIDE_EVENT, handler);
  };
}

function getDemoStepsSnapshot(): string {
  if (typeof window === "undefined") return EMPTY_JSON;
  try {
    return window.localStorage.getItem(DEMO_GUIDE_STEPS_KEY) ?? EMPTY_JSON;
  } catch {
    return EMPTY_JSON;
  }
}

function getServerSnapshot(): string {
  return EMPTY_JSON;
}

export function markDemoGuideStepDone(cle: CleOnboarding): void {
  if (typeof window === "undefined") return;
  try {
    const raw = window.localStorage.getItem(DEMO_GUIDE_STEPS_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    const list: CleOnboarding[] = Array.isArray(parsed)
      ? (parsed.filter((x): x is CleOnboarding => typeof x === "string") as CleOnboarding[])
      : [];
    if (!list.includes(cle)) {
      list.push(cle);
      window.localStorage.setItem(DEMO_GUIDE_STEPS_KEY, JSON.stringify(list));
      window.dispatchEvent(new Event(GUIDE_EVENT));
    }
  } catch (ignoredErr) {
    /* ignore storage errors */
    logIgnoredError("guided-onboarding-card", ignoredErr);
  }
}

export function triggerAnimatedTour(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(START_TOUR_EVENT));
}

export function GuidedOnboardingCard({
  role,
  mode = "demo",
  progression,
  scopeKey,
  accountCreatedAtIso = null,
}: {
  role: Role;
  mode?: "demo" | "supabase";
  progression?: ProgressionOnboarding | null;
  scopeKey?: string;
  accountCreatedAtIso?: string | null;
}) {
  const { locale } = useLocale();
  const suite = useOptionalSuitePro();
  const accountScope =
    scopeKey ?? (suite ? `${suite.identity.clientId}:${suite.identity.authUserId}` : "demo");
  const { visibility } = useGuidePreferences(accountScope, accountCreatedAtIso);
  const arrow = locale === "ar" ? "←" : "→";
  const [expanded, setExpanded] = useState(false);
  const [dismissed, setDismissed] = useState(() => {
    if (typeof window === "undefined") return false;
    try {
      return window.localStorage.getItem(GUIDE_DISMISSED_KEY) === "1";
    } catch {
      return false;
    }
  });

  const rawDemoSteps = useSyncExternalStore(
    subscribeGuideStore,
    getDemoStepsSnapshot,
    getServerSnapshot,
  );

  // Règle produit : Guide visible jusqu'au 30e jour, puis masqué
  // automatiquement. Les choix manuels de Paramètres priment toujours.
  if (!visibility.visible) return null;

  function toggleDismiss(next: boolean) {
    setDismissed(next);
    try {
      window.localStorage.setItem(GUIDE_DISMISSED_KEY, next ? "1" : "0");
    } catch (ignoredErr) {
      /* ignore */
      logIgnoredError("guided-onboarding-card", ignoredErr);
    }
  }

  if (dismissed) {
    return (
      <div className="flex justify-end" data-tour="guided-card">
        <button
          type="button"
          onClick={() => toggleDismiss(false)}
          className="pg-button pg-button-secondary text-xs"
        >
          {translateUI("Afficher le guide", locale)}
        </button>
      </div>
    );
  }

  // Non-owner quick steps (Laboratoire & Vendeur)
  if (role === "labo" || role === "vendeur") {
    const steps = ROLE_QUICK_STEPS[role];
    const active = steps[0];
    const kicker = locale === "ar" ? "الخطوات الأولى" : locale === "en" ? "GETTING STARTED" : "PREMIERS PAS";
    const cta = locale === "ar" ? "أرشدني" : locale === "en" ? "Guide me" : "Me guider";
    const tourBtn = locale === "ar" ? "جولة تفاعلية" : locale === "en" ? "Animated tour" : "Visite animée";
    const toggleLabel = expanded
      ? locale === "ar"
        ? "إخفاء الخطوات ▴"
        : locale === "en"
          ? "Hide steps ▴"
          : "Masquer les étapes ▴"
      : locale === "ar"
        ? "عرض الخطوات الـ 3 ▾"
        : locale === "en"
          ? "See 3 steps ▾"
          : "Voir les 3 étapes ▾";

    return (
      <section className="pg-guided-hero" data-tour="guided-card" aria-label={kicker}>
        <div className="pg-guided-hero-ring" aria-hidden="true" />
        <div className="pg-guided-hero-top">
          <span className="pg-guided-kicker">{kicker}</span>
          <div className="pg-guided-top-right">
            <span className="pg-guided-counter">1 / {steps.length}</span>
            <button
              type="button"
              onClick={() => toggleDismiss(true)}
              className="pg-guided-dismiss"
              aria-label={translateUI("Masquer le guide", locale)}
              title={translateUI("Masquer le guide", locale)}
            >
              ×
            </button>
          </div>
        </div>

        <h2 className="pg-guided-title">{pickCopy(active.title, locale)}</h2>
        <p className="pg-guided-sub">{pickCopy(active.subtitle, locale)}</p>

        <div className="pg-guided-flow" aria-hidden="true">
          {active.flow.map((pill, i) => (
            <span key={pill.fr} className="pg-guided-flow-item">
              <span className="pg-guided-flow-pill">{pickCopy(pill, locale)}</span>
              {i < active.flow.length - 1 && <span className="pg-guided-flow-arrow">{arrow}</span>}
            </span>
          ))}
        </div>

        <div className="pg-guided-actions">
          <Link href={active.href} className="pg-guided-cta">
            {cta} {arrow}
          </Link>
          <button
            type="button"
            onClick={triggerAnimatedTour}
            className="pg-guided-tour-btn"
          >
            {tourBtn}
          </button>
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="pg-guided-details"
            aria-expanded={expanded}
          >
            {toggleLabel}
          </button>
          <Link href={GUIDE_SETTINGS_HREF} className="pg-guided-details pg-guided-settings-link">
            {locale === "ar" ? "إعدادات الدليل" : locale === "en" ? "Guide settings" : "Réglages du guide"}
          </Link>
        </div>

        {expanded && (
          <ol className="pg-guided-step-list">
            {steps.map((s, idx) => (
              <li key={s.id} className="pg-guided-step-item">
                <span className="pg-guided-step-num">{idx + 1}</span>
                <div className="pg-guided-step-copy">
                  <strong>{pickCopy(s.title, locale)}</strong>
                  <span>{pickCopy(s.subtitle, locale)}</span>
                </div>
                <Link href={s.href} className="pg-guided-step-link">
                  {arrow}
                </Link>
              </li>
            ))}
          </ol>
        )}
      </section>
    );
  }

  // Owner 6-step onboarding
  let ownerProgression: ProgressionOnboarding;
  if (mode === "supabase" && progression) {
    ownerProgression = progression;
  } else {
    let parsed: CleOnboarding[] = [];
    try {
      const arr = JSON.parse(rawDemoSteps) as unknown;
      if (Array.isArray(arr)) {
        parsed = arr.filter((x): x is CleOnboarding => typeof x === "string") as CleOnboarding[];
      }
    } catch {
      parsed = [];
    }
    ownerProgression = progressionOnboarding(computeDemoOnboardingCounts(parsed));
  }

  const nextStep = ownerProgression.prochaine;
  const allDone = !nextStep;
  const kicker = locale === "ar" ? "الخطوات الأولى" : locale === "en" ? "GETTING STARTED" : "PREMIERS PAS";
  const cta = locale === "ar" ? "أرشدني" : locale === "en" ? "Guide me" : "Me guider";
  const tourBtn = locale === "ar" ? "جولة تفاعلية" : locale === "en" ? "Animated tour" : "Visite animée";
  const toggleLabel = expanded
    ? locale === "ar"
      ? "إخفاء الخطوات ▴"
      : locale === "en"
        ? "Hide steps ▴"
        : "Masquer les étapes ▴"
    : locale === "ar"
      ? "عرض الخطوات الست ▾"
      : locale === "en"
        ? "See all 6 steps ▾"
        : "Voir les 6 étapes ▾";

  return (
    <section className="pg-guided-hero" data-tour="guided-card" aria-label={kicker}>
      <div className="pg-guided-hero-ring" aria-hidden="true" />
      <div className="pg-guided-hero-top">
        <span className="pg-guided-kicker">{kicker}</span>
        <div className="pg-guided-top-right">
          <span className="pg-guided-counter">
            {ownerProgression.faites} / {ownerProgression.total}
          </span>
          <button
            type="button"
            onClick={() => toggleDismiss(true)}
            className="pg-guided-dismiss"
            aria-label={translateUI("Masquer le guide", locale)}
            title={translateUI("Masquer le guide", locale)}
          >
            ×
          </button>
        </div>
      </div>

      {allDone ? (
        <>
          <h2 className="pg-guided-title">
            {locale === "ar"
              ? "أحسنت! اكتمل إعداد ورشتك"
              : locale === "en"
                ? "All set! Your workshop is ready"
                : "Bravo ! Votre atelier est prêt"}
          </h2>
          <p className="pg-guided-sub">
            {locale === "ar"
              ? "أتممت جميع الخطوات الست الأساسية بنجاح."
              : locale === "en"
                ? "You completed all 6 onboarding steps."
                : "Vous avez terminé les 6 étapes de démarrage."}
          </p>
        </>
      ) : (
        <>
          <h2 className="pg-guided-title">{translateUI(nextStep.titre, locale)}</h2>
          <p className="pg-guided-sub">{translateUI(nextStep.consigne, locale)}</p>
          <div className="pg-guided-flow" aria-hidden="true">
            {nextStep.visuel.map((word, i) => (
              <span key={word} className="pg-guided-flow-item">
                <span className="pg-guided-flow-pill">{translateUI(word, locale)}</span>
                {i < nextStep.visuel.length - 1 && (
                  <span className="pg-guided-flow-arrow">{arrow}</span>
                )}
              </span>
            ))}
          </div>
        </>
      )}

      <div className="pg-guided-actions">
        {!allDone && (
          <Link href={lienGuide(nextStep)} className="pg-guided-cta">
            {cta} {arrow}
          </Link>
        )}
        <button
          type="button"
          onClick={triggerAnimatedTour}
          className="pg-guided-tour-btn"
        >
          {tourBtn}
        </button>
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="pg-guided-details"
          aria-expanded={expanded}
        >
          {toggleLabel}
        </button>
        <Link href={GUIDE_SETTINGS_HREF} className="pg-guided-details pg-guided-settings-link">
          {locale === "ar" ? "إعدادات الدليل" : locale === "en" ? "Guide settings" : "Réglages du guide"}
        </Link>
      </div>

      {expanded && (
        <ol className="pg-guided-step-list">
          {ownerProgression.etapes.map((step) => (
            <li
              key={step.cle}
              className="pg-guided-step-item"
              data-done={step.fait ? "true" : "false"}
            >
              <span className="pg-guided-step-num">
                {step.fait ? "✓" : step.numero}
              </span>
              <div className="pg-guided-step-copy">
                <strong>{translateUI(step.titre, locale)}</strong>
                <span>{translateUI(step.consigne, locale)}</span>
              </div>
              {!step.fait && (
                <Link href={lienGuide(step)} className="pg-guided-step-link">
                  {arrow}
                </Link>
              )}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

export default GuidedOnboardingCard;
