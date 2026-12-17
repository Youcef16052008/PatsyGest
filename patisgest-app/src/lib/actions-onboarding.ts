"use server";

import { revalidatePath } from "next/cache";
import { getSessionContext } from "./auth";
import { messageUtilisateur } from "./erreurs-db";
import {
  filterPackByActivityAndVat,
  type StarterDzActivity,
  type StarterVatRegime,
} from "./pack-patisserie-dz";
import { createClient } from "./supabase/server";
import { buildMasterCatalogueImportPayload, PACK_ORDER, type CatalogueLocale, type MasterCatalogueTvaRegime, type PackCode } from "./catalogue-maitre-dz";
import { estProprietaireSeul } from "./permissions";

export type OnboardingActionState = {
  ok?: boolean;
  erreur?: string;
  succes?: string;
  imported?: number;
};

export async function sauverBoutiqueExpress(
  _prev: OnboardingActionState,
  formData: FormData,
): Promise<OnboardingActionState> {
  const ctx = await getSessionContext();
  if (!ctx) return { erreur: "Session requise." };
  if (!estProprietaireSeul(ctx.role)) return { erreur: "Réservé au propriétaire." };
  const nom = String(formData.get("nom") ?? "").trim();
  const telephone = String(formData.get("telephone") ?? "").trim();
  if (nom.length < 2 || nom.length > 100) return { erreur: "Nom de la boutique requis (2 à 100 caractères)." };
  if (ctx.mode !== "supabase") {
    return { ok: true, succes: "Identité prête pour la démonstration." };
  }
  try {
    const db = await createClient();
    const { error } = await db
      .from("clients")
      .update({
        nom,
        telephone: telephone || null,
      })
      .eq("id", ctx.clientId);
    if (error) return { erreur: messageUtilisateur(error, "Enregistrement refusé") };
    revalidatePath("/tableau-de-bord");
    revalidatePath("/parametres");
    return { ok: true, succes: "Nom et téléphone enregistrés !" };
  } catch {
    return { erreur: "Supabase inaccessible." };
  }
}

export async function importerPackPatisserieDz(
  activity: StarterDzActivity = "mixte",
  tvaRegime: StarterVatRegime = "ifu_0",
): Promise<OnboardingActionState> {
  const ctx = await getSessionContext();
  if (!ctx) return { erreur: "Session requise." };
  if (!estProprietaireSeul(ctx.role)) return { erreur: "Réservé au propriétaire." };
  const selectedPack = filterPackByActivityAndVat(activity, tvaRegime);
  if (ctx.mode !== "supabase") {
    return { ok: true, imported: selectedPack.length, succes: "Pack métier algérien importé." };
  }
  try {
    const db = await createClient();
    const { data, error } = await db.rpc("importer_pack_patisserie_dz", {
      p_activite: activity,
      p_tva: tvaRegime,
    });
    if (error) {
      if (error.code === "PGRST202" || error.code === "42883") {
        return { erreur: "Votre espace doit être mis à jour pour importer le pack métier algérien." };
      }
      return { erreur: messageUtilisateur(error, "Import refusé") };
    }
    const imported = Number((data as { imported?: number } | null)?.imported ?? 0);
    revalidatePath("/tableau-de-bord");
    revalidatePath("/stocks");
    revalidatePath("/caisse");
    if (imported === 0) {
      return { ok: true, imported: 0, succes: "Votre catalogue contient déjà les produits du pack !" };
    }
    return {
      ok: true,
      imported,
      succes: `${imported} produits et ingrédients algériens ajoutés ! Votre caisse est prête.`,
    };
  } catch {
    return { erreur: "Supabase inaccessible." };
  }
}

/** Import idempotent du Catalogue Maître DZ. */
export async function importerCatalogueMaitreDzAction(input: {
  selectedPacks: PackCode[]; selectedFamilies?: string[]; tvaRegime?: MasterCatalogueTvaRegime; stockDepart?: boolean; locale?: CatalogueLocale;
}): Promise<OnboardingActionState> {
  const ctx = await getSessionContext();
  if (!ctx) return { erreur: "Votre session a expiré. Reconnectez-vous." };
  if (!estProprietaireSeul(ctx.role)) return { erreur: "Réservé au propriétaire." };
  const packs = Array.isArray(input?.selectedPacks) ? input.selectedPacks.filter((p): p is PackCode => PACK_ORDER.includes(p)) : [];
  if (!packs.length) return { erreur: "Sélectionnez au moins un pack métier." };
  const locale: CatalogueLocale = input.locale === "ar" || input.locale === "en" ? input.locale : "fr";
  const tvaRegime: MasterCatalogueTvaRegime = input.tvaRegime === "reel_dz" ? "reel_dz" : "ifu_0";
  const { resolved, payload } = buildMasterCatalogueImportPayload(packs, input.selectedFamilies, { locale, tvaRegime });
  if (ctx.mode !== "supabase") return { ok: true, imported: resolved.stats.totalUniqueCount, succes: `${resolved.stats.materialsCount} ingrédients et ${resolved.stats.recipesTotalCount} recettes prêts à l’emploi !` };
  try {
    const db = await createClient();
    const { data, error } = await db.rpc("importer_catalogue_maitre_dz", { p_payload: payload, p_init_stock: Boolean(input.stockDepart) });
    if (error) return { erreur: error.code === "PGRST202" || error.code === "42883" ? "Le catalogue n’est pas encore disponible sur cet espace. Contactez votre administrateur." : messageUtilisateur(error, "Import refusé") };
    const result = data as { insertedMaterials?: number; insertedRecipes?: number; insertedBases?: number; insertedProducts?: number } | null;
    for (const path of ["/stocks", "/recettes", "/simulation", "/caisse", "/tableau-de-bord", "/parametres"]) revalidatePath(path);
    return { ok: true, imported: Number(result?.insertedMaterials ?? 0) + Number(result?.insertedBases ?? 0) + Number(result?.insertedProducts ?? 0), succes: `${Number(result?.insertedMaterials ?? 0)} ingrédients et ${Number(result?.insertedRecipes ?? 0)} recettes importés.` };
  } catch { return { erreur: "Connexion indisponible. Réessayez dans un instant." }; }
}
