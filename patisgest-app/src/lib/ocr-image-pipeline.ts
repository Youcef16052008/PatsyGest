/**
 * Pipeline pur de restauration d'image de document pour OCR local haute précision
 * (bons de livraison, factures, contrats papier — même flous, ombragés, froissés ou abîmés).
 *
 * 100 % local, sans dépendance DOM ni réseau : exécutable dans le navigateur (téléphone & PC)
 * sur ImageData et testable unitairement en Node.js.
 */

export type OcrEnhancementPreset = "auto" | "damaged" | "original";

export type DocumentImageDiagnostics = {
  brightness: number;
  contrast: number;
  estimatedSkewDeg: number;
  shadowDetected: boolean;
  lowContrast: boolean;
  lowLight: boolean;
};

export type EnhancedDocumentResult = {
  /** Version niveaux de gris restaurée (ombres supprimées + contraste + netteté). */
  enhancedGrayRgba: Uint8ClampedArray;
  /** Version noir & blanc adaptative Sauvola + anti-poussière (idéale papier abîmé/ombragé). */
  binarizedRgba: Uint8ClampedArray;
  diagnostics: DocumentImageDiagnostics;
};

function clampByte(v: number): number {
  if (v <= 0) return 0;
  if (v >= 255) return 255;
  return v | 0;
}

/** Convertit un tampon RGBA en luminance 8 bits (Rec. 601). */
export function rgbaToGrayscale(rgba: Uint8ClampedArray, width: number, height: number): Uint8Array {
  const total = width * height;
  const gray = new Uint8Array(total);
  for (let i = 0; i < total; i++) {
    const p = i * 4;
    gray[i] = clampByte(Math.round(0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2]));
  }
  return gray;
}

/** Convertit un tampon niveaux de gris 8 bits en RGBA opaque. */
export function grayscaleToRgba(gray: Uint8Array, width: number, height: number): Uint8ClampedArray {
  const total = width * height;
  const rgba = new Uint8ClampedArray(total * 4);
  for (let i = 0; i < total; i++) {
    const v = gray[i];
    const p = i * 4;
    rgba[p] = v;
    rgba[p + 1] = v;
    rgba[p + 2] = v;
    rgba[p + 3] = 255;
  }
  return rgba;
}

/**
 * Construit les images intégrales (somme et somme des carrés) en O(W * H)
 * pour calculer moyenne et écart-type locaux en O(1) par pixel.
 */
export function buildIntegralImages(
  gray: Uint8Array,
  width: number,
  height: number,
): { sum: Float64Array; sumSq: Float64Array } {
  const stride = width + 1;
  const sum = new Float64Array(stride * (height + 1));
  const sumSq = new Float64Array(stride * (height + 1));

  for (let y = 0; y < height; y++) {
    let rowSum = 0;
    let rowSumSq = 0;
    const rowOff = (y + 1) * stride;
    const prevOff = y * stride;
    const gOff = y * width;
    for (let x = 0; x < width; x++) {
      const v = gray[gOff + x];
      rowSum += v;
      rowSumSq += v * v;
      sum[rowOff + x + 1] = sum[prevOff + x + 1] + rowSum;
      sumSq[rowOff + x + 1] = sumSq[prevOff + x + 1] + rowSumSq;
    }
  }
  return { sum, sumSq };
}

function windowStats(
  sum: Float64Array,
  sumSq: Float64Array,
  width: number,
  height: number,
  x: number,
  y: number,
  radius: number,
): { mean: number; std: number } {
  const stride = width + 1;
  const x0 = Math.max(0, x - radius);
  const y0 = Math.max(0, y - radius);
  const x1 = Math.min(width - 1, x + radius);
  const y1 = Math.min(height - 1, y + radius);
  const area = (x1 - x0 + 1) * (y1 - y0 + 1);

  const a = y0 * stride + x0;
  const b = y0 * stride + (x1 + 1);
  const c = (y1 + 1) * stride + x0;
  const d = (y1 + 1) * stride + (x1 + 1);

  const s = sum[d] - sum[b] - sum[c] + sum[a];
  const sq = sumSq[d] - sumSq[b] - sumSq[c] + sumSq[a];
  const mean = s / area;
  const variance = Math.max(0, sq / area - mean * mean);
  return { mean, std: Math.sqrt(variance) };
}

/**
 * Supprime les ombres portées (main, téléphone, pliure de papier, éclairage inégal)
 * en divisant chaque pixel par l'estimation locale de la luminosité du papier,
 * puis étire dynamiquement le contraste par percentiles (1%..96%).
 */
export function removeShadowsAndNormalize(
  gray: Uint8Array,
  width: number,
  height: number,
  windowRadius?: number,
): Uint8Array {
  const radius = windowRadius ?? Math.max(18, Math.min(64, Math.round(Math.min(width, height) / 16)));
  const { sum, sumSq } = buildIntegralImages(gray, width, height);
  const total = width * height;
  const normalized = new Uint8Array(total);
  const hist = new Uint32Array(256);

  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const idx = row + x;
      const { mean, std } = windowStats(sum, sumSq, width, height, x, y, radius);
      // Estime la luminosité du papier (fond clair) plutôt que la moyenne encre+papier
      const localPaper = Math.max(24, Math.min(255, mean + 0.65 * std));
      const val = clampByte(Math.round((gray[idx] / localPaper) * 246));
      normalized[idx] = val;
      hist[val]++;
    }
  }

  // Étirement de contraste robuste aux pixels aberrants (percentiles 1% et 95%)
  let low = 0;
  let high = 255;
  const lowTarget = Math.floor(total * 0.01);
  const highTarget = Math.floor(total * 0.95);
  let acc = 0;
  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (acc >= lowTarget) {
      low = v;
      break;
    }
  }
  acc = 0;
  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (acc >= highTarget) {
      high = v;
      break;
    }
  }

  if (high - low < 24) return normalized;

  const stretched = new Uint8Array(total);
  const scale = 255 / (high - low);
  for (let i = 0; i < total; i++) {
    stretched[i] = clampByte(Math.round((normalized[i] - low) * scale));
  }
  return stretched;
}

/**
 * Filtre médian 3×3 : élimine le bruit poivre-et-sel, la poussière,
 * les artefacts JPEG et le grain du papier abîmé sans flouter les contours des lettres.
 */
export function medianDenoise3x3(gray: Uint8Array, width: number, height: number): Uint8Array {
  const out = new Uint8Array(gray.length);
  const win = new Uint8Array(9);

  for (let y = 0; y < height; y++) {
    const ym1 = y > 0 ? y - 1 : 0;
    const yp1 = y < height - 1 ? y + 1 : height - 1;
    for (let x = 0; x < width; x++) {
      const xm1 = x > 0 ? x - 1 : 0;
      const xp1 = x < width - 1 ? x + 1 : width - 1;

      win[0] = gray[ym1 * width + xm1];
      win[1] = gray[ym1 * width + x];
      win[2] = gray[ym1 * width + xp1];
      win[3] = gray[y * width + xm1];
      win[4] = gray[y * width + x];
      win[5] = gray[y * width + xp1];
      win[6] = gray[yp1 * width + xm1];
      win[7] = gray[yp1 * width + x];
      win[8] = gray[yp1 * width + xp1];

      // Tri par insertion très rapide sur 9 octets
      for (let i = 1; i < 9; i++) {
        const key = win[i];
        let j = i - 1;
        while (j >= 0 && win[j] > key) {
          win[j + 1] = win[j];
          j--;
        }
        win[j + 1] = key;
      }
      out[y * width + x] = win[4];
    }
  }
  return out;
}

/**
 * Masque flou (Unsharp Masking) : renforce les traits d'encre pâles et compense
 * un léger flou de mise au point sur téléphone.
 */
export function unsharpMask(
  gray: Uint8Array,
  width: number,
  height: number,
  amount = 1.25,
): Uint8Array {
  const out = new Uint8Array(gray.length);
  for (let y = 0; y < height; y++) {
    const ym1 = y > 0 ? y - 1 : 0;
    const yp1 = y < height - 1 ? y + 1 : height - 1;
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const xm1 = x > 0 ? x - 1 : 0;
      const xp1 = x < width - 1 ? x + 1 : width - 1;
      const blur =
        (gray[ym1 * width + xm1] +
          gray[ym1 * width + x] +
          gray[ym1 * width + xp1] +
          gray[row + xm1] +
          gray[row + x] +
          gray[row + xp1] +
          gray[yp1 * width + xm1] +
          gray[yp1 * width + x] +
          gray[yp1 * width + xp1]) /
        9;
      const orig = gray[row + x];
      out[row + x] = clampByte(Math.round(orig + amount * (orig - blur)));
    }
  }
  return out;
}

/**
 * Binarisation locale adaptative de Sauvola — référence industrielle pour les
 * documents dégradés, tachés, ombragés, photocopiés ou à encre thermique effacée.
 * Garde-fou zones blanches : les marges uniformes restent blanches sans bruit noir.
 */
export function sauvolaBinarize(
  gray: Uint8Array,
  width: number,
  height: number,
  options?: { radius?: number; k?: number; r?: number },
): Uint8Array {
  const radius = options?.radius ?? Math.max(12, Math.min(30, Math.round(Math.min(width, height) / 36)));
  const k = options?.k ?? 0.22;
  const r = options?.r ?? 128;

  const { sum, sumSq } = buildIntegralImages(gray, width, height);
  const out = new Uint8Array(width * height);

  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const idx = row + x;
      const { mean, std } = windowStats(sum, sumSq, width, height, x, y, radius);
      // Garde-fou papier uniforme : évite le bruit noir dans les marges blanches des contrats
      if (std < 7 && mean > 155) {
        out[idx] = 255;
        continue;
      }
      const threshold = mean * (1 + k * (std / r - 1));
      out[idx] = gray[idx] <= threshold ? 0 : 255;
    }
  }
  return out;
}

/**
 * Nettoyage morphologique binaire :
 * - supprime les poussières noires isolées (1 pixel entouré de blanc)
 * - comble les micro-trous blancs d'1 pixel au milieu d'un trait d'encre abîmé
 */
export function despeckleBinary(binary: Uint8Array, width: number, height: number): Uint8Array {
  const out = new Uint8Array(binary);
  if (width < 3 || height < 3) return out;

  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const idx = row + x;
      let blackNeighbors = 0;
      if (binary[idx - width - 1] === 0) blackNeighbors++;
      if (binary[idx - width] === 0) blackNeighbors++;
      if (binary[idx - width + 1] === 0) blackNeighbors++;
      if (binary[idx - 1] === 0) blackNeighbors++;
      if (binary[idx + 1] === 0) blackNeighbors++;
      if (binary[idx + width - 1] === 0) blackNeighbors++;
      if (binary[idx + width] === 0) blackNeighbors++;
      if (binary[idx + width + 1] === 0) blackNeighbors++;

      if (binary[idx] === 0 && blackNeighbors === 0) {
        // Point isolé (poussière)
        out[idx] = 255;
      } else if (binary[idx] === 255 && blackNeighbors >= 7) {
        // Micro-trou dans un trait d'encre abîmé
        out[idx] = 0;
      }
    }
  }
  return out;
}

/**
 * Estime l'angle d'inclinaison (skew) d'un document entre -12° et +12°
 * par maximisation de la variance du profil de projection horizontale.
 */
export function estimateSkewAngleDeg(gray: Uint8Array, width: number, height: number): number {
  if (width < 40 || height < 40) return 0;

  // Sous-échantillonnage rapide vers ~320px de large pour exécution < 15 ms sur mobile
  const step = Math.max(1, Math.floor(width / 320));
  const sw = Math.max(1, Math.floor(width / step));
  const sh = Math.max(1, Math.floor(height / step));

  // Seuil rapide local (moyenne globale - 18) pour isoler les pixels d'encre
  let sum = 0;
  let count = 0;
  for (let sy = 0; sy < sh; sy++) {
    const gy = sy * step * width;
    for (let sx = 0; sx < sw; sx++) {
      sum += gray[gy + sx * step];
      count++;
    }
  }
  const threshold = Math.max(30, sum / Math.max(1, count) - 18);

  const inkX: number[] = [];
  const inkY: number[] = [];
  const cx = sw / 2;
  const cy = sh / 2;
  for (let sy = 0; sy < sh; sy++) {
    const gy = sy * step * width;
    for (let sx = 0; sx < sw; sx++) {
      if (gray[gy + sx * step] < threshold) {
        inkX.push(sx - cx);
        inkY.push(sy - cy);
      }
    }
  }
  if (inkX.length < 30) return 0;

  const bins = new Int32Array(sh + 60);
  const scoreAngle = (deg: number): number => {
    bins.fill(0);
    const rad = (deg * Math.PI) / 180;
    const sinA = Math.sin(rad);
    const cosA = Math.cos(rad);
    const offset = Math.floor(bins.length / 2);
    for (let i = 0; i < inkX.length; i++) {
      // Rotation inverse de -deg pour redresser un document incliné de +deg
      const ry = Math.round(-inkX[i] * sinA + inkY[i] * cosA) + offset;
      if (ry >= 0 && ry < bins.length) bins[ry]++;
    }
    let mean = 0;
    for (let i = 0; i < bins.length; i++) mean += bins[i];
    mean /= bins.length;
    let variance = 0;
    for (let i = 0; i < bins.length; i++) {
      const diff = bins[i] - mean;
      variance += diff * diff;
    }
    return variance;
  };

  let bestAngle = 0;
  let bestScore = scoreAngle(0);

  // Passe grossière : -12° à +12° par pas de 1.5°
  for (let a = -12; a <= 12; a += 1.5) {
    const s = scoreAngle(a);
    if (s > bestScore) {
      bestScore = s;
      bestAngle = a;
    }
  }
  // Passe fine : autour du meilleur angle par pas de 0.25°
  const fineStart = Math.max(-12, bestAngle - 1.5);
  const fineEnd = Math.min(12, bestAngle + 1.5);
  for (let a = fineStart; a <= fineEnd + 1e-6; a += 0.25) {
    const s = scoreAngle(a);
    if (s > bestScore) {
      bestScore = s;
      bestAngle = a;
    }
  }

  return Math.round(bestAngle * 4) / 4;
}

/** Diagnostic rapide de la qualité de la photo d'origine (luminosité, contraste, ombres). */
export function analyzeDocumentQuality(gray: Uint8Array, width: number, height: number): DocumentImageDiagnostics {
  const total = gray.length;
  let sum = 0;
  for (let i = 0; i < total; i++) sum += gray[i];
  const brightness = sum / Math.max(1, total);

  let varSum = 0;
  for (let i = 0; i < total; i++) {
    const d = gray[i] - brightness;
    varSum += d * d;
  }
  const contrast = Math.sqrt(varSum / Math.max(1, total));

  // Comparaison des 4 quadrants pour détecter une ombre ou un éclairage inégal
  const midX = Math.floor(width / 2);
  const midY = Math.floor(height / 2);
  const quadSums = [0, 0, 0, 0];
  const quadCounts = [0, 0, 0, 0];
  for (let y = 0; y < height; y += 2) {
    const row = y * width;
    const qy = y < midY ? 0 : 2;
    for (let x = 0; x < width; x += 2) {
      const q = qy + (x < midX ? 0 : 1);
      quadSums[q] += gray[row + x];
      quadCounts[q]++;
    }
  }
  const quadMeans = quadSums.map((s, i) => s / Math.max(1, quadCounts[i]));
  const maxQuadDiff = Math.max(...quadMeans) - Math.min(...quadMeans);
  const estimatedSkewDeg = estimateSkewAngleDeg(gray, width, height);

  return {
    brightness: Math.round(brightness),
    contrast: Math.round(contrast),
    estimatedSkewDeg,
    shadowDetected: maxQuadDiff >= 26,
    lowContrast: contrast < 36,
    lowLight: brightness < 105,
  };
}

/**
 * Exécute la restauration complète sur un tampon RGBA selon le profil choisi :
 * - "original" : léger renforcement de netteté uniquement
 * - "auto" : suppression d'ombres + contraste + netteté + Sauvola adaptatif
 * - "damaged" : débruitage médian 3×3 + suppression d'ombres agressive + netteté forte + Sauvola + anti-poussière
 */
export function enhanceDocumentPixels(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  preset: OcrEnhancementPreset = "auto",
): EnhancedDocumentResult {
  const gray = rgbaToGrayscale(rgba, width, height);
  const diagnostics = analyzeDocumentQuality(gray, width, height);

  if (preset === "original") {
    const mildSharp = unsharpMask(gray, width, height, 0.45);
    const bin = despeckleBinary(sauvolaBinarize(mildSharp, width, height, { k: 0.2 }), width, height);
    return {
      enhancedGrayRgba: grayscaleToRgba(mildSharp, width, height),
      binarizedRgba: grayscaleToRgba(bin, width, height),
      diagnostics,
    };
  }

  if (preset === "damaged") {
    const denoised = medianDenoise3x3(gray, width, height);
    const noShadow = removeShadowsAndNormalize(denoised, width, height);
    const sharpened = unsharpMask(noShadow, width, height, 1.65);
    const bin = despeckleBinary(
      sauvolaBinarize(sharpened, width, height, { k: 0.18 }),
      width,
      height,
    );
    return {
      enhancedGrayRgba: grayscaleToRgba(sharpened, width, height),
      binarizedRgba: grayscaleToRgba(bin, width, height),
      diagnostics,
    };
  }

  // Preset "auto" : équilibre optimal entre fidélité et récupération d'ombres/flou
  const base = diagnostics.lowContrast || diagnostics.lowLight ? medianDenoise3x3(gray, width, height) : gray;
  const noShadow = removeShadowsAndNormalize(base, width, height);
  const sharpened = unsharpMask(noShadow, width, height, 1.15);
  const bin = despeckleBinary(
    sauvolaBinarize(sharpened, width, height, { k: 0.22 }),
    width,
    height,
  );
  return {
    enhancedGrayRgba: grayscaleToRgba(sharpened, width, height),
    binarizedRgba: grayscaleToRgba(bin, width, height),
    diagnostics,
  };
}
