# PâtisGest — Templates et couleurs

30 novembre 2026 · branche `arena/9d064db1-patsygest`

## Changements appliqués

- Atelier : Vert Forêt `#2c5e47` / sombre `#2f6b50`.
- Pilotage : Bleu Saphir `#254ea6` / sombre `#2d5bb8`.
- Mise en place : Caramel Cuivré `#9a4510` / sombre `#a64c14`, navigation espresso.
- Comptoir : Framboise Bordeaux `#9e1c46` / sombre `#ab224e`, navigation bordeaux.
- Essentiel : Violet Améthyste `#663c99` / sombre `#6d42a3`.

Les tokens des surfaces, textes, bordures, navigation, accents et variantes sombres suivent les valeurs du rapport utilisateur. Les identifiants et les cookies existants restent compatibles.

Les cartes Paramètres disposent d’aperçus architecturaux de 116 px, quatre blocs de contenu, trois points de barre et trois lignes latérales. Chaque design affiche trois pastilles, le nom de sa palette et une étiquette d’état discrète. La grille utilise un minimum de 185 px. Le menu rapide présente la couleur principale et le nom de palette.

Le Guide utilise l’accent courant, avec `--pg-on-accent: #fff` explicitement défini. Les bordures Tailwind héritent de `--pg-line`, y compris en sombre. Les cartes de stockage utilisent les tokens du thème ; leur lecture du stockage local est reportée dans un effet pour préserver l’hydratation. Les ombres de surface sont teintées par design. Les palettes cuivre et framboise du studio sont synchronisées.

## Fichiers fonctionnels

1. `patisgest-app/src/lib/appearance.ts`
2. `patisgest-app/src/app/appearance.css`
3. `patisgest-app/src/app/refinement.css`
4. `patisgest-app/src/components/appearance.tsx`
5. `patisgest-app/src/app/workspace.css`
6. `patisgest-app/src/components/storage-mode-settings.tsx`
7. `design-studio/public/app.css`

Tests supplémentaires : `design-refinement.test.mjs` et `tests/e2e/appearance-demo.spec.mjs`.

## Résultats réellement exécutés

- 26/26 tests ciblés réussis (appearance, design-refinement, dashboard-advisor-linkage, owner-day).
- Les dix accents clair/sombre satisfont le contraste blanc WCAG AA ≥ 4,5:1 dans le test automatique. Cela ne constitue pas une certification globale de tous les contrastes de l’application.
- Typecheck réussi ; ESLint réussi sans avertissement.
- Build réussi. Avertissements existants : racine déduite entre plusieurs lockfiles et traçage dynamique du module OCR.
- Chromium 1440×900 : cinq cartes sur une ligne pour chaque design et mode, hauteur 116 px, couleur Guide, persistance après navigation Paramètres/Dashboard, aucun débordement horizontal et aucune erreur console/hydratation.
- Contrôle supplémentaire de débordement mobile 390×844 sur Paramètres : 0 px.

Le scénario navigateur est une démo locale explicitement activée. Aucun déploiement de production ni changement distant de configuration n’est nécessaire pour ces palettes.

## Périmètre de la PR

Cette branche contenait déjà les travaux dashboard, conseils et liaison Recettes/Production/Caisse, encore non committés. Ils sont inclus dans la livraison avec leur rapport `RAPPORT-PLAN-ET-MODIFICATIONS-PATISGEST.md` et leurs preuves. Les migrations 59/60 ont été appliquées précédemment à Supabase Test uniquement. Avant promotion production, réconcilier les migrations concurrentes et effectuer une recette connectée ; ne pas confondre la création de cette PR avec une autorisation de migration production.
