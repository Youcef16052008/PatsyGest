/**
 * Atelier Precision semantic design tokens and DOM-free WCAG contrast helpers.
 */
export type ThemeMode = "light" | "dark";

export interface SemanticPalette {
  bgCanvas: string; bgSurface: string; bgSubtle: string; bgHover: string;
  borderSubtle: string; borderDefault: string; borderStrong: string;
  textPrimary: string; textSecondary: string; textMuted: string;
  accent: string; accentHover: string; accentActive: string; accentOn: string; accentSoft: string;
  danger: string; dangerOn: string; dangerSoft: string; dangerInk: string;
  successSoft: string; successInk: string; warningSoft: string; warningInk: string;
  infoSoft: string; infoInk: string;
}

export const DESIGN_TOKENS: Record<ThemeMode, SemanticPalette> = {
  light: {
    bgCanvas: "#F7F6F2", bgSurface: "#FFFFFF", bgSubtle: "#EFEDE7", bgHover: "#E7E4DC",
    borderSubtle: "#E4E1D8", borderDefault: "#CBC6B9", borderStrong: "#9A9587",
    textPrimary: "#141C17", textSecondary: "#46524A", textMuted: "#56635B",
    accent: "#1F513B", accentHover: "#173F2D", accentActive: "#113022", accentOn: "#FFFFFF", accentSoft: "#E6F2EC",
    danger: "#B91C1C", dangerOn: "#FFFFFF", dangerSoft: "#FEECEC", dangerInk: "#991B1B",
    successSoft: "#E6F4EC", successInk: "#14532D", warningSoft: "#FEF3C7", warningInk: "#78350F",
    infoSoft: "#E8F0FE", infoInk: "#1E40AF",
  },
  dark: {
    bgCanvas: "#111613", bgSurface: "#18201B", bgSubtle: "#202A24", bgHover: "#28352D",
    borderSubtle: "#2A3730", borderDefault: "#3C4D43", borderStrong: "#586F62",
    textPrimary: "#F3F6F4", textSecondary: "#C2CEC6", textMuted: "#9AA99F",
    accent: "#2D7455", accentHover: "#368864", accentActive: "#246146", accentOn: "#FFFFFF", accentSoft: "#1B3328",
    danger: "#DC2626", dangerOn: "#FFFFFF", dangerSoft: "#3B1A1C", dangerInk: "#FCA5A5",
    successSoft: "#163125", successInk: "#86EFAC", warningSoft: "#362611", warningInk: "#FCD34D",
    infoSoft: "#172544", infoInk: "#93C5FD",
  },
};

export const SPACING_GRID_PX = [4, 8, 12, 16, 20, 24, 32, 40] as const;
export const RADIUS_SCALE_PX = { xs: 4, sm: 6, md: 8, lg: 12, xl: 16 } as const;
export const CONTROL_HEIGHTS_PX = { sm: 36, md: 40, lg: 44 } as const;

export function parseHexColor(hex: string): [number, number, number] {
  const clean = hex.trim().replace(/^#/, "");
  if (!/^[\da-f]{6}$/i.test(clean)) throw new Error(`Invalid 6-digit hex color: ${hex}`);
  return [parseInt(clean.slice(0, 2), 16), parseInt(clean.slice(2, 4), 16), parseInt(clean.slice(4, 6), 16)];
}

export function relativeLuminance(hex: string): number {
  const [r, g, b] = parseHexColor(hex).map((channel) => {
    const s = channel / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(foregroundHex: string, backgroundHex: string): number {
  const a = relativeLuminance(foregroundHex);
  const b = relativeLuminance(backgroundHex);
  return Math.round(((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)) * 100) / 100;
}
