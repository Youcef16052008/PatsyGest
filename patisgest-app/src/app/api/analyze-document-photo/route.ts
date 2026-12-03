/**
 * Analyse photo serveur (Gemini Vision) : bons fournisseurs et factures de
 * charges. La clé API reste côté serveur ; la réponse est normalisée puis
 * renvoyée dans les deux formats historiques de l'application.
 */
import { NextResponse } from "next/server";
import { GoogleGenAI, Type } from "@google/genai";
import { canWrite, getSessionContext } from "@/lib/auth";
import {
  DOCUMENT_TYPES,
  normalizeAnalyzedDocument,
} from "@/lib/document-photo-normalizer";
import type { CatalogMatchOption } from "@/lib/invoice-photo-parser";
import { journalErreurRoute } from "@/lib/observabilite-route";
import { createConcurrencySemaphore, createRateLimiter } from "@/lib/rate-limit";
import { jourLocal } from "@/lib/workspace-data";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_FILE_BYTES = 8 * 1024 * 1024;
const ALLOWED_MIMES = new Set(["image/jpeg", "image/jpg", "image/png", "image/webp", "image/heic", "image/heif"]);
const ENTETE_NO_STORE = { "Cache-Control": "no-store" };
const aiDocUserLimiter = createRateLimiter({ maxAttempts: 10, windowMs: 60_000 });
const aiDocConcurrency = createConcurrencySemaphore(2);

function jsonError(message: string, status: number, extraHeaders?: Record<string, string>) {
  return NextResponse.json(
    { erreur: message, error: message },
    { status, headers: { ...ENTETE_NO_STORE, ...extraHeaders } },
  );
}

/** Vérifie la signature binaire réelle contre le type MIME déclaré. */
function validerSignatureImage(octets: Uint8Array, mime: string): boolean {
  if (!octets || octets.length < 12) return false;
  const png =
    octets[0] === 0x89 && octets[1] === 0x50 && octets[2] === 0x4e && octets[3] === 0x47 &&
    octets[4] === 0x0d && octets[5] === 0x0a && octets[6] === 0x1a && octets[7] === 0x0a;
  const jpeg = octets[0] === 0xff && octets[1] === 0xd8 && octets[2] === 0xff;
  const webp =
    octets[0] === 0x52 && octets[1] === 0x49 && octets[2] === 0x46 && octets[3] === 0x46 &&
    octets[8] === 0x57 && octets[9] === 0x45 && octets[10] === 0x42 && octets[11] === 0x50;
  const heif = octets[4] === 0x66 && octets[5] === 0x74 && octets[6] === 0x79 && octets[7] === 0x70;

  if (mime === "image/png") return png;
  if (mime === "image/jpeg" || mime === "image/jpg") return jpeg;
  if (mime === "image/webp") return webp;
  if (mime === "image/heic" || mime === "image/heif") return heif;
  return false;
}

const SYSTEM_INSTRUCTION = `Tu es l'assistant de saisie documentaire de PâtisGest pour les pâtisseries algériennes.
Analyse la photo et renvoie uniquement un JSON valide, sans texte autour.
- "livraison" (ou "fournisseur") = bon/facture de matières premières : remplis items avec nom, qty, unite et prixUnitaireDa si lisible.
- "electricite" = Sonelgaz ; "gaz" = gaz/butane ; "eau" = AGP/ADE/SEAAL ; "loyer" = quittance ; "autre" = toute autre charge. Pour ces factures, remplis supplierOrProvider, totalDa, period et laisse items vide.
- Déduis le type du document même sans libellé explicite. Les montants sont en dinars algériens (DA), nombres décimaux sans espace ni symbole.
- N'invente aucune donnée illisible : utilise null ou une chaîne vide.`;

const RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    documentType: {
      type: Type.STRING,
      description: "livraison/fournisseur, electricite, gaz, eau, loyer ou autre.",
    },
    supplierOrProvider: { type: Type.STRING, description: "Fournisseur ou organisme facturé." },
    reference: { type: Type.STRING, nullable: true, description: "Numéro de bon, facture ou référence client." },
    date: { type: Type.STRING, nullable: true, description: "Date du document au format YYYY-MM-DD." },
    period: { type: Type.STRING, nullable: true, description: "Période facturée (ex. Mars 2026)." },
    totalDa: { type: Type.NUMBER, nullable: true, description: "Montant total TTC en DA." },
    summary: { type: Type.STRING, nullable: true, description: "Résumé français en une phrase." },
    items: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          nom: { type: Type.STRING, description: "Nom du produit livré." },
          qty: { type: Type.NUMBER, description: "Quantité exacte livrée." },
          unite: { type: Type.STRING, description: "kg, g, L, ml, cl ou pcs." },
          prixUnitaireDa: { type: Type.NUMBER, nullable: true, description: "Prix unitaire en DA si visible." },
        },
        required: ["nom", "qty", "unite"],
      },
    },
  },
  required: ["documentType", "supplierOrProvider", "items"],
};

function typeDepuisIndice(formData: FormData): string {
  const declared = String(formData.get("documentType") ?? "").trim();
  if ((DOCUMENT_TYPES as readonly string[]).includes(declared)) return declared;
  const mode = String(formData.get("modeHint") ?? "auto").trim();
  if (mode === "fournisseur") return "livraison";
  if (mode === "facture_charge") return "autre";
  return "auto";
}

export async function POST(request: Request) {
  let ctx: Awaited<ReturnType<typeof getSessionContext>> = null;
  try {
    ctx = await getSessionContext();
  } catch {
    ctx = null;
  }
  if (!ctx) return jsonError("Session requise.", 401);
  if (!canWrite(ctx.role)) {
    return jsonError("Accès réservé au propriétaire et au laboratoire pour analyser un document.", 403);
  }

  const quota = aiDocUserLimiter.consume(`ai-doc:${ctx.clientId}:${ctx.authUserId}`);
  if (!quota.allowed) {
    const retrySec = Math.max(1, Math.ceil(quota.retryAfterMs / 1000));
    return jsonError("Trop d’analyses photo rapprochées. Patientez quelques secondes.", 429, { "Retry-After": String(retrySec) });
  }

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return jsonError("Clé serveur GEMINI_API_KEY absente. Configurez-la côté serveur pour activer l’analyse IA par photo.", 503);
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return jsonError("Requête multipart invalide.", 400);
  }

  const file = formData.get("file") ?? formData.get("photo");
  if (!(file instanceof File)) return jsonError("Aucune image reçue.", 400);
  if (file.size <= 0) return jsonError("Photo vide.", 400);
  if (file.size > MAX_FILE_BYTES) return jsonError("Photo trop lourde (maximum 8 Mo).", 413);
  const mimeType = (file.type || "image/jpeg").toLowerCase();
  if (!ALLOWED_MIMES.has(mimeType)) {
    return jsonError("Format d’image non supporté. Utilisez JPG, PNG, WebP ou HEIC.", 415);
  }

  let catalog: CatalogMatchOption[] = [];
  const catalogRaw = formData.get("catalog");
  if (typeof catalogRaw === "string" && catalogRaw.trim()) {
    try {
      const parsed: unknown = JSON.parse(catalogRaw);
      if (Array.isArray(parsed)) {
        catalog = parsed
          .filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === "object" && typeof x.id === "string" && typeof x.nom === "string")
          .slice(0, 150)
          .map((x) => ({ id: String(x.id), nom: String(x.nom), unite: String(x.unite ?? "kg") }));
      }
    } catch {
      // Indice catalogue invalide : l'analyse reste possible sans rapprochement.
    }
  }

  const release = aiDocConcurrency.tryAcquire();
  if (!release) {
    return jsonError("Service d’analyse photo momentanément saturé. Réessayez dans un instant.", 429, { "Retry-After": "5" });
  }

  try {
    const bytes = Buffer.from(await file.arrayBuffer());
    if (!validerSignatureImage(bytes, mimeType)) {
      return jsonError("Signature binaire d’image invalide ou corrompue.", 415);
    }

    const declaredType = typeDepuisIndice(formData);
    const catalogHintText = catalog.length > 0
      ? `\nCatalogue actuel du stock (privilégie ces noms exacts si un article correspond) :\n${catalog.map((c) => `- ${c.nom} (${c.unite})`).join("\n")}`
      : "";
    const hint = declaredType === "auto"
      ? "Détermine automatiquement le type du document."
      : `Type de document déclaré par l'utilisateur : ${declaredType}. Vérifie-le sur le document et corrige si nécessaire.`;

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { "User-Agent": "aistudio-build" } },
    });
    const response = await ai.models.generateContent({
      model: "gemini-4-hydrogen",
      contents: [{
        role: "user",
        parts: [
          { inlineData: { mimeType, data: bytes.toString("base64") } },
          { text: `${hint}${catalogHintText}` },
        ],
      }],
      config: {
        systemInstruction: SYSTEM_INSTRUCTION,
        responseMimeType: "application/json",
        responseSchema: RESPONSE_SCHEMA,
      },
    });

    const rawText = response.text?.trim();
    if (!rawText) return jsonError("L’IA n’a retourné aucune donnée exploitable pour cette photo.", 422);

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawText);
    } catch {
      return jsonError("Réponse du modèle illisible : réessayez avec une photo plus nette.", 502);
    }

    const result = normalizeAnalyzedDocument(parsedJson, catalog, jourLocal());
    const document = normalizeAnalyzedDocument(result);
    if (!result.items.length && !document.bill && document.totalDa == null) {
      return jsonError("Aucune donnée exploitable détectée sur cette photo.", 422);
    }

    return NextResponse.json(
      {
        ok: true,
        result,
        document,
        session: { role: ctx.role, clientId: ctx.clientId },
      },
      { status: 200, headers: ENTETE_NO_STORE },
    );
  } catch (error) {
    // Les détails bruts du fournisseur peuvent être sensibles : journalisés
    // côté serveur, message générique côté client.
    journalErreurRoute("api/analyze-document-photo", "gemini", error);
    return jsonError("Analyse IA momentanément impossible pour cette photo. Réessayez ou utilisez la saisie rapide.", 502);
  } finally {
    release();
  }
}
