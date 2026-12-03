import { NextResponse } from "next/server";
import { canWrite, getSessionContext } from "@/lib/auth";
import {
  recognizeInvoiceImage,
  validerImageOcr,
  validerOctetsImageOcr,
  type OcrProfile,
} from "@/lib/ocr-server";
import { createConcurrencySemaphore, createRateLimiter } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const ENTETE_NO_STORE = { "Cache-Control": "no-store" };
const ocrUserLimiter = createRateLimiter({ maxAttempts: 15, windowMs: 60_000 });
const ocrConcurrency = createConcurrencySemaphore(2);
const PROFILES = new Set<OcrProfile>(["auto", "bon", "contrat", "difficile"]);

function erreur(code: string, message: string, status: number, extraHeaders?: Record<string, string>) {
  return NextResponse.json(
    { ok: false, code, erreur: message },
    { status, headers: { ...ENTETE_NO_STORE, ...extraHeaders } },
  );
}

/**
 * Lecture optique 100 % locale et hors-ligne (Tesseract.js multi-passes) pour
 * bons fournisseurs, factures et contrats papier. Aucune IA externe : le texte
 * est extrait tel qu'écrit sur le document, sans aucune conservation en base.
 */
export async function POST(request: Request) {
  const ctx = await getSessionContext();
  if (!ctx) return erreur("unauthorized", "Session requise.", 401);
  if (!canWrite(ctx.role)) return erreur("unauthorized", "Lecture non autorisée.", 403);

  const userKey = `ocr:${ctx.clientId}:${ctx.authUserId}`;
  const quota = ocrUserLimiter.consume(userKey);
  if (!quota.allowed) {
    const retrySec = Math.max(1, Math.ceil(quota.retryAfterMs / 1000));
    return erreur(
      "too-many-requests",
      "Trop de lectures OCR rapprochées. Patientez quelques secondes.",
      429,
      { "Retry-After": String(retrySec) },
    );
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return erreur("bad-format", "Photo illisible.", 400);
  }

  const fichier = formData.get("image");
  if (!(fichier instanceof File)) return erreur("missing", "Photo manquante.", 400);
  const validation = validerImageOcr({ type: fichier.type, size: fichier.size });
  if (!validation.ok) {
    return erreur(validation.code, validation.erreur, validation.status);
  }

  const altEntry = formData.get("altImage");
  let altFile: File | null = null;
  if (altEntry instanceof File && altEntry.size > 0) {
    const altValidation = validerImageOcr({ type: altEntry.type, size: altEntry.size });
    if (altValidation.ok) altFile = altEntry;
  }

  const rawProfile = String(formData.get("profile") ?? "auto").trim() as OcrProfile;
  const profile: OcrProfile = PROFILES.has(rawProfile) ? rawProfile : "auto";

  const release = ocrConcurrency.tryAcquire();
  if (!release) {
    return erreur(
      "too-many-requests",
      "Service OCR momentanément saturé. Réessayez dans un instant.",
      429,
      { "Retry-After": "5" },
    );
  }

  try {
    const image = Buffer.from(await fichier.arrayBuffer());
    const bytesCheck = validerOctetsImageOcr(image, fichier.type);
    if (!bytesCheck.ok) {
      return erreur(bytesCheck.code, bytesCheck.erreur, bytesCheck.status);
    }

    let altBuffer: Buffer | null = null;
    if (altFile) {
      const candidate = Buffer.from(await altFile.arrayBuffer());
      const altCheck = validerOctetsImageOcr(candidate, altFile.type);
      if (altCheck.ok) altBuffer = candidate;
    }

    const resultat = await recognizeInvoiceImage(image, {
      altImage: altBuffer,
      profile,
    });
    return NextResponse.json(
      {
        ok: true,
        text: resultat.text,
        confidence: resultat.confidence,
        lines: resultat.lines,
        lowConfidenceLines: resultat.lowConfidenceLines,
        passesUsed: resultat.passesUsed,
        selectedPass: resultat.selectedPass,
        engine: resultat.engine,
        languages: resultat.languages,
        offline: resultat.offline,
      },
      { status: 200, headers: ENTETE_NO_STORE },
    );
  } catch {
    // Aucun détail Tesseract, aucun chemin de fichier, aucune valeur d'env.
    return erreur("ocr-error", "Lecture de la photo impossible.", 500);
  } finally {
    release();
  }
}
