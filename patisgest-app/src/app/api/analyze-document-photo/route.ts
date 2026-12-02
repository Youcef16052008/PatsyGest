/**
 * Guide Étape 3 — Route serveur d'analyse photo (Gemini Vision).
 *
 * Reçoit une photo (bon de livraison fournisseur OU facture de charges :
 * Gaz, Électricité Sonelgaz, Eau, Loyer, Autres), la fait analyser par
 * Gemini Vision et renvoie un JSON normalisé par
 * `document-photo-normalizer.ts`.
 *
 * Sécurité :
 *  - `GEMINI_API_KEY` est lue côté serveur uniquement (jamais NEXT_PUBLIC_) ;
 *  - la session PâtisGest doit exister (même en mode démo) ;
 *  - taille et type d'image bornés, réponse JSON strictement schématisée.
 */
import { NextResponse } from "next/server";
import { GoogleGenAI, Type, ThinkingLevel } from "@google/genai";
import { getSessionContext } from "@/lib/auth";
import { createConcurrencySemaphore, createRateLimiter } from "@/lib/rate-limit";
import { journalErreurRoute } from "@/lib/observabilite-route";
import {
  DOCUMENT_TYPES,
  normalizeAnalyzedDocument,
  type NormalizedDocument,
} from "@/lib/document-photo-normalizer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_IMAGE_BYTES = 8 * 1024 * 1024; // 8 Mo
const ALLOWED_MIME = new Set(["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"]);

// Même durcissement que /api/invoice-ocr : quota par utilisateur et plafond de
// concurrence (chaque analyse appelle l'API Gemini payante).
const photoLimiter = createRateLimiter({ maxAttempts: 10, windowMs: 60_000 });
const photoConcurrency = createConcurrencySemaphore(2);

/** Vérifie les octets magiques : le contenu doit correspondre au MIME déclaré. */
function signatureImageOk(buf: Buffer, mime: string): boolean {
  if (mime === "image/jpeg") {
    return buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (mime === "image/png") {
    return (
      buf.length > 8 &&
      buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    );
  }
  if (mime === "image/webp") {
    return (
      buf.length > 12 &&
      buf.subarray(0, 4).toString("ascii") === "RIFF" &&
      buf.subarray(8, 12).toString("ascii") === "WEBP"
    );
  }
  if (mime === "image/heic" || mime === "image/heif") {
    if (buf.length < 12 || buf.subarray(4, 8).toString("ascii") !== "ftyp") return false;
    const brand = buf.subarray(8, 12).toString("ascii");
    return ["heic", "heix", "hevc", "hevx", "heim", "heis", "hevm", "hevs", "mif1", "msf1"].includes(brand);
  }
  return false;
}

const SYSTEM_INSTRUCTION = `Tu es l'assistant de saisie documentaire de PâtisGest, une application de gestion pour pâtisseries algériennes.
Analyse la photo envoyée et renvoie UNIQUEMENT un objet JSON valide, sans texte autour, avec cette structure :
{
  "documentType": "livraison" | "electricite" | "gaz" | "eau" | "loyer" | "autre",
  "supplierOrProvider": string,
  "totalDa": number | null,
  "date": "AAAA-MM-JJ" | null,
  "periode": "AAAA-MM-JJ" | null,
  "montantDa": number | null,
  "items": [ { "nom": string, "qty": number, "unite": "kg" | "g" | "L" | "ml" | "cl" | "pcs", "prixUnitaireDa": number | null } ]
}
Règles :
- "livraison" = bon ou facture de fournisseur de matières premières (farine, beurre, miel, crème, sucre, œufs…). Dans ce cas remplis "items" avec chaque ligne (quantité et unité lisibles sur le document, prix unitaire si lisible).
- "electricite" = facture Sonelgaz ; "gaz" = facture de gaz (butane) ; "eau" = facture d'eau (AGP/ADE) ; "loyer" = quittance de loyer ; "autre" = toute autre charge (télécom, assurance…). Dans ces cas, remplis "supplierOrProvider", "montantDa", "periode" et laisse "items" vide.
- Les montants sont en dinars algériens (DA), nombres décimaux sans espace ni symbole.
- N'invente aucune donnée illisible : mets null ou une chaîne vide plutôt que de deviner.
- Pour "documentType", déduis-le du contenu même si le document n'est pas libellé.`;

const RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    documentType: { type: Type.STRING },
    supplierOrProvider: { type: Type.STRING },
    totalDa: { type: Type.NUMBER, nullable: true },
    date: { type: Type.STRING, nullable: true },
    periode: { type: Type.STRING, nullable: true },
    montantDa: { type: Type.NUMBER, nullable: true },
    items: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          nom: { type: Type.STRING },
          qty: { type: Type.NUMBER },
          unite: { type: Type.STRING },
          prixUnitaireDa: { type: Type.NUMBER, nullable: true },
        },
        required: ["nom", "qty", "unite"],
      },
    },
  },
  required: ["documentType", "supplierOrProvider", "items"],
} as const;

function jsonError(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

export async function POST(request: Request) {
  let session: Awaited<ReturnType<typeof getSessionContext>> = null;
  try {
    session = await getSessionContext();
  } catch {
    session = null;
  }
  if (!session) {
    return jsonError("Session requise pour analyser une photo.", 401);
  }

  // Quota par compte : 10 analyses / minute, comme la lecture OCR locale.
  const quota = photoLimiter.consume(`photo:${session.clientId}:${session.authUserId}`);
  if (!quota.allowed) {
    const retrySec = Math.max(1, Math.ceil(quota.retryAfterMs / 1000));
    return NextResponse.json(
      { error: "Trop d'analyses photo rapprochées. Patientez quelques secondes." },
      { status: 429, headers: { "Retry-After": String(retrySec) } },
    );
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return jsonError(
      "Analyse photo indisponible : renseignez GEMINI_API_KEY côté serveur (.env.local).",
      503,
    );
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return jsonError("Requête invalide (FormData attendue).", 400);
  }
  const file = formData.get("file") ?? formData.get("photo");
  if (!(file instanceof File)) {
    return jsonError("Aucune image reçue (champ « file »).", 400);
  }
  if (!ALLOWED_MIME.has(file.type)) {
    return jsonError("Format d'image non pris en charge (JPEG, PNG, WebP ou HEIC).", 415);
  }
  if (file.size > MAX_IMAGE_BYTES) {
    return jsonError("Image trop lourde (8 Mo maximum).", 413);
  }
  const hint = String(formData.get("documentType") ?? "").trim();

  const buffer = Buffer.from(await file.arrayBuffer());
  // Le MIME déclaré ne suffit pas : un fichier arbitraire renommé en .png ne
  // doit jamais atteindre l'API Gemini (ni être traité inutilement).
  if (!signatureImageOk(buffer, file.type)) {
    return jsonError("Fichier illisible : l'image ne correspond pas à son format déclaré.", 415);
  }
  const base64 = buffer.toString("base64");

  // Plafond de concurrence : 2 analyses Gemini simultanées par instance.
  const release = photoConcurrency.tryAcquire();
  if (!release) {
    return jsonError("Trop d'analyses en cours sur le serveur. Réessayez dans un instant.", 429);
  }

  try {
    const ai = new GoogleGenAI({ apiKey });
    const result = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents: [
        {
          role: "user",
          parts: [
            { inlineData: { mimeType: file.type, data: base64 } },
            {
              text: hint && (DOCUMENT_TYPES as readonly string[]).includes(hint)
                ? `Type de document déclaré par l'utilisateur : ${hint}. Vérifie-le sur le document et corrige si nécessaire.`
                : "Analyse ce document.",
            },
          ],
        },
      ],
      config: {
        systemInstruction: SYSTEM_INSTRUCTION,
        responseMimeType: "application/json",
        responseJsonSchema: RESPONSE_SCHEMA,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        temperature: 0.1,
      },
    });

    const text = result.text ?? "";
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      return jsonError("Réponse du modèle illisible : réessayez avec une photo plus nette.", 502);
    }
    const normalized: NormalizedDocument = normalizeAnalyzedDocument(raw);
    if (!normalized.items.length && !normalized.bill && normalized.totalDa == null) {
      return jsonError("Aucune donnée exploitable détectée sur cette photo.", 422);
    }
    return NextResponse.json({ ok: true, document: normalized, session: { role: session.role, clientId: session.clientId } });
  } catch (error) {
    // Les messages bruts du fournisseur IA peuvent révéler des détails
    // internes : journalisés côté serveur, message générique côté client.
    journalErreurRoute("api/analyze-document-photo", "gemini", error);
    return jsonError("Analyse impossible : le service IA a rencontré une erreur. Réessayez avec une photo plus nette.", 502);
  } finally {
    release();
  }
}