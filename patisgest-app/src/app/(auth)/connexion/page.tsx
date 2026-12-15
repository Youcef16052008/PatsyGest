import Link from "next/link";
import { demoEnabled } from "@/lib/auth";
import { quickDemoLogin } from "@/lib/actions-auth";
import { LanguageToggle, Tr } from "@/components/locale-provider";
import MaisonPistacheShowcase from "./maison-pistache-showcase";
import MaisonPistacheThemeToggle from "./theme-toggle";
import LoginForm from "./login-form";

const DEMO_ROLES = [
  { email: "amina@patisserie.dz", fr: "Essayer · Propriétaire", ar: "جرّب · المالك", en: "Try · Owner" },
  { email: "sara@patisserie.dz", fr: "Essayer · Laboratoire", ar: "جرّب · المخبر", en: "Try · Kitchen lab" },
  { email: "amine@patisserie.dz", fr: "Essayer · Vendeur", ar: "جرّب · البائع", en: "Try · Cashier" },
] as const;

export default async function ConnexionPage({
  searchParams,
}: {
  searchParams?: Promise<{ email?: string; switch?: string }>;
}) {
  const showDemo = demoEnabled();
  const params = searchParams ? await searchParams : undefined;
  const initialEmail = typeof params?.email === "string" ? params.email.trim().slice(0, 120) : "";
  const switchedAccount = params?.switch === "1";

  return (
    <>
      {/* Left Panel (~48%): Midnight Fig Dark Showcase Stage */}
      <MaisonPistacheShowcase />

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
            <MaisonPistacheThemeToggle />
          </div>
        </div>

        <section className="mp-auth-body" aria-labelledby="mp-auth-heading">
          <header className="mp-auth-header">
            <h1 id="mp-auth-heading" className="mp-auth-title">
              <Tr fr="Bienvenue à l’atelier" ar="مرحباً بك في المخبر" en="Welcome to the atelier" />
            </h1>
            <p className="mp-auth-subtitle">
              <Tr
                fr="Connectez-vous ou créez votre compte Maison Pistache pour piloter vos recettes, commandes et boutiques."
                ar="سجّل دخولك أو أنشئ حسابك لإدارة الوصفات والطلبيات والمحلات بدقة."
                en="Sign in or create your Maison Pistache account to run your recipes, custom orders, and shops."
              />
            </p>
          </header>

          <LoginForm initialEmail={initialEmail} switchedAccount={switchedAccount} />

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
          <LanguageToggle compact />
        </footer>
      </main>
    </>
  );
}
