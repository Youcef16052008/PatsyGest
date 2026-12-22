/**
 * Apparence : cinq design et un thème clair/sombre mémorisé **par design**.
 *
 * Le cookie reste la seule source de vérité côté serveur : la page est rendue
 * avec `data-design` et `data-mode` avant le premier pixel de JavaScript, donc
 * pas de flash clair sur un écran de comptoir réglé en sombre.
 *
 * Format du cookie : `<design>.<cinq lettres l/d>` — une lettre par design,
 * dans l'ordre de `DESIGNS`. L'ancien format `<design>.<l|d>` (un seul mode)
 * reste lu, sinon les appareils déjà réglés perdraient leur choix.
 */

export const DESIGNS = [
  {
    id: "atelier",
    name: "Atelier",
    paletteLabel: "Vert Forêt",
    swatches: ["#f6f4ed", "#233c2f", "#2c5e47"] as const,
    description: "Ambiance chaleureuse vert forêt, titres éditoriaux et actions du jour.",
    icon: "logo",
  },
  {
    id: "pilotage",
    name: "Pilotage",
    paletteLabel: "Bleu Saphir",
    swatches: ["#eef3fa", "#122038", "#254ea6"] as const,
    description: "Menu latéral marine, indicateurs structurés et lecture rapide des chiffres.",
    icon: "trend",
  },
  {
    id: "fabrication",
    name: "Mise en place",
    paletteLabel: "Caramel Cuivré",
    swatches: ["#faf5ee", "#2a1b12", "#9a4510"] as const,
    description: "Teintes caramel et cuivre d’atelier, production organisée par colonnes.",
    icon: "layers",
  },
  {
    id: "comptoir",
    name: "Comptoir",
    paletteLabel: "Framboise Bordeaux",
    swatches: ["#fbf4f6", "#3a1122", "#9e1c46"] as const,
    description: "Comptoir bordeaux & framboise, grandes tuiles tactiles et ticket à droite.",
    icon: "receipt",
  },
  {
    id: "essentiel",
    name: "Essentiel",
    paletteLabel: "Violet Améthyste",
    swatches: ["#f7f4fb", "#4c2c7a", "#663c99"] as const,
    description: "Style épuré violet améthyste, formes douces et focus mobile immédiat.",
    icon: "home",
  },
] as const;

export type Design = (typeof DESIGNS)[number]["id"];
export type ColorMode = "light" | "dark";
export type Appearance = { design: Design; modes: Record<Design, ColorMode> };

export const APPEARANCE_COOKIE = "patisgest.apparence";
export const ADVANCED_MODE_COOKIE = "patisgest.mode_avance";

/** Design proposé quand aucun choix n'a encore été fait. */
export const DESIGN_PAR_DEFAUT: Design = "atelier";

const DESIGN_IDS = DESIGNS.map((d) => d.id) as readonly Design[];

/** Anciens cookies (studio de design) → position dans `DESIGNS`. */
const LEGACY_INDEX: Record<string, number> = {
  atelier: 0,
  pilotage: 1,
  fabrication: 2,
  comptoir: 3,
  essentiel: 4,
};

export function isDesign(value: unknown): value is Design {
  return typeof value === "string" && (DESIGN_IDS as readonly string[]).includes(value);
}

function modesParDefaut(): Record<Design, ColorMode> {
  return DESIGN_IDS.reduce(
    (acc, id) => {
      acc[id] = "light";
      return acc;
    },
    {} as Record<Design, ColorMode>,
  );
}

export function readAppearance(cookie?: string): Appearance {
  const modes = modesParDefaut();
  const [chosen, encoded, ...reste] = (cookie ?? "").split(".");

  // Un design inconnu ne doit jamais casser l'affichage : on retombe sur le défaut.
  const design: Design = isDesign(chosen) ? chosen : DESIGN_PAR_DEFAUT;

  // Un cookie au format inattendu (trois segments ou plus) est ignoré : on
  // préfère le thème par défaut à une valeur bricolée.
  if (reste.length > 0) return { design, modes };

  if (encoded && /^[ld]{5}$/.test(encoded)) {
    DESIGN_IDS.forEach((id, i) => {
      modes[id] = encoded[i] === "d" ? "dark" : "light";
    });
  } else if (encoded === "d" || encoded === "l") {
    // Ancien format : un seul mode pour le design choisi. On l'applique au
    // design courant, et on laisse les autres en clair.
    modes[design] = encoded === "d" ? "dark" : "light";
  }

  return { design, modes };
}

export function writeAppearance(value: Appearance): string {
  const design = isDesign(value.design) ? value.design : DESIGN_PAR_DEFAUT;
  const encoded = DESIGN_IDS.map((id) => (value.modes?.[id] === "dark" ? "d" : "l")).join("");
  return `${design}.${encoded}`;
}

/** Mode à appliquer réellement au rendu, selon le design actif. */
export function modeActif(value: Appearance): ColorMode {
  return value.modes[value.design] ?? "light";
}

export function readAdvancedMode(cookie?: string): boolean {
  return cookie === "1" || cookie === "true";
}
