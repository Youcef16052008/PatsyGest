import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { getSessionContext } from "@/lib/auth";
import { messageUtilisateur } from "@/lib/erreurs-db";
import { journalErreurRoute } from "@/lib/observabilite-route";
import { estProprietaireSeul } from "@/lib/permissions";
import { createRateLimiter } from "@/lib/rate-limit";
import { consumePersistentRateLimit, getRequestClientIp } from "@/lib/rate-limit-server";
import { lireFichierSauvegarde, MAX_OCTETS_RESTAURATION, resumeSauvegarde, validerSauvegarde, type Sauvegarde } from "@/lib/sauvegarde";
import { resoudreSecretHmacSauvegarde, verifierSignatureHmacSauvegarde } from "@/lib/sauvegarde-hmac";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const restaurationLimiter = createRateLimiter({ maxAttempts: 8, windowMs: 15 * 60_000, maxKeys: 512 });
const HEADERS = { "Cache-Control": "no-store" };

function refus(message: string, status: number, retryAfterMs?: number) {
  return NextResponse.json({ erreur: message }, { status, headers: { ...HEADERS, ...(retryAfterMs ? { "Retry-After": String(Math.max(1, Math.ceil(retryAfterMs / 1000))) } : {}) } });
}

function compteValide(value: unknown): value is Record<string, number> {
  return !!value && typeof value === "object" && !Array.isArray(value) && Object.values(value).every(n => typeof n === "number" && Number.isSafeInteger(n) && n >= 0);
}

/** L'analyse ne lit pas la base ; seule une confirmation explicite peut invoquer le service privilégié. */
export async function POST(request: Request) {
  const ctx = await getSessionContext({ allowLocked: true });
  if (!ctx) return refus("Session requise.", 401);
  if (!estProprietaireSeul(ctx.role)) return refus("Restauration réservée au propriétaire.", 403);
  if (ctx.mode !== "supabase") return refus("Restauration serveur indisponible en mode démonstration locale : la base n'existe pas sur ce serveur.", 400);

  const type = (request.headers.get("content-type") ?? "").toLowerCase();
  const multipart = type.includes("multipart/form-data");
  const longueurBrute = request.headers.get("content-length");
  const longueur = longueurBrute === null ? Number.NaN : Number(longueurBrute);
  if (!Number.isFinite(longueur) || longueur <= 0) return refus("Taille de la sauvegarde inconnue : envoyez le fichier avec sa taille déclarée.", 411);
  if (longueur > MAX_OCTETS_RESTAURATION + (multipart ? 262_144 : 0)) return refus(`Sauvegarde trop volumineuse (16 Mio maximum, reçu ${(longueur / 1024 / 1024).toFixed(1)} Mio).`, 413);

  const ip = await getRequestClientIp();
  const rate = await consumePersistentRateLimit(`restauration:${ip}:${ctx.clientId}`, 8, 15 * 60, restaurationLimiter);
  if (!rate.allowed) return refus(`Trop de tentatives de restauration. Réessayez dans ${Math.max(1, Math.ceil(rate.retryAfterMs / 60_000))} min.`, 429, rate.retryAfterMs);

  let etape = "lecture-corps";
  try {
    let dump: Sauvegarde;
    let mode = "confirmer";
    let confirmation = request.headers.get("x-patisgest-restore-confirmation") ?? "";
    if (multipart) {
      const form = await request.formData();
      mode = String(form.get("mode") ?? "analyser").trim();
      confirmation = String(form.get("confirmation") ?? "");
      if (mode !== "analyser" && mode !== "confirmer") return refus("Mode de restauration invalide.", 400);
      etape = "analyse-json";
      const lecture = await lireFichierSauvegarde(form.get("fichier"), ctx.clientId);
      if ("erreur" in lecture) return refus(lecture.erreur, 400);
      dump = lecture.dump;
    } else {
      const texte = await request.text();
      if (Buffer.byteLength(texte, "utf8") > MAX_OCTETS_RESTAURATION) return refus("Sauvegarde trop volumineuse (16 Mio maximum).", 413);
      etape = "analyse-json";
      const brut: unknown = JSON.parse(texte);
      etape = "validation-format";
      const validation = validerSauvegarde(brut);
      if (!validation.ok) return refus(`Sauvegarde refusée : ${validation.problemes.slice(0, 5).map(p => p.message).join(" ")}`, 422);
      dump = brut as Sauvegarde;
    }

    if (mode === "confirmer" && confirmation.trim().toUpperCase() !== "RESTAURER") return refus("Tapez RESTAURER pour confirmer.", 400);
    if (dump.client_id !== ctx.clientId) return refus("Cette sauvegarde appartient à un autre établissement : restauration interdite.", 403);
    etape = "verification-hmac";
    const hmac = verifierSignatureHmacSauvegarde(dump, ctx.clientId, resoudreSecretHmacSauvegarde());
    if (!hmac.ok) return refus(hmac.erreur, 403);
    if (mode === "analyser") {
      const analyse = resumeSauvegarde(dump);
      return NextResponse.json({ analyse, total: analyse.reduce((n, a) => n + a.lignes, 0), succes: "Fichier valide. Vérifiez le contenu puis confirmez la restauration." }, { status: 200, headers: HEADERS });
    }

    etape = "restauration";
    // La RPC publique est révoquée depuis 76 ; seul ce serveur, après HMAC et rôle, invoque service_role.
    const admin = createAdminClient();
    if (!admin) return refus("Restauration indisponible : clé service serveur non configurée.", 503);
    const { data, error } = await admin.rpc("patisgest_restaurer_sauvegarde_admin", { p_dump: dump, p_actor_auth_id: ctx.authUserId, p_allow_fiscal_override: false });
    if (error) return refus(error.code === "P0001" ? error.message : messageUtilisateur(error, "Restauration refusée"), error.code === "42501" ? 403 : 409);
    if (!data || typeof data !== "object" || Array.isArray(data)) return refus("Résultat non confirmé. Vérifiez les données avant de réessayer.", 502);
    const res = data as { insere?: unknown; ignore?: unknown };
    if (!compteValide(res.insere) || !compteValide(res.ignore)) return refus("Résultat non confirmé. Vérifiez les données avant de réessayer.", 502);
    const insere = Object.entries(res.insere).map(([table, lignes]) => ({ table, lignes }));
    const ignorees = Object.keys(res.ignore);
    const total = insere.reduce((n, i) => n + i.lignes, 0);
    revalidatePath("/parametres"); revalidatePath("/tableau-de-bord");
    return NextResponse.json({ ok: true, insere, ignore: res.ignore, total, succes: `Restauration terminée : ${total} ligne(s) réinsérée(s)${ignorees.length ? ` · ${ignorees.length} table(s) déjà présente(s) ignorée(s) (${ignorees.join(", ")}).` : "."}` }, { status: 200, headers: HEADERS });
  } catch (erreur) {
    if (erreur instanceof SyntaxError) return refus("Fichier illisible : ce n'est pas du JSON valide.", 400);
    journalErreurRoute("api/sauvegarde/restaurer", etape, erreur);
    return refus("Restauration interrompue. Vérifiez l'état des données avant de réessayer.", 503);
  }
}
