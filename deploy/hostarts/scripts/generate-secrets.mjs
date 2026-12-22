#!/usr/bin/env node
import { createHmac, randomBytes } from "node:crypto";
function b64url(input) { return Buffer.from(input).toString("base64url"); }
function signHs256(payload, secret) {
  const header = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = b64url(JSON.stringify(payload));
  const sig = createHmac("sha256", secret).update(`${header}.${body}`).digest("base64url");
  return `${header}.${body}.${sig}`;
}
const now = Math.floor(Date.now() / 1000);
const tenYears = now + 10 * 365 * 24 * 3600;
const postgresPassword = randomBytes(24).toString("hex");
const jwtSecret = randomBytes(48).toString("hex");
const anonKey = signHs256({ role: "anon", iss: "supabase", iat: now, exp: tenYears }, jwtSecret);
const serviceRoleKey = signHs256({ role: "service_role", iss: "supabase", iat: now, exp: tenYears }, jwtSecret);
console.log([
  "# Copiez ces valeurs dans deploy/hostarts/.env (permissions chmod 600)",
  `POSTGRES_PASSWORD=${postgresPassword}`,
  `JWT_SECRET=${jwtSecret}`,
  `ANON_KEY=${anonKey}`,
  `SERVICE_ROLE_KEY=${serviceRoleKey}`,
  `PATISGEST_OWNER_SWITCH_SECRET=${randomBytes(32).toString("hex")}`,
  `VITRINE_SECRET_ANTI_ABUS=${randomBytes(32).toString("hex")}`,
  `CRON_SECRET=${randomBytes(24).toString("hex")}`,
  `PATISGEST_BACKUP_PASSPHRASE=${randomBytes(32).toString("base64url")}`,
  `PATISGEST_MASTER_KEY=${randomBytes(24).toString("hex")}`,
].join("\n"));
