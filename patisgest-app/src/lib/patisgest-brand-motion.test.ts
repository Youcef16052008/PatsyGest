import test from "node:test";
import assert from "node:assert/strict";
import { contrastRatio } from "./design-tokens";
import { MAISON_PISTACHE_PALETTE, PISTACHE_AURORA_LAYERS, computePistacheAuroraY, computeSegmentedThumb, createPistacheMotes, evaluatePasswordStrength, isValidEmailFormat, stepPistacheMote } from "./patisgest-brand-motion";

test("Connexion PâtisGest : thèmes clair et sombre typography/action pairs meet WCAG AA", () => {
  const { showcase, light, dark } = MAISON_PISTACHE_PALETTE;
  const pairs: Array<[string, string, string]> = [
    ["light ink", light.ink, light.surface], ["light muted", light.muted, light.surface],
    ["light CTA", light.ctaInk, light.ctaBg], ["light CTA hover", light.ctaInk, light.ctaHover],
    ["light berry", light.berryInk, light.berrySoft], ["light mint", light.mintInk, light.mintSoft],
    ["dark ink", dark.ink, dark.surface], ["dark muted", dark.muted, dark.surface],
    ["dark CTA", dark.ctaInk, dark.ctaBg], ["dark berry", dark.berryInk, dark.berrySoft],
    ["dark mint", dark.mintInk, dark.mintSoft], ["showcase ink", showcase.porcelainInk, showcase.velvetPlum],
  ];
  for (const [name, fg, bg] of pairs) assert.ok(contrastRatio(fg, bg) >= 4.5, `${name}: ${contrastRatio(fg, bg)}:1`);
});

test("Aurora wave math stays continuous across animation frames", () => {
  for (const layer of PISTACHE_AURORA_LAYERS) {
    const y0 = computePistacheAuroraY(layer, .35, 900, 0);
    const yFrame = computePistacheAuroraY(layer, .35, 900, .016);
    const yLater = computePistacheAuroraY(layer, .35, 900, 3.8);
    assert.ok(Number.isFinite(y0) && Number.isFinite(yFrame) && Number.isFinite(yLater));
    assert.ok(Math.abs(yFrame - y0) < 4, `${layer.id} jumped too far in 16ms`);
    assert.notEqual(Math.round(y0 * 100), Math.round(yLater * 100));
  }
});

test("mint and rosewater motes are deterministic, rise and wrap", () => {
  const motes = createPistacheMotes(30, 720, 900, 111);
  assert.equal(motes.length, 30);
  assert.deepEqual(motes, createPistacheMotes(30, 720, 900, 111));
  assert.ok(motes.some((mote) => mote.tone === "mint"));
  assert.ok(motes.some((mote) => mote.tone === "rosewater"));
  const wrapped = stepPistacheMote({ ...motes[0], y: -25, speedY: 25, radius: 2 }, .05, 720, 900, 1);
  assert.ok(wrapped.mote.y > 900);
  assert.ok(wrapped.alpha >= 0 && wrapped.alpha <= 1);
  const rising = stepPistacheMote({ ...motes[1], y: 500, speedY: 18 }, .05, 720, 900, 2);
  assert.ok(rising.mote.y < 500);
});

test("password meter advances through the Berry-to-Pistachio scale", () => {
  assert.equal(evaluatePasswordStrength("").score, 0);
  assert.equal(evaluatePasswordStrength("abc").label, "Berry Weak");
  assert.equal(evaluatePasswordStrength("pistache1").score, 2);
  assert.equal(evaluatePasswordStrength("Pistache1").score, 3);
  const strong = evaluatePasswordStrength("Pistache!2026");
  assert.equal(strong.score, 4);
  assert.equal(strong.label, "Pistachio Strong");
  assert.equal(strong.barColorLight, "#217A53");
  assert.equal(strong.barColorDark, "#5EE0A4");
});

test("email validation and segmented thumb math cover LTR and RTL", () => {
  assert.equal(isValidEmailFormat(" chef@maisonpistache.dz "), true);
  assert.equal(isValidEmailFormat("not-an-email"), false);
  assert.deepEqual(computeSegmentedThumb(0, 2), { widthPercent: 50, translateXPercent: 0 });
  assert.deepEqual(computeSegmentedThumb(1, 2), { widthPercent: 50, translateXPercent: 100 });
  assert.deepEqual(computeSegmentedThumb(1, 2, true), { widthPercent: 50, translateXPercent: -100 });
  assert.deepEqual(computeSegmentedThumb(9, 0), { widthPercent: 100, translateXPercent: 0 });
});
