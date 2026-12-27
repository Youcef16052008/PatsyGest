# Tranche 14 — Performance Applicative, Complexité & Ressources

## Périmètre assigné (fichiers exacts)
- `patisgest-app/src/lib/recipe-cost-engine.ts` (récursion), `reconciliation.ts`, `export-comptable-lignes.ts`
- `patisgest-app/src/lib/assistant/*` (NLU déterministe, drawer)
- `patisgest-app/src/components/{production-workspace,cash/stock-workspace,suite-pro-provider}.tsx` (rendus, 45 s refresh)
- `patisgest-app/next.config.ts` (bundle, `serverActions.bodySizeLimit:"4.25mb"`)
- Boucles bloquantes, sérialisation, taille de bundle, cache mal borné

## Exclusions (hors périmètre)
- Perf SQL/index → **T15**. Fuite mémoire timers → **T13**. Architecture → **T16**.

## Tests à auditer
- `patisgest-app/tests/e2e/recipe-dashboard-demo.spec.mjs`, `suite-pro-demo.spec.mjs` (temps de rendu mesurés ?)

## Hypothèses techniques (ancrées `fichier:ligne`)

**S14-F001 · Moyenne · [STATIQUE] · Performance/Complexité** — `recipe-cost-engine.ts:200` `computeRecursiveRecipeCost` : récursion multi-niveaux sur les sous-recettes (`12-sous-recettes-conversions.sql`). Sans memoïzation par (recette, date, version), chaque rendu de dashboard recalcul **entièrement** l'arbre (N recettes × profondeur). Vérifier la présence d'une Map memo et sa **borne** (un cache illimité par requête RSC = OOM potentiel sur un tenant à 5 000 recettes).

**S14-F002 · Moyenne · [STATIQUE] · Performance/Ressources** — `export/route.ts` + `export-comptable-lignes.ts` : assemblage CSV en mémoire (lien S12-F007) ; avec pagination plafonnée à 20 000 lignes pour comptable, vérifier que les **deux autres** exports (dgi, générique) ont le même plafond — sinon export illimité → OOM du runtime Node (une seule requête peut tuer l'instance pour tous les tenants).

**S14-F003 · Moyenne · PROUVÉ-STATIQUE · Performance/UX** — `suite-pro-provider.tsx:148` : `setInterval(refresh, 45000)` — un refetch périodique **même sur onglet inactif** serait amorti par le garde `document.visibilityState === "visible"` (présent) ; mais chaque onglet **visible** frappe la base toutes les 45 s : 10 caisses ouvertes = 13 req/min constantes par tenant. *Vérifier* le volume des données refetchées (full dashboard ? delta ?).

**S14-F004 · Moyenne · [STATIQUE] · Performance/Requêtes** — `.range(...)`/`.limit(...)` : 72 occurrences — vérifier qu'aucun appel de liste **sans** range ne charge toute la table (post-Vercel cold start, chaque `.select()` sans borne est un risque). Inventorier les 5 plus gros (journal, ventes, mouvements).

**S14-F005 · Basse · [STATIQUE] · Performance/Bundle** — `next.config.ts` : pas de configuration de chunking/mods lourds visible ; le bundle caisse embarque-t-il le moteur assistant/NLU (`nlu-deterministic.ts:418` — parser texte) sur le client ? Si oui, taille JS de la caisse mobile (4G DZ) à mesurer. *Statique uniquement* : impossible de mesurer sans `npm run build` (node_modules absent — déclarer).

**S14-F006 · Basse · [STATIQUE] · Performance/RSC** — Signature ECDSA P-256 à chaque rendu serveur (`trial-server.ts` via `signTrialLicense`) : coût ~1 ms par appel, acceptable, mais vérifier qu'elle n'est pas appelée **par ligne** de liste (par exemple statut d'essai par tenant dans une boucle admin).

**S14-F007 · Basse · [STATIQUE] · Performance/Limites** — `serverActions.bodySizeLimit:"4.25mb"` : cohérent avec l'upload OCR (~4 Mo), mais les Server Actions **non-upload** héritent du même plafond — un payload JSON métier de 5 Mo échoue avec une erreur peu claire. Vérifier la validation amont (T09) des gros payloads (restaurer).

## Note de couverture tests
Aucun test de performance visible. Un budget simple à ajouter : temps de `computeRecursiveRecipeCost` sur 100 recettes chainées < 100 ms ; taille du bundle caisse < 500 Ko gzippé.
