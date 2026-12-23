import Link from "next/link";
import { redirect } from "next/navigation";
import { demoEnabled, getAuthenticatedOnboardingState, getSessionContextDetaille } from "@/lib/auth";
import { isAuthErrorCode, resolveAuthCallbackDestination } from "@/lib/onboarding-routing";
import { quickDemoLogin } from "@/lib/actions-auth";
import { LanguageToggle, Tr } from "@/components/locale-provider";
import PatisgestShowcase from "./patisgest-showcase";
import "./patisgest-showcase.css";
import "./connexion.css";
import PatisgestThemeToggle from "./theme-toggle";
import LoginForm from "./login-form";

const DEMO_ROLES = [
  { email: "amina@patisserie.dz", fr: "Essayer · Propriétaire", ar: "جرّب · المالك", en: "Try · Owner" },
  { email: "sara@patisserie.dz", fr: "Essayer · Laboratoire", ar: "جرّب · المخبر", en: "Try · Kitchen lab" },
  { email: "amine@patisserie.dz", fr: "Essayer · Vendeur", ar: "جرّب · البائع", en: "Try · Cashier" },
] as const;

export default async function ConnexionPage({
  searchParams,
}: {
  searchParams?: Promise<{
    email?: string;
    switch?: string;
    auth_error?: string;
    next?: string;
  }>;
}) {
  const showDemo = demoEnabled();
  const params = searchParams ? await searchParams : undefined;
  const initialEmail = typeof params?.email === "string" ? params.email.trim().slice(0, 120) : "";
  const switchedAccount = params?.switch === "1";
  const authErrorParam = params?.auth_error;
  const initialAuthError = isAuthErrorCode(authErrorParam) ? authErrorParam : undefined;
  const rawNext = typeof params?.next === "string" ? params.next.trim().slice(0, 200) : "";
  // Le callback revalide une seconde fois avec l'origine réelle. Ici, on évite
  // surtout de propager des valeurs manifestement externes ou dangerouses.
  const safeNextPath =
    rawNext.startsWith("/") &&
    !rawNext.startsWith("//") &&
    !rawNext.startsWith("/\\") &&
    !rawNext.includes("\\") &&
    !/[\u0000-\u001F\u007F]/.test(rawNext)
      ? rawNext
      : "";

  if (!switchedAccount && !initialAuthError) {
    const { raison: raisonSession } = await getSessionContextDetaille();
    if (raisonSession === "essai-verrouille") redirect("/tableau-de-bord");
    const onboarding = await getAuthenticatedOnboardingState();
    // En démo locale, la page sert aussi à changer de rôle de démonstration.
    if (onboarding.authenticated && onboarding.mode !== "pilote-local") {
      redirect(
        resolveAuthCallbackDestination({
          authenticated: true,
          role: onboarding.role,
          hasClient: onboarding.hasClient,
          onboardingCompleted: onboarding.onboardingCompleted,
          lookupFailed: onboarding.lookupFailed,
          nextPath: safeNextPath || null,
        }),
      );
    }
  }

  return (
    <>
      {/* Left Panel (~48%): Midnight Fig Dark Showcase Stage */}
      <PatisgestShowcase />

      {/* Right Panel (~52%): Accessible SaaS Auth Panel (Light Porcelain / Dark Midnight Fig) */}
      <main className="mp-auth-panel">
        <div className="mp-auth-topbar">
          <div className="mp-env-tag">
            <Tr fr="Espace Pâtisserie" ar="فضاء الحلويات" en="Bakery Workspace" />
            <span aria-hidden="true">·</span>
            <Tr fr="Atelier" ar="المخبر" en="Atelier" />
          </div>
          <div className="flex items-center gap-2">
            <LanguageToggle compact />
            <PatisgestThemeToggle />
          </div>
        </div>

        <section className="mp-auth-body" aria-labelledby="mp-auth-heading">
          <header className="mp-auth-header">
            <h1 id="mp-auth-heading" className="mp-auth-title">
              <Tr fr="Bienvenue sur PâtisGest" ar="مرحباً بك في PâtisGest" en="Welcome to PâtisGest" />
            </h1>
            <p className="mp-auth-subtitle">
              <Tr
                fr="Connectez-vous pour gérer votre caisse, vos commandes et votre stock."
                ar="سجّل دخولك لإدارة الكاسة والطلبيات والمخزون."
                en="Sign in to manage your register, orders, and stock."
              />
            </p>
          </header>

          <LoginForm
            initialEmail={initialEmail}
            switchedAccount={switchedAccount}
            initialAuthError={initialAuthError}
            nextPath={safeNextPath}
          />

          {showDemo && (
            <>
              <div className="mp-divider">
                <Tr fr="Accès démo instantané" ar="دخول تجريبي فوري" en="Instant demo access" />
              </div>
              <div className="mp-demo-grid">
                {DEMO_ROLES.map((role) => (
                  <form key={role.email} action={quickDemoLogin} className="contents">
                    <input type="hidden" name="email" value={role.email} />
                    <button type="submit" className="mp-ghost-btn">
                      <Tr fr={role.fr} ar={role.ar} en={role.en} />
                    </button>
                  </form>
                ))}
              </div>
            </>
          )}

        </section>

        <footer className="mp-auth-footer">
          <Link href="/estimation" className="mp-estimate-link">
            <Tr fr="Estimateur parts, moule & prix en dinars" ar="حاسبة الأطباق والأشكال والأسعار" en="Estimator: portions, mould & price" />
          </Link>
          <Tr
            fr="DONNÉES PRIVÉES · COMPTOIR HORS-LIGNE"
            ar="بيانات خاصة · كاشير يعمل بدون إنترنت"
            en="PRIVATE DATA · OFFLINE-READY POS"
          />
        </footer>
      </main>
    </>
  );
}
