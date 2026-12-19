"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { finaliserOnboardingCompletAction } from "@/lib/actions-onboarding";
import type { CatalogueLocale, PackCode } from "@/lib/catalogue-maitre-dz";
import {
  computeCatalogPreview,
  toggleFamilyExclusion,
  toggleWizardMetier,
  validateOnboardingInput,
  WIZARD_COPY,
  type RegimeFiscalOnboarding,
  type StructureMode,
  type WizardLocale,
} from "@/lib/onboarding-wizard-logic";
import { formatWilayaLabel, WILAYAS_DZ } from "@/lib/wilayas-dz";
import { logIgnoredError } from "@/lib/safe-error";
import { QuickColorMode } from "./appearance";
import ClientLogout from "./client-logout";
import { useLocale } from "./locale-provider";
import { Icon, type IconName } from "./workspace-icons";

export type OnboardingWizardInitialProps = {
  initialShopName: string;
  initialOwnerName: string;
  initialEmail: string;
  initialPhone: string;
  initialWilaya: string;
  initialAddress: string;
  initialInstagram: string;
  initialFacebook: string;
  initialRegimeFiscal: RegimeFiscalOnboarding;
  initialStructureMode: StructureMode;
  demoPreviewOnly?: boolean;
};

type WizardStep = 1 | 2 | 3 | 4;

const inputClass =
  "h-11 w-full rounded-xl border border-[var(--ds-border-default)] bg-[var(--ds-bg-surface)] px-3.5 text-sm text-[var(--ds-text-primary)] placeholder:text-[var(--ds-text-muted)] focus:border-[var(--ds-accent)] focus:outline-none focus:ring-2 focus:ring-[var(--ds-accent)]/20";
const labelClass = "mb-1.5 block text-sm font-semibold text-[var(--ds-text-primary)]";

function CheckMark({ checked, round = false }: { checked: boolean; round?: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`flex h-5 w-5 shrink-0 items-center justify-center border ${
        round ? "rounded-full" : "rounded-md"
      } ${
        checked
          ? "border-[var(--ds-accent)] bg-[var(--ds-accent)] text-[var(--ds-accent-on)]"
          : "border-[var(--ds-border-strong)] bg-[var(--ds-bg-surface)]"
      }`}
    >
      {checked ? <Icon name="check" size={12} /> : null}
    </span>
  );
}

function OptionCard({
  title,
  description,
  icon,
  selected,
  onToggle,
  framed = true,
}: {
  title: string;
  description?: string;
  icon: IconName;
  selected: boolean;
  onToggle: () => void;
  framed?: boolean;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onToggle}
      className={`flex w-full items-start justify-between gap-3 text-start transition-all ${
        framed ? "rounded-xl border p-4" : ""
      } ${
        selected
          ? framed
            ? "border-[var(--ds-accent)] bg-[var(--ds-accent-soft)]/70 ring-1 ring-[var(--ds-accent)]"
            : ""
          : framed
            ? "border-[var(--ds-border-default)] bg-[var(--ds-bg-surface)] hover:bg-[var(--ds-bg-subtle)]"
            : ""
      }`}
    >
      <span className="flex min-w-0 items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[var(--ds-border-subtle)] bg-[var(--ds-bg-surface)] text-[var(--ds-accent)]">
          <Icon name={icon} size={20} />
        </span>
        <span className="min-w-0">
          <span className="block break-words text-sm font-bold text-[var(--ds-text-primary)]">{title}</span>
          {description ? (
            <span className="mt-0.5 block break-words text-xs leading-relaxed text-[var(--ds-text-secondary)]">
              {description}
            </span>
          ) : null}
        </span>
      </span>
      <CheckMark checked={selected} />
    </button>
  );
}

function SummaryRow({ label, value, accent = false }: { label: string; value: string; accent?: boolean }) {
  return (
    <div className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
      <dt className="shrink-0 font-medium text-[var(--ds-text-secondary)]">{label}</dt>
      <dd
        className={`min-w-0 break-words font-semibold sm:text-end ${
          accent ? "text-[var(--ds-accent)]" : "text-[var(--ds-text-primary)]"
        }`}
      >
        {value}
      </dd>
    </div>
  );
}

function WizardLanguageSelector() {
  const { locale, setLocale } = useLocale();
  const options = [
    { value: "fr", label: "FR" },
    { value: "ar", label: "عربي" },
    { value: "en", label: "EN" },
  ] as const;
  return (
    <div
      className="flex items-center rounded-lg border border-[var(--ds-border-default)] bg-[var(--ds-bg-surface)] p-0.5"
      role="group"
      aria-label="Langue / اللغة / Language"
      data-i18n-skip=""
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={locale === option.value}
          lang={option.value === "ar" ? "ar" : undefined}
          style={option.value === "ar" ? { fontFamily: "var(--ds-font-arabic)" } : undefined}
          onClick={() => setLocale(option.value)}
          className={`min-h-9 rounded-md px-2 text-xs font-bold transition-colors ${
            locale === option.value
              ? "bg-[var(--ds-accent)] text-[var(--ds-accent-on)]"
              : "text-[var(--ds-text-secondary)] hover:bg-[var(--ds-bg-hover)]"
          }`}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export default function OnboardingWizard({
  initialShopName,
  initialOwnerName,
  initialEmail,
  initialPhone,
  initialWilaya,
  initialAddress,
  initialInstagram,
  initialFacebook,
  initialRegimeFiscal,
  initialStructureMode,
  demoPreviewOnly = false,
}: OnboardingWizardInitialProps) {
  const router = useRouter();
  const { locale } = useLocale();
  const wizLocale: WizardLocale = locale === "ar" ? "ar" : locale === "en" ? "en" : "fr";
  const catLocale: CatalogueLocale = wizLocale;
  const copy = WIZARD_COPY[wizLocale];
  const pick = (fr: string, ar: string, en: string) =>
    wizLocale === "ar" ? ar : wizLocale === "en" ? en : fr;

  const [step, setStep] = useState<WizardStep>(1);
  const [maxReachedStep, setMaxReachedStep] = useState<WizardStep>(1);
  const [nomBoutique, setNomBoutique] = useState(initialShopName);
  const [wilaya, setWilaya] = useState(initialWilaya || "16");
  const [telephone, setTelephone] = useState(initialPhone);
  const [structureMode, setStructureMode] = useState<StructureMode>(
    initialStructureMode === "multi" ? "multi" : "mono",
  );
  const [showMoreInfo, setShowMoreInfo] = useState(false);
  const [adresse, setAdresse] = useState(initialAddress);
  const [instagramHandle, setInstagramHandle] = useState(initialInstagram);
  const [facebookPage, setFacebookPage] = useState(initialFacebook);
  const [regimeFiscal, setRegimeFiscal] = useState<RegimeFiscalOnboarding>(
    initialRegimeFiscal === "REEL" ? "REEL" : "IFU",
  );
  const [metiers, setMetiers] = useState<PackCode[]>(["PM"]);
  const [excludedFamilies, setExcludedFamilies] = useState<string[]>([]);
  const [showFamilies, setShowFamilies] = useState(false);
  const [stockDepart, setStockDepart] = useState(true);
  const [pinPatron, setPinPatron] = useState("");
  const [pinSkippedNote, setPinSkippedNote] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [demoPreviewResult, setDemoPreviewResult] = useState<{
    shopName: string;
    materialsCount: number;
    recipesTotalCount: number;
  } | null>(null);
  const [pending, startTransition] = useTransition();

  const preview = useMemo(
    () => computeCatalogPreview(metiers, excludedFamilies, catLocale),
    [metiers, excludedFamilies, catLocale],
  );
  const selectedWilayaLabel = useMemo(() => {
    const found = WILAYAS_DZ.find(
      (item) => item.code === wilaya || wilaya.startsWith(`${item.code} `),
    );
    return found ? formatWilayaLabel(found, wizLocale) : wilaya;
  }, [wilaya, wizLocale]);
  const tradesSummaryText = useMemo(() => {
    const names: Record<PackCode, string> = {
      PM: copy.step2.patisserieTitle,
      PT: pick("Gâteaux Traditionnels", "حلويات تقليدية", "Algerian Sweets"),
      V: copy.step2.viennoiserieTitle,
      B: copy.step2.boulangerieTitle,
      C: copy.step2.cakeTitle,
    };
    return metiers.map((metier) => names[metier]).join(" · ");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [metiers, copy.step2, wizLocale]);

  function currentPayload() {
    return {
      nomBoutique,
      wilaya,
      telephone,
      adresse,
      regimeFiscal,
      structureMode,
      metiers,
      excludedFamilies,
      stockDepart,
      pinPatron,
      instagramHandle,
      facebookPage,
      nomProprietaire: initialOwnerName,
      locale: wizLocale,
    };
  }

  function goToStep(target: WizardStep) {
    setErrorMsg(null);
    setStep(target);
    setMaxReachedStep((current) => (target > current ? target : current));
  }

  function handleNext() {
    setErrorMsg(null);
    if (step === 1) {
      const check = validateOnboardingInput(currentPayload(), wizLocale);
      if (!check.ok && check.step === 1) {
        setErrorMsg(check.error);
        return;
      }
      goToStep(2);
      return;
    }
    if (step === 2) {
      if (metiers.length === 0) {
        const check = validateOnboardingInput({ ...currentPayload(), metiers: [] }, wizLocale);
        if (!check.ok) setErrorMsg(check.error);
        return;
      }
      goToStep(3);
      return;
    }
    if (step === 3) goToStep(4);
  }

  function handleBack() {
    setErrorMsg(null);
    if (step > 1) setStep((step - 1) as WizardStep);
  }

  function handleLaunchShop() {
    setErrorMsg(null);
    setDemoPreviewResult(null);
    const payload = currentPayload();
    const validated = validateOnboardingInput(payload, wizLocale);
    if (!validated.ok) {
      setErrorMsg(validated.error);
      if (validated.step !== step) setStep(validated.step);
      return;
    }

    if (demoPreviewOnly) {
      setDemoPreviewResult({
        shopName: validated.data.nomBoutique,
        materialsCount: preview.materialsCount,
        recipesTotalCount: preview.recipesTotalCount,
      });
      return;
    }

    startTransition(async () => {
      try {
        const result = await finaliserOnboardingCompletAction(payload);
        if (result.erreur) {
          setErrorMsg(result.erreur);
          return;
        }
        router.replace(result.redirectTo ?? "/tableau-de-bord");
        router.refresh();
      } catch (ignoredErr) {
        logIgnoredError("onboarding-wizard-submit", ignoredErr);
        setErrorMsg(
          pick(
            "Pas de connexion internet pour le moment. Réessayez dans un instant.",
            "لا يوجد اتصال بالإنترنت حالياً. أعد المحاولة بعد قليل.",
            "No internet connection right now. Please try again shortly.",
          ),
        );
      }
    });
  }

  const progressPct = (step / 4) * 100;
  const hasPM = metiers.includes("PM");
  const hasPT = metiers.includes("PT");

  return (
    <div data-i18n-skip="" className="flex min-h-screen flex-col bg-[var(--ds-bg-canvas)] text-[var(--ds-text-primary)]">
      <header className="w-full border-b border-[var(--ds-border-subtle)] bg-[var(--ds-bg-surface)]">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--ds-accent)] text-[var(--ds-accent-on)] shadow-xs">
              <Icon name="logo" size={22} />
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="whitespace-nowrap text-base font-bold tracking-tight">PâtisGest</span>
                {initialEmail ? (
                  <span className="hidden max-w-[220px] truncate rounded-md bg-[var(--ds-bg-subtle)] px-2 py-0.5 text-xs font-medium text-[var(--ds-text-secondary)] sm:inline-block">
                    {initialOwnerName ? `${initialOwnerName} · ` : ""}{initialEmail}
                  </span>
                ) : null}
              </div>
              <p className="truncate text-xs text-[var(--ds-text-muted)]">{copy.brandTagline}</p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <WizardLanguageSelector />
            <QuickColorMode />
            {demoPreviewOnly ? (
              <Link
                href="/connexion"
                aria-label={copy.signOut}
                title={copy.signOut}
                className="inline-flex h-10 items-center justify-center rounded-lg border border-[var(--ds-border-default)] bg-[var(--ds-bg-surface)] px-3 text-xs font-semibold transition-colors hover:bg-[var(--ds-bg-hover)]"
              >
                <Icon name="logout" size={16} className="sm:hidden" />
                <span className="hidden sm:inline">{copy.signOut}</span>
              </Link>
            ) : (
              <ClientLogout
                ariaLabel={copy.signOut}
                title={copy.signOut}
                className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-[var(--ds-border-default)] bg-[var(--ds-bg-surface)] px-3 text-xs font-semibold transition-colors hover:bg-[var(--ds-bg-hover)]"
              >
                <Icon name="logout" size={16} />
                <span className="hidden sm:inline">{copy.signOut}</span>
              </ClientLogout>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col px-4 py-6 sm:px-6 sm:py-10">
        <section aria-label={copy.stepOf(step)} className="mb-6">
          <div className="mb-2 flex items-center justify-between gap-2 text-xs font-semibold text-[var(--ds-text-secondary)]">
            <span>{copy.stepOf(step)}</span>
            <span>{Math.round(progressPct)}%</span>
          </div>
          <div
            className="h-2 w-full overflow-hidden rounded-full bg-[var(--ds-bg-subtle)]"
            role="progressbar"
            aria-valuenow={step}
            aria-valuemin={1}
            aria-valuemax={4}
          >
            <div
              className="h-full rounded-full bg-[var(--ds-accent)] transition-all duration-200"
              style={{ width: `${progressPct}%` }}
            />
          </div>

          <ol className="mt-3 grid grid-cols-4 gap-2">
            {([1, 2, 3, 4] as const).map((item) => {
              const active = step === item;
              const done = step > item;
              const clickable = item <= maxReachedStep && item !== step && !pending;
              return (
                <li key={item}>
                  <button
                    type="button"
                    disabled={!clickable}
                    onClick={() => clickable && goToStep(item)}
                    aria-current={active ? "step" : undefined}
                    className={`flex w-full items-center gap-1.5 rounded-lg border px-2.5 py-2 text-start text-xs font-semibold transition-colors ${
                      active
                        ? "border-[var(--ds-accent)] bg-[var(--ds-accent-soft)] text-[var(--ds-accent)]"
                        : done
                          ? "border-[var(--ds-success-border)] bg-[var(--ds-success-soft)] text-[var(--ds-success-ink)] hover:opacity-90"
                          : "border-[var(--ds-border-subtle)] bg-[var(--ds-bg-surface)] text-[var(--ds-text-muted)]"
                    }`}
                  >
                    <span
                      className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${
                        active
                          ? "bg-[var(--ds-accent)] text-[var(--ds-accent-on)]"
                          : done
                            ? "bg-[var(--ds-success-ink)] text-white"
                            : "bg-[var(--ds-bg-subtle)] text-[var(--ds-text-muted)]"
                      }`}
                    >
                      {done ? <Icon name="check" size={12} /> : item}
                    </span>
                    <span className="hidden truncate sm:inline">{copy.steps[item]}</span>
                  </button>
                </li>
              );
            })}
          </ol>
        </section>

        <section className="rounded-2xl border border-[var(--ds-border-subtle)] bg-[var(--ds-bg-surface)] p-5 shadow-sm sm:p-8">
          {errorMsg ? (
            <div role="alert" className="mb-5 flex items-start gap-2.5 rounded-xl border border-[var(--ds-danger-border)] bg-[var(--ds-danger-soft)] px-4 py-3 text-sm font-medium text-[var(--ds-danger-ink)]">
              <Icon name="alert" size={18} className="mt-0.5 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          ) : null}

          {demoPreviewResult ? (
            <div role="status" className="mb-5 flex flex-col gap-3 rounded-xl border border-[var(--ds-success-border)] bg-[var(--ds-success-soft)] p-4 text-sm font-medium text-[var(--ds-success-ink)]">
              <div className="flex items-start gap-2">
                <Icon name="check" size={18} className="mt-0.5 shrink-0" />
                <span>
                  {pick(
                    `Aperçu validé pour « ${demoPreviewResult.shopName} » (${demoPreviewResult.materialsCount} ingrédients · ${demoPreviewResult.recipesTotalCount} recettes).`,
                    `اكتملت معاينة افتتاح «${demoPreviewResult.shopName}» (${demoPreviewResult.materialsCount} مكوّن · ${demoPreviewResult.recipesTotalCount} وصفة).`,
                    `Preview complete for "${demoPreviewResult.shopName}" (${demoPreviewResult.materialsCount} ingredients · ${demoPreviewResult.recipesTotalCount} recipes).`,
                  )}
                </span>
              </div>
              <div>
                <Link href="/connexion" className="inline-flex h-10 items-center justify-center rounded-lg bg-[var(--ds-accent)] px-4 text-xs font-semibold text-[var(--ds-accent-on)] hover:bg-[var(--ds-accent-hover)]">
                  {pick("Aller à la connexion", "العودة لتسجيل الدخول", "Go to sign in")}
                </Link>
              </div>
            </div>
          ) : null}

          {step === 1 ? (
            <div className="space-y-6">
              <div>
                <h1 className="text-xl font-bold tracking-tight sm:text-2xl">{copy.step1.title}</h1>
                <p className="mt-1 text-sm text-[var(--ds-text-secondary)]">{copy.step1.subtitle}</p>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label htmlFor="wiz-shop-name" className={labelClass}>{copy.step1.shopNameLabel} *</label>
                  <input
                    id="wiz-shop-name"
                    type="text"
                    required
                    maxLength={100}
                    value={nomBoutique}
                    onChange={(event) => setNomBoutique(event.target.value)}
                    placeholder={copy.step1.shopNamePlaceholder}
                    className={inputClass}
                  />
                </div>
                <div>
                  <label htmlFor="wiz-wilaya" className={labelClass}>{copy.step1.wilayaLabel} *</label>
                  <select
                    id="wiz-wilaya"
                    value={wilaya}
                    onChange={(event) => setWilaya(event.target.value)}
                    className={inputClass}
                  >
                    {WILAYAS_DZ.map((item) => (
                      <option key={item.code} value={item.code}>{formatWilayaLabel(item, wizLocale)}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="wiz-phone" className={labelClass}>{copy.step1.phoneLabel}</label>
                  <input
                    id="wiz-phone"
                    type="tel"
                    maxLength={40}
                    value={telephone}
                    onChange={(event) => setTelephone(event.target.value)}
                    placeholder={copy.step1.phonePlaceholder}
                    dir="ltr"
                    className={inputClass}
                  />
                </div>
              </div>

              <div>
                <p className="mb-2 text-sm font-semibold">{copy.step1.orgLabel}</p>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <OptionCard
                    title={copy.step1.monoTitle}
                    description={copy.step1.monoDesc}
                    icon="store"
                    selected={structureMode === "mono"}
                    onToggle={() => setStructureMode("mono")}
                  />
                  <OptionCard
                    title={copy.step1.multiTitle}
                    description={copy.step1.multiDesc}
                    icon="transfer"
                    selected={structureMode === "multi"}
                    onToggle={() => setStructureMode("multi")}
                  />
                </div>
              </div>

              <div className="rounded-xl border border-[var(--ds-border-subtle)] bg-[var(--ds-bg-subtle)]/50">
                <button
                  type="button"
                  aria-expanded={showMoreInfo}
                  aria-controls="wiz-more-info"
                  onClick={() => setShowMoreInfo((value) => !value)}
                  className="flex w-full items-center justify-between px-4 py-3 text-sm font-semibold text-[var(--ds-text-secondary)] hover:text-[var(--ds-text-primary)]"
                >
                  <span>{copy.step1.moreInfoToggle}</span>
                  <Icon name="down" size={18} className={`transition-transform duration-150 ${showMoreInfo ? "rotate-180" : ""}`} />
                </button>
                {showMoreInfo ? (
                  <div id="wiz-more-info" className="grid grid-cols-1 gap-4 border-t border-[var(--ds-border-subtle)] p-4 sm:grid-cols-2">
                    <div className="sm:col-span-2">
                      <label htmlFor="wiz-address" className="mb-1 block text-xs font-semibold text-[var(--ds-text-secondary)]">{copy.step1.addressLabel}</label>
                      <input id="wiz-address" type="text" maxLength={200} value={adresse} onChange={(event) => setAdresse(event.target.value)} placeholder={copy.step1.addressPlaceholder} className={inputClass} />
                    </div>
                    <div>
                      <label htmlFor="wiz-instagram" className="mb-1 block text-xs font-semibold text-[var(--ds-text-secondary)]">{copy.step1.instagramLabel}</label>
                      <input id="wiz-instagram" type="text" maxLength={80} value={instagramHandle} onChange={(event) => setInstagramHandle(event.target.value)} placeholder={copy.step1.instagramPlaceholder} dir="ltr" className={inputClass} />
                    </div>
                    <div>
                      <label htmlFor="wiz-facebook" className="mb-1 block text-xs font-semibold text-[var(--ds-text-secondary)]">{copy.step1.facebookLabel}</label>
                      <input id="wiz-facebook" type="text" maxLength={160} value={facebookPage} onChange={(event) => setFacebookPage(event.target.value)} placeholder={copy.step1.facebookPlaceholder} className={inputClass} />
                    </div>
                    <div className="sm:col-span-2">
                      <span className="mb-1.5 block text-xs font-semibold text-[var(--ds-text-secondary)]">{copy.step1.regimeLabel}</span>
                      <div className="grid grid-cols-2 gap-2.5">
                        {(["IFU", "REEL"] as const).map((regime) => (
                          <button
                            key={regime}
                            type="button"
                            aria-pressed={regimeFiscal === regime}
                            onClick={() => setRegimeFiscal(regime)}
                            className={`min-h-10 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors ${
                              regimeFiscal === regime
                                ? "border-[var(--ds-accent)] bg-[var(--ds-accent-soft)] text-[var(--ds-accent)]"
                                : "border-[var(--ds-border-default)] bg-[var(--ds-bg-surface)] text-[var(--ds-text-secondary)]"
                            }`}
                          >
                            {regime === "IFU" ? copy.step1.ifuLabel : copy.step1.reelLabel}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                ) : null}
              </div>
            </div>
          ) : null}

          {step === 2 ? (
            <div className="space-y-6">
              <div>
                <h1 className="text-xl font-bold tracking-tight sm:text-2xl">{copy.step2.title}</h1>
                <p className="mt-1 text-sm text-[var(--ds-text-secondary)]">{copy.step2.subtitle}</p>
              </div>
              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                <div className={`flex flex-col rounded-xl border p-4 transition-all ${hasPM ? "border-[var(--ds-accent)] bg-[var(--ds-accent-soft)]/70 ring-1 ring-[var(--ds-accent)]" : "border-[var(--ds-border-default)] bg-[var(--ds-bg-surface)]"}`}>
                  <OptionCard
                    title={copy.step2.patisserieTitle}
                    description={copy.step2.patisserieDesc}
                    icon="guide"
                    selected={hasPM}
                    onToggle={() => setMetiers((current) => toggleWizardMetier(current, "PM"))}
                    framed={false}
                  />
                  <label className="mt-3 flex cursor-pointer items-start gap-2.5 rounded-lg border border-[var(--ds-border-subtle)] bg-[var(--ds-bg-surface)] p-2.5 transition-colors hover:bg-[var(--ds-bg-subtle)]">
                    <input
                      type="checkbox"
                      checked={hasPT}
                      onChange={() => setMetiers((current) => toggleWizardMetier(current, "PT"))}
                      className="mt-0.5 h-4 w-4 accent-[var(--ds-accent)]"
                    />
                    <span className="text-xs leading-snug">
                      <strong className="block font-semibold">{copy.step2.tradLabel}</strong>
                      <span className="text-[var(--ds-text-muted)]">{copy.step2.tradExamples}</span>
                    </span>
                  </label>
                </div>
                <OptionCard title={copy.step2.viennoiserieTitle} description={copy.step2.viennoiserieDesc} icon="logo" selected={metiers.includes("V")} onToggle={() => setMetiers((current) => toggleWizardMetier(current, "V"))} />
                <OptionCard title={copy.step2.boulangerieTitle} description={copy.step2.boulangerieDesc} icon="grain" selected={metiers.includes("B")} onToggle={() => setMetiers((current) => toggleWizardMetier(current, "B"))} />
                <OptionCard title={copy.step2.cakeTitle} description={copy.step2.cakeDesc} icon="cake" selected={metiers.includes("C")} onToggle={() => setMetiers((current) => toggleWizardMetier(current, "C"))} />
              </div>
            </div>
          ) : null}

          {step === 3 ? (
            <div className="space-y-6">
              <div>
                <h1 className="text-xl font-bold tracking-tight sm:text-2xl">{copy.step3.title}</h1>
                <p className="mt-1 text-sm text-[var(--ds-text-secondary)]">{copy.step3.subtitle}</p>
              </div>

              <div data-testid="catalog-live-counter" className="flex items-start gap-3 rounded-xl border border-[var(--ds-accent-border)] bg-[var(--ds-accent-soft)] p-4 text-sm font-semibold text-[var(--ds-accent)]" aria-live="polite">
                <Icon name="book" size={20} className="mt-0.5 shrink-0" />
                <span>{copy.step3.countSummary(preview.materialsCount, preview.recipesTotalCount)}</span>
              </div>

              <div className="rounded-xl border border-[var(--ds-border-subtle)] bg-[var(--ds-bg-subtle)]/50">
                <button
                  type="button"
                  aria-expanded={showFamilies}
                  aria-controls="wiz-families"
                  onClick={() => setShowFamilies((value) => !value)}
                  className="flex w-full items-center justify-between px-4 py-3 text-sm font-semibold text-[var(--ds-text-secondary)] hover:text-[var(--ds-text-primary)]"
                >
                  <span>{copy.step3.filterFamiliesToggle}</span>
                  <Icon name="down" size={18} className={`transition-transform duration-150 ${showFamilies ? "rotate-180" : ""}`} />
                </button>
                {showFamilies ? (
                  <div id="wiz-families" className="grid grid-cols-1 gap-2 border-t border-[var(--ds-border-subtle)] p-4 sm:grid-cols-2">
                    {preview.availableFamilies.map((family) => {
                      const checked = preview.activeFamilyIds.includes(family.id);
                      return (
                        <label key={family.id} className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-[var(--ds-border-subtle)] bg-[var(--ds-bg-surface)] px-3 py-2 text-xs font-medium hover:bg-[var(--ds-bg-subtle)]">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => setExcludedFamilies((current) => toggleFamilyExclusion(metiers, current, family.id))}
                            className="h-4 w-4 shrink-0 accent-[var(--ds-accent)]"
                          />
                          <span>{family[wizLocale]}</span>
                        </label>
                      );
                    })}
                  </div>
                ) : null}
              </div>

              <div>
                <p className="mb-2 text-sm font-semibold">{copy.step3.stockModeLabel}</p>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <OptionCard title={copy.step3.stockReadyTitle} description={copy.step3.stockReadyDesc} icon="box" selected={stockDepart} onToggle={() => setStockDepart(true)} />
                  <OptionCard title={copy.step3.stockZeroTitle} description={copy.step3.stockZeroDesc} icon="layers" selected={!stockDepart} onToggle={() => setStockDepart(false)} />
                </div>
              </div>
              <p className="text-xs leading-relaxed text-[var(--ds-text-muted)]">{copy.step3.pricesNote}</p>
            </div>
          ) : null}

          {step === 4 ? (
            <div className="space-y-6">
              <div>
                <h1 className="text-xl font-bold tracking-tight sm:text-2xl">{copy.step4.title}</h1>
                <p className="mt-1 text-sm text-[var(--ds-text-secondary)]">{copy.step4.subtitle}</p>
              </div>

              <dl className="divide-y divide-[var(--ds-border-subtle)] rounded-xl border border-[var(--ds-border-subtle)] bg-[var(--ds-bg-subtle)]/40 text-sm">
                <SummaryRow label={copy.step4.summaryShop} value={`${nomBoutique.trim() || "—"} · ${structureMode === "multi" ? copy.step1.multiTitle : copy.step1.monoTitle}`} />
                <SummaryRow label={copy.step4.summaryWilaya} value={selectedWilayaLabel} />
                <SummaryRow label={copy.step4.summaryTrades} value={tradesSummaryText} />
                <SummaryRow label={copy.step4.summaryCatalog} value={copy.step4.summaryCatalogValue(preview.materialsCount, preview.recipesTotalCount)} accent />
              </dl>

              <div className="rounded-xl border border-[var(--ds-border-subtle)] bg-[var(--ds-bg-surface)] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label htmlFor="wiz-pin-patron" className="flex items-center gap-2 text-sm font-semibold">
                    <Icon name="shield" size={17} className="text-[var(--ds-accent)]" />
                    {copy.step4.pinLabel}
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setPinPatron("");
                      setPinSkippedNote(true);
                      setErrorMsg(null);
                    }}
                    className="text-xs font-semibold text-[var(--ds-accent)] underline underline-offset-4 hover:text-[var(--ds-accent-hover)]"
                  >
                    {copy.step4.pinLaterLink}
                  </button>
                </div>
                <input
                  id="wiz-pin-patron"
                  type="password"
                  inputMode="numeric"
                  autoComplete="new-password"
                  maxLength={8}
                  value={pinPatron}
                  onChange={(event) => {
                    setPinSkippedNote(false);
                    setPinPatron(event.target.value.replace(/\D/g, "").slice(0, 8));
                  }}
                  placeholder={copy.step4.pinPlaceholder}
                  dir="ltr"
                  className={`${inputClass} mt-2.5 tracking-widest sm:max-w-xs`}
                />
                <p className="mt-1.5 text-xs text-[var(--ds-text-muted)]">
                  {pinSkippedNote ? copy.step4.pinLaterLink : copy.step4.pinHelp}
                </p>
              </div>
            </div>
          ) : null}

          <div className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--ds-border-subtle)] pt-5">
            {step > 1 ? (
              <button type="button" disabled={pending} onClick={handleBack} className="inline-flex h-11 items-center justify-center rounded-xl border border-[var(--ds-border-default)] bg-[var(--ds-bg-surface)] px-5 text-sm font-semibold transition-colors hover:bg-[var(--ds-bg-hover)] disabled:opacity-50">
                {copy.nav.back}
              </button>
            ) : <span />}

            {step < 4 ? (
              <button type="button" onClick={handleNext} className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-[var(--ds-accent)] px-6 text-sm font-semibold text-[var(--ds-accent-on)] transition-colors hover:bg-[var(--ds-accent-hover)]">
                <span>{copy.nav.next}</span>
                <Icon name="arrow" size={16} />
              </button>
            ) : (
              <button type="button" disabled={pending} onClick={handleLaunchShop} className="inline-flex h-12 min-w-0 items-center justify-center gap-2.5 rounded-xl bg-[var(--ds-accent)] px-5 text-sm font-bold text-[var(--ds-accent-on)] shadow-sm transition-colors hover:bg-[var(--ds-accent-hover)] disabled:opacity-60 sm:min-w-[200px] sm:px-6">
                {pending ? (
                  <>
                    <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden="true" />
                    <span>{copy.step4.submittingCta}</span>
                  </>
                ) : (
                  <>
                    <Icon name="store" size={18} />
                    <span>{copy.step4.submitCta}</span>
                  </>
                )}
              </button>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
