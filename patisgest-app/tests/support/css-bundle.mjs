import { readFileSync } from "node:fs";

export function readCssBundle(entryUrl) {
  const source = readFileSync(entryUrl, "utf8");
  return source.replace(/@import\s+["'](\.[^"']+)["'];/g, (_match, relPath) => {
    return readCssBundle(new URL(relPath, entryUrl));
  });
}
