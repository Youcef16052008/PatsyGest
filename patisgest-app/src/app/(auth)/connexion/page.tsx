import Link from "next/link";
import { demoEnabled } from "@/lib/auth";
import LoginForm from "./login-form";
import { quickDemoLogin } from "@/lib/actions-auth";
import { Icon } from "@/components/workspace-icons";
import { QuickColorMode } from "@/components/appearance";

export default function ConnexionPage() {
  return <main className="pg-login">
    <section className="pg-login-brand" aria-label="PâtisGest">
      <span className="pg-brand"><span className="pg-brand-mark"><Icon name="logo" size={24}/></span><span className="pg-brand-copy"><strong>PâtisGest</strong><small>Boulangeries · Viennoiseries · Pâtisseries · Cake Shops · Algérie</small></span></span>
      <div><p className="pg-kicker">Conçu pour les artisans algériens</p><p className="pg-login-tagline">Protégez vos marges. Maîtrisez votre caisse.</p></div>
    </section>
    <section className="pg-login-card">
      <section aria-label="Pour votre pâtisserie"><h2>Votre boutique, vos chiffres, vos décisions</h2><ul><li>Connaître la marge réelle de chaque gâteau.</li><li>Retrouver les acomptes et les retraits à préparer.</li><li>Rapprocher le tiroir de caisse en fin de journée.</li></ul><p>Accès selon les rôles · interface FR / عربي / EN · montants en DA. BaridiMob et CIB : suivi des règlements, sans exécution de paiement. Les outils locaux restent sur cet appareil ; les opérations connectées nécessitent Internet.</p></section><div className="pg-login-heading"><div><p className="pg-kicker">Bienvenue</p><h1>Votre espace PâtisGest</h1></div><QuickColorMode/></div>
      <p className="pg-page-description">Connectez-vous pour retrouver vos stocks, vos ventes et vos commandes de gâteaux.</p>
      <LoginForm/>
      <div className="pg-login-demo">
        <h2>Outil libre sans compte</h2>
        <p>Calculez vos parts, tailles de moule, coût de revient et prix juste en DA sans inscription.</p>
        <Link href="/estimation" className="pg-button pg-button-secondary">
          Calculateur parts, moules &amp; prix (DA) <Icon name="arrow" size={17}/>
        </Link>
      </div>
      {demoEnabled() && <div className="pg-login-demo"><h2>Découvrir l’atelier en démo</h2><p>Démo locale avec des données fictives, sans connexion à votre établissement.</p>
        {[["amina@patisserie.dz", "Propriétaire"],["sara@patisserie.dz", "Laboratoire"],["amine@patisserie.dz", "Vendeur"]].map(([email, label]) => <form key={email} action={quickDemoLogin}>
          <input type="hidden" name="email" value={email}/><button type="submit" className="pg-button pg-button-secondary">Essayer · {label} <Icon name="arrow" size={17}/></button>
        </form>)}
      </div>}
    </section>
  </main>;
}
