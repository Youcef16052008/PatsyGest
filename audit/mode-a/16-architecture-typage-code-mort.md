# Tranche 16 — Architecture, Maintenabilité, Typage & Code Mort

## Périmètre assigné (fichiers exacts)
- Les **22** sites `as unknown as` inventoriés (`suite-pro-cache.ts` ×4, `production-workspace.tsx:99`, `export-comptable-lignes.ts` ×4, `layout.tsx:134`, `pati-assistant-drawer.tsx` ×2, `journal-input.ts:97`, `actions-couts/simulation/assistant/connectivite-cron`, cash/stock-workspace)
- `patisgest-app/src/lib/patisgest-auth-ui.ts` — **mal nommé** (moteur visuel aurora + force mot de passe, aucun flux d'auth)
- Code mort : endpoints/exports inutilisés, duplication démo↔réel, `PATISGEST_STORAGE_BUCKET` sans usage `storage.from`
- Couplage : `dz-date.ts` vs 50 fichiers qui manipulent des dates

## Exclusions (hors périmètre)
- Tout ce qui a un impact sécurité/finance → traité par T01–T15 (les casts à risque y sont référencés).

## Tests à auditer
- Inventaire global : modules `src/lib` **sans** aucun `*.test.ts` associé (266 fichiers de tests pour 467 TS/TSX)

## Hypothèses techniques (ancrées `fichier:ligne`)

**S16-F001 · Moyenne · PROUVÉ-STATIQUE · Maintenabilité** — Hygiène de casts : `as any` = **0** (excellent), `as unknown as` = **22**. Les 4 casts de `suite-pro-cache.ts` et les 4 de `export-comptable-lignes.ts` (mappage financier) sont les plus risqués : un cast masque un changement de forme d'API silencieusement (T05-F006). *Correctif* : remplacer par des guards de type (`isRecord` + validation champ par champ).

**S16-F002 · Moyenne · PROUVÉ-STATIQUE · Maintenabilité/DRIFT** — `patisgest-auth-ui.ts` : le nom suggère une UI d'authentification ; le fichier implémente le moteur d'animation « aurora » + estimation de force de mot de passe. **DRIFT de nommage** : un auditeur/dév cherche l'auth ici et perd du temps ; l'auth réelle vit dans `auth.ts`/`auth-session.ts`. *Correctif* : renommer `patisgest-brand-motion.ts`.

**S16-F003 · Moyenne · [STATIQUE] · Maintenabilité/Code mort** — `PATISGEST_STORAGE_BUCKET` référencé mais **aucun** `storage.from(...)` dans `src/` : soit code mort (module supprimé), soit bucket géré hors dépôt (à trancher). Vérifier aussi les exports de fonctions jamais importés (analyse statique rapide : grep des exports `src/lib` non référencés).

**S16-F004 · Moyenne · [STATIQUE] · Architecture/DRY** — Duplication démo↔réel : `pilot-account.ts`/`demo-staff-store.ts` dupliquent-ils la logique de rôle du vrai RBAC (`permissions.ts`) ? Toute règle dupliquée diverge (une règle ajoutée au RBAC réel mais pas au mode démo → fail-open en démo). *Vérifier* : la matrice de rôles démo dérive-t-elle de `permissions.ts` ou copiée ?

**S16-F005 · Moyenne · [STATIQUE] · Architecture/Couplage** — 50 fichiers touchent des dates (`toISOString` etc.) mais le canon est `dz-date.ts` : compter les fichiers métier qui contournent le helper (calcul de « jour » à la main). Chaque contournement est un bug de fuseau latent (lien S08-F001).

**S16-F006 · Basse · [STATIQUE] · Maintenabilité/Structure** — 34 fichiers `actions-*.ts` sans convention de nommage intra-fichier visible (fonctions exportées `serveur`/`client` mélangées) : vérifier le respect de « une action = une fonction exportée + guard `requireAuthorizedContext` en tête ». Une action sans guard = candidat IDOR (lien T02-F002).

**S16-F007 · Basse · [STATIQUE] · Maintenabilité/Tests** — 266 fichiers de tests pour 467 TS/TSX : cartographier les modules **critiques sans test** (moteurs financiers OK, mais vérifier : `offline-outbox`, `sauvegarde-hmac`, `owner-switch`, `proxy-session`). Prioriser les tests sur ces modules plutôt que d'ajouter des tests sur des composants visuels.

**S16-F008 · Informationnelle · [STATIQUE] · Architecture** — Le point d'entrée SQL est double : `supabase/` (84 migrations) et `audit/sql/chain-01-58.sql` (enveloppe 01→58 uniquement, cf. S08-F003). Une **seule** source de vérité recommandée (chaîne auto-générée couvrant l'intégralité, ou split explicite « prod vs brouillons »).

## Note de couverture tests
Le ratio de tests est élevé (266/467) — c'est un point fort **à condition** que les tests critiques (financier/concurrence/auth) soient vérifiés par T20 pour ne pas être tautologiques.
