/** PâtisGest — connexion : tokens « Midnight Fig & Pistachio Crème tokens and deterministic UI math. */
export const MAISON_PISTACHE_PALETTE = {
  showcase: {
    midnightFig: "#141019", velvetPlum: "#1F1828", velvetPlumBorder: "#342942",
    pistachioLeaf: "#246A4D", wildBerryCompote: "#732648", coolSlateMist: "#233847",
    luminousMint: "#5EE0A4", wildRaspberryGlaze: "#D9466E", rosewaterMote: "#F4729B",
    softRosewaterTint: "#FFF0F5", porcelainInk: "#F6F4F9", plumMutedInk: "#B7AEC6",
    briocheCrust: "#B56542", briocheCrumb: "#F8F1EA",
  },
  light: {
    surface: "#FFFFFF", track: "#F6F8F9", border: "#E2E7EC", ink: "#12151C", muted: "#525B6D",
    ctaBg: "#217A53", ctaHover: "#185E3F", ctaInk: "#FFFFFF", berrySoft: "#FFF0F5",
    berryInk: "#A8244B", mintSoft: "#ECFDF5", mintInk: "#165C3E",
  },
  dark: {
    surface: "#141019", elevated: "#1F1828", track: "#1F1828", activeTab: "#2B2237",
    border: "#32283F", ink: "#F6F3FA", muted: "#B4ABC2", ctaBg: "#217A53", ctaHover: "#289163",
    ctaInk: "#FFFFFF", focusRing: "#5EE0A4", berrySoft: "#331726", berryInk: "#FBA8C5",
    mintSoft: "#132E24", mintInk: "#7AEBB7",
  },
} as const;

export interface PistacheAuroraLayer {
  id: string; baseYRatio: number; amplitude: number; frequency: number; secondaryFrequency: number;
  speed: number; phaseOffset: number; thicknessRatio: number; colorStart: string; colorMid: string;
  colorEnd: string; crestStroke: string;
}
export const PISTACHE_AURORA_LAYERS: readonly PistacheAuroraLayer[] = [
  { id: "cool-slate-mist", baseYRatio: .28, amplitude: 46, frequency: 1.35, secondaryFrequency: 2.7, speed: .22, phaseOffset: .4, thicknessRatio: .4, colorStart: "rgba(35,56,71,.72)", colorMid: "rgba(35,56,71,.28)", colorEnd: "rgba(20,16,25,0)", crestStroke: "rgba(94,224,164,.16)" },
  { id: "wild-berry-compote", baseYRatio: .48, amplitude: 58, frequency: 1.65, secondaryFrequency: 3.25, speed: -.28, phaseOffset: 1.85, thicknessRatio: .38, colorStart: "rgba(115,38,72,.62)", colorMid: "rgba(217,70,110,.18)", colorEnd: "rgba(20,16,25,0)", crestStroke: "rgba(244,114,155,.34)" },
  { id: "pistachio-leaf", baseYRatio: .66, amplitude: 50, frequency: 1.9, secondaryFrequency: 3.7, speed: .34, phaseOffset: 3.2, thicknessRatio: .34, colorStart: "rgba(36,106,77,.66)", colorMid: "rgba(94,224,164,.18)", colorEnd: "rgba(20,16,25,0)", crestStroke: "rgba(94,224,164,.42)" },
  { id: "velvet-fig-undercurrent", baseYRatio: .82, amplitude: 38, frequency: 1.45, secondaryFrequency: 2.9, speed: -.2, phaseOffset: 4.9, thicknessRatio: .28, colorStart: "rgba(35,56,71,.56)", colorMid: "rgba(115,38,72,.24)", colorEnd: "rgba(20,16,25,0)", crestStroke: "rgba(244,114,155,.2)" },
];

export function computePistacheAuroraY(layer: PistacheAuroraLayer, xRatio: number, height: number, timeSec: number): number {
  const safeHeight = Math.max(1, height);
  const x = Math.max(0, Math.min(1, xRatio));
  const a1 = x * Math.PI * 2 * layer.frequency + timeSec * layer.speed + layer.phaseOffset;
  const a2 = x * Math.PI * 2 * layer.secondaryFrequency - timeSec * layer.speed * .62 + layer.phaseOffset * 1.3;
  const envelope = .78 + .22 * Math.sin(x * Math.PI + timeSec * .2);
  return safeHeight * layer.baseYRatio + (Math.sin(a1) * .68 + Math.cos(a2) * .32) * layer.amplitude * envelope;
}

export interface PistacheMote {
  x: number; y: number; radius: number; speedY: number; driftAmp: number; driftFreq: number;
  phase: number; baseAlpha: number; twinkleSpeed: number; tone: "mint" | "rosewater";
}
function createSeededRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}
export function createPistacheMotes(count: number, width: number, height: number, seed = 90521): PistacheMote[] {
  const safeW = Math.max(1, width); const safeH = Math.max(1, height); const rand = createSeededRng(seed);
  const motes: PistacheMote[] = [];
  for (let i = 0; i < count; i += 1) {
    const depth = rand();
    motes.push({ x: rand() * safeW, y: rand() * safeH, radius: 1 + depth * 3, speedY: 11 + depth * 22,
      driftAmp: 6 + depth * 16, driftFreq: .38 + rand() * .55, phase: rand() * Math.PI * 2,
      baseAlpha: .18 + depth * .54, twinkleSpeed: .75 + rand() * 1.45, tone: rand() < .6 ? "mint" : "rosewater" });
  }
  return motes;
}
export function stepPistacheMote(mote: PistacheMote, dtSec: number, width: number, height: number, timeSec: number): { mote: PistacheMote; renderX: number; alpha: number } {
  const safeW = Math.max(1, width); const safeH = Math.max(1, height);
  const dt = Math.max(0, Math.min(.1, dtSec)); const margin = mote.radius * 4 + 8;
  let nextY = mote.y - mote.speedY * dt; let nextX = mote.x; let nextPhase = mote.phase;
  if (nextY < -margin) { nextY = safeH + margin; nextX = (mote.x + safeW * .381966011) % safeW; nextPhase = (mote.phase + 1.41) % (Math.PI * 2); }
  const sway = Math.sin(timeSec * mote.driftFreq + nextPhase) * mote.driftAmp;
  const renderX = ((nextX + sway) % safeW + safeW) % safeW;
  const twinkle = .6 + .4 * Math.sin(timeSec * mote.twinkleSpeed + nextPhase * 1.6);
  const fadeTop = Math.min(1, Math.max(0, (nextY + margin) / (safeH * .14 + margin)));
  const fadeBottom = Math.min(1, Math.max(0, (safeH + margin - nextY) / (safeH * .12 + margin)));
  const alpha = Math.max(0, Math.min(1, mote.baseAlpha * twinkle * fadeTop * fadeBottom));
  return { mote: { ...mote, x: nextX, y: nextY, phase: nextPhase }, renderX, alpha };
}

export interface PasswordStrengthResult {
  score: 0 | 1 | 2 | 3 | 4;
  label: "Empty" | "Berry Weak" | "Compote Fair" | "Mint Good" | "Pistachio Strong";
  barColorLight: string; barColorDark: string;
  checks: { length: boolean; mixedCase: boolean; digit: boolean; symbol: boolean };
}
export function evaluatePasswordStrength(password: string): PasswordStrengthResult {
  const checks = { length: password.length >= 8, mixedCase: /[a-z]/.test(password) && /[A-Z]/.test(password), digit: /\d/.test(password), symbol: /[^A-Za-z0-9]/.test(password) };
  if (!password.length) return { score: 0, label: "Empty", barColorLight: "#E2E7EC", barColorDark: "#32283F", checks };
  let points = Object.values(checks).filter(Boolean).length;
  if (password.length >= 12 && points < 4) points += 1;
  const score = Math.max(1, Math.min(4, points)) as 1 | 2 | 3 | 4;
  const levels = [
    ["Berry Weak", "#D9466E", "#F4729B"], ["Compote Fair", "#9D2B55", "#D9466E"],
    ["Mint Good", "#2B8A63", "#45C48D"], ["Pistachio Strong", "#217A53", "#5EE0A4"],
  ] as const;
  const [label, barColorLight, barColorDark] = levels[score - 1];
  return { score, label, barColorLight, barColorDark, checks };
}
export function isValidEmailFormat(email: string): boolean { return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim()); }
export function computeSegmentedThumb(activeIndex: number, tabCount: number, isRtl = false): { widthPercent: number; translateXPercent: number } {
  const count = Math.max(1, Math.floor(tabCount)); const index = Math.max(0, Math.min(count - 1, Math.floor(activeIndex)));
  return { widthPercent: 100 / count, translateXPercent: (isRtl ? -1 : 1) * index * 100 };
}
