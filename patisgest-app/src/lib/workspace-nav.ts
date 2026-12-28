import type { IconName } from "@/components/workspace-icons";

/**
 * Navigation de l'atelier — vocabulaire de boutique.
 *
 * Règles de simplicité (audit UX DZ) :
 *  - 1 à 3 mots par entrée, aucun sigle comptable (`OF`, `SIG`, `parage`, `FEFO`).
 *  - La fermeture de caisse (`/cloture`) est un geste quotidien : elle est
 *    TOUJOURS dans le menu principal, y compris pour le rôle Vendeur.
 *    C'était le bug bloquant : le vendeur devait compter sa caisse le soir,
 *    mais l'écran était rangé derrière le mode avancé.
 *  - Les outils rares restent dans « Plus » (`advanced: true`).
 */
export type WorkspaceLink = {
  href: string;
  title: string;
  short: string;
  icon: IconName;
  description: string;
  primary?: boolean;
  advanced?: boolean;
};

export const WORKSPACE_LINKS: readonly WorkspaceLink[] = [
  { href: "/tableau-de-bord", title: "Accueil", short: "Accueil", icon: "home", description: "Ventes, bénéfice, commandes et alertes", primary: true },
  { href: "/caisse", title: "Vendre", short: "Vendre", icon: "receipt", description: "Caisse tactile et ventes au comptoir", primary: true },
  { href: "/production", title: "À préparer", short: "À préparer", icon: "layers", description: "Fournées du four et mise en vitrine", primary: true },
  { href: "/cake-design", title: "Commandes", short: "Commandes", icon: "cake", description: "Commandes gâteaux, acomptes et retraits", primary: true },
  { href: "/recettes", title: "Mes recettes", short: "Recettes", icon: "book", description: "Recettes, grammages et prix de revient", primary: true },
  { href: "/stocks", title: "Mes stocks", short: "Stocks", icon: "box", description: "Ce qui reste, ce qui manque, ce qui arrive", primary: true },
  { href: "/simulation", title: "Prix & Bénéfices", short: "Prix & Bénéfices", icon: "trend", description: "Prix de revient, bénéfice net et prix conseillés", primary: true },
  { href: "/cloture", title: "Fermer la caisse", short: "Fermer la caisse", icon: "check", description: "Compter la caisse du soir et les invendus", primary: true },
  { href: "/parametres", title: "Paramètres", short: "Réglages", icon: "settings", description: "Boutique, équipe et sauvegarde" },
  { href: "/achats", title: "Achats", short: "Achats", icon: "store", description: "Fournisseurs et bons d’achat", advanced: true },
  { href: "/planning", title: "Planning demain", short: "Planning", icon: "calendar", description: "Préparations prévues pour demain", advanced: true },
  { href: "/transferts", title: "Transferts", short: "Transferts", icon: "transfer", description: "Déplacements Labo vers Boutique", advanced: true },
  { href: "/qualite", title: "Hygiène & Frigos", short: "Hygiène", icon: "shield", description: "Températures frigos et nettoyages", advanced: true },
  { href: "/tracabilite", title: "Historique stock", short: "Historique", icon: "search", description: "Suivi détaillé d’un arrivage", advanced: true },
];

/** Les réglages restent toujours accessibles, même sans mode avancé. */
export function splitWorkspaceLinks(links: readonly WorkspaceLink[], advancedMode: boolean) {
  return {
    core: links.filter((link) => link.primary && !link.advanced),
    extra: links.filter((link) => !link.primary && (!link.advanced || advancedMode)),
  };
}
