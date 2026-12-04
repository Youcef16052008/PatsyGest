"use client";

/**
 * Pré-traitement navigateur (téléphone & PC) sur HTML5 Canvas :
 * - respecte l'orientation EXIF téléphone + rotation manuelle 90°
 * - normalise la résolution vers ~1800px (équivalent 300 DPI)
 * - redresse automatiquement l'inclinaison détectée (deskew)
 * - ajoute une marge blanche de sécurité autour du texte
 * - génère 2 variantes optimisées (< 3.5 Mo) pour la lecture OCR multi-passes locale
 */

import { logIgnoredError } from "./safe-error.ts";
import {
  enhanceDocumentPixels,
  estimateSkewAngleDeg,
  rgbaToGrayscale,
  type DocumentImageDiagnostics,
  type OcrEnhancementPreset,
} from "./ocr-image-pipeline";

export type PreparedOcrImages = {
  primaryBlob: Blob;
  secondaryBlob: Blob | null;
  enhancedPreviewUrl: string;
  diagnostics: DocumentImageDiagnostics;
  appliedDeskewDeg: number;
  width: number;
  height: number;
};

async function loadImageSource(file: File): Promise<{
  source: CanvasImageSource;
  width: number;
  height: number;
  cleanup: () => void;
}> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => bitmap.close(),
      };
    } catch (ignoredErr) {
      // Repli <img> si createImageBitmap ne supporte pas le format
      logIgnoredError("ocr-image-enhance", ignoredErr);
    }
  }

  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Image illisible par le navigateur."));
      el.src = url;
    });
    return {
      source: img,
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      cleanup: () => URL.revokeObjectURL(url),
    };
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err;
  }
}

async function canvasToBlob(canvas: HTMLCanvasElement, mime: "image/png" | "image/jpeg", quality?: number): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error("Encodage image impossible."));
      },
      mime,
      quality,
    );
  });
}

async function exportCompactImageBlob(canvas: HTMLCanvasElement, preferPng: boolean): Promise<Blob> {
  const MAX_BYTES = 3_400_000;
  if (preferPng) {
    const png = await canvasToBlob(canvas, "image/png");
    if (png.size <= MAX_BYTES) return png;
  }
  const jpgHigh = await canvasToBlob(canvas, "image/jpeg", 0.92);
  if (jpgHigh.size <= MAX_BYTES) return jpgHigh;
  return canvasToBlob(canvas, "image/jpeg", 0.8);
}

/**
 * Prépare et restaure localement la photo sur téléphone ou PC avant envoi à `/api/invoice-ocr`.
 */
export async function prepareDocumentForLocalOcr(
  file: File,
  options?: { preset?: OcrEnhancementPreset; manualRotationDeg?: number },
): Promise<PreparedOcrImages> {
  const preset = options?.preset ?? "auto";
  const manualRot = (((options?.manualRotationDeg ?? 0) % 360) + 360) % 360;

  const loaded = await loadImageSource(file);
  try {
    const swapDims = manualRot === 90 || manualRot === 270;
    const rawW = swapDims ? loaded.height : loaded.width;
    const rawH = swapDims ? loaded.width : loaded.height;

    // Normalisation vers une largeur optimale OCR (upscale si trop petit, downscale si photo 12MP+)
    const TARGET_MAX = 1850;
    const TARGET_MIN = 1100;
    let scale = 1;
    if (Math.max(rawW, rawH) > TARGET_MAX) {
      scale = TARGET_MAX / Math.max(rawW, rawH);
    } else if (rawW < TARGET_MIN && Math.max(rawW, rawH) * 2 <= TARGET_MAX) {
      scale = Math.min(2, TARGET_MIN / Math.max(1, rawW));
    }

    const workW = Math.max(1, Math.round(rawW * scale));
    const workH = Math.max(1, Math.round(rawH * scale));

    // 1. Canvas de base (rotation manuelle + redimensionnement bicubique)
    const baseCanvas = document.createElement("canvas");
    baseCanvas.width = workW;
    baseCanvas.height = workH;
    const baseCtx = baseCanvas.getContext("2d", { willReadFrequently: true });
    if (!baseCtx) throw new Error("Canvas 2D indisponible.");
    baseCtx.fillStyle = "#ffffff";
    baseCtx.fillRect(0, 0, workW, workH);
    baseCtx.imageSmoothingEnabled = true;
    baseCtx.imageSmoothingQuality = "high";
    baseCtx.save();
    baseCtx.translate(workW / 2, workH / 2);
    if (manualRot !== 0) baseCtx.rotate((manualRot * Math.PI) / 180);
    const drawW = swapDims ? workH : workW;
    const drawH = swapDims ? workW : workH;
    baseCtx.drawImage(loaded.source, -drawW / 2, -drawH / 2, drawW, drawH);
    baseCtx.restore();

    // 2. Estimation d'inclinaison (deskew) et redressement si nécessaire
    let appliedDeskewDeg = 0;
    let workingCanvas = baseCanvas;
    if (preset !== "original") {
      const sampleData = baseCtx.getImageData(0, 0, workW, workH);
      const sampleGray = rgbaToGrayscale(sampleData.data, workW, workH);
      const skew = estimateSkewAngleDeg(sampleGray, workW, workH);
      if (Math.abs(skew) >= 0.6 && Math.abs(skew) <= 12) {
        appliedDeskewDeg = skew;
        // Échantillonner la luminance moyenne du bord pour éviter un faux contraste blanc/ombre lors de la rotation
        let borderSum = 0;
        let borderCount = 0;
        const stepX = Math.max(1, Math.floor(workW / 80));
        const stepY = Math.max(1, Math.floor(workH / 80));
        for (let x = 0; x < workW; x += stepX) {
          borderSum += sampleGray[x] + sampleGray[(workH - 1) * workW + x];
          borderCount += 2;
        }
        for (let y = 0; y < workH; y += stepY) {
          borderSum += sampleGray[y * workW] + sampleGray[y * workW + (workW - 1)];
          borderCount += 2;
        }
        const borderVal = Math.max(0, Math.min(255, Math.round(borderSum / Math.max(1, borderCount))));
        const deskewCanvas = document.createElement("canvas");
        deskewCanvas.width = workW;
        deskewCanvas.height = workH;
        const dCtx = deskewCanvas.getContext("2d", { willReadFrequently: true });
        if (dCtx) {
          dCtx.fillStyle = `rgb(${borderVal}, ${borderVal}, ${borderVal})`;
          dCtx.fillRect(0, 0, workW, workH);
          dCtx.imageSmoothingEnabled = true;
          dCtx.imageSmoothingQuality = "high";
          dCtx.translate(workW / 2, workH / 2);
          dCtx.rotate((-skew * Math.PI) / 180);
          dCtx.drawImage(baseCanvas, -workW / 2, -workH / 2);
          workingCanvas = deskewCanvas;
        }
      }
    }

    // 3. Restauration pixel (ombres, bruit, netteté, Sauvola adaptatif)
    const wCtx = workingCanvas.getContext("2d", { willReadFrequently: true });
    if (!wCtx) throw new Error("Canvas 2D indisponible.");
    const imageData = wCtx.getImageData(0, 0, workW, workH);
    const restored = enhanceDocumentPixels(imageData.data, workW, workH, preset);

    // Nettoyer les coins hors-cadre générés par la rotation deskew pour un fond parfaitement blanc
    if (appliedDeskewDeg !== 0) {
      const invRad = (appliedDeskewDeg * Math.PI) / 180;
      const cosA = Math.cos(invRad);
      const sinA = Math.sin(invRad);
      const cx = workW / 2;
      const cy = workH / 2;
      const margin = 3;
      const maxX = workW - 1 - margin;
      const maxY = workH - 1 - margin;
      for (let y = 0; y < workH; y++) {
        const dy = y - cy;
        for (let x = 0; x < workW; x++) {
          const dx = x - cx;
          const sx = dx * cosA - dy * sinA + cx;
          const sy = dx * sinA + dy * cosA + cy;
          if (sx < margin || sx > maxX || sy < margin || sy > maxY) {
            const o = (y * workW + x) * 4;
            restored.enhancedGrayRgba[o] = 255;
            restored.enhancedGrayRgba[o + 1] = 255;
            restored.enhancedGrayRgba[o + 2] = 255;
            restored.binarizedRgba[o] = 255;
            restored.binarizedRgba[o + 1] = 255;
            restored.binarizedRgba[o + 2] = 255;
          }
        }
      }
    }

    // 4. Ajout d'une marge blanche propre (quiet zone 24px) autour des deux variantes
    const pad = 24;
    const outW = workW + pad * 2;
    const outH = workH + pad * 2;

    const buildPaddedCanvas = (rgba: Uint8ClampedArray): HTMLCanvasElement => {
      const c = document.createElement("canvas");
      c.width = outW;
      c.height = outH;
      const ctx = c.getContext("2d");
      if (!ctx) throw new Error("Canvas 2D indisponible.");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, outW, outH);
      const tmp = document.createElement("canvas");
      tmp.width = workW;
      tmp.height = workH;
      const tCtx = tmp.getContext("2d");
      if (tCtx) {
        const buf = new ImageData(new Uint8ClampedArray(rgba), workW, workH);
        tCtx.putImageData(buf, 0, 0);
        ctx.drawImage(tmp, pad, pad);
      }
      return c;
    };

    const grayCanvas = buildPaddedCanvas(restored.enhancedGrayRgba);
    const binCanvas = buildPaddedCanvas(restored.binarizedRgba);

    // En mode "damaged" ou ombre/contraste faible, la version Sauvola N&B passe en premier
    const binFirst =
      preset === "damaged" ||
      (preset === "auto" && (restored.diagnostics.shadowDetected || restored.diagnostics.lowContrast));

    const primaryCanvas = binFirst ? binCanvas : grayCanvas;
    const secondaryCanvas = preset === "original" ? null : binFirst ? grayCanvas : binCanvas;

    const primaryBlob = await exportCompactImageBlob(primaryCanvas, binFirst || preset === "original");
    const secondaryBlob = secondaryCanvas
      ? await exportCompactImageBlob(secondaryCanvas, !binFirst)
      : null;

    const enhancedPreviewUrl = primaryCanvas.toDataURL("image/jpeg", 0.85);

    return {
      primaryBlob,
      secondaryBlob,
      enhancedPreviewUrl,
      diagnostics: restored.diagnostics,
      appliedDeskewDeg,
      width: outW,
      height: outH,
    };
  } finally {
    loaded.cleanup();
  }
}
