// Hooks de résolution pour les tests d'exécution (Node >= 22.15).
// Enregistré via `node --import ./tests/mocks/register-hooks.mjs`.
//
// Deux besoins :
//  - `next/cache`, `next/headers`, `next/navigation` : le paquet `next` n'a
//    pas de map `exports`, Node ne les résout pas hors du bundler ;
//  - les imports relatifs sans extension (`./auth`) : Node ne ajoute pas `.ts`.
import { registerHooks } from 'node:module';

const stubs = new URL('./next-stubs.mjs', import.meta.url).href;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      specifier === 'next/cache' ||
      specifier === 'next/headers' ||
      specifier === 'next/navigation' ||
      // `next/server` n'est pas résolvable hors bundler non plus : les tests
      // de routes (ex. /api/health) l'importent pour `NextResponse`.
      specifier === 'next/server'
    ) {
      return { url: stubs, shortCircuit: true };
    }
    // `server-only` est une garde de bundler (elle n'existe que pour faire
    // échouer un import côté client). Les tests Node exécutent du code serveur
    // sans la condition d'export `react-server` : on neutralise donc ce marqueur
    // dans le harnais, tandis que Next le résout normalement au build.
    if (specifier === 'server-only') {
      return { url: 'data:text/javascript,export default undefined;', shortCircuit: true };
    }
    // Alias TypeScript/Next `@/…` : les tests Node ne lisent pas tsconfig.
    // Seuls les fichiers réellement présents sous src/ sont résolus ; un alias
    // inconnu continue de lever au lieu d'être remplacé par un faux module.
    if (specifier.startsWith('@/')) {
      const base = new URL(`../../src/${specifier.slice(2)}`, import.meta.url).href;
      for (const suffixe of ['', '.ts', '.tsx', '/index.ts', '/index.tsx']) {
        try { return nextResolve(base + suffixe, context); } catch { /* essai suivant */ }
      }
    }
    try {
      return nextResolve(specifier, context);
    } catch (erreur) {
      const relatif = specifier.startsWith('./') || specifier.startsWith('../');
      if (relatif && !/\.(ts|tsx|mjs|js|json)$/i.test(specifier)) {
        for (const ext of ['.ts', '.tsx']) {
          try { return nextResolve(specifier + ext, context); } catch { /* essai suivant */ }
        }
      }
      throw erreur;
    }
  },
});

// Horloge boutique figée pour toute la suite `npm test` : chaque fichier de
// test tourne dans son processus et `--import` y rejoue ce module, donc un
// seul appel couvre les ~1000 tests. `sell`, `transferStock`, `startProduction`
// et `recipeCost` jugent la péremption à la date du jour et le seed porte des
// DLC 2027 fixes — sans ce verrou, la suite exploserait en janvier 2027.
// Import dynamique : les résolveurs ci-dessus doivent exister avant de
// charger du TypeScript applicatif. Production et démo non affectées
// (verrou `null` = horloge réelle, voir `__setTodayForTests`).
const { __setTodayForTests } = await import('../../src/lib/patisgest-store.ts');
__setTodayForTests('2026-11-15');
