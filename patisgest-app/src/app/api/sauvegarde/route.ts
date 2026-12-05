import { NextResponse } from "next/server";
import { getSessionContext } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { lireModulesDesactives } from "@/lib/modules-access";
import { messageUtilisateur } from "@/lib/erreurs-db";
import { journalErreurRoute } from "@/lib/observabilite-route";
import { lirePages } from "@/lib/pagination";
import {
  ORDRE_RESTAURATION, colonneOrdre, colonneTenant, construireSauvegarde, nomFichierSauvegarde, sourceLectureExport, MAX_OCTETS_SAUVEGARDE,
  type TableSauvegardee,
} from "@/lib/sauvegarde";
import { estProprietaireSeul } from "@/lib/permissions";

export const dynamic = "force-dynamic";

/**
 * Tables de `ORDRE_RESTAURATION` dont la LECTURE est gatingée par module
 * (policies restrictives `module_guard_*`, migration 23). Une table est
 * lisible si AU MOINS UN de ses modules est actif ; sinon elle est ignorée
 * dans la sauvegarde au lieu de faire échouer l'export complet.
 */
const MODULES_PAR_TABLE_SAUVEGARDE: Record<string, readonly string[]> = {
  releve_temperatures: ["qualite"],
  nettoyages: ["qualite"],
  non_conformites: ["qualite"],
  transferts: ["transferts"],
  taches_planning: ["planning"],
  demandes_reassort: ["planning", "transferts"],
  recette_familles: ["recettes", "production", "cake-design", "planning"],
  recette_versions: ["recettes", "production", "cake-design"],
  ordres_fabrication: ["production", "planning", "cake-design"],
  cakes: ["cake-design"],
  cake_dz_metadata: ["cake-design"],
  bons_commande: ["achats"],
  historique_prix: ["achats", "simulation"],
  ventes: ["caisse", "cloture", "planning"],
  z_imports: ["caisse", "cloture"],
  clotures: ["cloture", "planning"],
};

/**
 * Export JSON partiel. Les comptes, réglages d'accès et données équipe ne
 * sont pas inclus ; ne pas l'utiliser comme sauvegarde complète de la base.
 * Réservé au propriétaire.
 * Lecture seule, aucune écriture.
 */
export async function GET() {
  // Sauvegarde = issue de secours : un propriétaire verrouillé doit pouvoir
  // emporter ses données (promesse « aucune donnée en otage »). Lecture seule.
  const ctx = await getSessionContext({ allowLocked: true });
  if (!ctx) return NextResponse.json({ erreur: "Session requise." }, { status: 401 });
  if (!estProprietaireSeul(ctx.role)) {
    return NextResponse.json({ erreur: "Sauvegarde réservée au propriétaire." }, { status: 403 });
  }
  if (ctx.mode !== "supabase") {
    return NextResponse.json(
      { erreur: "Sauvegarde serveur indisponible en mode démonstration locale : utilisez le bouton « Sauvegarder maintenant sur ce PC (.json) » dans Paramètres." },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  // Issue de secours : en mode démo/pilote local il n'y a pas de base à
  // exporter — message explicite plutôt qu'un 503 obscur.
  if (ctx.mode !== "supabase") {
    return NextResponse.json({ erreur: "Sauvegarde disponible en mode Supabase uniquement (base connectée requise)." }, { status: 503 });
  }

  const disabled = await lireModulesDesactives(ctx);
  // `null` = autorisations illisibles : on ne peut pas garantir le périmètre.
  if (disabled === null) return NextResponse.json({ erreur: "Sauvegarde indisponible : autorisations incomplètes." }, { status: 403 });
  // « Aucune donnée en otage » : désactiver un module optionnel (Cake Design,
  // Traçabilité…) ne doit jamais empêcher le propriétaire d'exporter ses
  // données. Les tables dont TOUS les modules sont désactivés sont ignorées
  // (leur lecture RLS échouerait de toute façon) ; les autres sont sauvegardées.
  const tablesAArchiver = ORDRE_RESTAURATION.filter((table) => {
    const modules = MODULES_PAR_TABLE_SAUVEGARDE[table];
    if (!modules) return true;
    return !modules.every((m) => disabled.has(m));
  });

  let etape = "client";
  try {
    const supabase = await createClient();
    const tables: TableSauvegardee[] = [];
    const echecs: string[] = [];

    for (const table of tablesAArchiver) {
      // `clients` s'isole par `id`, toutes les autres par `client_id`.
      // Certaines tables (Suite Pro DZ) trient par leur vraie PK et
      // `recettes_libres` se lit via `recettes_libres_visibles` (S03-F003).
      etape = `lecture:${table}`;
      const source = sourceLectureExport(table);
      const ordre = colonneOrdre(table);
      const lecture = await lirePages<Record<string, unknown>>(
        async (offset, limite) => {
          const { data, error } = await supabase.from(source).select("*")
            .eq(colonneTenant(table), ctx.clientId).order(ordre).range(offset, offset + limite - 1);
          return { data: data as Record<string, unknown>[] | null, error };
        },
        50000,
      );
      if (!lecture.ok) {
        if (lecture.raison === "lecture") {
          echecs.push(`${table} : ${lecture.error ? messageUtilisateur(lecture.error, "lecture refusée") : "lecture indisponible"}`);
        } else {
          echecs.push(`${table} : limite de 50 000 lignes atteinte; sauvegarde incomplète`);
        }
        continue;
      }
      tables.push({ table, lignes: lecture.lignes });
    }

    if (echecs.length > 0) {
      return NextResponse.json(
        { erreur: "Sauvegarde incomplète — aucune donnée partielle n'est produite.", details: echecs },
        { status: 500 },
      );
    }

    etape = "serialisation";
    const dump = construireSauvegarde(ctx.clientId, ctx.clientNom, tables);
    const json = JSON.stringify(dump, null, 2);
    etape = "taille";
    if (Buffer.byteLength(json, "utf8") > MAX_OCTETS_SAUVEGARDE) return NextResponse.json({erreur:"Sauvegarde trop volumineuse pour la restauration actuelle : contactez le support."},{status:413});
    return new NextResponse(json, {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="${nomFichierSauvegarde(ctx.clientNom)}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (erreur) {
    journalErreurRoute("api/sauvegarde", etape, erreur);
    return NextResponse.json({ erreur: "Supabase est inaccessible depuis ce serveur." }, { status: 503 });
  }
}