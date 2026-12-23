import { NextResponse } from "next/server";
import { getSessionContext } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { interpreterPeriode, nomFichier, versCsv, type ValeurCsv } from "@/lib/csv";
import {
  controleEquilibre,
  construireSyntheseG50Centimes,
  ecrituresComptables,
  entetesComptables,
  extraireEcrituresPaiementsCakes,
  type AvoirComptable,
  type VenteComptable,
} from "@/lib/export-comptable";
import { lirePages } from "@/lib/pagination";
import { messageUtilisateur } from "@/lib/erreurs-db";
import { estProprietaireSeul } from "@/lib/permissions";
import { centsToDa } from "@/lib/money-dz";
import { validerLignesAvoirsComptables,
  validerLignesVentesComptables,
} from "@/lib/export-comptable-lignes";

export const dynamic = "force-dynamic";

/**
 * MOD-15 / §8.3 — export comptable CSV.
 *
 * « date, pièce, compte auxiliaire, HT, TVA, TTC » — le format exact du CDC.
 *
 * Choix durs :
 *  * **Propriétaire uniquement.** Les ventes contiennent des marges ; un
 *    export brut d'un vendeur serait une fuite commerciale, et le CDC réserve
 *    l'export comptable à la direction.
 *  * **Avoirs inclus en négatif.** Les omettre gonflerait le CA déclaré.
 *  * **Refus si l'export ne se réconcilie pas.** Mieux vaut un 409 explicite
 *    qu'un fichier faux que le comptable prendra pour argent comptant. Les
 *    anomalies sont listées pour que la cause soit corrigeable.
 *  * **Les avoirs sont lus sans filtre de repli.** Si la migration 41 n'est pas
 *    déployée, on n'exporte *pas* silencieusement un CA sans avoirs : on le dit.
 */
export async function GET(request: Request) {
  // Export comptable = issue de secours en LECTURE, comme /api/export.
  const ctx = await getSessionContext({ allowLocked: true });
  if (!ctx) return NextResponse.json({ erreur: "Session requise." }, { status: 401 });
  if (!estProprietaireSeul(ctx.role)) {
    return NextResponse.json({ erreur: "Export comptable réservé au propriétaire." }, { status: 403 });
  }
  if (ctx.mode !== "supabase") {
    return NextResponse.json(
      { erreur: "L’export comptable n’est pas disponible en démonstration locale. Connectez votre espace pour exporter les écritures certifiées." },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  const params = new URL(request.url).searchParams;
  const periode = interpreterPeriode(params.get("du"), params.get("au"));
  if (!periode.ok) return NextResponse.json({ erreur: periode.message }, { status: 400 });

  try {
    const supabase = await createClient();

    const ventesLecture = await lirePages<VenteComptable>(
      async (offset, limite) => {
        const build = (cols: string) => {
          let q = supabase.from("ventes").select(cols).eq("client_id", ctx.clientId);
          if (periode.du) q = q.gte("date_vente", periode.du);
          if (periode.au) q = q.lte("date_vente", periode.au);
          return q.order("id").range(offset, offset + limite - 1);
        };
        let { data, error } = await build(
          "id, numero, date_vente, site_id, total_ht, total_ttc, timbre_fiscal_da, lignes",
        );
        if (error && error.code === "42703") {
          ({ data, error } = await build("id, numero, date_vente, site_id, total_ht, total_ttc, lignes"));
        }
        return { data: (data ?? null) as VenteComptable[] | null, error };
      },
      20000,
    );
    if (!ventesLecture.ok) {
      if (ventesLecture.raison === "limite") {
        return NextResponse.json(
          { erreur: "Export refusé : plus de 20 000 ventes. Limitez la période d'export." },
          { status: 413 },
        );
      }
      return NextResponse.json(
        { erreur: ventesLecture.error ? messageUtilisateur(ventesLecture.error, "Export impossible") : "Export impossible" },
        { status: 500 },
      );
    }

    let avoirs: AvoirComptable[] = [];
    {
      // H12-11 : un `.limit(20000)` sans sonde livrait silencieusement un
      // fichier avec les 20 000 premiers avoirs. La même pagination sûre que
      // les ventes refuse désormais tout dépassement avant le premier octet
      // CSV ; une lecture en erreur ne produit aucun fichier partiel.
      const avoirsLecture = await lirePages<{
        id: string; numero: string; cree_le: string; total_ht: number; total_ttc: number; tva_pct: number;
      }>(
        async (offset, limite) => {
          let q = supabase
            .from("avoirs")
            .select("id, numero, cree_le, site_id, total_ht, total_ttc, tva_pct")
            .eq("client_id", ctx.clientId);
          if (periode.du) q = q.gte("cree_le", `${periode.du}T00:00:00+01:00`);
          if (periode.au) q = q.lte("cree_le", `${periode.au}T23:59:59.999+01:00`);
          const { data, error } = await q.order("id").range(offset, offset + limite - 1);
          return { data: (data ?? null) as {
            id: string; numero: string; cree_le: string; total_ht: number; total_ttc: number; tva_pct: number;
          }[] | null, error };
        },
        20000,
      );
      if (!avoirsLecture.ok) {
        if (avoirsLecture.raison === "limite") {
          return NextResponse.json(
            { erreur: "Export refusé : plus de 20 000 avoirs. Limitez la période d'export." },
            { status: 413 },
          );
        }
        const erreur = avoirsLecture.error as { code?: string | null; message?: string | null } | null | undefined;
        const absente = erreur?.code === "42P01" || erreur?.code === "PGRST205";
        return NextResponse.json(
          {
            erreur: absente
              ? "L’export comptable sera complet une fois votre espace à jour : sans les retours, le chiffre d’affaires exporté serait inexact."
              : erreur ? messageUtilisateur(erreur, "Export impossible") : "Export impossible",
          },
          { status: absente ? 409 : 500 },
        );
      }
      const avoirsValides = validerLignesAvoirsComptables(avoirsLecture.lignes);
      if (!avoirsValides.ok) {
        return NextResponse.json(
          { erreur: `Export refusé : ligne d'avoir illisible (${avoirsValides.raison}).` },
          { status: 500 },
        );
      }
      const fmtAlgiersDate = (iso: string): string => {
        const dt = new Date(iso);
        if (Number.isNaN(dt.getTime())) return String(iso).slice(0, 10);
        return new Intl.DateTimeFormat("en-CA", {
          timeZone: "Africa/Algiers",
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
        }).format(dt);
      };
      avoirs = avoirsValides.lignes.map((a) => ({
        id: a.id,
        numero: a.numero,
        date: fmtAlgiersDate(a.cree_le),
        site: ctx.clientNom,
        totalHT: a.total_ht,
        totalTTC: a.total_ttc,
        tva: a.tva_pct,
      }));
    }

    // Les lignes de vente portent la TVA par ligne (RG-06.3 : TVA par nature et
    // par ligne). On agrège le taux effectif du ticket pour le contrôle.
    // H16-06 : aucune ligne PostgREST incomplète ne doit produire un NaN dans
    // le CSV ; le validateur pure refuse l'export avant toute écriture.
    const ventesValides = validerLignesVentesComptables(ventesLecture.lignes);
    if (!ventesValides.ok) {
      return NextResponse.json(
        { erreur: `Export refusé : ligne de vente illisible (${ventesValides.raison}).` },
        { status: 500 },
      );
    }
    const ventes: VenteComptable[] = ventesValides.lignes.map((v) => {
      const lignes = v.lignes ?? [];
      const taux = lignes
        .map((l) => l.tva)
        .filter((t): t is number => typeof t === "number" && Number.isFinite(t));
      const uniqueTaux = Array.from(new Set(taux));
      const tva =
        uniqueTaux.length === 1
          ? uniqueTaux[0]
          : v.total_ht > 0
            ? Math.round(((v.total_ttc - v.total_ht) / v.total_ht) * 10000) / 100
            : uniqueTaux.length
              ? Math.max(...uniqueTaux)
              : 0;
      return {
        id: v.id,
        numero: v.numero,
        date: String(v.date_vente).slice(0, 10),
        site: ctx.clientNom,
        totalHT: v.total_ht,
        totalTTC: v.total_ttc,
        tva,
        timbreFiscal: v.timbre_fiscal_da ?? 0,
        lignes: lignes.length > 0 ? lignes : undefined,
      };
    });

    // ML-17 + ML-08 : encaissements réels de commandes gâteaux paginés (acompte J1, solde J5, remboursement)
    // filtrés strictement sur la date réelle d'encaissement (zéro double-compte, pas de troncature 1 000 lignes).
    const cakesRes = await lirePages<{ id: string; numero?: string | null; tva_pct?: number | null; paiements?: unknown }>(
      async (offset, limite) => {
        const { data, error } = await supabase
          .from("cakes")
          .select("id, numero, tva_pct, paiements")
          .eq("client_id", ctx.clientId)
          .order("id", { ascending: true })
          .range(offset, offset + limite - 1);
        return {
          data: (data ?? null) as Array<{ id: string; numero?: string | null; tva_pct?: number | null; paiements?: unknown }> | null,
          error,
        };
      },
      20000,
    );
    if (!cakesRes.ok) {
      return NextResponse.json(
        {
          erreur:
            cakesRes.raison === "limite"
              ? "Trop de commandes gâteaux (> 20 000). Découpez l'export par période."
              : "Lecture des encaissements gâteaux impossible.",
        },
        { status: cakesRes.raison === "limite" ? 413 : 500, headers: { "Cache-Control": "no-store" } },
      );
    }
    const cakesEcritures = extraireEcrituresPaiementsCakes(
      cakesRes.lignes.map((c) => ({
        id: c.id,
        numero: c.numero,
        site: ctx.clientNom,
        tvaPct: c.tva_pct,
        paiements: c.paiements,
      })),
      { du: periode.du, au: periode.au },
    );

    if (params.get("format") === "g50") {
      const g50 = construireSyntheseG50Centimes({
        ventes: [...ventes, ...cakesEcritures.ventes],
        avoirs: [...avoirs, ...cakesEcritures.avoirs],
      });
      if (!g50.complete) {
        return NextResponse.json({
          erreur: "Synthèse G50 préparatoire refusée : certaines pièces n'ont pas une ventilation TVA fiable. Corrigez-les avant export.",
          piecesNonVentilees: g50.piecesNonVentilees,
        }, { status: 409, headers: { "Cache-Control": "no-store" } });
      }
      const csvG50 = versCsv(
        ["taux_tva_pct", "base_ht_centimes", "tva_centimes", "ttc_centimes", "nombre_pieces"],
        g50.lignes.map((row) => [row.tauxTvaPct, row.baseHtCentimes, row.tvaCentimes, row.ttcCentimes, row.pieces] as ValeurCsv[]),
      );
      return new NextResponse(csvG50, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="${nomFichier("g50-preparatoire")}"`,
          "Cache-Control": "no-store",
          "X-PatisGest-G50-Preparatoire": "1",
          "X-PatisGest-G50-Complete": "true",
        },
      });
    }

    const ecritures = ecrituresComptables({
      ventes: [...ventes, ...cakesEcritures.ventes],
      avoirs: [...avoirs, ...cakesEcritures.avoirs],
    });
    const equilibre = controleEquilibre(ecritures);

    if (!equilibre.verse) {
      const anomalies = ecritures.filter((l) => l.anomalie).slice(0, 20).map((l) => l.piece);
      return NextResponse.json(
        {
          erreur:
            `Export refusé : il ne se réconcilie pas au centime (écart ${equilibre.ecart}). ` +
            "Un fichier faux est plus dangereux qu'aucun fichier. Corrigez les pièces listées puis réexportez.",
          ecart: equilibre.ecart,
          anomalies: equilibre.anomalies,
          pieces: anomalies,
        },
        { status: 409 },
      );
    }

    const csv = versCsv(
      entetesComptables,
      ecritures.map(
        (l) =>
          [
            l.date,
            l.piece,
            l.compteAuxiliaire,
            l.ht,
            l.tva,
            l.ttc,
            l.timbreFiscal,
            l.sens,
            l.anomalie,
            centsToDa(l.ventilationTva.tva0Cents),
            centsToDa(l.ventilationTva.tva9Cents),
            centsToDa(l.ventilationTva.tva19Cents),
          ] as ValeurCsv[],
      ),
    );

    return new NextResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${nomFichier("comptable")}"`,
        "Cache-Control": "no-store",
        // Exposé au client pour qu'il puisse afficher le total avant de remettre
        // le fichier : un comptable demande toujours le contrôle de cohérence.
        "X-PatisGest-Ecart": String(equilibre.ecart),
        "X-PatisGest-Total-Ht": String(equilibre.totalHT),
        "X-PatisGest-Total-Tva": String(equilibre.totalTVA),
        "X-PatisGest-Total-Ttc": String(equilibre.totalTTC),
        "X-PatisGest-Total-Timbre": String(equilibre.totalTimbreFiscal),
      },
    });
  } catch {
    return NextResponse.json({ erreur: "Impossible de joindre votre espace pour le moment. Réessayez dans un instant." }, { status: 503 });
  }
}
