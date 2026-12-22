import { logIgnoredError } from "./safe-error.ts";
import "server-only";
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { StaffRole } from "./equipe-comptes-validation";

export interface DemoStaffAccount {
  id: string;
  authUserId: string;
  nom: string;
  email: string;
  role: StaffRole;
  telephone: string | null;
  siteIds: string[];
  passwordSalt: string;
  passwordHash: string;
  createdAt: string;
}

export interface DemoSiteEntry {
  id: string;
  nom: string;
  type: "boutique" | "laboratoire";
  adresse: string | null;
}

interface DemoDirectoryData {
  staff: DemoStaffAccount[];
  sites: DemoSiteEntry[];
}

export const DEFAULT_DEMO_SITES_LIST: DemoSiteEntry[] = [
  { id: "Boutique", nom: "Boutique Centre-Ville", type: "boutique", adresse: "Rue Larbi Ben M’hidi, Oran" },
  { id: "Boutique-2", nom: "Boutique Canastel", type: "boutique", adresse: "Boulevard Millénium, Canastel" },
  { id: "Boutique-3", nom: "Boutique Es-Sénia", type: "boutique", adresse: "Avenue de l’Université, Es-Sénia" },
  { id: "Labo", nom: "Laboratoire Central", type: "laboratoire", adresse: "Zone artisanale, Oran" },
];

const STORE_FILE = path.join("/tmp", "patisgest-demo-directory.json");

export function hashDemoPassword(password: string, salt = randomBytes(16).toString("hex")): {
  salt: string;
  hash: string;
} {
  const hash = scryptSync(password, salt, 64).toString("hex");
  return { salt, hash };
}

export function verifyDemoPassword(password: string, salt: string, expectedHash: string): boolean {
  try {
    const derived = scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHash, "hex");
    return derived.length === expected.length && timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function readDirectory(): DemoDirectoryData {
  try {
    if (existsSync(STORE_FILE)) {
      const raw = JSON.parse(readFileSync(STORE_FILE, "utf8")) as Partial<DemoDirectoryData>;
      const staff = Array.isArray(raw.staff) ? raw.staff : [];
      const sites =
        Array.isArray(raw.sites) && raw.sites.length > 0
          ? raw.sites
          : structuredClone(DEFAULT_DEMO_SITES_LIST);
      return { staff, sites };
    }
  } catch (ignoredErr) {
    /* corrupt temp file -> reset cleanly */
    logIgnoredError("demo-staff-store", ignoredErr);
  }
  return {
    staff: [],
    sites: structuredClone(DEFAULT_DEMO_SITES_LIST),
  };
}

function writeDirectory(data: DemoDirectoryData): void {
  try {
    writeFileSync(STORE_FILE, JSON.stringify(data, null, 2), { encoding: "utf8", mode: 0o600 });
  } catch (ignoredErr) {
    /* ignore write failures in read-only environments */
    logIgnoredError("demo-staff-store", ignoredErr);
  }
}

export function listDemoSites(): DemoSiteEntry[] {
  return readDirectory().sites;
}

export function upsertDemoSite(input: {
  id?: string;
  nom: string;
  type: "boutique" | "laboratoire";
  adresse: string | null;
}): DemoSiteEntry {
  const dir = readDirectory();
  if (input.id) {
    const idx = dir.sites.findIndex((s) => s.id === input.id);
    if (idx >= 0) {
      dir.sites[idx] = { ...dir.sites[idx], nom: input.nom, type: input.type, adresse: input.adresse };
      writeDirectory(dir);
      return dir.sites[idx];
    }
  }
  const boutiqueCount = dir.sites.filter((s) => s.type === "boutique").length;
  const newId =
    input.type === "boutique"
      ? `Boutique-${boutiqueCount + 1}-${crypto.randomUUID().slice(0, 4)}`
      : `Labo-${crypto.randomUUID().slice(0, 4)}`;
  const entry: DemoSiteEntry = {
    id: newId,
    nom: input.nom,
    type: input.type,
    adresse: input.adresse,
  };
  dir.sites.push(entry);
  writeDirectory(dir);
  return entry;
}

export function listDemoStaff(): Omit<DemoStaffAccount, "passwordSalt" | "passwordHash">[] {
  return readDirectory().staff.map(({ passwordSalt: _s, passwordHash: _h, ...rest }) => rest);
}

export function findDemoStaffByEmail(email: string): DemoStaffAccount | null {
  const normalized = email.trim().toLowerCase();
  return readDirectory().staff.find((s) => s.email.toLowerCase() === normalized) ?? null;
}

export function createDemoStaffAccount(input: {
  nom: string;
  email: string;
  motdepasse: string;
  role: StaffRole;
  telephone: string | null;
  siteIds: string[];
}): { ok: true; account: Omit<DemoStaffAccount, "passwordSalt" | "passwordHash"> } | { ok: false; erreur: string } {
  const dir = readDirectory();
  const normalizedEmail = input.email.trim().toLowerCase();
  if (
    dir.staff.some((s) => s.email.toLowerCase() === normalizedEmail) ||
    ["amina@patisserie.dz", "sara@patisserie.dz", "amine@patisserie.dz"].includes(normalizedEmail)
  ) {
    return { ok: false, erreur: "Cette adresse e-mail est déjà utilisée par un compte existant." };
  }
  const { salt, hash } = hashDemoPassword(input.motdepasse);
  const record: DemoStaffAccount = {
    id: crypto.randomUUID(),
    authUserId: crypto.randomUUID(),
    nom: input.nom,
    email: normalizedEmail,
    role: input.role,
    telephone: input.telephone,
    siteIds: [...input.siteIds],
    passwordSalt: salt,
    passwordHash: hash,
    createdAt: new Date().toISOString(),
  };
  dir.staff.push(record);
  writeDirectory(dir);
  const { passwordSalt: _s, passwordHash: _h, ...safe } = record;
  return { ok: true, account: safe };
}

export function updateDemoStaffPassword(id: string, newPassword: string): boolean {
  const dir = readDirectory();
  const target = dir.staff.find((s) => s.id === id);
  if (!target) return false;
  const { salt, hash } = hashDemoPassword(newPassword);
  target.passwordSalt = salt;
  target.passwordHash = hash;
  writeDirectory(dir);
  return true;
}

export function updateDemoStaffSites(id: string, siteIds: string[]): boolean {
  const dir = readDirectory();
  const target = dir.staff.find((s) => s.id === id);
  if (!target) return false;
  target.siteIds = [...siteIds];
  writeDirectory(dir);
  return true;
}

export function deleteDemoStaffAccount(id: string): boolean {
  const dir = readDirectory();
  const before = dir.staff.length;
  dir.staff = dir.staff.filter((s) => s.id !== id);
  if (dir.staff.length === before) return false;
  writeDirectory(dir);
  return true;
}

export function authenticateDemoStaff(email: string, password: string): Omit<DemoStaffAccount, "passwordSalt" | "passwordHash"> | null {
  const found = findDemoStaffByEmail(email);
  if (!found) return null;
  if (!verifyDemoPassword(password, found.passwordSalt, found.passwordHash)) return null;
  const { passwordSalt: _s, passwordHash: _h, ...safe } = found;
  return safe;
}
