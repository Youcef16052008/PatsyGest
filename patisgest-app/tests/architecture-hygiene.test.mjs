import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP_ROOT = path.resolve(HERE, "..");
const REPO_ROOT = path.resolve(APP_ROOT, "..");
const SRC_DIR = path.join(APP_ROOT, "src");

function walkTs(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkTs(full));
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}

test("Hygiène TypeScript · zéro 'as any' dans src/", () => {
  const offenders = [];
  for (const file of walkTs(SRC_DIR)) {
    const lines = fs.readFileSync(file, "utf8").split("\n");
    lines.forEach((line, idx) => {
      if (/\bas\s+any\b/.test(line) && !/^\s*(\/\/|\*)/.test(line)) {
        offenders.push(`${path.relative(APP_ROOT, file)}:${idx + 1}`);
      }
    });
  }
  assert.deepEqual(offenders, [], `Casts 'as any' interdits : ${offenders.join(", ")}`);
});

test("Hygiène gestion d'erreurs · zéro bloc catch vide silencieux dans src/", () => {
  const emptyCatchRe =
    /catch\s*(?:\([^)]*\))?\s*\{\s*(?:\/\*(?:[^*]|\*(?!\/))*\*\/\s*|\/\/[^\n]*\n\s*)*\}/g;
  const offenders = [];
  for (const file of walkTs(SRC_DIR)) {
    const content = fs.readFileSync(file, "utf8");
    let m;
    while ((m = emptyCatchRe.exec(content))) {
      const line = content.slice(0, m.index).split("\n").length;
      offenders.push(`${path.relative(APP_ROOT, file)}:${line}`);
    }
  }
  assert.deepEqual(offenders, [], `Blocs catch vides : ${offenders.join(", ")}`);
});

test("Hygiène CSS · workspace.css reste un manifeste modulaire léger important ./styles/", () => {
  const manifestPath = path.join(SRC_DIR, "app", "workspace.css");
  const manifest = fs.readFileSync(manifestPath, "utf8");
  assert.ok(Buffer.byteLength(manifest, "utf8") < 2048);
  const imports = [...manifest.matchAll(/@import\s+"(\.\/styles\/[^"]+\.css)"/g)].map((m) => m[1]);
  assert.ok(imports.length >= 6);
  for (const rel of imports) {
    assert.ok(fs.existsSync(path.resolve(path.dirname(manifestPath), rel)), `Module CSS manquant : ${rel}`);
  }
});

test("Hygiène bundle client · le dictionnaire arabe complet n'est jamais importé statiquement côté client", () => {
  const offenders = [];
  for (const file of walkTs(SRC_DIR)) {
    const content = fs.readFileSync(file, "utf8");
    if (!/^\s*["']use client["']/.test(content)) continue;
    const lines = content.split("\n");
    for (let i = 0; i < lines.length; i += 1) {
      if (
        /^\s*import\s+(?!type\b)/.test(lines[i]) &&
        /from\s+["'](?:@\/lib\/i18n|\.\.?\/(?:lib\/)?i18n|@\/lib\/ui-text-ar-complet|\.\.?\/(?:lib\/)?ui-text-ar-complet)["']/.test(
          lines[i],
        )
      ) {
        offenders.push(`${path.relative(APP_ROOT, file)}:${i + 1}`);
      }
    }
  }
  assert.deepEqual(offenders, [], `Imports statiques du dictionnaire arabe côté client : ${offenders.join(", ")}`);
});

test("Hygiène dépôt · .gitignore exclut artefacts IA, Playwright et modèles tessdata binaires", () => {
  const gitignore = fs.readFileSync(path.join(REPO_ROOT, ".gitignore"), "utf8");
  assert.match(gitignore, /\.aistudio\//);
  assert.match(gitignore, /\.playwright-cli\//);
  assert.match(gitignore, /traineddata/);
  assert.ok(fs.existsSync(path.join(APP_ROOT, "scripts", "fetch-tessdata.mjs")));
});
