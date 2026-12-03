import { NextResponse } from "next/server";
import { GoogleGenAI, Type } from "@google/genai";
import { canWrite, getSessionContext } from "@/lib/auth";
import { normalizeAnalyzedDocument } from "@/lib/document-photo-normalizer";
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
    { erreur: message },
    { status, headers: { ...ENTETE_NO_STORE, ...extraHeaders } },
  );
}

/** Vérifie la signature binaire réelle (octets magiques) contre le type MIME déclaré. */
function validerSignatureImage(octets: Uint8Array, mime: string): boolean {
  if (!octets || octets.length < 12) return false;
  const png =
    octets[0] === 0x89 && octets[1] === 0x50 && octets[2] === 0x4e && octets[3] === 0x47 &&
    octets[4] === 0x0d && octets[5] === 0x0a && octets[6] === 0x1a && octets[7] === 0x0a;
  const jpeg = octets[0] === 0xff && octets[1] === 0xd8 && octets[2] === 0xff;
  const webp =
    octets[0] === 0x52 && octets[1] === 0x49 && octets[2] === 0x46 && octets[3] === 0x46 &&
    octets[8] === 0x57 && octets[9] === 0x45 && octets[10] === 0x42 && octets[11] === 0x50;
  // ISO BMFF (HEIC / HEIF) : boîte `ftyp` aux octets 4..7
  const heif =
    octets[4] === 0x66 && octets[5] === 0x74 && octets[6] === 0x79 && octets[7] === 0x70;

  if (mime === "image/png") return png;
  if (mime === "image/jpeg" || mime === "image/jpg") return jpeg;
  if (mime === "image/webp") return webp;
  if (mime === "image/heic" || mime === "image/heif") return heif;
  return false;
}

const RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    documentType: {
      type: Type.STRING,
      description:
        "Type exact du document analysé : 'fournisseur' (bon de livraison / facture de matières premières), 'gaz' (facture de gaz Sonelgaz ou bouteille/citerne), 'electricite' (facture d'électricité Sonelgaz), 'eau' (facture d'eau SEAAL/ADE), 'loyer' (quittance de loyer), ou 'autre_charge'.",
    },
    supplierOrProvider: {
      type: Type.STRING,
      description: "Nom du fournisseur (ex: Moulins d'Oran, grossiste) ou de l'organisme (ex: Sonelgaz, SEAAL).",
    },
    reference: {
      type: Type.STRING,
      description: "Numéro de bon, facture ou référence client visible sur le document.",
    },
    date: {
      type: Type.STRING,
      description: "Date du document au format YYYY-MM-DD si lisible, sinon chaîne vide.",
    },
    period: {
      type: Type.STRING,
      description: "Période facturée pour les charges (ex: 'T1 2026', 'Mars 2026'), sinon chaîne vide.",
    },
    totalDa: {
      type: Type.NUMBER,
      description: "Montant total à payer en Dinars Algériens (DA / DZD).",
    },
    summary: {
      type: Type.STRING,
      description: "Résumé court en français en 1 phrase de ce qui a été détecté.",
    },
    items: {
      type: Type.ARRAY,
      description:
        "Pour un bon ou une facture fournisseur : liste complète de chaque matière/produit livré avec sa quantité exacte, son unité (kg, g, L, ml, pcs) et son prix unitaire en DA si indiqué. Liste vide pour une facture gaz/électricité/eau/loyer.",
      items: {
        type: Type.OBJECT,
        properties: {
          designation: {
            type: Type.STRING,
            description: "Nom propre du produit (ex: Farine pâtissière, Miel, Beurre, Crème liquide, Amandes).",
          },
          quantity: {
            type: Type.NUMBER,
            description: "Quantité livrée numérique (ex: 20, 50, 30, 100).",
          },
          unit: {
            type: Type.STRING,
            description: "Unité normalisée parmi : 'kg', 'g', 'L', 'ml', 'pcs'.",
          },
          unitPriceDa: {
            type: Type.NUMBER,
            description: "Prix unitaire en DA (0 si non visible sur le bon de livraison).",
          },
          lineTotalDa: {
            type: Type.NUMBER,
            description: "Total de la ligne en DA (0 si non visible).",
          },
        },
        required: ["designation", "quantity", "unit"],
      },
    },
  },
  required: ["documentType", "supplierOrProvider", "totalDa", "summary", "items"],
};

export async function POST(request: Request) {
  const ctx = await getSessionContext();
  if (!ctx) return jsonError("Session requise.", 401);
  if (!canWrite(ctx.role)) {
    return jsonError(
      "Accès réservé au propriétaire et au laboratoire pour analyser un document.",
      403,
    );
  }

  const userKey = `ai-doc:${ctx.clientId}:${ctx.authUserId}`;
  const quota = aiDocUserLimiter.consume(userKey);
  if (!quota.allowed) {
    const retrySec = Math.max(1, Math.ceil(quota.retryAfterMs / 1000));
    return jsonError(
      "Trop d’analyses photo rapprochées. Patientez quelques secondes.",
      429,
      { "Retry-After": String(retrySec) },
    );
  }

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return jsonError(
      "Clé serveur GEMINI_API_KEY absente. Configurez GEMINI_API_KEY côté serveur pour activer l’analyse IA par photo.",
      503,
    );
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return jsonError("Requête multipart invalide.", 400);
  }

  const file = formData.get("photo");
  if (!(file instanceof File)) {
    return jsonError("Aucune photo reçue.", 400);
  }
  if (file.size <= 0 || file.size > MAX_FILE_BYTES) {
    return jsonError("Photo vide ou trop lourde (maximum 8 Mo).", 400);
  }
  const mimeType = (file.type || "image/jpeg").toLowerCase();
  if (!ALLOWED_MIMES.has(mimeType)) {
    return jsonError("Format d’image non supporté. Utilisez JPG, PNG ou WebP.", 415);
  }

  const modeHint = String(formData.get("modeHint") ?? "auto").trim();
  let catalog: CatalogMatchOption[] = [];
  const catalogRaw = formData.get("catalog");
  if (typeof catalogRaw === "string" && catalogRaw.trim()) {
    try {
      const parsed = JSON.parse(catalogRaw);
      if (Array.isArray(parsed)) {
        catalog = parsed
          .filter((x) => x && typeof x.id === "string" && typeof x.nom === "string")
          .slice(0, 150)
          .map((x) => ({ id: String(x.id), nom: String(x.nom), unite: String(x.unite ?? "kg") }));
      }
    } catch {
      // Ignore malformed catalog hint
    }
  }

  const release = aiDocConcurrency.tryAcquire();
  if (!release) {
    return jsonError(
      "Service d’analyse photo momentanément saturé. Réessayez dans un instant.",
      429,
      { "Retry-After": "5" },
    );
  }

  try {
    const bytes = Buffer.from(await file.arrayBuffer());
    if (!validerSignatureImage(bytes, mimeType)) {
      return jsonError("Signature binaire d’image invalide ou corrompue.", 415);
    }
    const base64Data = bytes.toString("base64");

    const catalogHintText =
      catalog.length > 0
        ? `\nCatalogue actuel du stock de la pâtisserie (privilégie ces noms exacts si un article correspond) :\n${catalog.map((c) => `- ${c.nom} (${c.unite})`).join("\n")}`
        : "";

    const hintInstruction =
      modeHint === "fournisseur"
        ? "L'utilisateur indique qu'il s'agit d'un BON DE LIVRAISON ou d'une FACTURE FOURNISSEUR de matières premières (ex: farine, miel, beurre, crème liquide, sucre, amandes)."
        : modeHint === "facture_charge"
          ? "L'utilisateur indique qu'il s'agit d'une FACTURE DE CHARGE (gaz, électricité Sonelgaz, eau SEAAL/ADE, loyer ou autre charge)."
          : "Détermine automatiquement s'il s'agit d'un bon/facture fournisseur de matières premières OU d'une facture de gaz, électricité (Sonelgaz), eau (SEAAL/ADE) ou loyer.";

    const prompt = `Tu es un assistant comptable spécialisé pour les pâtisseries et boulangeries en Algérie (monnaie : Dinar Algérien DA / DZD).
Analyse attentivement cette photo de document (facture imprimée, bon manuscrit, reçu Sonelgaz gaz/électricité, ticket grossiste, photo de marchandise/bon).
${hintInstruction}
Règles strictes :
1. Si c'est un bon fournisseur ou une livraison : extrais CHAQUE produit avec sa quantité exacte et son unité normalisée ('kg', 'g', 'L', 'ml', 'pcs'). Exemples : "20kg farine" -> quantity: 20, unit: "kg"; "100l creme liquide" -> quantity: 100, unit: "L". Si le prix unitaire ou total de ligne est visible, indique-le en DA, sinon mets 0.
2. Si c'est une facture Sonelgaz (gaz et/ou électricité), eau ou loyer : choisis documentType ('gaz', 'electricite', 'eau', 'loyer', 'autre_charge'), extrais l'organisme, la référence, la période facturée et le montant TTC total en DA dans totalDa.
3. N'invente jamais de produits absents du document.${catalogHintText}`;

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { "User-Agent": "aistudio-build" } },
    });

    const response = await ai.models.generateContent({
      model: "gemini-4-hydrogen",
      contents: [
        {
          role: "user",
          parts: [
            { inlineData: { mimeType, data: base64Data } },
            { text: prompt },
          ],
        },
      ],
      config: {
        responseMimeType: "application/json",
        responseSchema: RESPONSE_SCHEMA,
      },
    });

    const rawText = response.text?.trim();
    if (!rawText) {
      return jsonError("L’IA n’a retourné aucune donnée exploitable pour cette photo.", 422);
    }

    const parsedJson = JSON.parse(rawText);
    const normalized = normalizeAnalyzedDocument(parsedJson, catalog, jourLocal());
    return NextResponse.json({ result: normalized }, { status: 200, headers: ENTETE_NO_STORE });
  } catch (err) {
    journalErreurRoute("api/analyze-document-photo", "gemini", err);
    return jsonError(
      "Analyse IA momentanément impossible pour cette photo. Réessayez ou utilisez la saisie rapide.",
      502,
    );
  } finally {
    release();
  }
}