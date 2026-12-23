import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";

const appDir = fs.existsSync("patisgest-app") ? "patisgest-app" : ".";
const srcDir = path.join(appDir, "src");
const sqlDir = path.join(appDir, "supabase");

function exists(rel) {
  return fs.existsSync(path.join(appDir, rel));
}
function read(rel) {
  const full = path.join(appDir, rel);
  return fs.existsSync(full) ? fs.readFileSync(full, "utf8") : "";
}
function walk(dir, exts, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!["node_modules", ".next", "dist"].includes(entry.name)) walk(full, exts, out);
    } else if (exts.some((e) => entry.name.endsWith(e))) {
      out.push(full);
    }
  }
  return out;
}
function tryCmd(cmd) {
  try {
    return execSync(cmd, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  } catch (e) {
    return `ERR: ${(e.stderr || e.message || "").toString().trim().split("\n")[0]}`;
  }
}

const sqlFiles = fs.existsSync(sqlDir)
  ? fs.readdirSync(sqlDir).filter((f) => /^\d+.*\.sql$/.test(f)).sort()
  : [];
const allSql = sqlFiles.map((f) => `-- FILE: ${f}\n${fs.readFileSync(path.join(sqlDir, f), "utf8")}`).join("\n");
const srcFiles = walk(srcDir, [".ts", ".tsx"]);
const allSrcText = srcFiles.map((f) => ({ file: path.relative(appDir, f), text: fs.readFileSync(f, "utf8") }));

function grepSrc(regex, excludeTests = true) {
  const hits = [];
  for (const { file, text } of allSrcText) {
    if (excludeTests && (file.includes(".test.") || file.includes("__tests__"))) continue;
    const lines = text.split("\n");
    lines.forEach((line, i) => {
      if (regex.test(line)) hits.push(`${file}:${i + 1}: ${line.trim().slice(0, 110)}`);
    });
  }
  return hits;
}

const results = [];
function check(block, name, ok, detail) {
  results.push({ block, name, status: ok ? "PASS" : "FAIL", detail });
}

console.log("=== PATISGEST ZERO-TRUST TRUTH REPORT ===");
console.log("App dir:", path.resolve(appDir));
console.log("Git branch:", tryCmd("git rev-parse --abbrev-ref HEAD"));
console.log("Git commit:", tryCmd("git log -1 --oneline"));
console.log("Git dirty files:", tryCmd("git status --short").split("\n").filter(Boolean).length);
console.log("SQL migration count:", sqlFiles.length, "| Latest:", sqlFiles.slice(-5).join(", "));
const schemaVer = read("src/lib/schema-version.ts").match(/VERSION_SCHEMA_REQUISE\s*=\s*(\d+)/)?.[1] || "UNKNOWN";
console.log("App schema version:", schemaVer);
console.log("");

// BLOCK 1: UX & Localization
for (const [label, rx] of [
  ["Zero 'Maison Pistache' in src", /Maison Pistache/i],
  ["Zero corrupted AR (بيلان تيروير / كومبتاغي / منظمة التجارة / محاكمة)", /(بيلان تيروير|كومبتاغي|منظمة التجارة الحرة|محاكمة الـ90|تاريخ القرعة)/],
  ["Zero 'Session Supabase requise' in user actions", /Session Supabase requise/],
  ["Zero visible 'RC-01' codes in components", /RC-0[1-9]|RC-10/],
]) {
  const hits = grepSrc(rx).filter((h) => !h.includes("offline-outbox.ts") && !h.includes("cost-sheet.ts"));
  check("B1-UX", label, hits.length === 0, hits.length ? `${hits.length} hits -> ${hits.slice(0, 3).join(" | ")}` : "0 hits");
}

// BLOCK 2: Master Catalog DZ 2026
const catRaw = read("src/data/catalogue-maitre-dz-2026.json");
let catInfo = "missing";
let catOk = false;
if (catRaw) {
  try {
    const j = JSON.parse(catRaw);
    catInfo = `materials=${j.materials?.length}, bases=${j.baseRecipes?.length}, products=${j.products?.length}`;
    catOk = j.materials?.length === 93 && j.baseRecipes?.length === 20 && j.products?.length === 110;
  } catch { catInfo = "invalid JSON"; }
}
check("B2-CAT", "catalogue-maitre-dz-2026.json (93/20/110)", catOk, catInfo);
check("B2-CAT", "catalogue-maitre-dz.ts + SQL importer_catalogue_maitre_dz", exists("src/lib/catalogue-maitre-dz.ts") && /importer_catalogue_maitre_dz/.test(allSql), "TS+SQL presence");

// BLOCK 3: OAuth & /bienvenue
check("B3-AUTH", "/auth/callback route + /bienvenue wizard", exists("src/app/auth/callback/route.ts") && exists("src/app/bienvenue/page.tsx") && exists("src/components/onboarding-wizard.tsx"), "Files exist");
check("B3-AUTH", "onboarding_completed column in SQL", /onboarding_completed/.test(allSql), "SQL check");

// BLOCK 4: Phase 1 (M1/M2/M3)
check("B4-P1", "money-dz.ts exists AND wired into pos-cart.ts", exists("src/lib/money-dz.ts") && /money-dz/.test(read("src/lib/pos-cart.ts")), "Wired check");
check("B4-P1", "server-guard.ts exists AND used in actions", exists("src/lib/server-guard.ts") && grepSrc(/requireAuthorizedContext/).length >= 3, `${grepSrc(/requireAuthorizedContext/).length} usages`);
check("B4-P1", "team-management-panel.tsx unified & wired in /parametres", exists("src/components/team-management-panel.tsx") && /TeamManagementPanel/.test(read("src/app/(app)/parametres/page.tsx")), "Wired check");
check("B4-P1", "restaurer_sauvegarde revoked from authenticated", /revoke\s+execute\s+on\s+function[\s\S]{0,60}restaurer_sauvegarde[\s\S]{0,60}authenticated/i.test(allSql), "SQL REVOKE check");

// BLOCK 5: Phase 2 (M4/M5/M6/M7)
check("B5-P2", "units-dz.ts exists AND wired into free-recipes + normalizer", exists("src/lib/units-dz.ts") && /units-dz/.test(read("src/lib/free-recipes.ts")) && /units-dz/.test(read("src/lib/document-photo-normalizer.ts")), "Wired check");
check("B5-P2", "SQL patisgest_cout_unitaire_article (CUMP)", /function\s+public\.patisgest_cout_unitaire_article|function\s+patisgest_cout_unitaire_article/i.test(allSql), "SQL RPC check");
check("B5-P2", "recipe-cost-engine.ts exists AND wired into module-loaders", exists("src/lib/recipe-cost-engine.ts") && /recipe-cost-engine/.test(read("src/lib/module-loaders.ts")), "Wired check");

// BLOCK 6: Phase 3 (M8/M9/M11/M14/M15)
check("B6-P3", "SQL configurer_capacite_vitrine + plafond_commandes_jour", /configurer_capacite_vitrine/.test(allSql) && /plafond_commandes_jour/.test(allSql), "SQL check");
check("B6-P3", "SQL patisgest_sig_mensuel", /patisgest_sig_mensuel/.test(allSql), "SQL RPC check");
check("B6-P3", "offline-outbox.ts exists with paused_auth", exists("src/lib/offline-outbox.ts") && /paused_auth/.test(read("src/lib/offline-outbox.ts")), "Outbox check");
check("B6-P3", "SW checks X-Patisgest-Offline-Shell header", /X-Patisgest-Offline-Shell/i.test(read("public/sw.js")), "SW hardening check");

// BLOCK 7: Phase 4 (M10/M12/M13)
for (const rpc of [
  "enregistrer_livraison_b2b",
  "enregistrer_retour_invendus_b2b",
  "encaisser_reglement_fifo_client",
  "expedier_transfert_signe",
  "receptionner_transfert_signe",
  "patisgest_assistant_cockpit_snapshot",
]) {
  check("B7-P4", `SQL RPC ${rpc}`, new RegExp(rpc).test(allSql), "SQL presence");
}

// BLOCK 8: Phase 5 (M16 Qodra Flow)
check("B8-P5", "SQL patisgest_flow_context_snapshot + patisgest_flow_roi_mensuel", /patisgest_flow_context_snapshot/.test(allSql) && /patisgest_flow_roi_mensuel/.test(allSql), "SQL RPC check");
check("B8-P5", "margin-sentinel-f1.ts exists", exists("src/lib/flow-engine/margin-sentinel-f1.ts"), "File check");
const adapter = read("src/lib/flow-engine/bakery-adapter.ts");
check("B8-P5", "bakery-adapter.ts NO hardcoded consecutiveUnsoldDays: 0", !/consecutiveUnsoldDays:\s*0\b/.test(adapter), "Anti-fake check");
check("B8-P5", "bakery-adapter.ts NO fake 0.42/0.40 fallback costs", !/\*\s*0\.4[02]\b/.test(adapter), "Anti-fake check");
const f3 = read("src/lib/flow-engine/showcase-rescue-f3.ts");
check("B8-P5", "showcase-rescue-f3.ts has cold_start & 1.10 floor", /cold_start/.test(f3) && /1\.1/.test(f3), "F3 logic check");

// BLOCK 9: Final Audit Locks (P0/P1)
check("B9-LOCK", "P0: caisse_secrets table + REVOKE SELECT (pin_patron_hash)", /create\s+table[\s\S]{0,40}caisse_secrets/i.test(allSql) && /revoke\s+select\s*\(\s*pin_patron_hash\s*\)/i.test(allSql), "SQL P0 check");
check("B9-LOCK", "P0: sauvegarde.ts excludes caisse_secrets & pin_patron_hash", /caisse_secrets/.test(read("src/lib/sauvegarde.ts")) && /pin_patron_hash/.test(read("src/lib/sauvegarde.ts")), "Backup P0 check");
check("B9-LOCK", "P1: sorties_tiroir_update_owner_only in SQL", /sorties_tiroir_update_owner_only/.test(allSql), "Anti-theft check");
const expComp = read("src/lib/export-comptable.ts");
check("B9-LOCK", "P1: export-comptable.ts uses money-dz + G50 per-rate VAT", /money-dz/.test(expComp) && /tva_9_da|tva_19_da/.test(expComp), "G50 export check");
check("B9-LOCK", "P2: package.json test script includes src/lib tests", /src\/lib/.test(read("package.json")), "Test scope check");
check("B9-LOCK", "P3: next.config.ts has NO hardcoded arena/ branch", !/arena\//.test(read("next.config.ts")), "Config hygiene check");

// SUMMARY
const passed = results.filter((r) => r.status === "PASS").length;
const failed = results.filter((r) => r.status === "FAIL").length;
for (const r of results) {
  console.log(`[${r.status}] (${r.block}) ${r.name} -- ${r.detail}`);
}
console.log(`\nSUMMARY: ${passed} PASS / ${failed} FAIL out of ${results.length} checks.`);
