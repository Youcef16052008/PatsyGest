import { redirect } from "next/navigation";
import { getAuthenticatedOnboardingState, getSessionContextDetaille } from "@/lib/auth";
import { resolveAuthCallbackDestination } from "@/lib/onboarding-routing";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const { ctx, raison } = await getSessionContextDetaille();
  // Un essai verrouillé doit atteindre l'écran de verrouillage du layout,
  // jamais la connexion ni l'assistant d'ouverture.
  if (raison === "essai-verrouille") redirect("/tableau-de-bord");

  if (ctx) {
    if (ctx.mode === "supabase" && ctx.role === "proprietaire") {
      const onboarding = await getAuthenticatedOnboardingState();
      if (!onboarding.authenticated || onboarding.lookupFailed) {
        redirect("/connexion?auth_error=oauth_failed");
      }
      if (!onboarding.hasClient || !onboarding.onboardingCompleted) {
        redirect("/bienvenue");
      }
    }
    redirect("/tableau-de-bord");
  }

  // Cas d'un nouveau compte social : Auth est valide mais la ligne métier et
  // la boutique ne sont pas encore créées.
  const onboarding = await getAuthenticatedOnboardingState();
  if (onboarding.authenticated) {
    redirect(
      resolveAuthCallbackDestination({
        authenticated: true,
        role: onboarding.role,
        hasClient: onboarding.hasClient,
        onboardingCompleted: onboarding.onboardingCompleted,
        lookupFailed: onboarding.lookupFailed,
      }),
    );
  }
  redirect("/connexion");
}
