import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { getSessionContext } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { interpreterPeriode, nomFichier } from "@/lib/csv";
import { lirePages } from "@/lib/pagination";
import { messageUtilisateur } from "@/lib/erreurs-db";
import { estProprietaireSeul } from "@/lib/permissions";
import { lireIdentiteEditeur, PLAFOND_TIMBRE_FISCAL_LF2027_DA } from "@/lib/fiscalite-dz";
import { extraireEcrituresPaiementsCakes } from "@/lib/export-comptable";
import { VERSION_SCHEMA_REQUISE } from "@/lib/schema-version";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ENTETE_NO_STORE = { "Cache-Control": "no-store" };

/**
 * Archive de contrôle fiscal Algérie (CTCA Art. 51 bis / LF 2026-2027 / DGI & DCP).
 *
 * Propriétaire uniquement (autorisé même en lecture de secours).
 * Vérifie d'abord l'intégrité cryptographique SHA-256 côté PostgreSQL via
 * `verifier_chaine_fiscale_dz()` : si une rupture existe, l'archive est
 * refusée en HTTP 409 afin de ne jamais certifier une chaîne altérée.
 */
export async function GET(request: Request) {
  const ctx = await getSessionContext({ allowLocked: true });
  if (!ctx) return NextResponse.json({ erreur: "Session requise." }, { status: 401, headers: ENTETE_NO_STORE });
  if (!estProprietaireSeul(ctx.role)) {
    return NextResponse.json(
      { erreur: "Archive fiscale DGI réservée au propriétaire." },
      { status: 403, headers: ENTETE_NO_STORE },
    );
  }
  if (ctx.mode !== "supabase") {
    return NextResponse.json(
      {
        erreur:
          "Archive fiscale DGI indisponible en mode démonstration locale : connectez votre instance PostgreSQL hébergée en Algérie.",
      },
      { status: 400, headers: ENTETE_NO_STORE },
    );
  }

  const params = new URL(request.url).searchParams;
  const periode = interpreterPeriode(params.get("du"), params.get("au"));
  if (!periode.ok) {
    return NextResponse.json({ erreur: periode.message }, { status: 400, headers: ENTETE_NO_STORE });
  }

  try {
    const supabase = await createClient();

    // 1. Vérification cryptographique complète de la chaîne côté PostgreSQL
    const verifRes = await supabase.rpc("verifier_chaine_fiscale_dz", {
      p_date_du: periode.du ?? null,
      p_date_au: periode.au ?? null,
    });
    if (verifRes.error) {
      const code = verifRes.error.code;
      const absente = code === "PGRST202" || code === "42883";
      return NextResponse.json(
        {
          erreur: absente
            ? "Migration 70 (scellement fiscal SHA-256) requise avant de produire une archive DGI."
            : messageUtilisateur(verifRes.error, "Vérification fiscale impossible"),
        },
        { status: absente ? 409 : 500, headers: ENTETE_NO_STORE },
      );
    }

    const verification = (verifRes.data ?? {}) as {
      ok?: boolean;
      ruptures_count?: number;
      ruptures?: unknown[];
      timbre_fiscal_periode_da?: number;
      derniers_hash?: Record<string, string>;
    };
    if (verification.ok !== true) {
      return NextResponse.json(
        {
          erreur:
            "Archive fiscale refusée : rupture détectée dans le chaînage cryptographique SHA-256.",
          ruptures_count: verification.ruptures_count ?? 0,
          ruptures: verification.ruptures ?? [],
        },
        { status: 409, headers: ENTETE_NO_STORE },
      );
    }

    // 2. Identité légale de l'établissement (`clients` s'isole par `id`)
    const { data: etablissement } = await supabase
      .from("clients")
      .select("id, nom, adresse, telephone, nif, nis, rc")
      .eq("id", ctx.clientId)
      .maybeSingle();

    // 3. Lecture paginée des pièces scellées sur la période
    const [ventesRes, avoirsRes, cloturesRes] = await Promise.all([
      lirePages<Record<string, unknown>>(
        async (offset, limite) => {
          let q = supabase
            .from("ventes")
            .select(
              "id, site_id, numero, ticket, date_vente, mode_paiement, vente_a_credit, total_ht, total_ttc, remise_da, emballage_da, timbre_fiscal_da, chaine_seq, hash_precedent, hash_courant, scelle_le",
            )
            .eq("client_id", ctx.clientId);
          if (periode.du) q = q.gte("date_vente", periode.du);
          if (periode.au) q = q.lte("date_vente", periode.au);
          const { data, error } = await q.order("chaine_seq", { ascending: true }).range(offset, offset + limite - 1);
          return { data: (data ?? null) as Record<string, unknown>[] | null, error };
        },
        20000,
      ),
      lirePages<Record<string, unknown>>(
        async (offset, limite) => {
          let q = supabase
            .from("avoirs")
            .select(
              "id, vente_id, site_id, numero, qte, pu_ht, tva_pct, total_ht, total_ttc, mode, motif, cree_le, chaine_seq, hash_precedent, hash_courant, scelle_le",
            )
            .eq("client_id", ctx.clientId);
          if (periode.du) q = q.gte("cree_le", `${periode.du}T00:00:00+01:00`);
          if (periode.au) q = q.lte("cree_le", `${periode.au}T23:59:59.999+01:00`);
          const { data, error } = await q.order("chaine_seq", { ascending: true }).range(offset, offset + limite - 1);
          return { data: (data ?? null) as Record<string, unknown>[] | null, error };
        },
        20000,
      ),
      lirePages<Record<string, unknown>>(
        async (offset, limite) => {
          let q = supabase
            .from("clotures")
            .select(
              "id, site_id, date_cloture, revision, caisse_bilan, created_at, chaine_seq, hash_precedent, hash_courant, scelle_le",
            )
            .eq("client_id", ctx.clientId);
          if (periode.du) q = q.gte("date_cloture", periode.du);
          if (periode.au) q = q.lte("date_cloture", periode.au);
          const { data, error } = await q.order("chaine_seq", { ascending: true }).range(offset, offset + limite - 1);
          return { data: (data ?? null) as Record<string, unknown>[] | null, error };
        },
        20000,
      ),
    ]);

    if (!ventesRes.ok || !avoirsRes.ok || !cloturesRes.ok) {
      const limite =
        (!ventesRes.ok && ventesRes.raison === "limite") ||
        (!avoirsRes.ok && avoirsRes.raison === "limite") ||
        (!cloturesRes.ok && cloturesRes.raison === "limite");
      return NextResponse.json(
        {
          erreur: limite
            ? "Archive trop volumineuse (> 20 000 pièces). Découpez l'export par mois ou trimestre."
            : "Lecture des pièces fiscales impossible.",
        },
        { status: limite ? 413 : 500, headers: ENTETE_NO_STORE },
      );
    }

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
              ? "Archive gâteaux trop volumineuse (> 20 000 dossiers). Découpez l'export par période."
              : "Lecture des encaissements gâteaux impossible.",
        },
        { status: cakesRes.raison === "limite" ? 413 : 500, headers: ENTETE_NO_STORE },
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

    const editeur = lireIdentiteEditeur();
    const corpsArchive = {
      format: "patisgest-archive-dgi-dz",
      version: "1.0",
      norme: "CTCA Art. 51 bis / LF 2026-2027 / Loi 18-07",
      schema_version: VERSION_SCHEMA_REQUISE,
      genere_le: new Date().toISOString(),
      periode: { du: periode.du ?? null, au: periode.au ?? null },
      editeur: {
        raison_sociale: editeur.raisonSociale,
        statut: editeur.statutJuridique,
        rc: editeur.rc,
        nif: editeur.nif,
        nis: editeur.nis,
        hebergeur: editeur.hebergeur,
      },
      etablissement: etablissement ?? { id: ctx.clientId, nom: ctx.clientNom },
      regles_fiscales: {
        timbre_fiscal_plafond_lf2027_da: PLAFOND_TIMBRE_FISCAL_LF2027_DA,
        algorithme_scellement: "SHA-256-CHAIN-V1",
      },
      verification_integrite: verification,
      compteurs: {
        ventes: ventesRes.lignes.length,
        avoirs: avoirsRes.lignes.length,
        clotures: cloturesRes.lignes.length,
        cakes_encaissements: cakesEcritures.paiementsDgi.length,
      },
      ventes: ventesRes.lignes,
      avoirs: avoirsRes.lignes,
      clotures: cloturesRes.lignes,
      cakes_encaissements: cakesEcritures.paiementsDgi,
    };

    const payloadJson = JSON.stringify(corpsArchive);
    const sha256Archive = createHash("sha256").update(payloadJson, "utf8").digest("hex");
    const enveloppe = JSON.stringify({ ...corpsArchive, sha256_archive: sha256Archive }, null, 2);
    const nom = nomFichier("archive-dgi").replace(/\.csv$/i, ".json");

    return new NextResponse(enveloppe, {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="${nom}"`,
        "Cache-Control": "no-store",
        "X-PatisGest-Archive-Sha256": sha256Archive,
        "X-PatisGest-Chaine-Ok": "true",
      },
    });
  } catch {
    return NextResponse.json(
      { erreur: "Base de données fiscale inaccessible depuis ce serveur." },
      { status: 503, headers: ENTETE_NO_STORE },
    );
  }
}
