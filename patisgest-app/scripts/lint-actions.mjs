#!/usr/bin/env node
/**
 * P2-12 (S10-F009) : lint « action d'écriture ⇒ invalidation de cache ».
 *
 * Chaque fichier `actions*.ts` (server actions) qui contient un appel
 * d'écriture Supabase (`.insert(` / `.update(` / `.delete(` / `.upsert(` /
 * `supabase.rpc(`) doit aussi invalider le cache RSC (`revalidatePath(` ou
 * `revalidateTag(`) au moins une fois — sinon l'UI sert des données périmées
 * après une mutation (le fameux « UI ≠ base »).
 *
 * Heuristique volontairement par FICHIER : une action sans invalidation dans
 * un fichier qui écrit est signalée, la revue humaine tranche.
 *
 *   node scripts/lint-actions.mjs   → exit 0 si zéro violation, sinon 1.
 */
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const RACINE = fileURLToPath(new URL("../src", import.meta.url));
const violations = [];
const fichiers = [];

function collecter(dossier) {
  for (const entree of readdirSync(dossier, { withFileTypes: true })) {
    const chemin = join(dossier, entree.name);
    if (entree.isDirectory()) collecter(chemin);
    else if (/actions.*\.ts$/u.test(entree.name)) fichiers.push(chemin);
  }
}
collecter(RACINE);

const ECRITURES = [".insert(", ".update(", ".delete(", ".upsert(", "supabase.rpc("];
const INVALIDATIONS = ["revalidatePath(", "revalidateTag("];

/**
 * Baseline documentée (convention du dépôt : « 0 violation » pour les NOUVEAUX
 * fichiers). Chaque entrée a été REVUE : l'action écrit mais est consommée par
 * un composant `"use client"` qui rafraîchit son propre état — il n'existe
 * aucun cache RSC à invalider. Retirer une entrée de l'allowlist nécessite
 * d'ajouter l'invalidation au fichier (ou de prouver le client-fetch).
 */
const ALLOWLIST = new Map([
  ["src/app/(vitrine)/vitrine/[slug]/commander/actions.ts",
   "page vitrine publique : pas de cache RSC (rendu dynamique par slug)"],
  ["src/lib/actions-auth.ts",
   "flux auth (cookies signés + redirect) : rien à invalider"],
  ["src/lib/actions-equipe-acces.ts",
   "consommé par boutique-staff-manager.tsx (use client, état local)"],
  ["src/lib/actions-flow-audit.ts",
   "consommé par flow-decision-center/optimizer.tsx (use client, état local)"],
  ["src/lib/actions-rappel.ts",
   "consommé par recall-form.tsx (use client, état local)"],
  ["src/lib/actions-simulation.ts",
   "consommé par simulation-form.tsx (use client, état local)"],
]);

for (const chemin of fichiers) {
  const texte = readFileSync(chemin, "utf8");
  const ecrit = ECRITURES.some((m) => texte.includes(m));
  if (!ecrit) continue;
  if (!INVALIDATIONS.some((m) => texte.includes(m))) {
    const relatif = chemin.replace(RACINE, "src");
    if (!ALLOWLIST.has(relatif)) violations.push(relatif);
  }
}

console.log(`[lint-actions] fichiers=${fichiers.length} allowlist=${ALLOWLIST.size} violations=${violations.length}`);
// Une entrée d'allowlist dont le fichier a disparu doit être retirée.
for (const relatif of ALLOWLIST.keys()) {
  if (!existsSync(join(RACINE, relatif.replace(/^src/u, "")))) {
    console.log(`[lint-actions] ALLOWLIST périmée : ${relatif} n'existe plus`);
    violations.push(`allowlist périmée : ${relatif}`);
  }
}
for (const v of violations) console.log(`[lint-actions] VIOLATION ${v} : écritures sans revalidatePath/revalidateTag`);
process.exit(violations.length === 0 ? 0 : 1);
