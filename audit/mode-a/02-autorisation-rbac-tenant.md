# Tranche 02 — Autorisation, Matrice des Rôles & Isolation Multi-Tenant

## Périmètre assigné (fichiers exacts)
- `patisgest-app/src/lib/permissions.ts` — matrice RBAC pure (3 rôles, 12 modules)
- `patisgest-app/src/lib/server-guard.ts` — `requireAuthorizedContext()`
- `patisgest-app/src/lib/staff-access.ts` — `evaluateStaffAccess` (horaires, tempAccessUntil)
- `patisgest-app/src/lib/staff-access-server.ts` — `verifierAccesEquipe`, `lireAccesEquipeServeur`
- `patisgest-app/src/lib/vitrine-permissions.ts`
- `patisgest-app/src/components/{equipe-comptes-panel,boutique-staff-manager,staff-access-guard,owner-account-switcher,roles-settings}.tsx`
- `patisgest-app/src/lib/{owner-switch,owner-day}.ts`

## Exclusions
- Flux d'authentification → **T01**. Politiques RLS en base → **T03**. Surfaces publiques vitrine → **T04**.

## Tests à auditer
- `patisgest-app/tests/integration/auth-postgrest.mjs` (matrice rôles via PostgREST réel)
- `patisgest-app/src/lib/software-settings.test.ts`
- `patisgest-app/tests/e2e/flow-role-privacy.spec.mjs`

## Hypothèses techniques (ancrées `fichier:ligne`)

**S02-F001 · Haute · [STATIQUE] · Sécurité/IDOR** — `staff-access-server.ts:98` `lireAccesEquipeServeur` : en repli (RPC `patisgest_lister_acces_equipe` absente), fait `.from("acces_equipe").select(...).eq("client_id", clientId)`. *Défaut* : si `acces_equipe` n'a **pas** de RLS (à confirmer T03), un client peut lire/énumérer les comptes staff d'un autre tenant en soumettant un `clientId` deviné. *Reproduction* : appeler l'action serveur avec un `clientId` étranger. *Correctif* : toujours filtrer par `auth.uid()` côté RPC, jamais par `clientId` passé en argument.

**S02-F002 · Haute · [STATIQUE] · Sécurité/Escalation** — `permissions.ts` définit la matrice, mais **l'application de cette matrice côté serveur** dépend de chaque Server Action/Route appelant `requireAuthorizedContext()`/`estProprietaireSeul()`. *Hypothèse* : vérifier qu'**aucune** action serveur sensible (création/modif prix, suppression recette, restauration, Z) ne fait confiance à un `role` transmis par le client, ni ne saute la vérification pour « optimisme UI ». *Test* : appeler une action propriétaire avec un cookie `vendeur` et vérifier le refus 403.

**S02-F003 · Moyenne · [STATIQUE] · Sécurité** — `staff-access.ts:175` `evaluateStaffAccess` : `tempAccessUntil` accordé hors horaires, puis retourne `{allowed:true}`. Le contrôle est *recalculé serveur* via `patisgest_verifier_acces_equipe` (staff-access-server.ts:73). *Défaut potentiel* : si un endpoint consomme le verdict **client** (`staff-access.ts`) au lieu du RPC, l'employé peut forger `tempAccessUntil` futur → accès hors horaires. *À confirmer* : aucun endpoint ne lit `evaluateStaffAccess` comme source d'autorité.

**S02-F004 · Moyenne · [STATIQUE] · Sécurité/Escalation** — Création de compte staff (`equipe-comptes-panel.tsx`, `boutique-staff-manager.tsx`) : le `role` (labo/vendeur) et `site_id` sont-ils **imposés/validés serveur** ou acceptés du payload client ? *Hypothèse* : mass-assignment du `role` → créer un compte `proprietaire` ou `site_id` étranger (fuite inter-boutique). *Test* : POST d'un compte staff avec `role:"proprietaire"`.

**S02-F005 · Basse · PROUVÉ-STATIQUE · Sécurité** — `owner-switch.ts:21-25` basculement propriétaire↔compte staff : cookie **HMAC-signé** avec `PATISGEST_OWNER_SWITCH_SECRET` (fail-closed en prod, vérifié). Partagé avec T01-F006 ; l'hypothèse d'élévation par cookie forgé est **réfutée** sauf si un champ sensible échappe à la signature (à vérifier en MODE B).

**S02-F006 · Basse · [STATIQUE] · Logique** — `permissions.ts:ROLES_LABO_VENDEUR_ACTIFS = true` : activation globale des rôles labo/vendeur. *Sain* : centralisé, pas de flag dispersé.

**S02-F007 · Moyenne · [STATIQUE] · Sécurité** — `vitrine-permissions.ts` : permissions de la vitrine publique (suivi de commande) séparées du back-office. *Hypothèse* : vérifier qu'un client de la vitrine ne peut pas atteindre les endpoints propriétaire via le même `client_id` (séparation des surfaces). Lié T04.

**S02-F008 · Basse · [STATIQUE] · Sécurité** — `staff-access.ts:225` `saveStaffAccessState` écrit l'état équipe dans `localStorage` (`patisgest_staff_access_v1:`). *Défaut* : sur appareil partagé, poisonning de l'état miroir UI — mais la source de vérité reste le serveur (RPC), donc impact affichage seulement. À confirmer.

## Note de couverture tests
La matrice `permissions.ts` est pure et testable, mais **aucun test unitaire** ne semble exister pour `canAccessModule`/`canWrite` (à confirmer dans T20). Les tests d'intégration `auth-postgrest.mjs` couvrent le RBAC via la base — vérifier qu'ils testent **tous** les 12 modules × 3 rôles (matrice 36 combinaisons).
