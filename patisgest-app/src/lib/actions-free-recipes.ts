"use server";

import { revalidatePath } from "next/cache";
import { canDeleteRecipes, canWrite, getSessionContext } from "./auth";
import { wouldCreateSubRecipeCycle, type FreeRecipe } from "./free-recipes";
import { verifierAccesEquipe } from "./staff-access-server";
import { lireModulesDesactives } from "./modules-access";
import { messageUtilisateur } from "./erreurs-db";
import { createClient } from "./supabase/server";
import { sanitizeRecipePhoto } from "./recipe-photo";

export type FreeRecipeCloudResult = {
  ok: boolean;
  recipes?: FreeRecipe[];
  tableAvailable: boolean;
  erreur?: string;
};

type DbRow = {
  id: string;
  nom: string;
  categorie: string | null;
  parts: number;
  rendement_qte?: number | null; unite_portion?: string; emballage_da?: number | null; cuisson_mo_da?: number | null; notes?: string;
  frais_fixes_da: number;
  prix_vente_da: number | null;
  ingredients: unknown;
  statut_prix: string | null;
  updated_at: string;
  linked_article_id?: string | null;
  linked_recipe_id?: string | null;
};

function mapRow(row: DbRow): FreeRecipe {
  const rawIng = Array.isArray(row.ingredients) ? row.ingredients : [];
  return {
    id: row.id,
    linkedArticleId: row.linked_article_id,
    linkedRecipeId: row.linked_recipe_id,
    nom: row.nom,
    categorie: row.categorie ?? "Pâtisserie",
    portions: Math.max(.0001, Number(row.rendement_qte ?? row.parts) || 1),
    unitePortion: row.unite_portion ?? "parts",
    emballageDa: Number(row.emballage_da ?? row.frais_fixes_da) || 0,
    cuissonMoDa: Number(row.cuisson_mo_da) || 0,
    prixVenteDa: Number(row.prix_vente_da) || 0,
    notes: row.notes ?? "",
    photo: sanitizeRecipePhoto((row as DbRow & { photo_url?: string | null }).photo_url ?? null),
    ingredients: rawIng.map(l => ({ ...l, prix: Number(l.prix ?? 0) })) as FreeRecipe["ingredients"],
    statutPrix:
      row.statut_prix === "a_verifier_patron" || row.statut_prix === "bloque" ? row.statut_prix : "valide",
    updatedAt: String(row.updated_at ?? ""),
  };
}

export async function loadFreeRecipesCloud(): Promise<FreeRecipeCloudResult> {
  const ctx = await getSessionContext();
  if (!ctx || ctx.mode !== "supabase") {
    return { ok: false, tableAvailable: false };
  }
  try {
    const db = await createClient();
    // S03-F003 : la lecture passe par la vue, qui masque `frais_fixes_da` et
    // `prix_vente_da` pour le laboratoire. La table elle-même n'est plus
    // lisible (seule la colonne `id` reste accordée pour les `RETURNING id`).
    const data: DbRow[] = [];
    let error: { code: string; message: string } | null = null;
    for (let start = 0; ; start += 500) {
      const res = await db.from("recettes_libres_visibles").select("*").eq("client_id", ctx.clientId).order("updated_at", { ascending: false }).order("id").range(start, start + 499);
      if (res.error) { error = res.error; break; }
      data.push(...(res.data as DbRow[] ?? []));
      if ((res.data?.length ?? 0) < 500) break;
    }
    if (error) {
      if (["42P01", "42703", "PGRST204", "PGRST205"].includes(error.code)) {
        return { ok: false, tableAvailable: false };
      }
      return { ok: false, tableAvailable: true, erreur: messageUtilisateur(error, "Lecture impossible") };
    }
    return {
      ok: true,
      tableAvailable: true,
      recipes: ((data ?? []) as DbRow[]).map(mapRow),
    };
  } catch {
    return { ok: false, tableAvailable: false };
  }
}

export async function saveFreeRecipeCloud(recipe: FreeRecipe): Promise<{
  ok: boolean;
  id?: string;
  recipe?: FreeRecipe;
  tableAvailable?: boolean;
  erreur?: string;
}> {
  const ctx = await getSessionContext();
  if (!ctx || ctx.mode !== "supabase") return { ok: false, tableAvailable: false };
  if (!canWrite(ctx.role)) return { ok: false, tableAvailable: true, erreur: "Rôle non autorisé." };

  const access = await verifierAccesEquipe({ role: ctx.role, demo: false });
  const disabled = await lireModulesDesactives(ctx);
  if (!access.autorise || disabled === null || disabled.has("recettes")) return { ok: false, tableAvailable: true, erreur: "Accès au module recettes refusé." };
  if (!Number.isFinite(recipe.portions) || recipe.portions <= 0 || recipe.portions > 10000 || !Array.isArray(recipe.ingredients) || recipe.ingredients.length > 200) return { ok: false, tableAvailable: true, erreur: "Rendement ou ingrédients invalides." };
  if (recipe.ingredients.some(l => l.subRecipeId && !/^[0-9a-f-]{36}$/i.test(l.subRecipeId))) return { ok: false, tableAvailable: true, erreur: "Synchronisez les recettes de base avant cette recette." };
  const nom = recipe.nom.trim();
  if (!nom) return { ok: false, tableAvailable: true, erreur: "Nom de recette requis." };
  // H05-11 : un prix négatif n'est pas « pas de prix ». Le transformer en 0
  // masquait la saisie et rendait la marge incohérente avec l'écran. 0 reste
  // le sentinelle « prix non renseigné », mais toute valeur négative est refusée.
  const prixVenteBrut = Number(recipe.prixVenteDa);
  if (!Number.isFinite(prixVenteBrut) || prixVenteBrut < 0) {
    return { ok: false, tableAvailable: true, erreur: "Prix de vente invalide." };
  }

  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(recipe.id);
  const fraisFixes = Math.max(0, (Number(recipe.emballageDa) || 0) + (Number(recipe.cuissonMoDa) || 0));
  const payload = {
    ...(isUuid ? { id: recipe.id } : {}),
    client_id: ctx.clientId,
    nom: nom.slice(0, 160),
    categorie: (recipe.categorie ?? "Pâtisserie").slice(0, 80),
    parts: Math.max(1, Math.round(Number(recipe.portions) || 1)),
    frais_fixes_da: Math.round(fraisFixes * 100) / 100,
    rendement_qte: recipe.portions, unite_portion: recipe.unitePortion || "parts",
    emballage_da: Math.max(0, Number(recipe.emballageDa) || 0), cuisson_mo_da: Math.max(0, Number(recipe.cuissonMoDa) || 0), notes: (recipe.notes ?? "").slice(0, 5000),
    prix_vente_da: Math.round(prixVenteBrut * 100) / 100,
    ingredients: recipe.ingredients ?? [],
    statut_prix: ctx.role === "proprietaire" ? (recipe.statutPrix ?? "valide") : "a_verifier_patron",
    photo_url: sanitizeRecipePhoto(recipe.photo),
    modifie_par: ctx.authUserId,
    updated_at: new Date().toISOString(),
  };

  try {
    const db = await createClient();
    const { data, error } = isUuid
      ? await db.from("recettes_libres").upsert(payload, { onConflict: "id" }).select("id").single()
      : await db
          .from("recettes_libres")
          .insert({ ...payload, cree_par: ctx.authUserId })
          .select("id")
          .single();

    if (error) {
      if (["42P01", "42703", "PGRST204", "PGRST205"].includes(error.code)) {
        return { ok: false, tableAvailable: false };
      }
      return { ok: false, tableAvailable: true, erreur: messageUtilisateur(error, "Enregistrement refusé") };
    }
    for (const path of ["/recettes","/production","/caisse","/cake-design","/stocks","/tableau-de-bord"]) revalidatePath(path);
    const finalId = (data as { id?: string } | null)?.id ?? recipe.id;
    const fresh = await db.from("recettes_libres_visibles").select("*").eq("id", finalId).eq("client_id", ctx.clientId).maybeSingle();
    return { ok: true, id: finalId, recipe: fresh.data ? mapRow(fresh.data as DbRow) : { ...recipe, id: finalId }, tableAvailable: true };
  } catch {
    return { ok: false, tableAvailable: true, erreur: "Serveur inaccessible." };
  }
}

export async function deleteFreeRecipeCloud(id: string): Promise<{ ok: boolean; erreur?: string }> {
  const ctx = await getSessionContext();
  if (!ctx || ctx.mode !== "supabase" || !canDeleteRecipes(ctx.role)) {
    return { ok: false, erreur: "Seul le propriétaire peut supprimer une recette." };
  }
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    return { ok: true };
  }
  try {
    const db = await createClient();
    const { error } = await db.from("recettes_libres").delete().eq("id", id).eq("client_id", ctx.clientId);
    if (error) return { ok: false, erreur: messageUtilisateur(error, "Suppression impossible") };
    for (const path of ["/recettes","/production","/caisse","/cake-design","/stocks","/tableau-de-bord"]) revalidatePath(path);
    return { ok: true };
  } catch {
    return { ok: false, erreur: "Serveur inaccessible." };
  }
}

export async function syncLocalRecipesToCloud(recipes: FreeRecipe[]): Promise<{
  ok: boolean;
  count: number;
  recipes?: FreeRecipe[];
  erreur?: string;
}> {
  const ctx = await getSessionContext();
  if (!ctx || ctx.mode !== "supabase" || !canWrite(ctx.role)) {
    return { ok: false, count: 0, erreur: "Synchronisation non autorisée." };
  }
  if (recipes.length > 500) return { ok: false, count: 0, erreur: "500 recettes maximum par envoi ; scindez la sélection." };
  if (recipes.some(r => r.ingredients.some(l => l.subRecipeId && wouldCreateSubRecipeCycle(r.id, l.subRecipeId, recipes)))) return { ok: false, count: 0, erreur: "Cycle de sous-recettes : synchronisation refusée." };
  // IDs stables dérivés du tenant + ID local : reprise après coupure sans doublon.
  const { createHash } = await import("node:crypto");
  const mapped = new Map(recipes.map(r => {
    const h = createHash("sha256").update(`${ctx.clientId}:${r.id}`).digest("hex");
    return [r.id, /^[0-9a-f-]{36}$/i.test(r.id) ? r.id : `${h.slice(0,8)}-${h.slice(8,12)}-4${h.slice(13,16)}-a${h.slice(17,20)}-${h.slice(20,32)}`];
  }));
  let synced = 0;
  const pending = [...recipes], done = new Set<string>();
  while (pending.length) {
    const index = pending.findIndex(r => r.ingredients.every(l => !l.subRecipeId || !mapped.has(l.subRecipeId) || done.has(l.subRecipeId)));
    if (index < 0) return { ok: false, count: synced, erreur: "Dépendance de sous-recette non résolue." };
    const [r] = pending.splice(index, 1);
    const res = await saveFreeRecipeCloud({ ...r, id: mapped.get(r.id)!, ingredients: r.ingredients.map(l => ({ ...l, subRecipeId: l.subRecipeId ? mapped.get(l.subRecipeId) ?? l.subRecipeId : null })) });
    if (!res.ok) return { ok: false, count: synced, erreur: res.erreur ?? "Recettes conservées sur cet appareil : synchronisation impossible pour le moment." };
    done.add(r.id); synced++;
  }
  revalidatePath("/recettes");
  const fresh = await loadFreeRecipesCloud();
  return { ok: true, count: synced, recipes: fresh.recipes };
}
