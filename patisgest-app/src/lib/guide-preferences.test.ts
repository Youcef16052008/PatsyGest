import assert from "node:assert/strict";
import { test } from "node:test";
import {
  computeGuideVisibility,
  GUIDE_AUTO_HIDE_DAYS,
  sanitizeGuidePrefs,
} from "./guide-preferences.ts";

test("Guide auto mode stays visible during first 30 days and hides after 30 days", () => {
  const created = "2026-01-01T08:00:00.000Z";

  const day0 = computeGuideVisibility({
    mode: "auto",
    accountCreatedAtIso: created,
    nowIso: "2026-01-01T12:00:00.000Z",
  });
  assert.equal(day0.visible, true);
  assert.equal(day0.reason, "active_within_30d");
  assert.equal(day0.daysUsed, 0);
  assert.equal(day0.daysRemaining, GUIDE_AUTO_HIDE_DAYS);

  const day30 = computeGuideVisibility({
    mode: "auto",
    accountCreatedAtIso: created,
    nowIso: "2026-01-31T08:00:00.000Z",
  });
  assert.equal(day30.visible, true);
  assert.equal(day30.daysUsed, 30);
  assert.equal(day30.daysRemaining, 0);

  const day31 = computeGuideVisibility({
    mode: "auto",
    accountCreatedAtIso: created,
    nowIso: "2026-02-01T09:00:00.000Z",
  });
  assert.equal(day31.visible, false);
  assert.equal(day31.reason, "expired_30d");
  assert.equal(day31.daysUsed, 31);
  assert.equal(day31.daysRemaining, 0);
});

test("User can disable Guide early or re-enable Guide after 30 days", () => {
  const created = "2026-01-01T08:00:00.000Z";

  const disabledEarly = computeGuideVisibility({
    mode: "disabled",
    accountCreatedAtIso: created,
    nowIso: "2026-01-05T10:00:00.000Z",
  });
  assert.equal(disabledEarly.visible, false);
  assert.equal(disabledEarly.reason, "disabled_by_user");

  const reEnabledLate = computeGuideVisibility({
    mode: "enabled",
    accountCreatedAtIso: created,
    nowIso: "2026-06-15T10:00:00.000Z",
  });
  assert.equal(reEnabledLate.visible, true);
  assert.equal(reEnabledLate.reason, "enabled_by_user");
  assert.ok(reEnabledLate.daysUsed > 100);
});

test("Uses earliest valid anchor between accountCreatedAtIso and firstSeenIso", () => {
  const res = computeGuideVisibility({
    mode: "auto",
    accountCreatedAtIso: "2026-02-15T00:00:00.000Z",
    firstSeenIso: "2026-01-01T00:00:00.000Z",
    nowIso: "2026-02-20T00:00:00.000Z",
  });
  assert.equal(res.visible, false);
  assert.equal(res.reason, "expired_30d");
  assert.equal(res.daysUsed, 50);
});

test("sanitizeGuidePrefs falls back safely on invalid JSON or mode", () => {
  assert.deepEqual(sanitizeGuidePrefs(null), { mode: "auto", firstSeenIso: null });
  assert.deepEqual(sanitizeGuidePrefs("{broken"), { mode: "auto", firstSeenIso: null });
  assert.deepEqual(
    sanitizeGuidePrefs(JSON.stringify({ mode: "weird", firstSeenIso: "not-a-date" })),
    { mode: "auto", firstSeenIso: null },
  );
  assert.deepEqual(
    sanitizeGuidePrefs(JSON.stringify({ mode: "disabled", firstSeenIso: "2026-03-10T10:00:00.000Z" })),
    { mode: "disabled", firstSeenIso: "2026-03-10T10:00:00.000Z" },
  );
});