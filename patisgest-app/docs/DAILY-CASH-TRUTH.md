# Contrat du module `daily-cash-truth`

## Périmètre livré

Module pur TypeScript, sans accès réseau ni écriture, consommé par le rapprochement
caisse. Il calcule les flux normalisés d'un **même établissement, site et jour**.
Le lecteur appelant doit avoir obtenu toutes les sources autorisées et complètes :
une liste absente signifie ici « aucun mouvement », pas « lecture en erreur ».
Ne jamais remplacer une erreur cloud par une liste vide pour appeler ce moteur.

- `extractSalePaymentBreakdown` : crédit prioritaire, puis détail de paiement,
  puis mode historique. Détail incohérent ou mode absent : inconnu, jamais cash
  supposé. Le détail vide est compatible avec les anciens tickets.
- `computeDailyCashTruth` : ventes, avoirs, règlements de crédits, paiements et
  remboursements gâteaux, sorties, avances, timbre et fond d'ouverture.
- `computeDrawerTotals` : équation espèces partagée par la synthèse et le
  rapprochement des anciennes clôtures. Pas d'invention de ventes/avoirs pour
  transformer un agrégat en mouvements fictifs.
- `parseSyntheseJourCaisse` : réponse financière complète, numérique et cohérente
  seulement ; les alias contradictoires et les réponses tronquées sont refusés.
  Le profil SQL 72 sans aucun champ gâteau est admis uniquement avec
  `allowLegacyWithoutCakes: true` explicitement choisi par un appelant qui
  connaît cette version ; un bloc gâteau partiel
  ne l'est pas. Les champs gâteau nuls ne sont pas une preuve de montant zéro.
- `withFondInitial` : copie ajustée, sans modifier le CA ni les flux du jour.

## Règles monétaires

Les montants sont en DA, les résultats arrondis à deux décimales. Les entrées
non finies, hors précision entière sûre en centimes ou négatives (hors
remboursements gâteaux signés) sont refusées au lieu de devenir zéro.

Le timbre reste distinct du CA. `inclureTimbre: false` l'exclut de l'attendu
sans effacer son montant informatif. Le module ne recalcule pas le barème fiscal :
il consomme le timbre figé sur chaque pièce par le serveur.

Un avoir peut porter `venteId` et/ou `venteInitiale`, y compris une vente d'un
jour antérieur. Les avoirs du jour sont regroupés par vente et leur remboursement
cash plafonné au cash initialement encaissé. Une vente crédit ne rembourse pas
un cash jamais reçu. Avec un identifiant fourni, l'absence de vente initiale
est une erreur, pas une autorisation de remboursement en espèces.

Pour les anciens flux déjà agrégés, un avoir sans référence utilise son
`modeRemboursement` et `montantRembourse` explicites (historique : espèces si le
mode manque). Le lecteur doit fournir les références originales pour appliquer
le plafond par vente ; le moteur ne peut pas les reconstruire depuis un total.

Les sorties et `avancesSalarialesDa` représentent **des mouvements distincts**.
Ne pas fournir la même avance comme sortie puis comme avance : sans identifiant
commun fiable, aucune déduplication monétaire par simple égalité de montants
n'est possible. Une clôture normalisée avec `especes_attendues` serveur conserve
cet attendu : le rapprochement ne redéduit pas ses avances/remboursements.

## Journées gâteaux

`targetDateDz` filtre les mouvements par date de paiement, pas par date de retrait
du gâteau. `dateDz` est prioritaire ; sinon `at` doit contenir un fuseau explicite
et est converti en journée algérienne UTC+1. Sans date exploitable, le mouvement
n'entre pas dans une journée demandée. Les remboursements sont négatifs ; un
paiement positif étiqueté remboursement est refusé plutôt que réinterprété.
Les données des autres flux sont déjà filtrées par l'appelant.

## Intégration et protections conservées

`lireVentesPeriode` transmet le détail de paiement au rapprochement. La clôture
et le cockpit utilisent la même ventilation ; le rapprochement utilise aussi
`computeDrawerTotals` pour son calcul historique de l'attendu. Les imports Z
restent séparés du tiroir POS. Aucun attendu n'est affiché avant le comptage :
la clôture aveugle n'est pas modifiée.

La chaîne active ne fournit pas la RPC candidate de synthèse complète. Aucun
appel à une fonction absente, aucun repli local silencieux sur une erreur SQL,
aucune activation de 72–75 n'est ajouté. Les décisions d'accès et la validation
finale du tiroir restent côté serveur.

## Preuves et limites

`tests/daily-cash-sql-parity.test.mjs` applique les candidats 72–75 uniquement
dans PGlite après toute la chaîne active. Tous les champs de la synthèse locale
sont comparés au JSON de la vraie fonction candidate sur :

1. ensemble des flux (paiements mixtes, crédit, avoirs cumulés, gâteaux, sorties,
   avances), avec timbre réellement calculé par le trigger fiscal ;
2. même journée avec encaissement du timbre désactivé ;
3. autre site et règlement de crédit rattaché à ce site ;
4. jour suivant avec paiement gâteau à la frontière UTC+1 ;
5. journée vide.

Cette parité couvre les données valides de ces scénarios. Ce n'est ni une
certification fiscale ni une preuve générale d'identité avec tout SQL : par
prudence le TS refuse les détails incohérents et traite un mode absent comme
inconnu, alors que certaines fonctions historiques supposent des espèces.
Les alias historiques acceptés par le TS ne sont pas tous reconnus par le SQL.
PGlite ne certifie pas Auth Supabase, PostgREST, les droits de production ou le
déploiement des candidats. Ces limites ne sont pas masquées par la suite verte.
