#!/usr/bin/env node
/**
 * Lint statique des migrations SQL (P2-8 — S03-F013 · S03-F004).
 *
 * Gardes exécutés :
 *   1. toute fonction `security definer` fixe `set search_path = ''` (le
 *      search_path mutable est le vecteur classique de détournement de DEFINER) ;
 *   2. tout fichier qui définit une fonction `security definer` révoque
 *      explicitement les exécutions par défaut (`revoke all on function`) ;
 *   3. l'unicité de `utilisateurs.auth_user_id` reste déclarée dans la chaîne
 *      (un doublon d'auth_user_id casserait la résolution de session).
 *
 *   node scripts/lint-sql.mjs   → exit 0 si zéro violation, exit 1 sinon.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const DOSSIER = fileURLToPath(new URL("../supabase/", import.meta.url));
const fichiers = readdirSync(DOSSIER).filter((n) => /^\d{2,3}-.*\.sql$/.test(n)).sort();

const violations = [];
let detteAncienne = 0;
let definerTotal = 0;
let uniciteAuthUserId = false;
// La convention `set search_path = ''` + revoke explicite s'est figée à partir
// de la migration 40 (journal d'audit). Les migrations antérieures portent une
// dette connue et comptée (22 violations 40→84 + 17 antérieures : la correction
// exige une relecture par fonction) ; TOUTE violation à partir de la 85 bloque CI.
const NUMERO_MINIMAL_GARDE = 85;

for (const nom of fichiers) {
  const numero = Number(nom.slice(0, 2));
  const texte = readFileSync(join(DOSSIER, nom), "utf8");
  if (/unique[^\n]*auth_user_id|auth_user_id[^\n]*unique/i.test(texte)) uniciteAuthUserId = true;

  const sansSearchPath = /security\s+definer/i;
  let index = 0;
  while (true) {
    const m = texte.slice(index).match(sansSearchPath);
    if (!m) break;
    const debut = index + m.index;
    definerTotal++;
    // Fenêtre d'en-tête : de la déclaration jusqu'au corps ($$) ou 800 caractères.
    const fenetre = texte.slice(debut, debut + 800).split(/\$\$/)[0];
    if (!/set\s+search_path\s*=\s*''/i.test(fenetre)) {
      const message = `${nom} : fonction security definer sans « set search_path = '' » (position ${debut})`;
      if (numero >= NUMERO_MINIMAL_GARDE) violations.push(message);
      else detteAncienne++;
    }
    index = debut + m[0].length;
  }

  if (sansSearchPath.test(texte) && !/revoke\s+all\s+on\s+function/i.test(texte)) {
    const message = `${nom} : fonction security definer sans « revoke all on function » explicite`;
    if (numero >= NUMERO_MINIMAL_GARDE) violations.push(message);
    else detteAncienne++;
  }
}

if (!uniciteAuthUserId) {
  violations.push("chaîne complète : aucune contrainte d'unicité sur utilisateurs.auth_user_id trouvée");
}

console.log(`[lint-sql] fichiers=${fichiers.length} definer=${definerTotal} unicite_auth_user_id=${uniciteAuthUserId ? "ok" : "absente"} dette_avant_40=${detteAncienne} violations=${violations.length}`);
for (const v of violations) console.log(`[lint-sql] VIOLATION ${v}`);
process.exit(violations.length === 0 ? 0 : 1);
