export const SHAPE_OPTIONS = [
  { id: "rond", label: "Moule rond", desc: "Diamètre en cm (ex. 20 cm)" },
  { id: "rectangulaire", label: "Moule rectangulaire / Cadre", desc: "Longueur × Largeur en cm" },
  { id: "coeur", label: "Moule cœur", desc: "Largeur au plus fort en cm" },
  { id: "dôme", label: "Dôme / Demi-sphère", desc: "Diamètre de la base en cm" },
] as const;

export function formatMoldLabel(shape: string, widthCm: number, lengthCm?: number): string {
  if (shape === "rectangulaire" && lengthCm) {
    return `${lengthCm} × ${widthCm} cm`;
  }
  return `Ø ${widthCm} cm`;
}

export function defaultSpecForShape(shape: string) {
  switch (shape) {
    case "rectangulaire":
      return { widthCm: 20, lengthCm: 30, heightCm: 5 };
    case "coeur":
      return { widthCm: 22, heightCm: 6 };
    case "dôme":
      return { widthCm: 18, heightCm: 9 };
    case "rond":
    default:
      return { widthCm: 20, heightCm: 7 };
  }
}

export const ESTIMATOR_DRAFT_KEY = "patisgest.estimator.draft.v1";

export function subscribeDraft(cb: () => void) {
  window.addEventListener("storage", cb);
  return () => window.removeEventListener("storage", cb);
}

export function getDraftRaw(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(ESTIMATOR_DRAFT_KEY);
  } catch {
    return null;
  }
}
