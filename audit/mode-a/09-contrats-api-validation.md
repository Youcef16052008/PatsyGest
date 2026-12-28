# Tranche 09 — Contrats API, Validation d'Entrées & Sérialisation

## Périmètre assigné (fichiers exacts)
- **Les 34** `patisgest-app/src/lib/actions-*.ts` (Server Actions « use server ») — caisse, achats, cakes, charges, couts, credits, donnees, dz-terrain, equipe-acces, equipe-comptes, equipe, etablissement, flow-audit, free-recipes, haccp, licence, locale, modules, …
- `patisgest-app/src/app/(vitrine)/vitrine/[slug]/commander/actions.ts` — action publique anonyme
- Routes API : `patisgest-app/src/app/api/{invoice-ocr,export,export/comptable,export/dgi,sauvegarde,sauvegarde/restaurer,licence/statut,presence/heartbeat,cron/connectivite,health,health/stack}/route.ts`
- `patisgest-app/src/lib/server-guard.ts` — `requireAuthorizedContext`

## Exclusions (hors périmètre)
- RBAC (qui a le droit) → **T02**. Arithmétique des payloads → **T05**. Rate-limit → **T04**.

## Tests à auditer
- `patisgest-app/tests/integration/auth-postgrest.mjs`
- `patisgest-app/tests/e2e/vitrine.spec.mjs` (validation des champs commande)

## Hypothèses techniques (ancrées `fichier:ligne`)

**S09-F001 · Haute · PROUVÉ-STATIQUE · Données-API** — **Zéro schéma de validation** : `grep zod|z.object` sur `src/` = **0 occurrence**. Les 34 fichiers d'actions valident les entrées **à la main** (typeof, trim, regex éparses). *Défaut* : risque de validation manquante inégale selon les actions (coercion implicite `'2' → 2`, `'' → null`, `undefined` accepté puis violant une contrainte SQL). *Test qui mord* : envoyer `qty:"2abc"`, `qty:-1`, `qty:1e308` à chaque action d'écriture et inventorier les non-refus.

**S09-F002 · Haute · [STATIQUE] · Données-API/Mass-assignment** — Les Server Actions reçoivent des objets JSON du client (type `Omit<...>` TS). Vérifier qu'aucune action n'insère l'objet **tel quel** (`insert(payload)`) : tout champ non filtré (`client_id`, `role`, `auth_user_id`, `montant`) est forcé par le client → mass-assignment. *Ancre de contrôle* : comparer chaque `insert` de `actions-equipe-comptes.ts` (création de compte staff) avec la liste blanche attendue.

**S09-F003 · Moyenne · [STATIQUE] · Données-API** — Codes d'erreur normalisés : vérifier que toutes les actions renvoient le même contrat `{ ok:false, erreur }` (au lieu de throw brut). Un `throw` d'une Server Action renvoie un message générique au client MAIS plante la UI silencieusement côté utilisateur pressé (pas de toast). Inventorier les actions qui `throw new Error` vs `return refus(...)`.

**S09-F004 · Moyenne · [STATIQUE] · Données-API/Troncature** — Troncature silencieuse : SQL `nullif(trim(coalesce(p_client_ref,'')),'')` (07:159) tronque/normalise côté base, alors que la colonne `text` n'a pas de limite — mais d'autres colonnes `varchar(n)` ? Une saisie de 500 caractères dans un champ `varchar(64)` : PostgreSQL **erreur 22001** (plantage action) ou troncature silencieuse selon le driver. Inventorier les colonnes varchar et tester un payload 10× la limite.

**S09-F005 · Moyenne · [STATIQUE] · Données-API/Pagination** — Routes d'export : `export/comptable/route.ts` plafonne à 20 000 lignes (vérifié). `export/route.ts` et `export/dgi/route.ts` : même plafond ? Sans limite + `.select()` sans range, un client (propriétaire) peut déclencher un export mémoire illimité → OOM du serveur Node (DoS self-inflicted). Vérifier la présence de `.range(0, N)`.

**S09-F006 · Moyenne · [STATIQUE] · Sécurité/Données-API** — `api/licence/statut/route.ts` et `api/presence/heartbeat/route.ts` : vérifier l'authentification obligatoire + le scoping `client_id` par session (jamais par paramètre). Un endpoint de statut non authentifié = énumération de l'état/licence des tenants.

**S09-F007 · Basse · [STATIQUE] · Données-API** — `api/health/stack/route.ts` : vérifier qu'il n'expose pas les versions/réglages d'infra sans authentification. `api/health/route.ts` est voué au monitor (sain si vide de détails).

**S09-F008 · Basse · [STATIQUE] · Données-API/Sérialisation** — Sérialisation JSON : `numeric` PostgREST → nombre JS ; `timestamptz` → ISO string ; `jsonb` → objet. Vérifier qu'aucune action ne construit du JSON par template string (`JSON.parse("{"+...+"}")`) — 0 occurrence attendue mais à confirmer sur `journal-input.ts:97` (cast `as unknown as`).

**S09-F009 · Moyenne · [STATIQUE] · Données-API/Action publique** — `commander/actions.ts` (action publique anonyme de la vitrine) : c'est la **seule** action sans session. Vérifier qu'elle borne : taille du panier, nombre d'articles, longueur des notes, caractère Unicode exotique (emoji/RTL — lien T12 bidi), et qu'elle ne retourne jamais de données internes (coûts, marges) dans la réponse d'erreur.

## Note de couverture tests
La surface API est énorme (34 fichiers actions + 11 routes) pour **zéro** test unitaire de validation d'entrées visible. Priorité : fuzzing léger par action (types, bornes, champs surnuméraires) — le harnais `auth-postgrest.mjs` prouve qu'un harnais PostgREST réel est déjà en place pour l'étendre.
