import type { AssistantActionKind, AssistantSnapshot } from "./assistant/types.ts";

/**
 * Autorité stricte `acces_modules` : mappe chaque action PâtiAssistant
 * vers le module métier qui doit obligatoirement être actif.
 */
export const ASSISTANT_ACTION_MODULE_MAP: Record<AssistantActionKind, string> = {
  production_plan: "production",
  production_faite: "production",
  entree_stock: "stocks",
  declarer_pertes: "stocks",
  encaisser_credit: "caisse",
};

/**
 * Refuse toute action si la lecture des modules désactivés a échoué (`null`, fail-closed)
 * ou si le module correspondant est explicitement désactivé dans `acces_modules`.
 */
export function isAssistantActionAllowed(
  kind: AssistantActionKind,
  disabledModules: ReadonlySet<string> | null,
): boolean {
  if (disabledModules === null) return false;
  const required = ASSISTANT_ACTION_MODULE_MAP[kind];
  if (!required) return false;
  return !disabledModules.has(required);
}

/**
 * Purge strictement du snapshot PâtiAssistant toute donnée appartenant
 * à un module désactivé dans `acces_modules`.
 */
export function filterAssistantSnapshotByModules(
  snapshot: AssistantSnapshot,
  disabledModules: ReadonlySet<string>,
): AssistantSnapshot {
  if (disabledModules.size === 0) return snapshot;

  const noCaisse = disabledModules.has("caisse");
  const noStocks = disabledModules.has("stocks");
  const noProduction = disabledModules.has("production");
  const noCakes = disabledModules.has("cake-design");
  const noRecettes = disabledModules.has("recettes");
  const noCloture = disabledModules.has("cloture");
  const noAchats = disabledModules.has("achats");

  return {
    ...snapshot,
    ...(noCaisse
      ? {
          sales: [],
          series: [],
          credits: [],
        }
      : {}),
    ...(noStocks
      ? {
          lots: [],
          articles: snapshot.articles.filter((a) => a.niveau === "produit" && !noCaisse),
        }
      : {}),
    ...(noProduction
      ? {
          orders: [],
          dailyProduction: null,
        }
      : {}),
    ...(noCakes
      ? {
          cakes: [],
        }
      : {}),
    ...(noRecettes
      ? {
          recipes: [],
          impactVersions: [],
          unitCostsByArticleId: {},
        }
      : {}),
    ...(noCloture
      ? {
          closings: [],
        }
      : {}),
    ...(noAchats
      ? {
          suppliers: [],
          pendingPriceAlertsCount: 0,
        }
      : {}),
  };
}

/**
 * Filtre strict des liens de navigation : `acces_modules` prime absolument
 * sur `advancedMode` et `StarterFocusMode`.
 */
export function isModuleHrefEnabled(
  href: string,
  disabledModules: ReadonlySet<string> | null,
): boolean {
  if (href === "/parametres" || href === "/tableau-de-bord") return true;
  if (disabledModules === null) return false;
  const mod = href.startsWith("/") ? href.slice(1) : href;
  return !disabledModules.has(mod);
}
