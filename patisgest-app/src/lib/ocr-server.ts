import "server-only";

import { existsSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { createWorker, OEM, PSM } from "tesseract.js";

/**
 * OCR serveur avancé (100 % local, hors-ligne) pour bons fournisseurs, factures
 * et contrats papier. Les modèles LSTM (`fra` + `ara` + `eng`) et le noyau WASM sont figés
 * dans le dépôt ; aucun appel réseau ni IA externe n'est effectué. La route ne
 * persiste ni l'image ni le texte brut et restitue le texte 100 % fidèle tel qu'écrit.
 */

export const TAILLE_IMAGE_OCR_MAX = 4_000_000;
export const TYPES_IMAGE_OCR = ["image/png", "image/jpeg", "image/webp"] as const;

export type OcrProfile = "auto" | "bon" | "contrat" | "difficile";

export type OcrLineInfo = {
  text: string;
  confidence: number;
};

export type CodeErreurOcr =
  | "missing"
  | "bad-format"
  | "too-large"
  | "unauthorized"
  | "no-text"
  | "ocr-error";

export type ValidationImageOcr =
  | { ok: true }
  | { ok: false; code: CodeErreurOcr; status: number; erreur: string };

export type ResultatOcr = {
  text: string;
  confidence: number;
  lines: OcrLineInfo[];
  lowConfidenceLines: number;
  passesUsed: number;
  selectedPass: string;
  engine: "tesseract.js";
  languages: ["fra", "ara", "eng"];
  offline: true;
};

export type RecognizeOcrOptions = {
  altImage?: Buffer | null;
  profile?: OcrProfile;
};

export function validerImageOcr(
  fichier: { type?: string; size?: number } | null | undefined,
): ValidationImageOcr {
  if (!fichier) {
    return { ok: false, code: "missing", status: 400, erreur: "Photo manquante." };
  }
  if (!fichier.type || !TYPES_IMAGE_OCR.includes(fichier.type as (typeof TYPES_IMAGE_OCR)[number])) {
    return { ok: false, code: "bad-format", status: 415, erreur: "Format de photo non pris en charge." };
  }
  if (!Number.isFinite(fichier.size) || (fichier.size ?? 0) <= 0) {
    return { ok: false, code: "bad-format", status: 415, erreur: "Photo illisible." };
  }
  if ((fichier.size ?? 0) > TAILLE_IMAGE_OCR_MAX) {
    return { ok: false, code: "too-large", status: 413, erreur: "Photo trop volumineuse." };
  }
  return { ok: true };
}

/** Vérifie la signature binaire réelle (octets magiques) contre le MIME déclaré. */
export function validerOctetsImageOcr(
  octets: Uint8Array,
  mime: string,
): ValidationImageOcr {
  if (!octets || octets.length === 0) {
    return { ok: false, code: "bad-format", status: 415, erreur: "Photo illisible." };
  }
  if (octets.length > TAILLE_IMAGE_OCR_MAX) {
    return { ok: false, code: "too-large", status: 413, erreur: "Photo trop volumineuse." };
  }
  const png =
    octets.length >= 8 &&
    octets[0] === 0x89 && octets[1] === 0x50 && octets[2] === 0x4e && octets[3] === 0x47 &&
    octets[4] === 0x0d && octets[5] === 0x0a && octets[6] === 0x1a && octets[7] === 0x0a;
  const jpeg =
    octets.length >= 3 &&
    octets[0] === 0xff && octets[1] === 0xd8 && octets[2] === 0xff;
  const webp =
    octets.length >= 12 &&
    octets[0] === 0x52 && octets[1] === 0x49 && octets[2] === 0x46 && octets[3] === 0x46 &&
    octets[8] === 0x57 && octets[9] === 0x45 && octets[10] === 0x42 && octets[11] === 0x50;

  const valide =
    (mime === "image/png" && png) ||
    (mime === "image/jpeg" && jpeg) ||
    (mime === "image/webp" && webp);

  if (!valide) {
    return { ok: false, code: "bad-format", status: 415, erreur: "Signature binaire d’image invalide." };
  }
  return { ok: true };
}

/**
 * Score composite de qualité d'une passe OCR (pure, testable unitairement) :
 * privilégie la confiance Tesseract et la proportion de caractères lisibles
 * (lettres FR/EN, chiffres, ponctuation usuelle) tout en pénalisant le bruit symbolique.
 */
export function scoreOcrPass(text: string, confidence: number): number {
  const trimmed = (text ?? "").trim();
  if (!trimmed) return 0;
  const nonSpace = trimmed.replace(/\s+/g, "");
  if (nonSpace.length === 0) return 0;

  const readableMatches = nonSpace.match(/[A-Za-zÀ-ÖØ-öø-ÿ0-9.,:;/%€°'’"()\-+]/g) ?? [];
  const readableRatio = readableMatches.length / nonSpace.length;
  const wordMatches = trimmed.match(/[A-Za-zÀ-ÖØ-öø-ÿ0-9]{2,}/g) ?? [];
  const lengthBonus = Math.min(25, Math.log2(wordMatches.length + 1) * 5.2);
  const safeConf = Number.isFinite(confidence) ? Math.max(0, Math.min(100, confidence)) : 0;

  // Pénalise fortement les sorties composées de symboles cassés (ex: ||| ~~~ ###)
  const penalty = readableRatio < 0.65 ? (0.65 - readableRatio) * 80 : 0;
  return Math.round((safeConf * (0.45 + 0.55 * readableRatio) + lengthBonus - penalty) * 100) / 100;
}

/** Nettoyage minimal sans jamais altérer un caractère du document (retire uniquement les espaces de fin de ligne). */
function nettoyerTexteFidele(raw: string): string {
  return raw
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[ \t]+$/g, ""))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Trouve la racine applicative même si le process démarre depuis le dépôt. */
function racineAppli(): string {
  const candidats = [
    /* turbopackIgnore: true */ process.cwd(),
    path.resolve(/* turbopackIgnore: true */ process.cwd(), "patisgest-app"),
    path.resolve(/* turbopackIgnore: true */ process.cwd(), "..", "patisgest-app"),
  ];
  for (const racine of candidats) {
    if (existsSync(/* turbopackIgnore: true */ path.join(racine, "public", "tessdata", "fra.traineddata"))) return racine;
  }
  return /* turbopackIgnore: true */ process.cwd();
}

function resoudreDossierPaquet(nom: string, base: string, racine: string): string {
  const candidats = [
    path.join(/* turbopackIgnore: true */ racine, "node_modules", nom),
    path.resolve(/* turbopackIgnore: true */ racine, "..", "node_modules", nom),
  ];
  for (const c of candidats) {
    // Ressources explicitement incluses par outputFileTracingIncludes dans next.config.ts.
    if (existsSync(/* turbopackIgnore: true */ c)) return realpathSync(/* turbopackIgnore: true */ c);
  }
  try {
    const req = createRequire(/* turbopackIgnore: true */ base);
    return realpathSync(/* turbopackIgnore: true */ path.dirname(req.resolve(`${nom}/package.json`)));
  } catch {
    return candidats[0];
  }
}

type PassOutcome = {
  label: string;
  text: string;
  confidence: number;
  lines: OcrLineInfo[];
  score: number;
};

export async function recognizeInvoiceImage(
  image: Buffer,
  options?: RecognizeOcrOptions,
): Promise<ResultatOcr> {
  const profile: OcrProfile = options?.profile ?? "auto";
  const altImage = options?.altImage ?? null;

  const racine = racineAppli();
  const langPath = path.join(racine, "public", "tessdata");
  const tesseractDir = resoudreDossierPaquet(
    "tesseract.js",
    path.join(racine, "package.json"),
    racine,
  );
  const corePath = resoudreDossierPaquet(
    "tesseract.js-core",
    path.join(tesseractDir, "package.json"),
    racine,
  );
  const workerPath = path.join(
    tesseractDir,
    "src",
    "worker-script",
    "node",
    "index.js",
  );

  if (
    !existsSync(/* turbopackIgnore: true */ path.join(langPath, "fra.traineddata")) ||
    !existsSync(/* turbopackIgnore: true */ path.join(langPath, "ara.traineddata")) ||
    !existsSync(/* turbopackIgnore: true */ path.join(langPath, "eng.traineddata")) ||
    !existsSync(/* turbopackIgnore: true */ corePath) ||
    !existsSync(/* turbopackIgnore: true */ workerPath)
  ) {
    throw new Error("Ressources OCR absentes du runtime serveur.");
  }

  const worker = await createWorker(["fra", "ara", "eng"], OEM.LSTM_ONLY, {
    langPath,
    corePath,
    workerPath,
    cachePath: langPath,
    cacheMethod: "readOnly",
    gzip: false,
    workerBlobURL: false,
    logger: () => {},
  });

  const runPass = async (buf: Buffer, psm: PSM, label: string): Promise<PassOutcome> => {
    await worker.setParameters({
      preserve_interword_spaces: "1",
      user_defined_dpi: "300",
      tessedit_pageseg_mode: psm,
    });
    const resultat = await worker.recognize(buf, {}, { text: true, blocks: true });
    const donnees = resultat.data as {
      text?: string;
      confidence?: number;
      lines?: Array<{ text?: string; confidence?: number }>;
    };
    const text = nettoyerTexteFidele(typeof donnees.text === "string" ? donnees.text : "");
    const confidence = Number.isFinite(donnees.confidence) ? Number(donnees.confidence) : 0;

    const rawLines = Array.isArray(donnees.lines) ? donnees.lines : [];
    const lines: OcrLineInfo[] =
      rawLines.length > 0
        ? rawLines
            .map((l) => ({
              text: (l.text ?? "").replace(/[\r\n]+/g, "").replace(/[ \t]+$/g, ""),
              confidence: Number.isFinite(l.confidence) ? Math.round(Number(l.confidence)) : Math.round(confidence),
            }))
            .filter((l) => l.text.trim().length > 0)
        : text
            .split("\n")
            .filter((l) => l.trim().length > 0)
            .map((l) => ({ text: l, confidence: Math.round(confidence) }));

    return {
      label,
      text,
      confidence: Math.round(confidence * 10) / 10,
      lines,
      score: scoreOcrPass(text, confidence),
    };
  };

  try {
    const primaryPsm =
      profile === "bon" || profile === "difficile" ? PSM.SINGLE_BLOCK : PSM.AUTO;
    const secondaryPsm = primaryPsm === PSM.SINGLE_BLOCK ? PSM.AUTO : PSM.SINGLE_BLOCK;

    const pass1 = await runPass(image, primaryPsm, `principale (${primaryPsm})`);
    let best = pass1;
    let passesUsed = 1;

    // Passe 2 : variante d'image complémentaire (Sauvola <-> niveaux de gris) ou repli PSM si qualité moyenne/faible
    const shouldRunPass2 =
      Boolean(altImage) ||
      profile === "difficile" ||
      best.confidence < 76 ||
      best.text.replace(/\s+/g, "").length < 24;

    if (shouldRunPass2) {
      const targetBuf = altImage ?? image;
      const targetPsm = altImage ? primaryPsm : secondaryPsm;
      const pass2 = await runPass(
        targetBuf,
        targetPsm,
        altImage ? `variante-restauree (${targetPsm})` : `repli-bloc (${targetPsm})`,
      );
      passesUsed++;
      if (pass2.score > best.score) best = pass2;
    }

    // Passe 3 (secours documents très abîmés, déchirés ou texte épars)
    const shouldRunRescue =
      (profile === "difficile" && best.confidence < 70) ||
      best.confidence < 58 ||
      best.text.replace(/\s+/g, "").length < 18;

    if (shouldRunRescue) {
      const pass3 = await runPass(image, PSM.SPARSE_TEXT, "secours-texte-epars (11)");
      passesUsed++;
      if (pass3.score > best.score) best = pass3;
    }

    const lowConfidenceLines = best.lines.filter((l) => l.confidence < 70).length;

    return {
      text: best.text,
      confidence: best.confidence,
      lines: best.lines,
      lowConfidenceLines,
      passesUsed,
      selectedPass: best.label,
      engine: "tesseract.js",
      languages: ["fra", "ara", "eng"],
      offline: true,
    };
  } finally {
    await worker.terminate();
  }
}
