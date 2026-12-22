"use server";

import { revalidatePath } from "next/cache";
import {
  getAuthenticatedOnboardingState,
  getSessionContext,
  getSessionContextDetaille,
} from "./auth";
import { messageUtilisateur } from "./erreurs-db";
import {
  filterPackByActivityAndVat,
  type StarterDzActivity,
  type StarterVatRegime,
} from "./pack-patisserie-dz";
import {
  buildMasterCatalogueImportPayload,
  PACK_ORDER,
  type CatalogueLocale,
  type MasterCatalogueTvaRegime,
  type PackCode,
} from "./catalogue-maitre-dz";
import {
  validateOnboardingInput,
  type OnboardingWizardInput,
  type WizardLocale,
} from "./onboarding-wizard-logic";
import { createClient } from "./supabase/server";
import { createAdminClient } from "./supabase/admin";
import { estProprietaireSeul } from "./permissions";
import { modeGratuit } from "./licence-mode";
import { logIgnoredError } from "./safe-error";

export type OnboardingActionState = {
  ok?: boolean;
  erreur?: string;
  succes?: string;
  imported?: number;
  lotsCreated?: number;
  insertedMaterials?: number;
  insertedBases?: number;
  insertedProducts?: number;
  insertedRecipes?: number;
  skippedExisting?: number;
};

const NETWORK_ERROR = "Pas de connexion internet pour le moment. Réessayez dans un instant.";

const FINALISATION_COPY = {
  session: {
    fr: "Votre session a expiré. Reconnectez-vous pour continuer.",
    ar: "انتهت جلستك. سجّل الدخول من جديد للمتابعة.",
    en: "Your session has expired. Sign in again to continue.",
  },
  lookup: {
    fr: "Impossible de vérifier votre compte pour le moment. Réessayez dans un instant.",
    ar: "تعذّر التحقق من حسابك حالياً. أعد المحاولة بعد قليل.",
    en: "We cannot verify your account right now. Please try again shortly.",
  },
  ownerOnly: {
    fr: "La configuration de la boutique est réservée au propriétaire.",
    ar: "إعداد المحل مخصص لصاحب المحل فقط.",
    en: "Shop setup is reserved for the owner.",
  },
  trialLocked: {
    fr: "Votre essai est terminé. Contactez le support pour continuer.",
    ar: "انتهت فترة التجربة. اتصل بالدعم للمتابعة.",
    en: "Your trial has ended. Please contact support to continue.",
  },
  schema: {
    fr: "Mise à jour de votre espace requise avant de continuer. Contactez le support.",
    ar: "مساحتك تحتاج إلى تحديث قبل المتابعة. اتصل بالدعم.",
    en: "Your workspace needs an update before continuing. Please contact support.",
  },
  provision: {
    fr: "Ouverture de la boutique impossible. Réessayez dans un instant.",
    ar: "تعذّر فتح المحل. أعد المحاولة بعد قليل.",
    en: "The shop could not be opened. Please try again shortly.",
  },
  catalogue: {
    fr: "Préparation du catalogue impossible. Réessayez dans un instant.",
    ar: "تعذّر تجهيز القائمة. أعد المحاولة بعد قليل.",
    en: "The catalog could not be prepared. Please try again shortly.",
  },
  pin: {
    fr: "Enregistrement du code PIN impossible. Réessayez dans un instant.",
    ar: "تعذّر حفظ الرمز السري. أعد المحاولة بعد قليل.",
    en: "The PIN could not be saved. Please try again shortly.",
  },
  completion: {
    fr: "Finalisation impossible. Réessayez dans un instant.",
    ar: "تعذّر إتمام الإعداد. أعد المحاولة بعد قليل.",
    en: "Setup could not be completed. Please try again shortly.",
  },
  network: {
    fr: NETWORK_ERROR,
    ar: "لا يوجد اتصال بالإنترنت حالياً. أعد المحاولة بعد قليل.",
    en: "No internet connection right now. Please try again shortly.",
  },
  alreadyCompleted: {
    fr: "Votre boutique est déjà configurée.",
    ar: "محلك مهيأ مسبقاً.",
    en: "Your shop is already set up.",
  },
  success: {
    fr: "Votre boutique est ouverte !",
    ar: "تم فتح محلك!",
    en: "Your shop is open!",
  },
} as const;

type FinalisationMessage = keyof typeof FINALISATION_COPY;

function finalisationMessage(locale: WizardLocale, key: FinalisationMessage): string {
  return FINALISATION_COPY[key][locale];
}

function finalisationDbMessage(
  locale: WizardLocale,
  error: { message?: string; code?: string },
  fallback: FinalisationMessage,
): string {
  return locale === "fr"
    ? messageUtilisateur(error, finalisationMessage(locale, fallback))
    : finalisationMessage(locale, fallback);
}

export async function sauverBoutiqueExpress(
  _prev: OnboardingActionState,
  formData: FormData,
): Promise<OnboardingActionState> {
  const ctx = await getSessionContext();
  if (!ctx) return { erreur: "Votre session a expiré. Reconnectez-vous." };
  if (!estProprietaireSeul(ctx.role)) return { erreur: "Réservé au propriétaire." };
  const nom = String(formData.get("nom") ?? "").trim();
  const telephone = String(formData.get("telephone") ?? "").trim();
  if (nom.length < 2 || nom.length > 100) {
    return { erreur: "Nom de la boutique requis (2 à 100 caractères)." };
  }
  if (ctx.mode !== "supabase") {
    return { ok: true, succes: "Identité prête pour la démonstration." };
  }
  try {
    const db = await createClient();
    const { error } = await db
      .from("clients")
      .update({ nom, telephone: telephone || null })
      .eq("id", ctx.clientId);
    if (error) return { erreur: messageUtilisateur(error, "Enregistrement refusé") };
    revalidatePath("/tableau-de-bord");
    revalidatePath("/parametres");
    return { ok: true, succes: "Nom et téléphone enregistrés !" };
  } catch {
    return { erreur: NETWORK_ERROR };
  }
}

export async function importerPackPatisserieDz(
  activity: StarterDzActivity = "mixte",
  tvaRegime: StarterVatRegime = "ifu_0",
  stockDepart = false,
): Promise<OnboardingActionState> {
  const ctx = await getSessionContext();
  if (!ctx) return { erreur: "Votre session a expiré. Reconnectez-vous." };
  if (!estProprietaireSeul(ctx.role)) return { erreur: "Réservé au propriétaire." };
  const selectedPack = filterPackByActivityAndVat(activity, tvaRegime);
  if (ctx.mode !== "supabase") {
    return { ok: true, imported: selectedPack.length, succes: "Pack métier algérien importé." };
  }
  try {
    const db = await createClient();
    let rpcRes = await db.rpc("importer_pack_patisserie_dz", {
      p_activite: activity,
      p_tva: tvaRegime,
      p_stock_depart: Boolean(stockDepart),
    });
    if (rpcRes.error && (rpcRes.error.code === "PGRST202" || rpcRes.error.code === "42883")) {
      // Compatibilité transitoire avec la signature à deux paramètres.
      rpcRes = await db.rpc("importer_pack_patisserie_dz", {
        p_activite: activity,
        p_tva: tvaRegime,
      });
    }
    const { data, error } = rpcRes;
    if (error) {
      if (error.code === "PGRST202" || error.code === "42883") {
        return {
          erreur: "Mise à jour de votre espace requise pour charger le modèle pâtisserie. Contactez le support.",
        };
      }
      return { erreur: messageUtilisateur(error, "Import refusé") };
    }
    const payload = data as { imported?: number; lots_created?: number; lots_initiaux?: number } | null;
    const imported = Number(payload?.imported ?? 0);
    const lotsCreated = Number(payload?.lots_created ?? payload?.lots_initiaux ?? 0);
    revalidatePath("/tableau-de-bord");
    revalidatePath("/stocks");
    revalidatePath("/caisse");
    if (imported === 0 && lotsCreated === 0) {
      return { ok: true, imported: 0, lotsCreated: 0, succes: "Votre catalogue contient déjà les produits du pack !" };
    }
    return {
      ok: true,
      imported,
      lotsCreated,
      succes:
        lotsCreated > 0
          ? `${imported} articles algériens et ${lotsCreated} lots de stock de départ ajoutés ! Votre caisse est prête.`
          : `${imported} produits et ingrédients algériens ajoutés ! Votre caisse est prête.`,
    };
  } catch {
    return { erreur: NETWORK_ERROR };
  }
}

/** Import idempotent du Catalogue Maître DZ. */
export async function importerCatalogueMaitreDzAction(input: {
  selectedPacks: PackCode[];
  selectedFamilies?: string[];
  tvaRegime?: MasterCatalogueTvaRegime;
  stockDepart?: boolean;
  locale?: CatalogueLocale;
}): Promise<OnboardingActionState> {
  const ctx = await getSessionContext();
  if (!ctx) return { erreur: "Votre session a expiré. Reconnectez-vous." };
  if (!estProprietaireSeul(ctx.role)) return { erreur: "Réservé au propriétaire." };

  const validPacks = Array.isArray(input?.selectedPacks)
    ? input.selectedPacks.filter((pack): pack is PackCode => PACK_ORDER.includes(pack))
    : [];
  if (validPacks.length === 0) return { erreur: "Sélectionnez au moins un pack métier." };

  const locale: CatalogueLocale = input?.locale === "ar" || input?.locale === "en" ? input.locale : "fr";
  const tvaRegime: MasterCatalogueTvaRegime = input?.tvaRegime === "reel_dz" ? "reel_dz" : "ifu_0";
  const selectedFamilies = Array.isArray(input?.selectedFamilies)
    ? input.selectedFamilies.map((family) => String(family).trim()).filter(Boolean)
    : undefined;
  const { resolved, payload } = buildMasterCatalogueImportPayload(validPacks, selectedFamilies, {
    locale,
    tvaRegime,
  });

  if (ctx.mode !== "supabase") {
    return {
      ok: true,
      imported: resolved.stats.totalUniqueCount,
      insertedMaterials: resolved.stats.materialsCount,
      insertedBases: resolved.stats.baseRecipesCount,
      insertedProducts: resolved.stats.productsCount,
      insertedRecipes: resolved.stats.recipesTotalCount,
      skippedExisting: 0,
      lotsCreated: input?.stockDepart ? resolved.stats.totalUniqueCount : 0,
      succes: `${resolved.stats.materialsCount} ingrédients et ${resolved.stats.recipesTotalCount} recettes ajoutés !`,
    };
  }

  try {
    const db = await createClient();
    const { data, error } = await db.rpc("importer_catalogue_maitre_dz", {
      p_payload: payload,
      p_init_stock: Boolean(input?.stockDepart),
    });
    if (error) {
      if (error.code === "PGRST202" || error.code === "42883") {
        return { erreur: "Mise à jour de votre espace requise pour importer le catalogue. Contactez le support." };
      }
      return { erreur: messageUtilisateur(error, "Import refusé") };
    }

    const result = data as {
      insertedMaterials?: number;
      insertedRecipes?: number;
      insertedBases?: number;
      insertedProducts?: number;
      skippedExisting?: number;
      lotsCreated?: number;
    } | null;
    const insertedMaterials = Number(result?.insertedMaterials ?? 0);
    const insertedBases = Number(result?.insertedBases ?? 0);
    const insertedProducts = Number(result?.insertedProducts ?? 0);
    const insertedRecipes = Number(result?.insertedRecipes ?? 0);
    const skippedExisting = Number(result?.skippedExisting ?? 0);
    const lotsCreated = Number(result?.lotsCreated ?? 0);
    const imported = insertedMaterials + insertedBases + insertedProducts;

    for (const path of [
      "/stocks",
      "/recettes",
      "/simulation",
      "/caisse",
      "/tableau-de-bord",
      "/production",
      "/cake-design",
      "/parametres",
    ]) {
      revalidatePath(path);
    }

    if (imported === 0 && insertedRecipes === 0 && lotsCreated === 0) {
      return {
        ok: true,
        imported: 0,
        insertedMaterials: 0,
        insertedBases: 0,
        insertedProducts: 0,
        insertedRecipes: 0,
        skippedExisting,
        lotsCreated: 0,
        succes: "Votre catalogue contient déjà tous les éléments sélectionnés (aucun doublon créé).",
      };
    }
    return {
      ok: true,
      imported,
      insertedMaterials,
      insertedBases,
      insertedProducts,
      insertedRecipes,
      skippedExisting,
      lotsCreated,
      succes:
        lotsCreated > 0
          ? `${insertedMaterials} ingrédients, ${insertedRecipes} recettes et ${lotsCreated} lots de stock initial ajoutés !`
          : `${insertedMaterials} ingrédients et ${insertedRecipes} recettes prêts à l’emploi !`,
    };
  } catch {
    return { erreur: NETWORK_ERROR };
  }
}

export type CompleteOnboardingState = OnboardingActionState & {
  redirectTo?: string;
  alreadyCompleted?: boolean;
};

/**
 * Finalise l'assistant en quatre étapes rejouables. Chaque RPC métier est
 * idempotent : une interruption ne crée ni boutique ni catalogue en double.
 */
export async function finaliserOnboardingCompletAction(
  input: OnboardingWizardInput,
): Promise<CompleteOnboardingState> {
  const locale: WizardLocale = input?.locale === "ar" || input?.locale === "en" ? input.locale : "fr";
  const authState = await getAuthenticatedOnboardingState();
  if (!authState.authenticated || !authState.authUserId) {
    return { erreur: finalisationMessage(locale, "session") };
  }
  if (authState.lookupFailed) {
    return { erreur: finalisationMessage(locale, "lookup") };
  }
  if (authState.role !== null && !estProprietaireSeul(authState.role)) {
    return { erreur: finalisationMessage(locale, "ownerOnly") };
  }
  const { raison: raisonSession } = await getSessionContextDetaille();
  if (raisonSession === "essai-verrouille") {
    return { erreur: finalisationMessage(locale, "trialLocked") };
  }

  const validated = validateOnboardingInput(input, locale);
  if (!validated.ok) return { erreur: validated.error };
  const data = validated.data;

  if (authState.mode === "pilote-local") {
    const preview = buildMasterCatalogueImportPayload(data.metiers, data.selectedFamilies, {
      locale: data.locale,
      tvaRegime: data.regimeFiscal === "REEL" ? "reel_dz" : "ifu_0",
    });
    return {
      ok: true,
      alreadyCompleted: false,
      redirectTo: "/tableau-de-bord",
      imported: preview.resolved.stats.totalUniqueCount,
      insertedMaterials: preview.resolved.stats.materialsCount,
      insertedRecipes: preview.resolved.stats.recipesTotalCount,
      lotsCreated: data.stockDepart ? preview.resolved.stats.totalUniqueCount : 0,
      succes: finalisationMessage(locale, "success"),
    };
  }
  if (authState.mode !== "supabase") {
    return { erreur: finalisationMessage(locale, "session") };
  }

  if (authState.hasClient && authState.onboardingCompleted) {
    return {
      ok: true,
      alreadyCompleted: true,
      redirectTo: "/tableau-de-bord",
      succes: finalisationMessage(locale, "alreadyCompleted"),
    };
  }

  try {
    const db = await createClient();

    // 1. Boutique + sites + propriétaire + politique mono/multi, en une transaction SQL.
    const { data: provData, error: provError } = await db.rpc("provisionner_compte_onboarding_dz", {
      p_nom_boutique: data.nomBoutique,
      p_wilaya: data.wilaya,
      p_telephone: data.telephone,
      p_adresse: data.adresse,
      p_regime_fiscal: data.regimeFiscal,
      p_structure_mode: data.structureMode,
      p_metiers: data.metiers,
      p_instagram_handle: data.instagramHandle,
      p_facebook_page: data.facebookPage,
      p_nom_proprietaire: data.nomProprietaire ?? (authState.fullName || null),
    });
    if (provError) {
      if (provError.code === "PGRST202" || provError.code === "42883") {
        return { erreur: finalisationMessage(locale, "schema") };
      }
      return { erreur: finalisationDbMessage(locale, provError, "provision") };
    }

    const prov = (provData ?? null) as { already_completed?: boolean; client_id?: string } | null;
    if (prov?.already_completed) {
      revalidatePath("/bienvenue");
      revalidatePath("/tableau-de-bord");
      return {
        ok: true,
        alreadyCompleted: true,
        redirectTo: "/tableau-de-bord",
        succes: finalisationMessage(locale, "alreadyCompleted"),
      };
    }

    // Le statut payant ne transite jamais par la RPC accessible au navigateur.
    // Sans clé de service, le mode gratuit global reste actif côté application ;
    // avec elle, on conserve aussi un statut de licence cohérent dans Master.
    if (modeGratuit() && prov?.client_id) {
      const admin = createAdminClient();
      if (admin) {
        const { error: freeError } = await admin.rpc("appliquer_mode_gratuit_onboarding_admin", {
          p_client_id: prov.client_id,
        });
        if (freeError) {
          return { erreur: finalisationDbMessage(locale, freeError, "provision") };
        }
      }
    }

    // 2. Catalogue sélectionné, sans doublon si cette étape est rejouée.
    const { payload } = buildMasterCatalogueImportPayload(data.metiers, data.selectedFamilies, {
      locale: data.locale,
      tvaRegime: data.regimeFiscal === "REEL" ? "reel_dz" : "ifu_0",
    });
    const { data: catData, error: catError } = await db.rpc("importer_catalogue_maitre_dz", {
      p_payload: payload,
      p_init_stock: data.stockDepart,
    });
    if (catError) {
      if (catError.code === "PGRST202" || catError.code === "42883") {
        return { erreur: finalisationMessage(locale, "schema") };
      }
      return { erreur: finalisationDbMessage(locale, catError, "catalogue") };
    }

    // 3. Code PIN patron facultatif.
    if (data.pinPatron) {
      const { error: pinError } = await db.rpc("configurer_securite_caisse", {
        p_pin_patron: data.pinPatron,
      });
      if (pinError) return { erreur: finalisationDbMessage(locale, pinError, "pin") };
    }

    // 4. Clôture définitive ; un nouvel essai après interruption reste possible.
    const { error: doneError } = await db.rpc("terminer_onboarding_dz");
    if (doneError) return { erreur: finalisationDbMessage(locale, doneError, "completion") };

    revalidatePath("/", "layout");
    for (const path of [
      "/bienvenue",
      "/tableau-de-bord",
      "/caisse",
      "/stocks",
      "/recettes",
      "/simulation",
      "/production",
      "/cake-design",
      "/transferts",
      "/parametres",
    ]) {
      revalidatePath(path);
    }

    const result = (catData ?? null) as {
      insertedMaterials?: number;
      insertedBases?: number;
      insertedProducts?: number;
      insertedRecipes?: number;
      skippedExisting?: number;
      lotsCreated?: number;
    } | null;
    const insertedMaterials = Number(result?.insertedMaterials ?? 0);
    const insertedBases = Number(result?.insertedBases ?? 0);
    const insertedProducts = Number(result?.insertedProducts ?? 0);
    const insertedRecipes = Number(result?.insertedRecipes ?? 0);

    return {
      ok: true,
      alreadyCompleted: false,
      redirectTo: "/tableau-de-bord",
      imported: insertedMaterials + insertedBases + insertedProducts,
      insertedMaterials,
      insertedBases,
      insertedProducts,
      insertedRecipes,
      skippedExisting: Number(result?.skippedExisting ?? 0),
      lotsCreated: Number(result?.lotsCreated ?? 0),
      succes: finalisationMessage(locale, "success"),
    };
  } catch (ignoredErr) {
    logIgnoredError("actions-onboarding:finaliser", ignoredErr);
    return { erreur: finalisationMessage(locale, "network") };
  }
}
