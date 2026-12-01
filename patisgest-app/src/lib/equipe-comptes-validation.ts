import type { Role } from "./permissions";

export type StaffRole = Extract<Role, "labo" | "vendeur">;

export interface SiteMinimal {
  id: string;
  nom: string;
  type: string;
}

export interface CreateStaffInput {
  nom: string;
  email: string;
  motdepasse: string;
  role: string;
  telephone?: string;
  siteIds: string[];
}

export type ValidationResult<T> =
  | { ok: true; data: T }
  | { ok: false; erreur: string };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const MIN_STAFF_PASSWORD_LENGTH = 8;
export const MAX_STAFF_PASSWORD_LENGTH = 128;

export function isStaffRole(value: string): value is StaffRole {
  return value === "labo" || value === "vendeur";
}

export function validatePassword(raw: string): ValidationResult<string> {
  if (typeof raw !== "string" || raw.trim().length === 0 || raw.length < MIN_STAFF_PASSWORD_LENGTH) {
    return {
      ok: false,
      erreur: `Mot de passe de ${MIN_STAFF_PASSWORD_LENGTH} caractères minimum requis.`,
    };
  }
  if (raw.length > MAX_STAFF_PASSWORD_LENGTH) {
    return {
      ok: false,
      erreur: `Mot de passe trop long (${MAX_STAFF_PASSWORD_LENGTH} caractères maximum).`,
    };
  }
  return { ok: true, data: raw };
}

export function validateStaffSiteSelection(
  role: StaffRole,
  requestedIds: readonly string[],
  availableSites: readonly SiteMinimal[],
  requireUuid: boolean,
): ValidationResult<string[]> {
  const uniqueIds: string[] = [];
  const seen = new Set<string>();
  for (const raw of requestedIds) {
    const clean = String(raw ?? "").trim();
    if (!clean) continue;
    if (requireUuid && !UUID_RE.test(clean)) {
      return { ok: false, erreur: "Identifiant de site invalide." };
    }
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      uniqueIds.push(clean);
    }
  }

  if (uniqueIds.length === 0) {
    return {
      ok: false,
      erreur:
        role === "vendeur"
          ? "Sélectionnez au moins une boutique pour ce vendeur."
          : "Sélectionnez au moins un site pour ce compte laboratoire.",
    };
  }
  if (uniqueIds.length > 100) {
    return { ok: false, erreur: "Trop de sites sélectionnés." };
  }

  const byId = new Map(availableSites.map((s) => [s.id, s]));
  for (const id of uniqueIds) {
    const site = byId.get(id);
    if (!site) {
      return { ok: false, erreur: "Un site sélectionné n’appartient pas à votre établissement." };
    }
    if (role === "vendeur" && site.type !== "boutique") {
      return {
        ok: false,
        erreur: `Le site « ${site.nom} » est un laboratoire : un vendeur ne peut être affecté qu’aux boutiques.`,
      };
    }
  }

  return { ok: true, data: uniqueIds };
}

export function validateCreateStaffInput(
  input: CreateStaffInput,
  availableSites: readonly SiteMinimal[],
  options: { requireUuidSites: boolean },
): ValidationResult<{
  nom: string;
  email: string;
  motdepasse: string;
  role: StaffRole;
  telephone: string | null;
  siteIds: string[];
}> {
  const nom = String(input.nom ?? "").trim();
  const email = String(input.email ?? "").trim().toLowerCase();
  const telephone = String(input.telephone ?? "").trim();

  if (nom.length < 2 || nom.length > 100) {
    return { ok: false, erreur: "Le nom complet doit contenir entre 2 et 100 caractères." };
  }
  if (!email || email.length > 254 || !EMAIL_RE.test(email)) {
    return { ok: false, erreur: "Adresse e-mail valide requise." };
  }
  if (!isStaffRole(input.role)) {
    return { ok: false, erreur: "Rôle invalide : choisissez Laboratoire ou Vendeur." };
  }
  const passCheck = validatePassword(input.motdepasse);
  if (!passCheck.ok) return passCheck;

  if (telephone.length > 40) {
    return { ok: false, erreur: "Numéro de téléphone trop long (40 caractères maximum)." };
  }

  const sitesCheck = validateStaffSiteSelection(
    input.role,
    input.siteIds,
    availableSites,
    options.requireUuidSites,
  );
  if (!sitesCheck.ok) return sitesCheck;

  return {
    ok: true,
    data: {
      nom,
      email,
      motdepasse: passCheck.data,
      role: input.role,
      telephone: telephone || null,
      siteIds: sitesCheck.data,
    },
  };
}
