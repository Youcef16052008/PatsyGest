#!/usr/bin/env node
/**
 * P2-9 (S17-F007) : scan de secrets auto-contenu (aucune action tierce à pinner).
 * Détecte dans les fichiers versionnés (hors tests/mocks/docs) les motifs
 * classiques de secret live : clés Supabase service_role, JWT de service,
 * webhooks Slack/Discord/Telegram, AWS/GCP, et les affectations de variables
 * d'environnement sensibles à valeur non-placeholder.
 *
 *   node scripts/scan-secrets.mjs   → exit 0 si zéro soupçon, sinon 1.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const RACINE = fileURLToPath(new URL("../..", import.meta.url));
const EXCLUS = ["/.git/", "/node_modules/", "/.next/", "/dist/", "/coverage/", "/audit/sql/", "/tests/", "/docs/", "/.vercel/"];
const EXT = new Set([".ts", ".tsx", ".mjs", ".js", ".yml", ".yaml", ".json", ".env.example", ".md"]);

const MOTIFS = [
  { nom: "service_role key JWT", regex: /eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}[^\n]*\n?/u, contexte: (l) => /service_role|SUPABASE_SERVICE/i.test(l) },
  { nom: "webhook Slack", regex: /https:\/\/hooks\.slack\.com\/services\/T[A-Za-z0-9/]+/u },
  { nom: "webhook Discord", regex: /https:\/\/(?:canary\.|ptb\.)?discord(?:app)?\.com\/api\/webhooks\/\d{10,}\//u },
  { nom: "bot Telegram", regex: /\d{8,10}:AA[A-Za-z0-9_-]{30,}/u },
  { nom: "clé AWS", regex: /AKIA[0-9A-Z]{16}/u },
  { nom: "secret affecté en dur", regex: /(SECRET|PASSWORD|TOKEN|API_KEY|SERVICE_ROLE)\s*[:=]\s*["'][^"']{16,}["']/u, ignore: (l) => /process\.env|placeholder|changeme|example|xxxxxxxx|\$\{/i.test(l) },
];

const soupcons = [];

function parcourir(dossier) {
  for (const entree of readdirSync(dossier, { withFileTypes: true })) {
    if (["node_modules", ".git", ".next", "dist", "coverage", ".vercel", "audit"].includes(entree.name)) continue;
    const chemin = join(dossier, entree.name);
    if (entree.isDirectory()) { parcourir(chemin); continue; }
    if (!EXT.has("." + entree.name.split(".").pop())) continue;
    const relatif = chemin.replace(RACINE, "");
    if (EXCLUS.some((e) => relatif.includes(e))) continue;
    let texte;
    try { texte = readFileSync(chemin, "utf8"); } catch { continue; }
    const lignes = texte.split("\n");
    for (const m of MOTIFS) {
      for (const ligne of lignes) {
        if (!m.regex.test(ligne)) continue;
        if (m.ignore?.(ligne) || m.contexte !== undefined) {
          if (m.contexte && !m.contexte(ligne)) continue;
          if (m.ignore?.(ligne)) continue;
        }
        soupcons.push(`${relatif} : ${m.nom} → ${ligne.trim().slice(0, 90)}`);
      }
    }
  }
}

parcourir(RACINE);
console.log(`[scan-secrets] soupcons=${soupcons.length}`);
for (const s of soupcons) console.log(`[scan-secrets] SOUPÇON ${s}`);
process.exit(soupcons.length === 0 ? 0 : 1);
