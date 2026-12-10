import test from "node:test";
import assert from "node:assert/strict";
import { CONTROL_HEIGHTS_PX, DESIGN_TOKENS, RADIUS_SCALE_PX, SPACING_GRID_PX, contrastRatio } from "./design-tokens";
import { resolveNextTabId } from "./ui-tabs";

test("Light semantic text and action pairs meet WCAG AA", () => {
  const p = DESIGN_TOKENS.light;
  const pairs: Array<[string, string, string]> = [
    ["primary on surface", p.textPrimary, p.bgSurface], ["primary on canvas", p.textPrimary, p.bgCanvas],
    ["secondary on surface", p.textSecondary, p.bgSurface], ["muted on surface", p.textMuted, p.bgSurface],
    ["muted on canvas", p.textMuted, p.bgCanvas], ["white on accent", p.accentOn, p.accent],
    ["white on accent hover", p.accentOn, p.accentHover], ["accent on tint", p.accent, p.accentSoft],
    ["white on danger", p.dangerOn, p.danger], ["danger ink on tint", p.dangerInk, p.dangerSoft],
    ["success ink on tint", p.successInk, p.successSoft], ["warning ink on tint", p.warningInk, p.warningSoft],
    ["info ink on tint", p.infoInk, p.infoSoft],
  ];
  for (const [name, fg, bg] of pairs) assert.ok(contrastRatio(fg, bg) >= 4.5, `${name} contrast is ${contrastRatio(fg, bg)}:1`);
});

test("Dark semantic text and action pairs meet WCAG AA", () => {
  const p = DESIGN_TOKENS.dark;
  const pairs: Array<[string, string, string]> = [
    ["primary on surface", p.textPrimary, p.bgSurface], ["primary on canvas", p.textPrimary, p.bgCanvas],
    ["secondary on surface", p.textSecondary, p.bgSurface], ["muted on surface", p.textMuted, p.bgSurface],
    ["muted on canvas", p.textMuted, p.bgCanvas], ["white on accent", p.accentOn, p.accent],
    ["danger ink on tint", p.dangerInk, p.dangerSoft], ["success ink on tint", p.successInk, p.successSoft],
    ["warning ink on tint", p.warningInk, p.warningSoft], ["info ink on tint", p.infoInk, p.infoSoft],
  ];
  for (const [name, fg, bg] of pairs) assert.ok(contrastRatio(fg, bg) >= 4.5, `${name} contrast is ${contrastRatio(fg, bg)}:1`);
});

test("spacing, radius and touch control scales stay consistent", () => {
  for (const step of SPACING_GRID_PX) assert.equal(step % 4, 0);
  assert.ok(RADIUS_SCALE_PX.sm < RADIUS_SCALE_PX.md && RADIUS_SCALE_PX.md < RADIUS_SCALE_PX.lg);
  assert.ok(CONTROL_HEIGHTS_PX.md >= 40 && CONTROL_HEIGHTS_PX.lg >= 44);
});

test("tab navigation wraps, honors direction, Home/End, and disabled entries", () => {
  const tabs = [{ id: "today" }, { id: "ops" }, { id: "disabled", disabled: true }, { id: "advice" }];
  assert.equal(resolveNextTabId(tabs, "today", "ArrowRight"), "ops");
  assert.equal(resolveNextTabId(tabs, "ops", "ArrowRight"), "advice");
  assert.equal(resolveNextTabId(tabs, "advice", "ArrowRight"), "today");
  assert.equal(resolveNextTabId(tabs, "today", "ArrowLeft"), "advice");
  assert.equal(resolveNextTabId(tabs, "today", "ArrowLeft", "rtl"), "ops");
  assert.equal(resolveNextTabId(tabs, "today", "ArrowRight", "rtl"), "advice");
  assert.equal(resolveNextTabId(tabs, "ops", "Home"), "today");
  assert.equal(resolveNextTabId(tabs, "today", "End"), "advice");
  assert.equal(resolveNextTabId(tabs, "today", "Enter"), null);
  assert.equal(resolveNextTabId([{ id: "off", disabled: true }], "off", "ArrowRight"), null);
});
