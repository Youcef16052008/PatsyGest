import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_RECEIPT_FOOTER,
  normalizeWhatsAppDz,
  sanitizeSoftwareSettings,
} from "./software-settings.ts";

test("normalizeWhatsAppDz accepts Algerian local and international numbers", () => {
  const local = normalizeWhatsAppDz("0550 12 34 56");
  assert.equal(local.valid, true);
  assert.equal(local.normalized, "+213550123456");
  assert.equal(local.waDigits, "213550123456");
  assert.equal(local.display, "+213 550 12 34 56");

  const intl = normalizeWhatsAppDz("+213 661-99-88-77");
  assert.equal(intl.valid, true);
  assert.equal(intl.normalized, "+213661998877");
  assert.equal(intl.waDigits, "213661998877");

  const zeroZero = normalizeWhatsAppDz("00213 770 11 22 33");
  assert.equal(zeroZero.valid, true);
  assert.equal(zeroZero.normalized, "+213770112233");

  const empty = normalizeWhatsAppDz("   ");
  assert.equal(empty.empty, true);
  assert.equal(empty.valid, true);
});

test("normalizeWhatsAppDz rejects malformed or too-short phone numbers", () => {
  assert.equal(normalizeWhatsAppDz("0550123").valid, false);
  assert.equal(normalizeWhatsAppDz("0214567890").valid, false);
  assert.equal(normalizeWhatsAppDz("abc123").valid, false);
});

test("sanitizeSoftwareSettings clamps values and falls back cleanly", () => {
  const defaults = sanitizeSoftwareSettings(null);
  assert.equal(defaults.defaultVatPct, 19);
  assert.equal(defaults.dlcAlertDays, 3);
  assert.equal(defaults.defaultPrintWidthMm, 80);
  assert.equal(defaults.receiptFooter, DEFAULT_RECEIPT_FOOTER);
  assert.equal(defaults.eveningDigestHour, "21:00");

  const clamped = sanitizeSoftwareSettings(
    JSON.stringify({
      whatsappOwner: " +213550000000 ",
      defaultVatPct: 42,
      dlcAlertDays: 99,
      eveningDigestHour: "25:99",
      defaultPrintWidthMm: 100,
      cashSoundEnabled: false,
    }),
  );
  assert.equal(clamped.whatsappOwner, "+213550000000");
  assert.equal(clamped.defaultVatPct, 19);
  assert.equal(clamped.dlcAlertDays, 30);
  assert.equal(clamped.eveningDigestHour, "21:00");
  assert.equal(clamped.defaultPrintWidthMm, 80);
  assert.equal(clamped.cashSoundEnabled, false);
});