import "./connexion.css";
import Link from "next/link";
import { demoEnabled } from "@/lib/auth";
import { quickDemoLogin } from "@/lib/actions-auth";
import LoginForm from "./login-form";
import MaisonPistacheShowcase from "./maison-pistache-showcase";
import MaisonPistacheThemeToggle from "./theme-toggle";

const DEMO_ROLES = [
  { email: "amina@patisserie.dz", label: "Propriétaire" },
  { email: "sara@patisserie.dz", label: "Laboratoire" },
  { email: "amine@patisserie.dz", label: "Vendeur" },
] as const;

export default function ConnexionPage() {
  const showDemo = demoEnabled();
  return <main className="mp-root">
    <MaisonPistacheShowcase />

    <section className="mp-auth-panel" aria-label="Connexion à PâtisGest">
      <header className="mp-auth-topbar"><div className="mp-env-tag"><span>Espace Pâtisserie</span><span aria-hidden="true">·</span><span>Atelier</span></div><MaisonPistacheThemeToggle /></header>
      <div className="mp-auth-body">
        <header className="mp-auth-heading"><p className="mp-kicker">MAISON PISTACHE · ATELIER</p><h1>Bienvenue à l’atelier</h1><p>Connectez-vous ou créez votre compte pour piloter vos recettes, commandes et boutiques.</p></header>
        <LoginForm />
        {showDemo && <section className="mp-demo-section" aria-labelledby="mp-demo-title"><div className="mp-divider" id="mp-demo-title">Accès démo instantané</div><div className="mp-demo-grid">{DEMO_ROLES.map((role) => <form key={role.email} action={quickDemoLogin}><input type="hidden" name="email" value={role.email} /><button type="submit" aria-label={`Essayer · ${role.label}`} className="mp-ghost-btn">{role.label}</button></form>)}</div></section>}
      </div>
      <footer className="mp-auth-footer"><span>DONNÉES PRIVÉES · COMPTOIR HORS-LIGNE</span><Link href="/estimation" className="mp-footer-direct">Calculateur parts &amp; moules (DA) →</Link><span>FR · عربي · EN</span></footer>
    </section>
  </main>;
}
