import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import { construireCsp, creerNonce, cspActive } from "../src/lib/csp.ts";

test("S17-F003 : la politique de script repose sur un nonce, plus sur 'unsafe-inline'", () => {
  const csp = construireCsp("abc123");
  assert.match(csp, /script-src[^;]*'nonce-abc123'/);
  assert.doesNotMatch(csp, /script-src[^;]*'unsafe-inline'/,
    "l'inline en script-src annule la protection contre un XSS");
  assert.match(csp, /script-src[^;]*'strict-dynamic'/);
  assert.match(csp, /default-src 'self'/);
  assert.match(csp, /object-src 'none'/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /base-uri 'self'/);
  assert.match(csp, /form-action 'self'/);
});

test("S17-F003 : chaque réponse reçoit un nonce différent", () => {
  const nonces = new Set(Array.from({ length: 100 }, () => creerNonce()));
  assert.equal(nonces.size, 100, "deux réponses ne doivent jamais partager le même nonce");
  for (const nonce of nonces) {
    assert.match(nonce, /^[0-9a-f]{32}$/);
    assert.ok(!nonce.includes("-"), "le nonce doit être utilisable tel quel dans l'en-tête");
  }
});

test("S17-F003 : la politique n'est appliquée qu'en production", () => {
  assert.equal(cspActive("production"), true);
  assert.equal(cspActive("development"), false);
  assert.equal(cspActive(undefined), false);
});

test("S17-F003 : la politique est émise par le proxy, pas par next.config.ts", async () => {
  const config = await readFile(new URL("../next.config.ts", import.meta.url), "utf8");
  assert.doesNotMatch(config, /Content-Security-Policy/,
    "deux politiques s'intersectent : celle du fichier de configuration bloquerait les scripts à nonce");

  const proxy = await readFile(new URL("../src/proxy.ts", import.meta.url), "utf8");
  assert.match(proxy, /construireCsp/, "le proxy doit construire la politique");
  assert.match(proxy, /content-security-policy/, "le proxy doit poser l'en-tête sur la requête et la réponse");
});
