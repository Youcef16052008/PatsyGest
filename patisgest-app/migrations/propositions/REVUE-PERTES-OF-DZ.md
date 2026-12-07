# Proposition de traitement des pertes de fabrication (Algérie)

## Décision provisoire

Conserver `cloture-of-perte-experimentale.sql` **hors déploiement**, y compris sur les projets hébergés. L'utilisateur demande une proposition adaptée aux pratiques algériennes ; cela ne vaut ni validation comptable de son établissement ni autorisation de production. La proposition SQL ne couvre qu'une estimation de matière et dépend des brouillons 101 et 102, qui ne font pas partie de la chaîne principale déployée. Elle n'est pas une écriture comptable SCF.

## Règle métier recommandée

1. Un OF partiel ne prouve pas, à lui seul, que toute la quantité non produite est perdue : elle peut être encore en cours, récupérable, non commencée ou provenir d'un changement de commande. Ne pas clôturer automatiquement en perte. Demander une quantité réellement perdue, le motif, la date, le lot ou l'OF et une confirmation du responsable ; conserver les justificatifs et la trace de validation.
2. Distinguer pertes normales de fabrication, pertes anormales et matières récupérables. Faire confirmer les seuils et le classement par le responsable et son comptable ; ne pas déduire automatiquement le traitement comptable du seul motif. Les règles et les montants sont exprimés hors taxes récupérables lorsque pertinent.
3. Les coûts matière déjà consommés et les lots de produits doivent être traçables et conciliables avant valorisation. En cas de consommation inconnue, de coût inconnu, de lot incohérent ou de frais non identifiables, afficher « à vérifier » et bloquer toute valorisation automatique, sans assimiler une valeur inconnue à zéro. Ne pas modifier rétroactivement les anciens lots sans procédure dédiée.
4. Une estimation purement opérationnelle limitée à la matière peut être proposée, et non assimilée au coût complet ou à une écriture comptable. Les frais d'énergie, d'emballage, de main-d'œuvre et les frais indirects ne doivent pas être répartis au hasard : documenter les consommations et une clé de répartition justifiable ; exclure la part liée à la sous-activité conformément au cadre applicable. La classification des pertes normales ou anormales et leur traitement restent à faire valider localement.
5. Prévoir un aperçu avec les quantités, les coûts, les hypothèses, le motif et les avertissements, suivi d'une confirmation explicite. Vérifier la rejouabilité, les rôles, la concurrence, les arrondis et la restauration des reçus avant toute activation. Aucune imputation automatique au grand livre ni conclusion sur la déductibilité fiscale.

La proposition expérimentale existante est plus restrictive : elle utilise le reste d'un OF partiel comme perte après confirmation, exige que les frais de recette soient explicitement nuls et vérifie les lots. Elle ne distingue pas suffisamment le reste réellement perdu du reste récupérable, ni les pertes normales des pertes anormales ; elle ne doit donc pas être activée telle quelle. La revue de ces distinctions et une adaptation du modèle/écran restent nécessaires.

## Références à faire confirmer par le comptable

- Arrêté du 26 juillet 2008, publié au Journal officiel n° 19 du 25 mars 2009, notamment points 112-4 et 123-2 : coûts raisonnablement rattachables et exclusion de la sous-activité. Copie consultable : https://dlg-net.com/docs/pccomptaw/help/F2009019.pdf
- Synthèse pratique sur les coûts de production et rebuts : https://sindansolutions.com/blog/cout-de-revient-produit-fabrique/ . Cette source secondaire ne remplace ni le texte officiel ni un avis comptable.

Cette note est une proposition de conception prudente, pas une certification de conformité ni une consultation fiscale.
