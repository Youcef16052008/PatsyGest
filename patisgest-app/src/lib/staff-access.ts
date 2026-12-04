import { logIgnoredError } from "./safe-error.ts";
export type StaffRole = "labo" | "vendeur";

export type StaffSchedule = {
  enabled: boolean;
  startTime: string; // "HH:MM", ex: "08:00"
  endTime: string;   // "HH:MM", ex: "19:00"
};

export type StaffAccount = {
  id: string;
  nom: string;
  email: string;
  role: StaffRole;
  boutiqueId: string;
  boutiqueNom: string;
  schedule: StaffSchedule;
  firstLoginApproved: boolean;
  active: boolean;
  createdAt: string;
  /** ISO timestamp jusqu'auquel une autorisation hors-horaires est accordée */
  tempAccessUntil?: string | null;
};

export type AccessRequestReason = "first_login" | "off_hours";

/**
 * Verdict d'accès calculé par le serveur (migration 59).
 *
 * Les types vivent ici, dans un module sans dépendance, pour que le composant
 * client puisse les importer sans tirer `server-only`.
 */
export type RaisonAccesEquipe =
  | "patron"
  | "anonyme"
  | "non_configure"
  | "inactif"
  | "premiere_connexion"
  | "hors_horaires"
  | "temporaire"
  | "ok"
  | "indisponible";

export type VerdictAccesEquipe = {
  autorise: boolean;
  raison: RaisonAccesEquipe;
  message: string;
};

export type AccessRequest = {
  id: string;
  staffId: string;
  staffNom: string;
  staffEmail: string;
  role: StaffRole;
  boutiqueNom: string;
  reason: AccessRequestReason;
  requestedAt: string;
  status: "pending" | "approved" | "rejected";
  resolvedAt?: string | null;
};

export type StaffAccessState = {
  ownerPhone: string;
  accounts: StaffAccount[];
  requests: AccessRequest[];
};

export const STAFF_ACCESS_STORAGE_PREFIX = "patisgest_staff_access_v1:";
export const STAFF_ACCESS_EVENT = "patisgest-staff-access-updated";

/**
 * Horaire par défaut d'un nouveau membre.
 *
 * La restriction est **facultative** : un compte créé sans y toucher ne se
 * ferme pas à 19 h. La version précédente activait 08:00–19:00 par défaut, ce
 * qui refusait un vendeur du soir sans que personne l'ait demandé — un défaut
 * qui ferme n'est pas un défaut sûr, c'est une panne silencieuse.
 */
export const DEFAULT_SCHEDULE: StaffSchedule = {
  enabled: false,
  startTime: "08:00",
  endTime: "19:00",
};

export function parseTimeToMinutes(hhmm: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return 0;
  const h = Math.min(23, Math.max(0, Number(m[1])));
  const min = Math.min(59, Math.max(0, Number(m[2])));
  return h * 60 + min;
}

export function currentMinutesInTimeZone(now: Date, timeZone = "Africa/Algiers"): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(now);
  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? 0) % 24;
  const minute = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
  return hour * 60 + minute;
}

export function isWithinSchedule(
  schedule: StaffSchedule,
  now: Date,
  timeZone = "Africa/Algiers",
): boolean {
  if (!schedule.enabled) return true;
  const start = parseTimeToMinutes(schedule.startTime);
  const end = parseTimeToMinutes(schedule.endTime);
  const current = currentMinutesInTimeZone(now, timeZone);
  if (start === end) return true;
  if (start < end) {
    return current >= start && current <= end;
  }
  // Plage de nuit (ex: 22:00 -> 06:00)
  return current >= start || current <= end;
}

export type AccessDecision =
  | { allowed: true }
  | { allowed: false; reason: "inactive" | "first_login" | "off_hours"; message: string };

export function evaluateStaffAccess(
  account: StaffAccount,
  now: Date = new Date(),
  timeZone = "Africa/Algiers",
): AccessDecision {
  if (!account.active) {
    return {
      allowed: false,
      reason: "inactive",
      message: "Ce compte a été désactivé par le propriétaire.",
    };
  }
  if (!account.firstLoginApproved) {
    return {
      allowed: false,
      reason: "first_login",
      message:
        "Première connexion : votre accès doit être approuvé par le propriétaire avant d’utiliser l’application.",
    };
  }
  if (account.tempAccessUntil) {
    const until = new Date(account.tempAccessUntil);
    if (!Number.isNaN(until.getTime()) && until.getTime() > now.getTime()) {
      return { allowed: true };
    }
  }
  if (account.schedule.enabled && !isWithinSchedule(account.schedule, now, timeZone)) {
    return {
      allowed: false,
      reason: "off_hours",
      message: `Accès interdit hors horaires autorisés (${account.schedule.startTime} – ${account.schedule.endTime}). Demandez l’autorisation au propriétaire.`,
    };
  }
  return { allowed: true };
}

function normalizePhoneForLink(raw: string): string {
  const digits = raw.replace(/[^\d+]/g, "");
  if (!digits) return "";
  if (digits.startsWith("+")) return digits.slice(1);
  if (digits.startsWith("00")) return digits.slice(2);
  if (digits.startsWith("0") && digits.length === 10) return `213${digits.slice(1)}`;
  return digits;
}

export function buildOwnerApprovalMessage(params: {
  staffNom: string;
  role: StaffRole;
  boutiqueNom: string;
  reason: AccessRequestReason;
  timeStr: string;
}): string {
  const roleLabel = params.role === "labo" ? "Laboratoire" : "Vendeur (Caisse)";
  const motif =
    params.reason === "first_login"
      ? "sa première connexion à l’application"
      : `un accès hors horaires (${params.timeStr})`;
  return `PâtisGest — Demande d’autorisation\nEmployé : ${params.staffNom} (${roleLabel})\nBoutique : ${params.boutiqueNom}\nMotif : ${motif}.\nMerci d’approuver ou refuser dans Paramètres → Équipe & horaires.`;
}

export function buildOwnerApprovalWhatsAppUrl(params: {
  ownerPhone: string;
  staffNom: string;
  role: StaffRole;
  boutiqueNom: string;
  reason: AccessRequestReason;
  timeStr: string;
}): string | null {
  const phone = normalizePhoneForLink(params.ownerPhone);
  if (!phone) return null;
  const text = buildOwnerApprovalMessage(params);
  return `https://wa.me/${phone}?text=${encodeURIComponent(text)}`;
}

export function buildOwnerApprovalSmsUrl(params: {
  ownerPhone: string;
  staffNom: string;
  role: StaffRole;
  boutiqueNom: string;
  reason: AccessRequestReason;
  timeStr: string;
}): string | null {
  const cleaned = params.ownerPhone.replace(/[^\d+]/g, "");
  if (!cleaned) return null;
  const text = buildOwnerApprovalMessage(params);
  return `sms:${cleaned}?body=${encodeURIComponent(text)}`;
}

export function loadStaffAccessState(scopeKey: string): StaffAccessState {
  if (typeof window === "undefined") {
    return { ownerPhone: "", accounts: [], requests: [] };
  }
  try {
    const raw = window.localStorage.getItem(`${STAFF_ACCESS_STORAGE_PREFIX}${scopeKey}`);
    if (!raw) return { ownerPhone: "", accounts: [], requests: [] };
    const parsed = JSON.parse(raw) as Partial<StaffAccessState>;
    return {
      ownerPhone: typeof parsed.ownerPhone === "string" ? parsed.ownerPhone : "",
      accounts: Array.isArray(parsed.accounts) ? parsed.accounts : [],
      requests: Array.isArray(parsed.requests) ? parsed.requests : [],
    };
  } catch {
    return { ownerPhone: "", accounts: [], requests: [] };
  }
}

export function saveStaffAccessState(scopeKey: string, state: StaffAccessState): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(`${STAFF_ACCESS_STORAGE_PREFIX}${scopeKey}`, JSON.stringify(state));
    window.dispatchEvent(new Event(STAFF_ACCESS_EVENT));
  } catch (ignoredErr) {
    /* ignore */
    logIgnoredError("staff-access", ignoredErr);
  }
}
