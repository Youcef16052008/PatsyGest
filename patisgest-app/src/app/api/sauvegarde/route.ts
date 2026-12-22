import { NextResponse } from "next/server";
import { getSessionContext } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { lireModulesDesactives } from "@/lib/modules-access";
import { messageUtilisateur } from "@/lib/erreurs-db";
import { journalErreurRoute } from "@/lib/observabilite-route";
import { lirePages } from "@/lib/pagination";
import {
  ORDRE_RESTAURATION, colonneOrdre, colonneTenant, colonnesExport, construireSauvegarde, nomFichierSauvegarde, sourceLectureExport, MAX_OCTETS_SAUVEGARDE,
  type TableSauvegardee,
} from "@/lib/sauvegarde";
import { estProprietaireSeul } from "@/lib/permissions";
import { resoudreSecretHmacSauvegarde, signerSauvegardeHmac } from "@/lib/sauvegarde-hmac";
import { VERSION_SCHEMA_REQUISE } from "@/lib/schema-version";

export const dynamic = "force-dynamic";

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

  const disabled = await lireModulesDesactives(ctx);
  if (disabled === null || disabled.size > 0) return NextResponse.json({ erreur: "Sauvegarde indisponible : autorisations incomplètes ou modules désactivés." }, { status: 403 });

  let etape = "client";
  try {
    const supabase = await createClient();
    const tables: TableSauvegardee[] = [];
    const echecs: string[] = [];

    for (const table of ORDRE_RESTAURATION) {
      // `clients` s'isole par `id`, toutes les autres par `client_id`.
      // Certaines tables (Suite Pro DZ) trient par leur vraie PK et
      // `recettes_libres` se lit via `recettes_libres_visibles` (S03-F003).
      etape = `lecture:${table}`;
      const source = sourceLectureExport(table);
      const ordre = colonneOrdre(table);
      const lecture = await lirePages<Record<string, unknown>>(
        async (offset, limite) => {
          const { data, error } = await supabase.from(source).select(colonnesExport(table))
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
    const hmacSecret = resoudreSecretHmacSauvegarde();
    if (!hmacSecret) return NextResponse.json({ erreur: "La copie de sauvegarde est momentanément indisponible. Réessayez plus tard ou contactez le support PâtisGest." }, { status: 503 });
    const rawDump = construireSauvegarde(ctx.clientId, ctx.clientNom, tables);
    const dump = signerSauvegardeHmac(rawDump, hmacSecret, VERSION_SCHEMA_REQUISE);
    const json = JSON.stringify(dump);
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
    return NextResponse.json({ erreur: "Impossible de joindre votre espace pour le moment. Réessayez dans un instant." }, { status: 503 });
  }
}