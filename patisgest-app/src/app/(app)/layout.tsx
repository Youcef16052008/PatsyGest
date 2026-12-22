import type { ReactNode } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { ROLE_LABELS, canAccessModule, canReadCosts, getAuthenticatedOnboardingState, getSessionContextDetaille, roleDisponible } from "@/lib/auth";
import { resolveAppRouteGuard, resolveAuthCallbackDestination } from "@/lib/onboarding-routing";
import { logout } from "@/lib/actions-auth";
import { WORKSPACE_LINKS } from "@/lib/workspace-nav";
import { ADVANCED_MODE_COOKIE, readAdvancedMode } from "@/lib/appearance";
import { lireModulesDesactives } from "@/lib/modules-access";
import { isModuleHrefEnabled } from "@/lib/module-filter";
import WorkspaceNav from "@/components/workspace-nav";
import NetworkStatusPill from "@/components/network-status-pill";
import TrialGuardClient from "@/components/trial-guard-client";
import StaffAccessGuard from "@/components/staff-access-guard";
import { lireTelephoneContactEquipeServeur, verifierAccesEquipe } from "@/lib/staff-access-server";
import ClientLogout from "@/components/client-logout";
import { Icon } from "@/components/workspace-icons";
import { LanguageToggle, Tr } from "@/components/locale-provider";
import { createClient } from "@/lib/supabase/server";
import { verifierVersionSchema, VERSION_SCHEMA_MINIMALE } from "@/lib/schema-version";
import { SuiteProProvider } from "@/components/suite-pro-provider";
import { lireStatutEssaiPartage } from "@/lib/trial-server";
import { essaiActif } from "@/lib/licence-mode";
import type { ServerLicenseBundle } from "@/lib/trial-lock-client";
import PatiAssistantDrawer from "@/components/pati-assistant-drawer";

export const dynamic = "force-dynamic";
const navCouts = new Set(["/recettes", "/simulation"]);

export default async function AppLayout({ children }: { children: ReactNode }) {
  // `allowLocked` : un essai verrouillé doit pouvoir VOIR l'écran de
  // verrouillage. Sans cela, `requireSession` renverrait vers `/connexion`,
  // qui redirige vers `/tableau-de-bord`, qui revient ici : boucle infinie.
  // Le contenu métier reste masqué plus bas (`serverLocked ? null : children`).
  // `detaille` (et non `ctx`) : une session fraîche reste redirigée vers la
  // connexion ; seule la session « verrouillée » est admise à s'afficher.
  const { ctx } = await getSessionContextDetaille({ allowLocked: true });
  if (!ctx) {
    const onboarding = await getAuthenticatedOnboardingState();
    if (onboarding.authenticated) {
      const destination = resolveAuthCallbackDestination({
        authenticated: true,
        role: onboarding.role,
        hasClient: onboarding.hasClient,
        onboardingCompleted: onboarding.onboardingCompleted,
        lookupFailed: onboarding.lookupFailed,
      });
      // Un nouveau compte va à l'assistant ; un compte employé retrouvé va
      // directement à son métier. Une session propriétaire configurée mais illisible
      // retourne à la connexion plutôt que de créer une boucle de redistribution.
      if (destination !== "/tableau-de-bord") redirect(destination);
    }
    redirect("/connexion");
  }
  if (ctx.mode === "supabase") {
    const db = await createClient();
    const { data, error } = await db.from("app_schema_version").select("version").maybeSingle();
    const verif = verifierVersionSchema(data as { version: unknown } | null, error, VERSION_SCHEMA_MINIMALE);
    if (!verif.ok) {
      return <div className="pg-shell"><main id="contenu" className="pg-content"><p role="alert">{verif.message}</p><ClientLogout ariaLabel="Déconnexion" className="pg-button"><Tr fr="Déconnexion" ar="تسجيل الخروج" en="Sign out" /></ClientLogout></main></div>;
    }

    const onboardingVerrouille =
      ctx.role === "proprietaire" &&
      essaiActif() &&
      Boolean((await lireStatutEssaiPartage())?.verrouille);
    if (!onboardingVerrouille) {
      const onboarding = await getAuthenticatedOnboardingState();
      if (ctx.role === "proprietaire" && !onboarding.authenticated) {
        redirect("/connexion?auth_error=oauth_failed");
      }
      if (onboarding.authenticated) {
        const guardTarget = resolveAppRouteGuard({
          role: ctx.role,
          mode: ctx.mode,
          hasClient: onboarding.hasClient,
          onboardingCompleted: onboarding.onboardingCompleted,
          lookupFailed: onboarding.lookupFailed,
        });
        if (guardTarget) redirect(guardTarget);
      }
    }
  }
  // F-19 : un compte labo/vendeur ne voit pas d’écrans qui s’appuient sur des vues absentes.
  if (!roleDisponible(ctx.role)) return <div className="pg-shell"><main id="contenu" className="pg-content"><p role="alert">Le rôle {ROLE_LABELS[ctx.role]} n’est pas disponible sur cette version. Contactez le propriétaire de l’espace.</p><ClientLogout ariaLabel="Déconnexion" className="pg-button"><Tr fr="Déconnexion" ar="تسجيل الخروج" en="Sign out" /></ClientLogout></main></div>;
  // Mode « tout gratuit » (licence-mode.ts) : tant qu'il est actif, inutile
  // d'interroger la licence — rien ne se verrouille. C'est le SEUL interrupteur.
  const suiviLicence = essaiActif();
  // Même RPC que celle émise par la garde de `getSessionContextDetaille`
  // (dédupliquée dans trial-server.ts) : un seul aller-retour réseau par rendu.
  const trialStatus = suiviLicence && ctx.mode === "supabase" ? await lireStatutEssaiPartage() : null;
  const disabled = await lireModulesDesactives(ctx);
  const advancedMode = readAdvancedMode((await cookies()).get(ADVANCED_MODE_COOKIE)?.value);
  // Sprint 3 (Lot B.3) : `acces_modules` (via `isModuleHrefEnabled`) prime strictement sur `advancedMode` et `StarterFocusMode`.
  const nav = WORKSPACE_LINKS.filter(
    ({ href, advanced }) =>
      isModuleHrefEnabled(href, disabled) &&
      (advancedMode || !advanced) &&
      (!navCouts.has(href) || canReadCosts(ctx.role) || (ctx.role === "labo" && href === "/recettes")) &&
      (href === "/parametres" || href === "/tableau-de-bord" || canAccessModule(ctx.role, href.slice(1))),
  );
  const demo = ctx.mode === "pilote-local";
  const serverLocked = suiviLicence && Boolean(trialStatus?.verrouille);
  // S02-F001 : l'accès de l'équipe est décidé ici, côté serveur, et non plus
  // dans le navigateur. Un compte désactivé ou hors horaires ne reçoit jamais
  // les enfants du layout, même si son localStorage est vide ou modifié.
  const accesEquipe = serverLocked
    ? { autorise: true, raison: "ok" as const, message: "" }
    : await verifierAccesEquipe({ role: ctx.role, demo });
  const ownerPhoneServer =
    !serverLocked && !accesEquipe.autorise
      ? await lireTelephoneContactEquipeServeur({ demo })
      : null;
  const guideScopeKey = demo ? "demo" : ctx.clientId;
  return <div className="pg-shell">
    <a href="#contenu" className="pg-skip"><Tr fr="Aller au contenu" ar="الانتقال إلى المحتوى" en="Skip to content" /></a>
    <header className="pg-topbar">
      <Link href="/tableau-de-bord" className="pg-brand"><span className="pg-brand-mark"><Icon name="logo" size={23}/></span>
        <span className="pg-brand-copy"><strong>PâtisGest</strong><small title={ctx.clientNom}>{ctx.clientNom}</small></span></Link>
      <div className="pg-top-actions">
        {demo && <span className="pg-demo-pill" title="Données fictives enregistrées dans ce navigateur"><Tr fr="Démo locale" ar="عرض محلي" en="Local demo" /></span>}
        <LanguageToggle />
        <span className="pg-user" title={`${ctx.nom} · ${ROLE_LABELS[ctx.role]}`}><span className="pg-avatar" aria-hidden="true">{ctx.nom.trim().slice(0, 1).toLocaleUpperCase("fr")}</span><span><b>{ctx.nom.split(" (")[0]}</b><small><Tr fr={ROLE_LABELS[ctx.role]} /></small></span></span>
        <ClientLogout ariaLabel="Déconnexion" title="Déconnexion" className="pg-icon-button"><Icon name="logout" size={18}/></ClientLogout>
      </div>
    </header>
    <WorkspaceNav links={nav} advancedMode={advancedMode} scopeKey={guideScopeKey}/>
    <main id="contenu" className="pg-content" tabIndex={-1}>
      {suiviLicence && (
        <TrialGuardClient
          scopeId={ctx.mode === "supabase" ? ctx.clientId : "demo-pilote"}
          mode={ctx.mode}
          initialBundle={(trialStatus?.signedBundle as unknown as ServerLicenseBundle | undefined) ?? null}
          initialLocked={serverLocked}
          masterPhone={process.env.PATISGEST_MASTER_PHONE ?? null}
          onLogoutAction={logout}
        />
      )}
      <SuiteProProvider key={`${ctx.clientId}:${ctx.authUserId}:${ctx.role}`} identity={{clientId:ctx.clientId,authUserId:ctx.authUserId}} mode={demo ? "demo" : "supabase"} role={ctx.role} userName={ctx.nom.split(" (")[0]}>
      <NetworkStatusPill />
      {serverLocked ? null : (
        <StaffAccessGuard
          verdict={accesEquipe}
          scopeKey={guideScopeKey}
          staffNom={ctx.nom}
          role={ctx.role}
          boutiqueNom={ctx.clientNom ?? "Boutique"}
          ownerPhoneServer={ownerPhoneServer ?? undefined}
        >
          {children}
        </StaffAccessGuard>
      )}
      {ctx.role === "proprietaire" && !serverLocked && accesEquipe.autorise && (
        <PatiAssistantDrawer
          mode={demo ? "demo" : "supabase"}
          scopeKey={guideScopeKey}
          authUserId={ctx.authUserId}
          role={ctx.role}
          shopName={ctx.clientNom ?? "Boutique"}
        />
      )}
      </SuiteProProvider>
    </main>
    <footer className="pg-footer"><Link href="/mentions-legales"><Tr fr="Mentions légales & CGU" ar="الشروط القانونية وشروط الاستخدام" en="Legal notice & Terms" /></Link><span><Tr fr="PâtisGest · Espace de gestion" ar="PâtisGest · مساحة الإدارة" en="PâtisGest · Management workspace" /></span></footer>
  </div>;
}
