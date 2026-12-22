/**
 * Préférences du logiciel PâtisGest (WhatsApp patron & commandes, tickets
 * thermiques, TVA par défaut, alertes DLC, rappels de clôture, sons caisse).
 * Stockage local scopé par établissement (`scopeKey`) + bus d'événements réactif.
 */

import { logIgnoredError } from "./safe-error.ts";
export const SOFTWARE_SETTINGS_KEY_PREFIX = "patisgest.software_settings.v1.";
export const SOFTWARE_SETTINGS_EVENT = "patisgest-software-settings-updated";

export type AllowedVatPct = 0 | 9 | 19;
export type PrintWidthMm = 58 | 80;

export type SoftwareSettings = {
  whatsappOwner: string;
  whatsappOrders: string;
  receiptHeader: string;
  receiptFooter: string;
  defaultVatPct: AllowedVatPct;
  dlcAlertDays: number;
  eveningDigestHour: string;
  defaultPrintWidthMm: PrintWidthMm;
  cashSoundEnabled: boolean;
  closingReminderEnabled: boolean;
};

export type NormalizedPhoneResult = {
  empty: boolean;
  valid: boolean;
  normalized: string;
  waDigits: string;
  display: string;
};

export const DEFAULT_RECEIPT_FOOTER =
  "Nous vous remercions de votre confiance et de votre fidélité";

export function defaultSoftwareSettings(): SoftwareSettings {
  return {
    whatsappOwner: "",
    whatsappOrders: "",
    receiptHeader: "",
    receiptFooter: DEFAULT_RECEIPT_FOOTER,
    defaultVatPct: 19,
    dlcAlertDays: 3,
    eveningDigestHour: "21:00",
    defaultPrintWidthMm: 80,
    cashSoundEnabled: true,
    closingReminderEnabled: true,
  };
}

/**
 * Normalise et valide un numéro WhatsApp algérien (05/06/07..., +213..., 00213...)
 * ou international E.164 (8 à 15 chiffres).
 */
export function normalizeWhatsAppDz(raw: string): NormalizedPhoneResult {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) {
    return { empty: true, valid: true, normalized: "", waDigits: "", display: "" };
  }

  let compact = trimmed.replace(/[\s\-().]/g, "");
  if (compact.startsWith("00")) {
    compact = `+${compact.slice(2)}`;
  }

  // Format local algérien : 05 / 06 / 07 + 8 chiffres
  if (/^0[567]\d{8}$/.test(compact)) {
    const rest = compact.slice(1);
    const waDigits = `213${rest}`;
    return {
      empty: false,
      valid: true,
      normalized: `+${waDigits}`,
      waDigits,
      display: `+213 ${rest.slice(0, 3)} ${rest.slice(3, 5)} ${rest.slice(5, 7)} ${rest.slice(7, 9)}`,
    };
  }

  // Format +213 mobile algérien (avec ou sans 0 parasite après 213)
  const dzIntl = compact.match(/^\+?2130?([567]\d{8})$/);
  if (dzIntl) {
    const rest = dzIntl[1];
    const waDigits = `213${rest}`;
    return {
      empty: false,
      valid: true,
      normalized: `+${waDigits}`,
      waDigits,
      display: `+213 ${rest.slice(0, 3)} ${rest.slice(3, 5)} ${rest.slice(5, 7)} ${rest.slice(7, 9)}`,
    };
  }

  // Format international générique E.164 (+ suivi de 8 à 15 chiffres)
  if (/^\+[1-9]\d{7,14}$/.test(compact)) {
    const waDigits = compact.slice(1);
    return {
      empty: false,
      valid: true,
      normalized: compact,
      waDigits,
      display: compact,
    };
  }

  return {
    empty: false,
    valid: false,
    normalized: trimmed,
    waDigits: "",
    display: trimmed,
  };
}

function sanitizeHour(raw: unknown): string {
  if (typeof raw !== "string") return "21:00";
  const m = raw.trim().match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
  if (!m) return "21:00";
  return `${m[1].padStart(2, "0")}:${m[2]}`;
}

export function sanitizeSoftwareSettings(raw: string | null): SoftwareSettings {
  const base = defaultSoftwareSettings();
  if (!raw) return base;
  try {
    const parsed = JSON.parse(raw) as Partial<SoftwareSettings>;
    const vat =
      parsed.defaultVatPct === 0 || parsed.defaultVatPct === 9 || parsed.defaultVatPct === 19
        ? parsed.defaultVatPct
        : base.defaultVatPct;
    const width =
      parsed.defaultPrintWidthMm === 58 || parsed.defaultPrintWidthMm === 80
        ? parsed.defaultPrintWidthMm
        : base.defaultPrintWidthMm;
    const rawDlc = Number(parsed.dlcAlertDays);
    const dlcAlertDays = Number.isFinite(rawDlc)
      ? Math.max(1, Math.min(30, Math.round(rawDlc)))
      : base.dlcAlertDays;

    return {
      whatsappOwner: typeof parsed.whatsappOwner === "string" ? parsed.whatsappOwner.trim().slice(0, 40) : "",
      whatsappOrders: typeof parsed.whatsappOrders === "string" ? parsed.whatsappOrders.trim().slice(0, 40) : "",
      receiptHeader: typeof parsed.receiptHeader === "string" ? parsed.receiptHeader.trim().slice(0, 120) : "",
      receiptFooter:
        typeof parsed.receiptFooter === "string"
          ? parsed.receiptFooter.trim().slice(0, 160)
          : base.receiptFooter,
      defaultVatPct: vat,
      dlcAlertDays,
      eveningDigestHour: sanitizeHour(parsed.eveningDigestHour),
      defaultPrintWidthMm: width,
      cashSoundEnabled: typeof parsed.cashSoundEnabled === "boolean" ? parsed.cashSoundEnabled : base.cashSoundEnabled,
      closingReminderEnabled:
        typeof parsed.closingReminderEnabled === "boolean"
          ? parsed.closingReminderEnabled
          : base.closingReminderEnabled,
    };
  } catch {
    return base;
  }
}

export function softwareSettingsStorageKey(scopeKey: string): string {
  return `${SOFTWARE_SETTINGS_KEY_PREFIX}${scopeKey || "demo"}`;
}

export function readSoftwareSettingsSnapshot(scopeKey: string): string {
  if (typeof window === "undefined") return "";
  try {
    return window.localStorage.getItem(softwareSettingsStorageKey(scopeKey)) ?? "";
  } catch {
    return "";
  }
}

export function readSoftwareSettings(scopeKey: string): SoftwareSettings {
  return sanitizeSoftwareSettings(readSoftwareSettingsSnapshot(scopeKey) || null);
}

export function writeSoftwareSettings(
  scopeKey: string,
  patch: Partial<SoftwareSettings>,
): SoftwareSettings {
  const current = readSoftwareSettings(scopeKey);
  const merged = sanitizeSoftwareSettings(JSON.stringify({ ...current, ...patch }));
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(softwareSettingsStorageKey(scopeKey), JSON.stringify(merged));
      window.dispatchEvent(new Event(SOFTWARE_SETTINGS_EVENT));
    } catch (ignoredErr) {
      /* ignore */
      logIgnoredError("software-settings", ignoredErr);
    }
  }
  return merged;
}

export function resetSoftwareSettings(scopeKey: string): SoftwareSettings {
  const fresh = defaultSoftwareSettings();
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(softwareSettingsStorageKey(scopeKey), JSON.stringify(fresh));
      window.dispatchEvent(new Event(SOFTWARE_SETTINGS_EVENT));
    } catch (ignoredErr) {
      /* ignore */
      logIgnoredError("software-settings", ignoredErr);
    }
  }
  return fresh;
}