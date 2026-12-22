/**
 * Guide Étape 9 — Alarmes four à forte audibilité (Web Audio API).
 *
 * 12 profils : 6 « fortes » (1 800–3 500 Hz + harmoniques + compression
 * dynamique) et 6 « douces » (calmes, pour les cuisines ouvertes). Chaque
 * profil décrit une séquence d'étapes jouées en boucle tant que l'utilisateur
 * ne stoppe pas manuellement.
 *
 * Aucune dépendance : utilisable dans le navigateur uniquement (AudioContext).
 */

import { logIgnoredError } from "./safe-error.ts";
export type OvenAlarmIntensity = "forte" | "calme";

export type OvenAlarmStep = {
  /** Durée de l'étape en millisecondes. */
  ms: number;
  /** Fréquence fondamentale (Hz) ; absente = silence. */
  freq?: number;
  /** Fréquence harmonique ajoutée (Hz) ; absente = pas d'harmonique. */
  harmonicFreq?: number;
  /** Volume crête de l'étape (0–1). */
  volume?: number;
  /** Type d'onde (défaut : square pour les fortes, sine pour les calmes). */
  wave?: OscillatorType;
};

export type OvenAlarmProfile = {
  id: string;
  label: string;
  description: string;
  intensite: OvenAlarmIntensity;
  /** Volume de base recommandé (0–1) ; >= 0.85 pour les fortes. */
  baseVolume: number;
  /** compression = DynamicsCompressorNode activé pour cette alarme. */
  compression: boolean;
  steps: OvenAlarmStep[];
};

/** Séquences de balayages aigus très audibles (4 steps, répétition rapide). */
const forteSteps = (sweep: [number, number][]): OvenAlarmStep[] =>
  sweep.map(([freq, harmonic]) => ({ ms: 260, freq, harmonicFreq: harmonic, volume: 1, wave: "square" }));

export const OVEN_ALARM_PROFILES: readonly OvenAlarmProfile[] = [
  {
    id: "sirene-4k",
    label: "Sirene 4 000 Hz",
    description: "Balayage aigu type sirène d'atelier — très coupant.",
    intensite: "forte",
    baseVolume: 0.95,
    compression: true,
    steps: forteSteps([[2800, 3500], [3500, 4200], [4200, 3500], [3500, 2800]]),
  },
  {
    id: "klaxon-double",
    label: "Klaxon double",
    description: "Deux impulsions graves-aiguës répétées, style klaxon.",
    intensite: "forte",
    baseVolume: 0.92,
    compression: true,
    steps: [
      { ms: 180, freq: 2200, harmonicFreq: 3300, volume: 1, wave: "square" },
      { ms: 90, volume: 0 },
      { ms: 180, freq: 2600, harmonicFreq: 3900, volume: 1, wave: "square" },
      { ms: 220, volume: 0 },
    ],
  },
  {
    id: "monte-pressant",
    label: "Montée pressante",
    description: "Fréquence qui monte de 1 800 à 3 500 Hz : urgence croissante.",
    intensite: "forte",
    baseVolume: 0.9,
    compression: true,
    steps: forteSteps([[1800, 2400], [2300, 3100], [2900, 3800], [3500, 4400]]),
  },
  {
    id: "pulse-triple",
    label: "Impulsion triple",
    description: "Trois coups bips aigus puis silence — pattern d'alerte food service.",
    intensite: "forte",
    baseVolume: 0.93,
    compression: true,
    steps: [
      { ms: 140, freq: 3100, harmonicFreq: 4000, volume: 1, wave: "square" },
      { ms: 70, volume: 0 },
      { ms: 140, freq: 3100, harmonicFreq: 4000, volume: 1, wave: "square" },
      { ms: 70, volume: 0 },
      { ms: 140, freq: 3100, harmonicFreq: 4000, volume: 1, wave: "square" },
      { ms: 400, volume: 0 },
    ],
  },
  {
    id: "glissando-aigu",
    label: "Glissando aigu",
    description: "Glissando continu 2 000 → 3 500 Hz avec harmonique 2 400 Hz.",
    intensite: "forte",
    baseVolume: 0.88,
    compression: true,
    steps: [
      { ms: 420, freq: 2000, harmonicFreq: 2400, volume: 1, wave: "sawtooth" },
      { ms: 420, freq: 2600, harmonicFreq: 3200, volume: 1, wave: "sawtooth" },
      { ms: 420, freq: 3200, harmonicFreq: 3900, volume: 1, wave: "sawtooth" },
      { ms: 420, freq: 3500, harmonicFreq: 4200, volume: 1, wave: "sawtooth" },
    ],
  },
  {
    id: "alarme-secours",
    label: "Alarme de secours",
    description: "Signal carré 3 400 Hz + harmonique 4 100 Hz, très piercing.",
    intensite: "forte",
    baseVolume: 0.96,
    compression: true,
    steps: [
      { ms: 300, freq: 3400, harmonicFreq: 4100, volume: 1, wave: "square" },
      { ms: 120, volume: 0 },
      { ms: 300, freq: 3400, harmonicFreq: 4100, volume: 1, wave: "square" },
      { ms: 120, volume: 0 },
    ],
  },
  {
    id: "carillon-doux",
    label: "Carillon doux",
    description: "Carillon sinusoïdal 1 200 Hz, decay naturel.",
    intensite: "calme",
    baseVolume: 0.5,
    compression: false,
    steps: [
      { ms: 500, freq: 1200, volume: 0.6, wave: "sine" },
      { ms: 120, volume: 0 },
      { ms: 500, freq: 1560, volume: 0.55, wave: "sine" },
      { ms: 120, volume: 0 },
      { ms: 500, freq: 1800, volume: 0.5, wave: "sine" },
      { ms: 400, volume: 0 },
    ],
  },
  {
    id: "souffle-440",
    label: "Souffle léger",
    description: "Souffle sinusoïdal 880 Hz, respiration longue.",
    intensite: "calme",
    baseVolume: 0.42,
    compression: false,
    steps: [
      { ms: 900, freq: 880, volume: 0.5, wave: "sine" },
      { ms: 300, volume: 0 },
      { ms: 900, freq: 990, volume: 0.45, wave: "sine" },
      { ms: 500, volume: 0 },
    ],
  },
  {
    id: "ding-dong",
    label: "Ding-dong",
    description: "Double note traditionnelle 660 → 520 Hz.",
    intensite: "calme",
    baseVolume: 0.48,
    compression: false,
    steps: [
      { ms: 650, freq: 660, volume: 0.6, wave: "sine" },
      { ms: 180, volume: 0 },
      { ms: 850, freq: 520, volume: 0.6, wave: "sine" },
      { ms: 600, volume: 0 },
    ],
  },
  {
    id: "ping-moderé",
    label: "Ping modéré",
    description: "Un ping 1 040 Hz toutes les deux secondes.",
    intensite: "calme",
    baseVolume: 0.4,
    compression: false,
    steps: [
      { ms: 260, freq: 1040, volume: 0.55, wave: "sine" },
      { ms: 1740, volume: 0 },
    ],
  },
  {
    id: "vague-ocean",
    label: "Vague océan",
    description: "Nappe lente 400–600 Hz, relaxante pour cuisines ouvertes.",
    intensite: "calme",
    baseVolume: 0.35,
    compression: false,
    steps: [
      { ms: 1200, freq: 440, volume: 0.4, wave: "sine" },
      { ms: 1200, freq: 520, volume: 0.45, wave: "sine" },
      { ms: 1200, freq: 440, volume: 0.4, wave: "sine" },
      { ms: 800, volume: 0 },
    ],
  },
  {
    id: "clocher-patissier",
    label: "Clocher pâtissier",
    description: "Trois notes de cloche 784 / 988 / 1175 Hz.",
    intensite: "calme",
    baseVolume: 0.45,
    compression: false,
    steps: [
      { ms: 420, freq: 784, volume: 0.55, wave: "triangle" },
      { ms: 140, volume: 0 },
      { ms: 420, freq: 988, volume: 0.55, wave: "triangle" },
      { ms: 140, volume: 0 },
      { ms: 620, freq: 1175, volume: 0.6, wave: "triangle" },
      { ms: 700, volume: 0 },
    ],
  },
];

export type OvenAlarmHandle = {
  stop: () => void;
  profileId: string;
};

/**
 * Joue un profil d'alarme en boucle tant que l'appelant ne stoppe pas.
 * Retourne un handle avec `stop()`. Nécessite un AudioContext déjà débloqué
 * par un geste utilisateur (clic « Tester » ou création de minuterie).
 */
export function playOvenAlarm(
  context: AudioContext,
  profile: OvenAlarmProfile,
  options: { volumeBoost?: number; onLoop?: () => void } = {},
): OvenAlarmHandle {
  const boost = Math.min(1.5, Math.max(0.5, options.volumeBoost ?? 1));
  const master = context.createGain();
  master.gain.value = Math.min(1, profile.baseVolume * boost);
  let compressor: DynamicsCompressorNode | null = null;
  if (profile.compression) {
    compressor = context.createDynamicsCompressor();
    compressor.threshold.value = -24;
    compressor.knee.value = 12;
    compressor.ratio.value = 8;
    compressor.attack.value = 0.003;
    compressor.release.value = 0.25;
    master.connect(compressor);
    compressor.connect(context.destination);
  } else {
    master.connect(context.destination);
  }
  let stopped = false;
  let timeoutId: ReturnType<typeof setTimeout> | null = null;

  function playStep(step: OvenAlarmStep, when: number) {
    if (stopped) return;
    if (step.freq != null && step.freq > 0) {
      const osc = context.createOscillator();
      const gain = context.createGain();
      osc.type = step.wave ?? "sine";
      osc.frequency.value = step.freq;
      const peak = Math.min(1, (step.volume ?? 0.8) * 1.2);
      gain.gain.setValueAtTime(0.0001, when);
      gain.gain.exponentialRampToValueAtTime(Math.max(0.001, peak), when + 0.015);
      gain.gain.setValueAtTime(Math.max(0.001, peak), when + Math.max(0.03, step.ms / 1000 - 0.04));
      gain.gain.exponentialRampToValueAtTime(0.0001, when + Math.max(0.05, step.ms / 1000));
      osc.connect(gain);
      gain.connect(master);
      osc.start(when);
      osc.stop(when + Math.max(0.06, step.ms / 1000));
      if (step.harmonicFreq != null && step.harmonicFreq > 0) {
        const osc2 = context.createOscillator();
        const gain2 = context.createGain();
        osc2.type = "sine";
        osc2.frequency.value = step.harmonicFreq;
        gain2.gain.setValueAtTime(0.0001, when);
        gain2.gain.exponentialRampToValueAtTime(Math.max(0.001, peak * 0.55), when + 0.02);
        gain2.gain.exponentialRampToValueAtTime(0.0001, when + Math.max(0.05, step.ms / 1000));
        osc2.connect(gain2);
        gain2.connect(master);
        osc2.start(when);
        osc2.stop(when + Math.max(0.06, step.ms / 1000));
      }
    }
  }

  function loop() {
    if (stopped) return;
    let when = context.currentTime + 0.02;
    for (const step of profile.steps) {
      playStep(step, when);
      when += step.ms / 1000;
    }
    const totalMs = profile.steps.reduce((sum, s) => sum + s.ms, 0);
    timeoutId = setTimeout(loop, totalMs);
    options.onLoop?.();
  }
  loop();

  return {
    profileId: profile.id,
    stop: () => {
      stopped = true;
      if (timeoutId !== null) clearTimeout(timeoutId);
      try {
        master.gain.cancelScheduledValues(context.currentTime);
        master.gain.setTargetAtTime(0, context.currentTime, 0.03);
      } catch (ignoredErr) {
        // contexte déjà fermé
        logIgnoredError("oven-alarms", ignoredErr);
      }
      setTimeout(() => {
        try {
          master.disconnect();
          compressor?.disconnect();
        } catch (ignoredErr) {
          // déjà déconnecté
          logIgnoredError("oven-alarms", ignoredErr);
        }
      }, 200);
    },
  };
}

/** Trouve un profil par identifiant. */
export function findOvenAlarmProfile(id: string): OvenAlarmProfile | null {
  return OVEN_ALARM_PROFILES.find((p) => p.id === id) ?? null;
}