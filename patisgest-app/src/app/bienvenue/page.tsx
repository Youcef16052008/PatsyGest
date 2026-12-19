import { redirect } from "next/navigation";
import OnboardingWizard from "@/components/onboarding-wizard";
import {
  demoEnabled,
  getAuthenticatedOnboardingState,
  getSessionContextDetaille,
} from "@/lib/auth";
import { resolveBienvenueRouteGuard } from "@/lib/onboarding-routing";
import type {
  RegimeFiscalOnboarding,
  StructureMode,
} from "@/lib/onboarding-wizard-logic";
import { createClient } from "@/lib/supabase/server";
import { logIgnoredError } from "@/lib/safe-error";
import { findWilayaDz } from "@/lib/wilayas-dz";

export const dynamic = "force-dynamic";

export default async function BienvenuePage({
  searchParams,
}: {
  searchParams: Promise<{ demo?: string }>;
}) {
  const params = await searchParams;
  const isDemoQuery = params?.demo === "1";
  const isDemoMode = demoEnabled();
  if (!isDemoMode || !isDemoQuery) {
    const { raison } = await getSessionContextDetaille();
    if (raison === "essai-verrouille") redirect("/tableau-de-bord");
  }
  const state = await getAuthenticatedOnboardingState();

  const guardTarget = resolveBienvenueRouteGuard({
    authenticated: state.authenticated,
    demoMode: isDemoMode,
    demoQuery: isDemoQuery,
    role: state.role,
    hasClient: state.hasClient,
    onboardingCompleted: state.onboardingCompleted,
    lookupFailed: state.lookupFailed,
  });
  if (guardTarget) redirect(guardTarget);

  let initialShopName = state.clientNom ?? "";
  let initialPhone = state.phone;
  let initialWilaya = "16";
  let initialAddress = "";
  let initialInstagram = "";
  let initialFacebook = "";
  let initialRegimeFiscal: RegimeFiscalOnboarding = "IFU";
  let initialStructureMode: StructureMode = "mono";

  const applyProfile = (value: unknown) => {
    if (!value || typeof value !== "object") return;
    const row = value as Record<string, unknown>;
    const text = (key: string) =>
      typeof row[key] === "string" ? (row[key] as string).trim() : "";

    if (text("nom")) initialShopName = text("nom");
    if (text("telephone")) initialPhone = text("telephone");
    if (text("adresse")) initialAddress = text("adresse");
    if (text("wilaya")) initialWilaya = findWilayaDz(text("wilaya"))?.code ?? "16";
    if (text("instagram_handle")) {
      initialInstagram = `@${text("instagram_handle").replace(/^@+/, "")}`;
    }
    if (text("facebook_page")) initialFacebook = text("facebook_page");
    if (text("regime_fiscal").toUpperCase().startsWith("REEL")) {
      initialRegimeFiscal = "REEL";
    }
    if (text("structure_mode") === "multi") initialStructureMode = "multi";
  };

  if (state.mode === "supabase" && state.clientId) {
    try {
      const db = await createClient();
      const profile = await db
        .from("clients")
        .select(
          "nom, telephone, adresse, wilaya, regime_fiscal, structure_mode, instagram_handle, facebook_page",
        )
        .eq("id", state.clientId)
        .maybeSingle();

      if (
        profile.error &&
        (profile.error.code === "42703" || profile.error.code === "PGRST204")
      ) {
        // Base transitoire sans les colonnes 78 : conserver au moins l'identité.
        const fallback = await db
          .from("clients")
          .select("nom, telephone, adresse, regime_fiscal")
          .eq("id", state.clientId)
          .maybeSingle();
        if (fallback.error) logIgnoredError("bienvenue-prefill-fallback", fallback.error);
        else applyProfile(fallback.data);
      } else {
        if (profile.error) logIgnoredError("bienvenue-prefill", profile.error);
        else applyProfile(profile.data);
      }
    } catch (ignoredErr) {
      logIgnoredError("bienvenue-prefill", ignoredErr);
    }
  }

  return (
    <OnboardingWizard
      initialShopName={initialShopName}
      initialOwnerName={state.fullName}
      initialEmail={state.email}
      initialPhone={initialPhone}
      initialWilaya={initialWilaya}
      initialAddress={initialAddress}
      initialInstagram={initialInstagram}
      initialFacebook={initialFacebook}
      initialRegimeFiscal={initialRegimeFiscal}
      initialStructureMode={initialStructureMode}
      demoPreviewOnly={isDemoMode && isDemoQuery}
    />
  );
}
