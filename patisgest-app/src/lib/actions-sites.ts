"use server";

import { revalidatePath } from "next/cache";
import { getSessionContext } from "./auth";
import { createClient } from "./supabase/server";
import { estProprietaireSeul } from "./permissions";
import { upsertDemoSite } from "./demo-staff-store";

export type SiteState = { erreur?: string; succes?: string };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function enregistrerSite(_prev: SiteState, form: FormData): Promise<SiteState> {
  const ctx = await getSessionContext();
  if (!ctx || !estProprietaireSeul(ctx.role)) return { erreur: "Réservé au propriétaire connecté." };
  const id = String(form.get("id") ?? "").trim();
  const nom = String(form.get("nom") ?? "").trim();
  const type = String(form.get("type") ?? "");
  const adresse = String(form.get("adresse") ?? "").trim();
  if (!nom || nom.length > 100 || adresse.length > 200 || !["boutique", "laboratoire"].includes(type)) {
    return { erreur: "Nom, type ou adresse invalide." };
  }

  // Mode démo locale : les sites vivent dans le répertoire temporaire, pas dans Supabase.
  if (ctx.mode === "pilote-local") {
    upsertDemoSite({
      id: id || undefined,
      nom,
      type: type as "boutique" | "laboratoire",
      adresse: adresse || null,
    });
    revalidatePath("/parametres");
    revalidatePath("/tableau-de-bord");
    revalidatePath("/", "layout");
    return { succes: id ? "Site modifié." : "Boutique / site ajouté." };
  }

  if (id && !uuid.test(id)) return { erreur: "Identifiant de site invalide." };
  try {
    const db = await createClient();
    const valeurs = { nom, type, adresse: adresse || null };
    const result = id
      ? await db.from("sites").update(valeurs).eq("id", id).eq("client_id", ctx.clientId).select("id").maybeSingle()
      : await db.from("sites").insert({ ...valeurs, client_id: ctx.clientId }).select("id").single();
    if (result.error || !result.data) return { erreur: "Enregistrement refusé ou site introuvable." };
    revalidatePath("/parametres");
    revalidatePath("/tableau-de-bord");
    revalidatePath("/", "layout");
    return { succes: id ? "Site modifié." : "Site ajouté." };
  } catch {
    return { erreur: "Connexion indisponible ; le site n’a pas été confirmé." };
  }
}
