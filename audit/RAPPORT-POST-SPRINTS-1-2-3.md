# PâtisGest — état de reproduction des sprints 1 à 3

**Statut : travail incomplet — ne pas déployer les brouillons SQL.** Ce document ne constitue ni un audit post-déploiement ni une certification de sécurité.

## Sources et adaptation

La partie 2 fournie est conservée dans `patisgest-app/docs/AGENT-PLAYBOOK-PART-2-APP-CODE-BACKEND-UI.md`. Les 77 blocs de code extraits correspondent tous aux tailles et empreintes SHA-256 indiquées. Plusieurs fichiers diffèrent fortement du dépôt actuel : une copie intégrale écraserait des fonctionnalités de cette branche. L'intégration doit se faire en préservant et testant ces différences.

La partie 1 est conservée dans `patisgest-app/docs/AGENT-PLAYBOOK-PART-1-SQL-TESTS.md`. Les 16 blocs accompagnés d’une taille et d’une empreinte correspondent tous, après normalisation CRLF → LF. Le test `tests/sprint-playbook-reference.test.mjs` reproduit ces contrôles et la comparaison SQL. La migration 71 existe déjà sur cette branche ; les nouvelles migrations devront conserver l'historique et être renumérotées à partir de 72.

La comparaison caractère par caractère montre que les quatre brouillons correspondent aux migrations 71–74 de la partie 1, sauf renumérotation et commentaires associés ; le brouillon 73 omet aussi une ligne de commentaire décorative en tête. Cela établit la provenance du contenu, **pas sa sécurité ni son adéquation** à cette branche. Ils restent isolés dans `audit/brouillons-sprints-non-valides/` et hors du manifeste de déploiement. Le schéma applicatif demeure en version 71. Ne pas appliquer ces brouillons à une base.

## Changements intégrés depuis la partie 2

- Lien RawBT Android pour imprimer des données ESC/POS en USB ou Bluetooth Classic/SPP, sans retirer l'option BLE. Le choix 58/80 mm du ticket est transmis ; le message demande de vérifier la sortie papier au lieu de prétendre confirmer l'impression.
- Dans la caisse et le tableau de bord connectés, les panneaux B2B et les bons de transfert sont masqués lorsque `transferts` est désactivé. Le carnet de crédits classique reste disponible si la caisse est active. La lecture des autorisations échoue en mode fermé. Il s'agit d'un masquage d'interface : cela ne prouve pas à lui seul que tous les accès directs aux actions et RPC B2B sont bloqués.
- La démo conserve explicitement ses panneaux existants ; aucune configuration distante de modules n'a été modifiée.
- La file Suite Pro isole les refus métier confirmés, conserve les résultats incertains, bloque la réception derrière un transfert en attente, et permet de retenter ou retirer explicitement un refus. Une signature métier conserve désormais les identifiants imbriqués. Après lecture cloud réussie, les refus et leurs dépendances ne sont pas projetés dans le cache ; une file illisible ne provoque pas d’écrasement du cache. Les protections de file durable et d’identité sont conservées. Les dépendances métier restent à valider sur des scénarios complets.

## Candidats expérimentaux

Des copies isolées dans `audit/candidats-en-cours/` exigent un PIN patron si un vendeur présente un prix figé différent du catalogue (comparaison sur quatre décimales), séparent les surcharges d’import à deux et trois arguments, et rétablissent le contrôle des accès équipe sur la vue vendeur. `tests/sprint-candidats-securite.test.mjs` confirme le contrôle de prix et l’absence d’ambiguïté dans ses scénarios locaux. Ce ne sont **pas des correctifs prêts à livrer** : l’historique réappliqué peut modifier d’autres protections et le parcours applicatif PIN reste à intégrer.

Un essai plus complet dans une copie temporaire avec les candidats ajoutés au manifeste démontre que le rejeu de la migration 68 rétablit la fonction de vente historique et permet à nouveau au vendeur une remise de 199 DA sur 200 DA sans PIN. Le rejeu de 68 fait aussi disparaître la limite de trois tickets de la vue vendeur. Un premier candidat provoquait une erreur `42P16` au rejeu de 69 ; les colonnes supplémentaires sont désormais placées dans des vues `_suivi` distinctes, ce qui supprime cette erreur locale mais nécessite encore un câblage applicatif. `node --experimental-strip-types tests/audit-sprints-sql.mjs --candidate` reproduit les deux régressions restantes après rejeu de 68 et retourne un échec. Il reste aussi à vérifier le comportement fonctionnel de la façade d’import après rejeu de 68. Aucun candidat ne doit être activé ni fusionné comme version achevée.

Les tests de régression dans la copie temporaire montrent aussi que les anciennes suites d’avoirs utilisent un vendeur alors que le plan réserve désormais les avoirs au propriétaire : elles doivent être adaptées sans supprimer leurs contrôles métier, en ajoutant une preuve distincte du refus vendeur.

## Contrôles et risques

- Dernière suite globale sur la chaîne active initiale : 1202 réussites, 0 échec, 7 ignorés. Le modèle OCR arabe manquant a été téléchargé depuis GitHub puis vérifié par SHA-256 ; il reste ignoré par Git selon les conventions du dépôt. La suite globale a été exécutée avant les derniers ajustements des candidats isolés, retestés séparément.
- Vérifications locales après intégration : `npx tsc --noEmit`, `npx eslint src/`, `npm run test:suite-pro` (24/24), tests ciblés terrain/SQL/actions caisse (27/27) et `NODE_ENV=production npm run build` : PASS. Les tests de masquage inspectent les branchements du code ; ils ne remplacent pas des tests navigateur ou des tests d'autorisation SQL. Une imprimante RawBT physique n'a pas été testée.
- Derniers contrôles ciblés : 16/16 tests de file et intégration Suite Pro, 19/19 tests de comparaison/candidats/terrain, 24/24 Suite Pro, TypeScript, ESLint sur `src/` et build de production : PASS. Les quatre suites de sprint issues de la partie 1 ne sont pas encore adaptées ni exécutées sur cette branche.
- `npm run build:chain -- --check` : PASS, 70 fichiers, SHA-256 `5d54fe2e138548dbfca8cb38aac423ef8009e560b2e5c004fffd4a64ad0fd5b3`. Il s'agit de la chaîne initiale, pas de la validation des sprints.
- Avec les brouillons 72–75 temporairement dans la chaîne PGlite, `suite-pro-dz-db.test.mjs` a réussi ses neuf sous-tests, y compris le rejeu de 62. En revanche `solidification-68-db.test.mjs` a échoué : après rejeu de la migration 68, l'appel à deux arguments de `importer_pack_patisserie_dz` devient ambigu (`42725`).
- Le diagnostic PGlite `node --experimental-strip-types tests/audit-sprints-sql.mjs` applique les brouillons sur la chaîne locale puis échoue volontairement (code 1) : un vendeur authentifié vend un article catalogue à 200 DA pour 1 DA via `puFige`, sans remise déclarée ni PIN. La journalisation ne prouve pas l’authenticité du prix figé. Le même diagnostic reproduit l’ambiguïté `42725` après rejeu de 68. Le playbook teste le prix figé après hausse par le propriétaire et le hotfix sans rejeu ultérieur de 68, mais ne couvre pas ces deux scénarios adverses. Aucun correctif ni validation ne sont revendiqués.
- Les connecteurs Supabase et Vercel ont été consultés en lecture seule lors de la vérification précédente. Le projet Supabase relié à Vercel production était en version 69 et le projet de test en version 71. Aucune migration ni configuration distante n'a été modifiée.

## Suite nécessaire

Corriger les migrations et leurs scénarios de rejeu, adapter et exécuter les quatre suites de référence de la partie 1, puis poursuivre l'adaptation du code applicatif et des tests de sprint. Vérifier les contrôles d'accès côté serveur, la vérité de caisse, le hors-ligne, la sauvegarde et la licence avant de régénérer le manifeste et la chaîne. Exécuter ensuite la suite complète demandée et les tests de sécurité, puis seulement envisager une application sur une base de test appropriée. Aucun déploiement de ces sprints n'est certifié à ce stade.
