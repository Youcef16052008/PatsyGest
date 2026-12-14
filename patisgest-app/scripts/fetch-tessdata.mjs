#!/usr/bin/env node
/**
 * Ensures Tesseract OCR language models (`fra.traineddata`, `ara.traineddata`, `eng.traineddata`)
 * exist locally in `public/tessdata/` with verified SHA-256 checksums.
 *
 * Usage:
 *   node scripts/fetch-tessdata.mjs          # download missing models & verify SHA-256
 *   node scripts/fetch-tessdata.mjs --check  # verify local files without network calls
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const TESSDATA_DIR = fileURLToPath(new URL("../public/tessdata", import.meta.url));
const CHECK_ONLY = process.argv.includes("--check");

export const TESSDATA_MANIFEST = [
  {
    file: "fra.traineddata",
    sha256: "ced037562e8c80c13122dece28dd477d399af80911a28791a66a63ac1e3445ca",
    url: "https://api.github.com/repos/tesseract-ocr/tessdata_fast/git/blobs/d9e2b2160be0d1ca3b8f1bf2730fae476ef3b4a6",
  },
  {
    file: "ara.traineddata",
    sha256: "e3206d3dc87fd50c24a0fb9f01838615911d25168f4e64415244b67d2bb3e729",
    url: "https://api.github.com/repos/tesseract-ocr/tessdata_fast/git/blobs/c8d129c67821c1592cac46836686b057ecc203dc",
  },
  {
    file: "eng.traineddata",
    sha256: "7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2",
    url: "https://api.github.com/repos/tesseract-ocr/tessdata_fast/git/blobs/bbef4675053b5b468cdb477053e28b1c698ba08e",
  },
];

function sha256Buffer(buf) {
  return createHash("sha256").update(buf).digest("hex");
}

export async function ensureModel(entry, {
  directory = TESSDATA_DIR,
  checkOnly = CHECK_ONLY,
  fetchModel = fetch,
} = {}) {
  const target = path.join(directory, entry.file);
  if (existsSync(target)) {
    const hash = sha256Buffer(readFileSync(target));
    if (hash === entry.sha256) {
      return { file: entry.file, status: "ok", sha256: hash };
    }
    if (checkOnly) {
      throw new Error(`SHA-256 mismatch for ${entry.file}: got ${hash}, expected ${entry.sha256}`);
    }
  } else if (checkOnly) {
    throw new Error(`Missing OCR model: ${target}`);
  }

  mkdirSync(directory, { recursive: true });
  const response = await fetchModel(entry.url, { signal: AbortSignal.timeout(30_000), headers: { Accept: "application/vnd.github+json" } });
  if (!response.ok) {
    throw new Error(`Failed to download ${entry.file} (${response.status})`);
  }
  const blob = await response.json();
  if (blob.encoding !== "base64" || typeof blob.content !== "string") {
    throw new Error(`Invalid GitHub blob for ${entry.file}`);
  }
  const buffer = Buffer.from(blob.content, "base64");
  const hash = sha256Buffer(buffer);
  if (hash !== entry.sha256) {
    throw new Error(`Downloaded ${entry.file} checksum mismatch: got ${hash}, expected ${entry.sha256}`);
  }
  writeFileSync(target, buffer);
  return { file: entry.file, status: "downloaded", sha256: hash };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const results = [];
    for (const entry of TESSDATA_MANIFEST) {
      results.push(await ensureModel(entry));
    }
    console.log(
      `[tessdata] ${CHECK_ONLY ? "CHECK OK" : "READY"} ${results.map((r) => `${r.file}:${r.status}`).join(" ")}`,
    );
  } catch (error) {
    console.error(`[tessdata] ERROR: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
