import { logIgnoredError } from "../../lib/safe-error.ts";
import type {
  ChargeCategory,
  ChargeFrequency,
  PricingHorizon,
  WorkerPayMode,
} from "@/lib/pricing-hub-engine";

export type PricingHubTab = "catalogue" | "personnalise" | "charges" | "salaires" | "matieres";

export const HORIZONS: { id: PricingHorizon; label: string; sub: string }[] = [
  { id: "1m", label: "1 mois", sub: "Vision mensuelle immédiate" },
  { id: "3m", label: "3 mois (Saison)", sub: "Lissage des pics d’activité" },
  { id: "1y", label: "1 an", sub: "Projection annuelle complète" },
];

export const TABS: { id: PricingHubTab; label: string; badge?: string }[] = [
  { id: "catalogue", label: "15 Classiques DZ", badge: "Direct" },
  { id: "personnalise", label: "Recettes de l’Atelier" },
  { id: "charges", label: "Charges & Énergie" },
  { id: "salaires", label: "Ouvriers & Salaires", badge: "Pointages" },
  { id: "matieres", label: "Matières & Mercuriale" },
];

export const CHARGE_CATEGORIES: { id: ChargeCategory; label: string; hint: string }[] = [
  { id: "electricite", label: "Électricité (Sonelgaz)", hint: "Fours, chambres froides, pétrins" },
  { id: "gaz", label: "Gaz naturel", hint: "Fours à sole, réchauds, eau chaude" },
  { id: "eau", label: "Eau (Algérienne des Eaux)", hint: "Consommation labo et nettoyage" },
  { id: "loyer", label: "Loyer & Bail commercial", hint: "Loyer boutique et/ou laboratoire" },
  { id: "emballages", label: "Boîtes & Emballages", hint: "Boîtes gâteaux, cartons, rubans, sacs" },
  { id: "entretien", label: "Entretien & Maintenance", hint: "Dépannage froid, pièces fours, révisions" },
  { id: "pertes", label: "Pertes & Coulage", hint: "Casse, périssables et écarts" },
  { id: "autre", label: "Autres charges fixes", hint: "Assurance, téléphone, internet, divers" },
];

export const FREQUENCIES: { id: ChargeFrequency; label: string }[] = [
  { id: "monthly", label: "Mensuel" },
  { id: "quarterly", label: "Trimestriel" },
  { id: "yearly", label: "Annuel" },
];

export const PAY_MODES: { id: WorkerPayMode; label: string; hint: string }[] = [
  { id: "daily", label: "Ouvrier journalier", hint: "Payé à la journée réellement travaillée" },
  { id: "monthly", label: "Salarié au mois", hint: "Salaire de base fixe" },
  { id: "seasonal", label: "Saisonnier / Extra", hint: "Pics fêtes, mariages et Aïd" },
];

export const DRAWER_ADVANCES_STORAGE_KEY = "patisgest-drawer-cashouts-v1";
export const ATTENDANCE_STORAGE_KEY = "patisgest-express-attendance-v1";

export function subscribeDrawerAdvances(cb: () => void) {
  window.addEventListener("storage", cb);
  return () => window.removeEventListener("storage", cb);
}

export function subscribeExpressAttendance(cb: () => void) {
  window.addEventListener("storage", cb);
  return () => window.removeEventListener("storage", cb);
}

export function writeSyncedDashboardFinance(key: string, data: unknown): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, JSON.stringify(data));
    window.dispatchEvent(new Event("storage"));
  } catch (ignoredErr) {
    /* ignore storage quota */
    logIgnoredError("pricing-helpers", ignoredErr);
  }
}
