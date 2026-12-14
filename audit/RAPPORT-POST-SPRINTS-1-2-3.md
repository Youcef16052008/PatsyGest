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
- Module `src/lib/client-storage-isolation.ts` (RT-06) ajouté depuis la partie 2 : clés de stockage scopées par client/utilisateur/rôle, détection des préfixes sensibles et purge des données financières patron sur poste partagé. Ajout additif, non encore câblé à la déconnexion ; couvert par `tests/client-storage-isolation.test.mjs` (5/5). Quatre autres modules Part 2 (`mixed-box-cart`, `sauvegarde-hmac`, `module-filter`, `cash-security-settings`) restent absents. `daily-cash-truth` est livré comme moteur local normalisé : ventilation, synthèse, parseur strict et calcul tiroir partagé, avec tests de parité sur les candidats isolés (voir la passe de finition). `trial-timeout-policy` est désormais adapté et branché au serveur (voir la passe suivante).

## Candidats expérimentaux

Des copies isolées dans `audit/candidats-en-cours/` exigent un PIN patron si un vendeur présente un prix figé différent du catalogue (comparaison sur quatre décimales), séparent les surcharges d’import à deux et trois arguments, et rétablissent le contrôle des accès équipe sur la vue vendeur. `tests/sprint-candidats-securite.test.mjs` confirme le contrôle de prix et l’absence d’ambiguïté dans ses scénarios locaux. Ce ne sont **pas des correctifs prêts à livrer** : l’historique réappliqué peut modifier d’autres protections et le parcours applicatif PIN reste à intégrer.

Un essai plus complet dans une copie temporaire avec les candidats ajoutés au manifeste a montré que rejouer seule la migration 68 (ou 69) restaure ses anciennes définitions — fonction de vente sans contrôle de remise et vue vendeur sans plafond — car ces migrations sont antérieures aux protections des candidats. Ce n'est pas un scénario de déploiement : les migrations s'appliquent une fois, dans l'ordre. Le diagnostic `node --experimental-strip-types tests/audit-sprints-sql.mjs --candidate` réapplique donc les candidats après le rejeu de 68 puis de 69, puis vérifie que la remise vendeur sans PIN est rejetée et que la vue reste plafonnée à 3 tickets ; il passe (code 0). Sur les brouillons originaux, il échoue toujours (prix figé à 1 DA, ambiguïté `42725`, erreur `42P16` au rejeu de 69). Un premier candidat provoquait une erreur `42P16` au rejeu de 69 ; les colonnes supplémentaires sont désormais placées dans des vues `_suivi` distinctes, ce qui supprime cette erreur locale mais nécessite encore un câblage applicatif. Le test `tests/sprint-candidats-securite.test.mjs` vérifie en outre, après réapplication complète, que la façade d'import à deux arguments fonctionne réellement (pas seulement `EXPLAIN`). Aucun candidat ne doit être activé ni fusionné comme version achevée.

Les tests de régression dans la copie temporaire montrent aussi que les anciennes suites d’avoirs utilisent un vendeur alors que le plan réserve désormais les avoirs au propriétaire : elles doivent être adaptées sans supprimer leurs contrôles métier, en ajoutant une preuve distincte du refus vendeur.

## Contrôles et risques

- Dernière suite globale sur la chaîne active initiale : 1202 réussites, 0 échec, 7 ignorés. Le modèle OCR arabe manquant a été téléchargé depuis GitHub puis vérifié par SHA-256 ; il reste ignoré par Git selon les conventions du dépôt. La suite globale a été exécutée avant les derniers ajustements des candidats isolés, retestés séparément.
- Vérifications locales après intégration : `npx tsc --noEmit`, `npx eslint src/`, `npm run test:suite-pro` (24/24), tests ciblés terrain/SQL/actions caisse (27/27) et `NODE_ENV=production npm run build` : PASS. Les tests de masquage inspectent les branchements du code ; ils ne remplacent pas des tests navigateur ou des tests d'autorisation SQL. Une imprimante RawBT physique n'a pas été testée.
- Derniers contrôles ciblés : 16/16 tests de file et intégration Suite Pro, 19/19 tests de comparaison/candidats/terrain, 24/24 Suite Pro, TypeScript, ESLint sur `src/` et build de production : PASS. Les quatre suites de sprint issues de la partie 1 ne sont pas encore adaptées ni exécutées sur cette branche.
- `npm run build:chain -- --check` : PASS, 70 fichiers, SHA-256 `5d54fe2e138548dbfca8cb38aac423ef8009e560b2e5c004fffd4a64ad0fd5b3`. Il s'agit de la chaîne initiale, pas de la validation des sprints.
- Avec les brouillons 72–75 temporairement dans la chaîne PGlite, `suite-pro-dz-db.test.mjs` a réussi ses neuf sous-tests, y compris le rejeu de 62. En revanche `solidification-68-db.test.mjs` a échoué : après rejeu de la migration 68, l'appel à deux arguments de `importer_pack_patisserie_dz` devient ambigu (`42725`).
- Le diagnostic PGlite `node --experimental-strip-types tests/audit-sprints-sql.mjs` applique les brouillons sur la chaîne locale puis échoue (code 1) : un vendeur authentifié vend un article catalogue à 200 DA pour 1 DA via `puFige`, sans remise déclarée ni PIN. La journalisation ne prouve pas l’authenticité du prix figé. Le même diagnostic reproduit l’ambiguïté `42725` après rejeu de 68 et l’erreur `42P16` au rejeu de 69. Le playbook teste le prix figé après hausse par le propriétaire et le hotfix sans rejeu ultérieur de 68, mais ne couvre pas ces scénarios adverses. Avec `--candidate`, le diagnostic réapplique les candidats après chaque rejeu puis vérifie les protections (remise PIN, vue plafonnée) et passe (code 0) ; le test `tests/sprint-candidats-securite.test.mjs` (5/5) couvre les mêmes protections et le fonctionnement réel de l’importeur. Aucune validation de déploiement n'est revendiquée.
- Les connecteurs Supabase et Vercel ont été consultés en lecture seule lors de la vérification précédente. Le projet Supabase relié à Vercel production était en version 69 et le projet de test en version 71. Aucune migration ni configuration distante n'a été modifiée.

## Suite nécessaire

Corriger les migrations et leurs scénarios de rejeu, adapter et exécuter les quatre suites de référence de la partie 1, puis poursuivre l'adaptation du code applicatif et des tests de sprint. Vérifier les contrôles d'accès côté serveur, la vérité de caisse, le hors-ligne, la sauvegarde et la licence avant de régénérer le manifeste et la chaîne. Exécuter ensuite la suite complète demandée et les tests de sécurité, puis seulement envisager une application sur une base de test appropriée. Aucun déploiement de ces sprints n'est certifié à ce stade.

## Vérification de clôture — 13 décembre 2026

**Statut : corrections locales validées, intégration des sprints non terminée.**
Ne pas confondre le succès de la chaîne active avec la validation des candidats isolés.

### Corrections et preuves de cette passe

- Stockage RT-06 : encodage réversible des identifiants pour éviter les collisions
  (`a:b` et `ab`, identifiant réel et repli anonyme). Les files POS/clôture/avoir
  ne sont plus déclarées purgeables. La purge ne rapporte que les suppressions
  effectivement réussies. Tests du module : 7/7.
- La déconnexion existante est conservée : elle nettoie les caches privés et
  préserve les opérations durables. Aucun appel à la purge générique n'a été ajouté.
- OCR : les trois modèles sont référencés par blobs GitHub immuables, contrôlés
  par SHA-256 avant écriture. Préparation automatique avant `npm test` et
  `npm run build`, afin qu'une installation vierge ne réussisse pas silencieusement
  avec un runtime incomplet. Tests du téléchargeur : source figée, cache sans
  réseau, corruption locale, téléchargement altéré et erreur HTTP.
- `npm test` : **1 214 réussites, 0 échec, 7 ignorés / 1 221 tests**.
- `npm run test:suite-pro` : **24/24**.
- Diagnostic `tests/audit-sprints-sql.mjs --candidate` : **code 0**, uniquement
  sur les scénarios couverts et après réapplication des candidats.
- ESLint `src/` et script OCR : **OK** ; build Next de production : **OK**.
- Chaîne SQL active inchangée : SHA-256
  `5d54fe2e138548dbfca8cb38aac423ef8009e560b2e5c004fffd4a64ad0fd5b3`.

### Restes obligatoires avant une déclaration « 100 % »

- Adapter et intégrer les quatre modules Part 2 encore absents, avec leurs vrais
  consommateurs et des tests de contrat. En particulier `module-filter` attend
  `AssistantActionKind` et `AssistantSnapshot`, absents de cette révision ; ne
  pas remplacer le cockpit existant et ses contrôles serveur par ces imports.
- Arbitrer le contrat vendeur des avoirs : la campagne antérieure sur chaîne
  candidate avait dix échecs. La suite active verte ne les résout pas.
- Raccorder les vues labo `_suivi`, valider les prix/dates hors ligne, les droits
  SQL et l'exposition PostgREST avec les candidats réellement activés dans un
  environnement isolé. Le diagnostic ciblé ne constitue pas cette validation.
- Définir la compatibilité des sauvegardes antérieures avant d'imposer HMAC,
  puis provisionner le secret serveur par un canal sécurisé, jamais dans Git.
- Tester physiquement l'impression Android/RawBT et les autorisations Bluetooth.
- Ne pas activer 72–75, merger ou modifier Supabase/Vercel en présentant cette
  passe comme une certification globale. Aucune mutation distante effectuée.


## Passe suivante — politique de timeout essai (RT-09 partiel)

- `trial-timeout-policy.ts` adapté aux types actuels et branché à
  `lireStatutEssaiPartage`. Le type public `ClientTrialStatus` reste réexporté
  depuis `trial-server.ts` pour préserver ses consommateurs.
- Un verrou ou une suspension déjà connus restent bloquants sur panne ou
  timeout. Un essai arrivant à échéance pendant la panne devient verrouillé ;
  une date d'échéance illisible n'autorise pas une prolongation.
- Une réponse fraîche est toujours prioritaire. Un statut encore actif est
  réutilisable pendant 15 minutes maximum, sans rafraîchir la date de
  vérification sur échec. Horloge reculée/valeur non finie : cache actif refusé.
- Cache serveur isolé par empreinte du cookie, limité à 500 sessions ; ordre
  des morceaux de cookies normalisé, cookie PKCE exclu. Aucun statut conservé
  sous la clé anonyme commune ; sans cookie, aucune promesse RPC n’est partagée.
- Tests purs et intégration réelle au lecteur serveur : cache A inaccessible
  à B, verrou conservé sur timeout et erreur RPC, paiement frais prioritaire,
  cookies fractionnés réordonnés et changement de jeton.
- **Limites** : cache mémoire best-effort, perdu au redémarrage, à l'éviction ou
  au renouvellement du cookie. Sans cache identifié le retour reste `null` et
  la garde d'authentification conserve son contrat historique d'échec ouvert.
  Le jeton signé n'est ni renouvelé ni inventé par le repli. Ce n'est donc pas
  un verrou fail-closed global ni une certification du mécanisme de licence.
  Le mode gratuit et les accès de secours `allowLocked` restent inchangés.

- Contrôles ciblés finaux : 29/29 (essais, mode démo, timeout réseau et
  nouveaux tests), TypeScript et ESLint ciblé réussis. Build production réussi.
- Suite globale après intégration : **1 223 réussites, 0 échec, 7 ignorés /
  1 230 tests**. Les réserves de déploiement et les cinq modules restants
  restent ouvertes ; aucun changement Supabase/Vercel.


## Passe suivante — ventilation journalière des paiements

- Ajout de `daily-cash-truth.ts`, adapté du playbook et non présenté comme un
  miroir SQL certifié. Sa ventilation est effectivement consommée par
  `computeCashReconciliation`, donc par la clôture et le cockpit existants.
- `lireVentesPeriode` lit et propage `paiements_detail` et `vente_a_credit` ;
  la page de clôture conserve ces champs jusqu'au rapprochement. La colonne
  facultative absente déclenche un repli compatible avec les anciens schémas ;
  une erreur d'autorisation retourne toujours une lecture indisponible.
- Espèces, carte, mobile, chèque/virement et crédit sont séparés. Un mode absent
  reste inconnu (pas espèces par défaut). Les détails vides suivent le mode
  historique ; un détail mal formé, incomplet ou supérieur au total classe
  l'intégralité du ticket en inconnu. Les imports Z restent hors tiroir POS.
- La synthèse locale complète et son parseur sont présents mais ne remplacent
  aucun RPC ni indicateur serveur. Dates gâteaux filtrées sur la journée
  algérienne UTC+1 ; un paiement non daté est exclu lorsqu'un jour est demandé.
  Une réponse de synthèse vide ou non numérique est refusée.
- Tests : lecture cloud vers rapprochement, compatibilité de colonne absente,
  refus de droits sans repli, mélanges conservant les centimes, remboursements,
  crédits, sorties, changement du fond, dates gâteaux et parseur incomplet.
- Restent à comparer aux RPC : synthèse complète, timbre, ventes/avoirs crédit,
  remboursement des gâteaux et éventuel chevauchement sorties/avances. Aucun
  appel au RPC candidat n'est ajouté ; aucune migration n'est activée.
- Première campagne globale : deux régressions de nombre de reprises dans les
  tests existants des lecteurs. Corrigées dans le code (assertions existantes
  inchangées) : si le nom manque, retirer les métadonnées facultatives ensemble ;
  si la colonne est nommée, ne retirer que celle-ci. Le nouveau test de colonne
  crédit absente vérifie que le détail mixte disponible est conservé.
- Contrôles ciblés après correction : **21/21**, TypeScript, ESLint et build
  de production réussis. Relance globale consignée ci-dessous à son terme.
- Relance globale finale : **1 235 réussites, 0 échec, 7 ignorés / 1 242 tests**.
  La chaîne active et les migrations candidates n'ont pas été modifiées.


## Finition du module `daily-cash-truth`

**Périmètre local livré** : moteur de synthèse sur flux normalisés, parseur de
réponse complète et équation espèces partagée avec le rapprochement. Contrat
et limites : `patisgest-app/docs/DAILY-CASH-TRUTH.md`.

- Correction de la priorité crédit : une vente crédit n'encaisse rien même si
  un ancien détail contient du cash.
- Avoirs du jour regroupés par vente d'origine et plafonnés au cash réellement
  reçu ; vente d'origine manquante avec référence explicite = erreur. Les
  échanges n'affectent ni CA net ni remboursement cash.
- Option `inclureTimbre` : le timbre figé reste informatif et hors CA, son
  ajout au tiroir est contrôlable. Aucun calcul local du barème fiscal.
- Validation des montants finis, non négatifs hors remboursements signés,
  bornés à la précision entière sûre des centimes. Un remboursement gâteau
  positif, une journée impossible ou un fond initial invalide sont refusés.
- Parseur : tous les champs financiers requis, bloc gâteau complet, contrôle
  des alias, du compteur entier et des équations CA/tiroir. Le profil ancien
  sans bloc gâteau nécessite l'option explicite `allowLegacyWithoutCakes` ;
  le parseur ne déduit plus la version d'une réponse potentiellement tronquée.
- `computeDrawerTotals` est appelé par la synthèse complète ET par le calcul
  historique de clôture. Le bilan serveur déjà net reste prioritaire, sans
  redéduction. Aucun attendu ajouté à l'écran avant comptage (clôture aveugle).
- Parité PGlite réelle : comparaison de **tous les champs** TS/SQL sur cinq
  scénarios après application locale de 72–75 : tous flux, timbre exclu,
  autre site, jour suivant UTC+1, jour vide. Fixtures avec timbre réellement
  calculé par le trigger fiscal et avoirs cumulés plafonnés.
- Contrôles ciblés : **34/34**, dont six résultats du test de parité SQL.

La parité est limitée aux données valides des scénarios cités, pas à toute
entrée possible. Le TS reste volontairement plus prudent sur un détail
incohérent ou un mode absent. Les sources doivent être complètes et filtrées
par le lecteur : le moteur pur ne peut pas attester une lecture DB. Les avances
et sorties représentent des opérations distinctes ; une duplication réelle
d'un mouvement entre deux sources ne se résout pas par égalité des montants.

La chaîne active n'expose pas la RPC candidate de synthèse complète : aucun
appel à une RPC absente n'a été ajouté à l'application. Les protections SQL,
PostgREST, Auth et le déploiement des candidats restent des validations
séparées. Aucune migration historique/candidate, aucun manifeste et aucune
base distante modifiés pour cette finition.

Validation finale de cette finition, sans modification de code pendant la
relance : **1 248 réussites, 0 échec, 7 ignorés / 1 255 tests**. Tests ciblés
**34/34**, ESLint ciblé, build Next de production et contrôle de chaîne réussis.
L'empreinte SHA-256 de la chaîne reste
`5d54fe2e138548dbfca8cb38aac423ef8009e560b2e5c004fffd4a64ad0fd5b3`.

## Périmètre de fusion — PR #59

La fusion demandée porte sur le code local validé et sa documentation, pas sur
l'achèvement des quatre autres modules Part 2 ni sur l'activation des candidats
SQL. Les candidats restent hors manifeste. Les contrôles GitHub de la PR doivent
être terminés et satisfaits avant fusion ; aucun contournement administrateur
n'est prévu. Le succès des contrôles ne certifie pas les essais physiques ni
les validations de production décrites ci-dessus.
