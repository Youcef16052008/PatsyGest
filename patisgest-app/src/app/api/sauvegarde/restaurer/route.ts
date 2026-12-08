import { NextResponse } from "next/server";
import { getSessionContext } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { messageUtilisateur } from "@/lib/erreurs-db";
import { journalErreurRoute } from "@/lib/observabilite-route";
import { consumePersistentRateLimit, getRequestClientIp } from "@/lib/rate-limit-server";
import { createRateLimiter } from "@/lib/rate-limit";
import { MAX_OCTETS_RESTAURATION, validerSauvegarde } from "@/lib/sauvegarde";
import { estProprietaireSeul } from "@/lib/permissions";

export const dynamic = "force-dynamic";

/**
 * Formes acceptées :
 *  - `application/json`   : corps = dump complet (cas normal) ;
 *  - `multipart/form-data`: champ `fichier` = fichier `.json` (envoi direct
 *    depuis un navigateur ou `curl -F`).
 *
 * Le plafond (16 Mio, `MAX_OCTETS_RESTAURATION`) est vérifié AVANT de lire le
 * corps : un `Content-Length` absent fait refuser l'envoi plutôt que charger
 * une taille inconnue en mémoire.
 */
const restaurationLimiter = createRateLimiter({ maxAttempts: 8, windowMs: 15 * 60_000 });

/**
 * Crée une trace côté serveur sans jamais renvoyer le détail technique au
 * navigateur (ni nom de contrainte, ni fragment de données).
 */
function refus(message: string, status: number, retryAfterMs?: number) {
  return NextResponse.json(
    { erreur: message },
    {
      status,
      headers: {
        "Cache-Control": "no-store",
        ...(retryAfterMs ? { "Retry-After": String(Math.max(1, Math.ceil(retryAfterMs / 1000))) } : {}),
      },
    },
  );
}

/**
 * US-15.2 — restauration d'une sauvegarde JSON volumineuse (jusqu'à 16 Mio).
 *
 * Réservée au propriétaire. Ne fait AUCUNE écriture elle-même : elle délègue
 * à `public.restaurer_sauvegarde`, seule à connaître l'ordre des tables, le
 * silence temporaire des triggers d'audit et la trace unique de restauration.
 * Toute logique d'écriture dupliquée ici finirait par diverger de la RPC.
 */
export async function POST(request: Request) {
  const ctx = await getSessionContext({ allowLocked: true });
  if (!ctx) return refus("Session requise.", 401);
  // Même arbitrage que l'export : le propriétaire verrouillé doit pouvoir
  // restaurer ses propres données. La RPC re-vérifie le rôle de toute façon.
  if (!estProprietaireSeul(ctx.role)) return refus("Restauration réservée au propriétaire.", 403);
  if (ctx.mode !== "supabase") {
    return refus(
      "Restauration serveur indisponible en mode démonstration locale : la base n'existe pas sur ce serveur.",
      400,
    );
  }

  const ip = await getRequestClientIp();
  const rate = await consumePersistentRateLimit(`restauration:${ip}:${ctx.clientId}`, 8, 15 * 60, restaurationLimiter);
  if (!rate.allowed) {
    const minutes = Math.max(1, Math.ceil(rate.retryAfterMs / 60_000));
    return refus(`Trop de tentatives de restauration. Réessayez dans ${minutes} min.`, 429, rate.retryAfterMs);
  }

  // `Content-Length` peut manquer (transfert en morceaux) : on refuse alors
  // plutôt que de charger un corps de taille inconnue en mémoire.
  const longueurBrute = request.headers.get("content-length");
  const longueur = longueurBrute === null ? Number.NaN : Number(longueurBrute);
  if (!Number.isFinite(longueur) || longueur <= 0) {
    return refus("Taille de la sauvegarde inconnue : envoyez le fichier avec sa taille déclarée.", 411);
  }
  if (longueur > MAX_OCTETS_RESTAURATION) {
    return refus(`Sauvegarde trop volumineuse (16 Mio maximum, reçu ${(longueur / 1024 / 1024).toFixed(1)} Mio).`, 413);
  }

  let etape = "lecture-corps";
  try {
    let dump: unknown;
    const type = (request.headers.get("content-type") ?? "").toLowerCase();

    if (type.includes("multipart/form-data")) {
      const form = await request.formData();
      const fichier = form.get("fichier");
      if (!(fichier instanceof File) || fichier.size === 0) return refus("Choisissez un fichier de sauvegarde.", 400);
      // Le `Content-Length` global borne déjà l'envoi ; ce second contrôle
      // attrape le fichier noyé dans un formulaire multipart plus gros.
      if (fichier.size > MAX_OCTETS_RESTAURATION) return refus("Sauvegarde trop volumineuse (16 Mio maximum).", 413);
      etape = "analyse-json";
      dump = JSON.parse(await fichier.text());
    } else {
      etape = "lecture-corps";
      const texte = await request.text();
      if (Buffer.byteLength(texte, "utf8") > MAX_OCTETS_RESTAURATION) {
        return refus("Sauvegarde trop volumineuse (16 Mio maximum).", 413);
      }
      etape = "analyse-json";
      dump = JSON.parse(texte);
    }

    etape = "validation-format";
    const validation = validerSauvegarde(dump);
    if (!validation.ok) {
      // Un fichier refusé ne doit pas révéler la structure interne de la base :
      // les messages viennent de `validerSauvegarde`, pas de Postgres.
      return refus(
        `Sauvegarde refusée : ${validation.problemes.slice(0, 5).map((p) => p.message).join(" ")}`,
        422,
      );
    }
    const sauvegarde = dump as { client_id?: unknown };
    if (String(sauvegarde.client_id ?? "") !== ctx.clientId) {
      return refus("Cette sauvegarde appartient à un autre établissement : restauration interdite.", 403);
    }

    etape = "restauration";
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("restaurer_sauvegarde", { p_dump: dump });
    if (error) return refus(messageUtilisateur(error, "Restauration refusée"), 409);

    // Une réponse absente ou mal formée n'est PAS une preuve d'absence d'écriture.
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      return refus("Résultat non confirmé. Vérifiez les données avant de réessayer.", 502);
    }
    const res = data as { insere?: unknown; ignore?: unknown };
    const compteValide = (value: unknown): value is Record<string, number> =>
      !!value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      Object.values(value).every((n) => typeof n === "number" && Number.isSafeInteger(n) && n >= 0);
    if (!compteValide(res.insere) || !compteValide(res.ignore)) {
      return refus("Résultat non confirmé. Vérifiez les données avant de réessayer.", 502);
    }

    return NextResponse.json(
      { ok: true, insere: res.insere, ignore: res.ignore },
      { status: 200, headers: { "Cache-Control": "no-store" } },
    );
  } catch (erreur) {
    // `JSON.parse` échoue sur un fichier tronqué : message métier, pas technique.
    if (erreur instanceof SyntaxError) return refus("Fichier illisible : ce n'est pas du JSON valide.", 400);
    journalErreurRoute("api/sauvegarde/restaurer", etape, erreur);
    return refus("Restauration interrompue. Vérifiez l'état des données avant de réessayer.", 503);
  }
}
