# Tranche 12 — Fichiers, Médias, Imports/Exports & Contenu Externe

## Périmètre assigné (fichiers exacts)
- `patisgest-app/src/app/api/invoice-ocr/route.ts` — upload OCR (déjà largement audité)
- `patisgest-app/src/app/api/export/route.ts`, `export/comptable/route.ts`, `export/dgi/route.ts` — exports CSV
- `patisgest-app/src/lib/export-comptable-lignes.ts`
- `patisgest-app/src/lib/sauvegarde.ts` + `patisgest-app/src/lib/sauvegarde-hmac.ts` — sauvegarde/restauration
- `patisgest-app/src/app/api/sauvegarde/route.ts`, `sauvegarde/restaurer/route.ts`
- `patisgest-app/supabase/63-cohesion-sauvegarde-et-liaisons.sql`, `66-durcissement-zero-papier-dz.sql` (signatures bons)
- `patisgest-app/src/lib/{bons-transfert-signature,signature-pad}.ts` (si présents)

## Exclusions (hors périmètre)
- Auth des routes (déjà vérifié : owner-only sur les 3 exports + 2 sauvegardes) → T02/T09 pour le rappel. Performances des exports → T14.

## Tests à auditer
- `patisgest-app/tests/integration/*sauvegarde*.mjs`, `*export*.mjs`
- `patisgest-app/src/lib/sauvegarde-hmac.test.ts` (s'il existe)

## Hypothèses techniques (ancrées `fichier:ligne`)

**S12-F001 · Moyenne · PROUVÉ-STATIQUE · Fiabilité/Intégrité** — `sauvegarde-hmac.ts:20,43` : `BACKUP_HMAC_SECRET` requis (≥ longueur minimale, **throw sinon** — fail-closed, sain). *Vérifier la chaîne complète* : qui produit `signature_hmac` sur les enregistrements de sauvegarde ? Le type `signature_hmac?` déclaré dans `sauvegarde.ts` est optionnel — les sauvegardes créées **avant** l'ajout du HMAC ou produites sans secret (dev) ont une signature absente : la restauration (`sauvegarde/restaurer/route.ts`) accepte-t-elle un record **sans** signature ? Si oui, un attaquant propriétaire peut fabriquer une sauvegarde non signée et la restaurer (contourne l'intégrité). *Test qui mord* : restaurer une sauvegarde dont `signature_hmac` est `undefined` → refus attendu.

**S12-F002 · Haute · [STATIQUE] · Sécurité/Import** — `sauvegarde/restaurer/route.ts` : la restauration est owner-only (vérifié) MAIS le contenu restauré est du **JSON libre** écrit en base via le client admin (service_role). Vérifier : (a) la validation du schéma des enregistrements (tables/colonnes attendues) — un JSON malveillant peut injecter `payload` avec des ids d'un **autre tenant** ; (b) le plafond de taille (un restaurer de 1 Go = OOM). *Reproduction* : POST JSON `{ "tables": {"crm_clients": [{...client B...}]}}` → vérifier le refus par scoping.

**S12-F003 · Moyenne · [STATIQUE] · Sécurité/CSV** — Exports CSV (`export/route.ts`, `export/dgi/route.ts`) : vérifier la neutralisation **formule Excel** : toute cellule commençant par `=`, `+`, `-`, `@` ou contenant `\r` doit être préfixée (`'` ou tab) sinon une donnée saisie par un vendeur (`=HYPERLINK(...)`) devient une injection à l'ouverture par le comptable. Vérifier aussi l'encodage (BOM UTF-8 pour Excel DZ) et les caractères bidi invisibles (U+202E) dans les noms d'articles.

**S12-F004 · Moyenne · PROUVÉ-STATIQUE · Sécurité/Upload** — `invoice-ocr/route.ts` : upload validé par magic bytes + taille + auth + rate limit (sain). *Vérifier l'aval* : les octets validés partent vers quel service OCR ? S'il s'agit d'une API externe (Gemini/OpenAI/Twilio déjà visibles dans les env vars), les **factures clients quittent le tenant** vers un tiers : conformité (PII, données commerciales) à documenter. Chercher l'URL appelée après validation.

**S12-F005 · Moyenne · [STATIQUE] · Sécurité/Upload** — Signatures des bons de transfert (`bons_transfert_signes`, `66-durcissement-zero-papier-dz.sql`) : la signature est-elle une **data:image base64 déposée en jsonb** ? Vérifier (a) la taille max du champ (une data URL de 10 Mo casse la ligne), (b) le type mime contrôlé côté serveur (un SVG signé = XSS stocké si jamais rendu en <img> sans sanitisation), (c) qui peut écrire la signature (RLS owner-only ou public ?).

**S12-F006 · Basse · [STATIQUE] · DRIFT-DOC** — `process.env.PATISGEST_STORAGE_BUCKET` est référencé dans le code (env var présente) mais **aucun** appel `storage.from(...)`/`.upload(...)` n'existe dans `src/` → bucket configuré mais jamais utilisé, ou code mort de compteur. DRIFT config↔code à trancher (peut-être un module utilitaire isolé).

**S12-F007 · Basse · [STATIQUE] · Fiabilité/Export** — Export mémoire : `export-comptable-lignes.ts` assemble les lignes en mémoire (tableau JS) avant CSV. Sur un tenant à 200k lignes, pic mémoire Node. Lien T14. Vérifier le streaming (Response body ReadableStream) ou la pagination stricte.

**S12-F008 · Basse · [STATIQUE] · Fiabilité/DRIFT** — `sauvegarde.ts` : l'empreinte FNV-1a (`empreinte`) n'est **pas cryptographique** (32 bits) — elle détecte la corruption accidentelle mais **jamais** la manipulation délibérée. Avec S12-F001 : la défense réelle est le HMAC — s'assurer que l'empreinte n'est jamais présentée comme une garantie d'intégrité dans l'UI propriétaire (DRIFT discours↔code).

## Note de couverture tests
La restauration de sauvegarde n'a **pas** de test d'intégration visible dédié (à confirmer). C'est l'opération la plus destructive du produit (écrase les données du tenant) : priorité de test absolue — schéma rejeté, tenant étranger rejeté, signature absente rejetée, restauration partielle en échec (transaction ?).
