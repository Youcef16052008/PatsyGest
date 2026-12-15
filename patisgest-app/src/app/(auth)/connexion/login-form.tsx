"use client";

import { useActionState, useId, useRef, useState, type KeyboardEvent } from "react";
import { login } from "@/lib/actions-auth";
import { creerComptePatisserie, type LicenceActionState } from "@/lib/actions-licence";
import { paiementActif } from "@/lib/licence-mode";
import { resolveNextTabId } from "@/lib/ui-tabs";
import { useAppearance } from "@/components/appearance";
import { useLocale } from "@/components/locale-provider";
import {
  computeSegmentedThumb,
  evaluatePasswordStrength,
  isValidEmailFormat,
  type PasswordStrengthResult,
} from "@/lib/maison-pistache";

type AuthMode = "signin" | "signup";

const STRENGTH_DISPLAY: Record<PasswordStrengthResult["label"], { fr: string; ar: string; en: string }> = {
  Empty: { fr: "Vide", ar: "فارغ", en: "Empty" },
  "Berry Weak": { fr: "Faible", ar: "ضعيف", en: "Weak" },
  "Compote Fair": { fr: "Moyen", ar: "متوسط", en: "Fair" },
  "Mint Good": { fr: "Bon", ar: "جيد", en: "Good" },
  "Pistachio Strong": { fr: "Solide", ar: "قوي", en: "Strong" },
};

function EyeIcon({ visible }: { visible: boolean }) {
  return visible ? (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3 3l18 18" />
      <path d="M10.58 10.58A2 2 0 0 0 13.42 13.42" />
      <path d="M9.88 5.09A10.94 10.94 0 0 1 12 4.91c5 0 9.27 3.11 11 7.09a11.78 11.78 0 0 1-4.18 5.19" />
      <path d="M6.61 6.61A11.83 11.83 0 0 0 1 12c1.73 3.98 6 7.09 11 7.09a10.94 10.94 0 0 0 3.12-.46" />
    </svg>
  ) : (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M1 12s4.27-7.09 11-7.09S23 12 23 12s-4.27 7.09-11 7.09S1 12 1 12Z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

function CheckIcon({ size = 14 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <polyline points="20 6 9 17 4 12" />
    </svg>
  );
}

export default function LoginForm({
  initialEmail = "",
  switchedAccount = false,
}: {
  initialEmail?: string;
  switchedAccount?: boolean;
}) {
  const { mode: colorMode } = useAppearance();
  const { locale } = useLocale();
  const isAr = locale === "ar";
  const isEn = locale === "en";
  const pick = (fr: string, ar: string, en: string) => (isAr ? ar : isEn ? en : fr);

  const [authMode, setAuthMode] = useState<AuthMode>("signin");
  const [email, setEmail] = useState(initialEmail);
  const [password, setPassword] = useState("");
  const [shopName, setShopName] = useState("");
  const [ownerName, setOwnerName] = useState("");
  const [phone, setPhone] = useState("");
  const [passwordVisible, setPasswordVisible] = useState(false);

  const [loginState, loginAction, loginPending] = useActionState(login, { erreur: "" });
  const [signupState, signupAction, signupPending] = useActionState(
    creerComptePatisserie,
    {} as LicenceActionState,
  );

  const tabRefs = useRef<Record<AuthMode, HTMLButtonElement | null>>({
    signin: null,
    signup: null,
  });

  const baseId = useId();
  const abonnement = paiementActif();

  const authTabs: Array<{ id: AuthMode; label: string }> = [
    { id: "signin", label: pick("Connexion", "تسجيل الدخول", "Sign in") },
    { id: "signup", label: pick("Créer un compte", "إنشاء حساب", "Create account") },
  ];

  const isSignup = authMode === "signup";
  const activeIndex = isSignup ? 1 : 0;
  const isRtl = isAr;
  const thumb = computeSegmentedThumb(activeIndex, authTabs.length, isRtl);

  function handleTabKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    const nextId = resolveNextTabId(authTabs, authMode, event.key, isRtl ? "rtl" : "ltr");
    if (nextId !== "signin" && nextId !== "signup") return;
    event.preventDefault();
    setAuthMode(nextId);
    tabRefs.current[nextId]?.focus();
  }

  const emailVerified = isValidEmailFormat(email);
  const strength = evaluatePasswordStrength(password);
  const strengthText = STRENGTH_DISPLAY[strength.label][isAr ? "ar" : isEn ? "en" : "fr"];
  const activeBarColor =
    colorMode === "dark" ? strength.barColorDark : strength.barColorLight;

  const isSignupReadyVerified =
    isSignup &&
    !signupState.succes &&
    emailVerified &&
    strength.score >= 3 &&
    shopName.trim().length >= 2 &&
    ownerName.trim().length >= 2;

  const isPending = isSignup ? signupPending : loginPending;
  const activeError = isSignup ? signupState.erreur : loginState.erreur;

  const shopId = `${baseId}-shop`;
  const ownerId = `${baseId}-owner`;
  const phoneId = `${baseId}-phone`;
  const emailId = `${baseId}-email`;
  const passId = `${baseId}-password`;
  const strengthId = `${baseId}-strength`;

  return (
    <div className="mp-form">
      {switchedAccount && (
        <div role="status" className="mp-verified-card">
          <span className="mp-verified-badge" aria-hidden="true">
            <CheckIcon size={15} />
          </span>
          <div className="mp-verified-body">
            <span className="mp-verified-kicker">
              {pick("SESSION PROPRIÉTAIRE FERMÉE", "تم إغلاق جلسة المالك", "OWNER SESSION SIGNED OUT")}
            </span>
            <p className="mp-verified-text">
              {pick(
                "Votre session Propriétaire a été déconnectée de ce poste. Connectez-vous maintenant avec les identifiants du compte employé.",
                "تم تسجيل خروج جلسة المالك من هذا الجهاز. يمكنك الآن تسجيل الدخول بحساب الموظف.",
                "Your Owner session has been signed out on this terminal. Sign in now with the staff account credentials.",
              )}
            </p>
          </div>
        </div>
      )}
      {/* Spring-gliding Segmented Tabs with WAI-ARIA keyboard navigation */}
      <div
        role="tablist"
        aria-label={pick("Connexion ou création de compte", "تسجيل الدخول أو إنشاء حساب", "Sign in or create account")}
        className="mp-segmented"
      >
        <span
          aria-hidden="true"
          className="mp-segmented-thumb"
          style={{
            ["--mp-thumb-x" as string]: `${thumb.translateXPercent}%`,
          }}
        />
        {authTabs.map((tab) => {
          const selected = tab.id === authMode;
          return (
            <button
              key={tab.id}
              ref={(el) => {
                tabRefs.current[tab.id] = el;
              }}
              id={`mp-tab-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls="mp-auth-tabpanel"
              tabIndex={selected ? 0 : -1}
              onClick={() => setAuthMode(tab.id)}
              onKeyDown={handleTabKeyDown}
              className="mp-segmented-tab"
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Unified form with smooth CSS grid accordion transitions */}
      <form
        id="mp-auth-tabpanel"
        role="tabpanel"
        aria-labelledby={`mp-tab-${authMode}`}
        action={isSignup ? signupAction : loginAction}
        className="mp-form"
      >
        {/* Create Account accordion block */}
        <div
          className="mp-accordion"
          data-open={isSignup ? "true" : "false"}
          aria-hidden={!isSignup}
        >
          <div className="mp-accordion-inner">
            <p className="mp-signup-banner">
              {abonnement ? (
                isAr ? (
                  <>
                    <strong>90 يوماً تجربة مجانية كاملة</strong> لمحل الحلويات الخاص بك — دون بطاقة بنكية.
                  </>
                ) : isEn ? (
                  <>
                    <strong>90-day full free trial</strong> included for your bakery — no credit card required.
                  </>
                ) : (
                  <>
                    <strong>90 jours d’essai complet</strong> inclus pour votre pâtisserie — sans
                    carte bancaire.
                  </>
                )
              ) : isAr ? (
                <>
                  إنشاء فضاء عمل <strong>مجاني وغير محدود</strong> للمخبر ومحلاتك.
                </>
              ) : isEn ? (
                <>
                  <strong>Free unlimited workspace</strong> setup for your kitchen lab and retail shops.
                </>
              ) : (
                <>
                  Création d’espace <strong>gratuite et illimitée</strong> pour votre laboratoire et
                  vos boutiques.
                </>
              )}
            </p>

            <div className="mp-field-row">
              <div className="mp-field">
                <label htmlFor={shopId} className="mp-label">
                  {pick("Nom de la pâtisserie", "اسم محل الحلويات", "Bakery name")}
                </label>
                <input
                  id={shopId}
                  name="nomEtablissement"
                  value={shopName}
                  onChange={(e) => setShopName(e.target.value)}
                  disabled={!isSignup}
                  required={isSignup}
                  tabIndex={isSignup ? 0 : -1}
                  maxLength={100}
                  placeholder={pick("Ex. Maison Pistache", "مثال: دار الفستق", "e.g. Maison Pistache")}
                  className="mp-input"
                />
              </div>

              <div className="mp-field">
                <label htmlFor={ownerId} className="mp-label">
                  {pick("Chef / Propriétaire", "الشيف / المالك", "Chef / Owner")}
                </label>
                <input
                  id={ownerId}
                  name="nomProprietaire"
                  value={ownerName}
                  onChange={(e) => setOwnerName(e.target.value)}
                  disabled={!isSignup}
                  required={isSignup}
                  tabIndex={isSignup ? 0 : -1}
                  maxLength={100}
                  placeholder={pick("Ex. Amina Benali", "مثال: أمينة بن علي", "e.g. Amina Benali")}
                  className="mp-input"
                />
              </div>
            </div>

            <div className="mp-field">
              <div className="mp-label-row">
                <label htmlFor={phoneId} className="mp-label">
                  {pick("Téléphone (SMS / WhatsApp)", "الهاتف (SMS / واتساب)", "Phone (SMS / WhatsApp)")}
                </label>
                <span className="mp-optional">{pick("OPTIONNEL", "اختياري", "OPTIONAL")}</span>
              </div>
              <input
                id={phoneId}
                name="telephone"
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                disabled={!isSignup}
                tabIndex={isSignup ? 0 : -1}
                maxLength={40}
                placeholder="0550 00 00 00"
                className="mp-input"
              />
            </div>
          </div>
        </div>

        {/* Shared Email Field with live verified checkmark */}
        <div className="mp-field">
          <div className="mp-label-row">
            <label htmlFor={emailId} className="mp-label">
              {pick("Adresse e-mail", "البريد الإلكتروني", "Email address")}
            </label>
            {emailVerified && (
              <span className="mp-optional" style={{ color: "var(--mp-mint-ink)" }}>
                {pick("FORMAT VALIDE", "صيغة صحيحة", "VALID FORMAT")}
              </span>
            )}
          </div>
          <div className="mp-input-wrap">
            <input
              id={emailId}
              name="email"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="atelier@maisonpistache.dz"
              required
              className="mp-input mp-input-with-icon"
            />
            {emailVerified && (
              <span
                className="mp-input-verified-icon"
                aria-label={pick("Adresse e-mail valide", "بريد إلكتروني صالح", "Valid email address")}
              >
                <CheckIcon size={13} />
              </span>
            )}
          </div>
        </div>

        {/* Shared Password Field with accessible visibility toggle */}
        <div className="mp-field">
          <label htmlFor={passId} className="mp-label">
            {pick("Mot de passe", "كلمة المرور", "Password")}
          </label>
          <div className="mp-input-wrap">
            <input
              id={passId}
              name="motdepasse"
              type={passwordVisible ? "text" : "password"}
              autoComplete={isSignup ? "new-password" : "current-password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={
                isSignup
                  ? pick("8 caractères minimum", "8 أحرف على الأقل", "At least 8 characters")
                  : pick("Votre mot de passe", "كلمة المرور الخاصة بك", "Your password")
              }
              minLength={isSignup ? 8 : undefined}
              aria-describedby={isSignup ? strengthId : undefined}
              required
              className="mp-input mp-input-with-icon"
            />
            <button
              type="button"
              className="mp-eye-btn"
              onClick={() => setPasswordVisible((prev) => !prev)}
              aria-label={
                passwordVisible
                  ? pick("Masquer le mot de passe", "إخفاء كلمة المرور", "Hide password")
                  : pick("Afficher le mot de passe", "إظهار كلمة المرور", "Show password")
              }
              aria-pressed={passwordVisible}
            >
              <EyeIcon visible={passwordVisible} />
            </button>
          </div>

          {/* Berry-to-Pistachio Password Strength Meter (accordion in signup mode) */}
          <div
            className="mp-accordion"
            data-open={isSignup ? "true" : "false"}
            aria-hidden={!isSignup}
          >
            <div className="mp-accordion-inner">
              <div
                id={strengthId}
                className="mp-strength-box"
                data-testid="password-strength-meter"
                aria-live="polite"
              >
                <div className="mp-strength-head">
                  <span className="mp-strength-caption">
                    {pick("Sécurité du mot de passe", "قوة كلمة المرور", "Password strength")}
                  </span>
                  <span
                    className="mp-strength-tag"
                    style={{
                      color: strength.score === 0 ? "var(--mp-subtle)" : activeBarColor,
                    }}
                  >
                    {strengthText}
                  </span>
                </div>

                <div className="mp-strength-bars" aria-hidden="true">
                  {[1, 2, 3, 4].map((step) => {
                    const filled = strength.score >= step;
                    return (
                      <span
                        key={step}
                        className="mp-strength-bar"
                        style={{
                          backgroundColor: filled ? activeBarColor : undefined,
                        }}
                      />
                    );
                  })}
                </div>

                <div className="mp-strength-checks">
                  <span
                    className="mp-strength-check"
                    data-met={strength.checks.length ? "true" : "false"}
                  >
                    <CheckIcon size={11} /> {pick("8+ car.", "8+ أحرف", "8+ chars")}
                  </span>
                  <span
                    className="mp-strength-check"
                    data-met={strength.checks.mixedCase ? "true" : "false"}
                  >
                    <CheckIcon size={11} /> A/a
                  </span>
                  <span
                    className="mp-strength-check"
                    data-met={strength.checks.digit ? "true" : "false"}
                  >
                    <CheckIcon size={11} /> 0–9
                  </span>
                  <span
                    className="mp-strength-check"
                    data-met={strength.checks.symbol ? "true" : "false"}
                  >
                    <CheckIcon size={11} /> !@#
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Inline Error Alert */}
        {activeError && (
          <div role="alert" className="mp-feedback mp-feedback-error">
            <span aria-hidden="true">!</span>
            <span>{activeError}</span>
          </div>
        )}

        {/* Inline Verified Confirmation State (Server success or Live verified readiness) */}
        {isSignup && signupState.succes && (
          <div
            role="status"
            className="mp-verified-card"
            data-testid="verified-confirmation"
          >
            <span className="mp-verified-badge" aria-hidden="true">
              <CheckIcon size={15} />
            </span>
            <div className="mp-verified-body">
              <span className="mp-verified-kicker">
                {pick("VÉRIFIÉ · COMPTE ACTIVÉ", "تم التحقق · الحساب مفعّل", "VERIFIED · ACCOUNT ACTIVE")}
              </span>
              <p className="mp-verified-text">{signupState.succes}</p>
            </div>
          </div>
        )}

        {isSignupReadyVerified && (
          <div
            role="status"
            className="mp-verified-card"
            data-testid="verified-confirmation"
          >
            <span className="mp-verified-badge" aria-hidden="true">
              <CheckIcon size={15} />
            </span>
            <div className="mp-verified-body">
              <span className="mp-verified-kicker">
                {pick("VÉRIFIÉ · PRÊT POUR L’ATELIER", "تم التحقق · جاهز للمخبر", "VERIFIED · READY FOR ATELIER")}
              </span>
              <p className="mp-verified-text">
                {pick(
                  `Identifiants validés et mot de passe protégé (${strengthText}). Cliquez ci-dessous pour ouvrir votre espace.`,
                  `تم التحقق من البيانات وكلمة المرور (${strengthText}). اضغط أدناه لفتح فضاء عملك.`,
                  `Credentials verified with ${strengthText.toLowerCase()} password security. Click below to open your workspace.`,
                )}
              </p>
            </div>
          </div>
        )}

        {/* Primary Pistachio Emerald CTA */}
        <button
          type="submit"
          disabled={isPending}
          aria-busy={isPending || undefined}
          className="mp-cta"
        >
          {isPending && <span className="mp-spinner" aria-hidden="true" />}
          <span>
            {isSignup
              ? signupPending
                ? pick("Préparation de votre espace…", "جاري تجهيز فضاء عملك…", "Preparing your workspace…")
                : abonnement
                  ? pick("Démarrer l’essai (90 jours)", "ابدأ التجربة المجانية (90 يوماً)", "Start 90-day free trial")
                  : pick("Créer mon espace Maison Pistache", "إنشاء فضاء العمل الخاص بي", "Create my Maison Pistache workspace")
              : loginPending
                ? pick("Connexion à l’atelier…", "جاري الدخول إلى المخبر…", "Signing in to atelier…")
                : pick("Accéder à mon atelier", "الدخول إلى المخبر", "Open my atelier")}
          </span>
        </button>
      </form>
    </div>
  );
}
