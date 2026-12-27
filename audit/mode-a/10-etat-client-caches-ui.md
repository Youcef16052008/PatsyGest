# Tranche 10 — État Client, Hydratation, Caches & Cohérence UI↔Serveur

## Périmètre assigné (fichiers exacts)
- `patisgest-app/src/lib/suite-pro-cache.ts` (4 casts) — cache client suite pro
- `patisgest-app/src/components/production-workspace.tsx:99`, `patisgest-app/src/components/{pati-assistant-drawer,cash/stock-workspace,journal-input}.tsx`
- `patisgest-app/src/app/layout.tsx:134` (cast serveur→client)
- `patisgest-app/src/lib/{assistant/*}.ts` (état du drawer assistant)
- Contextes/providers React, `useOptimistic`/`useTransition`, invalidation `revalidatePath`

## Exclusions (hors périmètre)
- PWA/offline storage → **T11**. Validation d'entrées des actions appelées → **T09**.

## Tests à auditer
- `patisgest-app/tests/e2e/{caisse,stock,transfert}.spec.mjs` (cohérence UI après action)
- Tests composants s'ils existent (vérifier l'inventaire réel)

## Hypothèses techniques (ancrées `fichier:ligne`)

**S10-F001 · Haute · [STATIQUE] · Sécurité/Fuite** — `layout.tsx:134` cast `as unknown as` vers les props client : vérifier que le flag `canReadCosts` (coûts confidentiels, RLS `17-confidentialite-couts-rls.sql`) n'est pas injecté dans le **bundle client** de façon globale (ex. passer `coutsVisibles:true` à tous les rôles par commodité). Une donnée calculée côté serveur et passée en prop série tout ce qu'elle contient dans le payload RSC client. *Test qui mord* : s'authentifier comme vendeur, inspecter le payload RSC initial — aucun montant de coût ne doit apparaître.

**S10-F002 · Moyenne · [STATIQUE] · Cohérence/Concurrence** — `production-workspace.tsx:99` + `cash/stock-workspace` : interfaces de production/caisse avec état local + actions serveur. Vérifier le mode d'invalidation après action : `revalidatePath` exhaustif ? Un stock déduit serveur mais non revalidé côté UI affiche un stock fantôme → double commande par l'utilisateur pressé. *Ancre* : chercher `revalidate` dans les actions appelées par ces composants.

**S10-F003 · Moyenne · [STATIQUE] · Fiabilité** — `suite-pro-cache.ts` (4 casts `as unknown as`) : cache mémoire de session pro. Vérifier l'invalidation au changement de compte : si le cache n'est pas vidée au logout (ou au changement de tenant via owner-switch), le **compte suivant hérite des données du compte précédent** (fuite inter-comptes sur appareil partagé — lien T01). *Test qui mord* : logout → login en tant qu'autre tenant → aucune donnée résiduelle.

**S10-F004 · Moyenne · [STATIQUE] · Cohérence/Hydratation** — `patisgest-app/src/components/pati-assistant-drawer.tsx` (2 casts) : données de dates/heures rendues côté serveur puis côté client. Si un formatage `toLocaleDateString` (sans locale explicite) est utilisé pendant l'hydratation, le contenu serveur (UTC) diffère du contenu client (Africa/Algiers) → mismatch d'hydratation React (console error, UI incohérente). Ancre croisée : `dz-date.ts` est le helper canonique — vérifier son usage dans ce composant.

**S10-F005 · Moyenne · [STATIQUE] · Fiabilité/UX** — État optimiste de caisse : si `useOptimistic`/état local applique la vente avant confirmation serveur et que l'action échoue (403, réseau), vérifier le **rollback UI**. Sans rollback, le vendeur croit la vente enregistrée (perte silencieuse de recette). *Test qui mord* : forcer une erreur serveur après optimiste → UI revient à l'état précédent + message.

**S10-F006 · Basse · [STATIQUE] · Sécurité/DOM** — `journal-input.tsx:97` (`as unknown as`) : les champs saisis (journal de bord) rendus avec `dangerouslySetInnerHTML` ou dans des attributs ? Chercher tout `dangerouslySetInnerHTML` dans les composants de saisie (XSS réflexif via saisie légitime).

**S10-F007 · Basse · [STATIQUE] · Perf/UX** — Re-render massifs : si les workspaces caisse/stock souscrivent à un store global sans sélection fine, chaque écriture re-render toute la table (latence perçue à 100+ lignes — lien T14).

**S10-F008 · Basse · [STATIQUE] · Cohérence** — localStorage `patisgest.estimationDraft.v1` / `patisgest.session.v1` : le draft d'estimation persiste entre les sessions ; si le prix/articles changent côté serveur entre-temps, le draft est-il **revalidé** à la restauration ou appliqué tel quel (prix périmé) ?

## Note de couverture tests
Les E2E caisse/stock/transfert existent mais leur force dépend de l'assertion (vérifier qu'ils comparent l'UI au **serveur** et pas à l'état local). Aucun test ne semble vérifier la fuite RSC (S10-F001) — c'est le test de sécurité le plus rentable de cette tranche.
