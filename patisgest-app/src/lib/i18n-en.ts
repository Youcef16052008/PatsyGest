/**
 * Complete English localization for PâtisGest.
 * Covers navigation, static UI labels, months/days, and dynamic patterns.
 */

export const NAV_LABELS_EN: Record<string, string> = {
  "/tableau-de-bord": "Home",
  "/caisse": "POS / Cash",
  "/cake-design": "Orders",
  "/recettes": "Recipes & Costs",
  "/stocks": "Stock & Supplies",
  "/parametres": "Settings",
  "/production": "Production",
  "/achats": "Purchases",
  "/planning": "Tomorrow Plan",
  "/simulation": "Price Simulator",
  "/transferts": "Transfers",
  "/cloture": "Evening Close",
  "/qualite": "HACCP & Quality",
  "/tracabilite": "Traceability",
};

export const MOIS_EN: Record<string, string> = {
  janvier: "January",
  "janv.": "Jan.",
  février: "February",
  "févr.": "Feb.",
  mars: "March",
  avril: "April",
  "avr.": "Apr.",
  mai: "May",
  juin: "June",
  juillet: "July",
  "juil.": "Jul.",
  août: "August",
  septembre: "September",
  "sept.": "Sep.",
  octobre: "October",
  "oct.": "Oct.",
  novembre: "November",
  "nov.": "Nov.",
  décembre: "December",
  "déc.": "Dec.",
  lundi: "Monday",
  mardi: "Tuesday",
  mercredi: "Wednesday",
  jeudi: "Thursday",
  vendredi: "Friday",
  samedi: "Saturday",
  dimanche: "Sunday",
};

export const UI_TEXT_EN: Record<string, string> = {
  // Shell & Navigation
  "Aller au contenu": "Skip to content",
  "Déconnexion": "Sign out",
  "Démo locale": "Local demo",
  "DÉMO LOCALE": "LOCAL DEMO",
  "Menu principal": "Main menu",
  "Plus": "More",
  "Mentions légales & CGU": "Legal notice & Terms",
  "PâtisGest · Espace de gestion": "PâtisGest · Management workspace",
  "Mode Simple": "Simple Mode",
  "Mode Avancé": "Advanced Mode",
  "Chargement de la démo…": "Loading demo…",

  // Roles
  "Propriétaire": "Owner",
  "Laboratoire": "Bakery Lab",
  "Vendeur": "Cashier",
  "Compte Propriétaire": "Owner Account",

  // Settings
  "Paramètres": "Settings",
  "Langue de l’interface": "Interface language",
  "Choisissez la langue d’affichage de PâtisGest.": "Choose the display language for PâtisGest.",
  "Mode de navigation": "Navigation mode",
  "Affichez uniquement les onglets essentiels ou tous les modules atelier.": "Show only essential tabs or all workshop modules.",
  "Apparence": "Appearance",
  "Boutique": "Shop",
  "Accéder aux comptes de vos boutiques": "Access your shop accounts",
  "Ouvrez le compte Laboratoire ou Vendeur pour vérifier leur écran, puis revenez en un clic.": "Open the Bakery Lab or Cashier account to check their screen, then return in one click.",
  "Revenir au compte Propriétaire": "Return to Owner account",
  "Ouvrir le compte Laboratoire": "Open Bakery Lab account",
  "Ouvrir le compte Vendeur": "Open Cashier account",
  "Déjà sur le compte Laboratoire": "Already on Bakery Lab account",
  "Déjà sur le compte Vendeur": "Already on Cashier account",
  "Accès : Production, Stocks et Recettes (sans coûts ni caisse).": "Access: Production, Stock, and Recipes (no costs or POS).",
  "Accès : Caisse, Commandes et Stock boutique (lecture seule).": "Access: POS, Orders, and Shop stock (read-only).",
  "Recevez une alerte par SMS ou WhatsApp si la boutique perd sa connexion plus d’une heure.": "Receive an SMS or WhatsApp alert if the shop loses connection for over an hour.",
  "Votre numéro SMS / WhatsApp": "Your SMS / WhatsApp number",
  "Enregistrer mon numéro": "Save my number",
  "Enregistrement…": "Saving…",
  "Sauvegarde & restauration": "Backup & restore",
  "Options avancées & conformité": "Advanced options & compliance",
  "Vitrine publique, droits par employé, journal d’audit et données clients.": "Public storefront, staff permissions, audit log, and customer data.",
  "Accès aux modules": "Module access",
  "Disponible avec un établissement connecté.": "Available with a connected shop.",

  // Owner Dashboard
  "Votre atelier au quotidien": "Your daily workshop",
  "L’essentiel pour aujourd’hui et demain.": "The essentials for today and tomorrow.",
  "Ouvrir la caisse": "Open POS",
  "Nouvelle commande": "New order",
  "Noter un achat / stock": "Log purchase / stock",
  "Fermer la caisse du soir": "Close evening register",
  "Ventes du jour": "Today’s sales",
  "Aucune vente aujourd’hui": "No sales today",
  "Commandes à livrer": "Orders to deliver",
  "Crédits à récupérer": "Credits to collect",
  "Carnet clients & cafés": "Customer & café ledger",
  "Vos priorités": "Your priorities",
  "Aujourd’hui": "Today",
  "Ventes enregistrées": "Recorded sales",
  "Autres points à suivre": "Other items to watch",
  "Aucune action prioritaire détectée dans les données disponibles.": "No priority actions detected in available data.",
  "Certaines informations ne sont pas disponibles. Consultez les modules concernés.": "Some information is unavailable. Check the relevant modules.",
  "Anticiper": "Plan ahead",
  "Préparer demain": "Prepare tomorrow",
  "Voir les commandes": "View orders",
  "Voir la production": "View production",
  "Voir les stocks": "View stock",
  "Commandes indisponibles.": "Orders unavailable.",
  "Planning de production indisponible.": "Production schedule unavailable.",
  "Aucune commande prévue demain dans la liste chargée.": "No orders scheduled for tomorrow.",
  "Vérifiez le planning et préparez les ingrédients nécessaires.": "Check the schedule and prepare the required ingredients.",
  "Vérifiez la préparation et le retrait :": "Check preparation and pickup:",
  "Confirmez les quantités et les ingrédients :": "Confirm quantities and ingredients:",
  "Carnet de crédits": "Credit ledger",
  "Suivre et encaisser les montants dus": "Track and collect outstanding balances",

  // Labo & Vendeur Dashboards
  "Vos fournées à préparer et les quantités disponibles en stock.": "Your batches to prepare and available stock quantities.",
  "Stocks à vérifier": "Stock to check",
  "Stock indisponible.": "Stock unavailable.",
  "Aucune rupture ou alerte de seuil.": "No stockouts or low-stock alerts.",
  "Vos ventes et les quantités de votre boutique, au même endroit.": "Your sales and shop quantities in one place.",
  "Le comptoir": "The counter",
  "Choisissez un produit et sa quantité, puis enregistrez la vente.": "Pick a product and quantity, then record the sale.",
  "Ventes récentes": "Recent sales",
  "Comptage du soir": "Evening count",
  "Tiroir caisse": "Cash drawer",
  "Saisir le comptage en fin de journée": "Enter end-of-day cash count",
  "Commandes gâteaux": "Cake orders",
  "Encaisser acomptes et livraisons": "Collect deposits and deliveries",
  "Articles à surveiller": "Items to watch",
  "Rupture, seuil ou date limite": "Out of stock, low stock, or expiry",
  "À surveiller": "To watch",
  "Aucun article à surveiller": "No items to watch",
  "Les quantités et dates limite ne signalent pas d’alerte.": "Quantities and expiry dates show no alerts.",
  "L’état du stock n’a pas pu être vérifié.": "Stock status could not be checked.",

  // Guided Mode
  "PREMIERS PAS": "GETTING STARTED",
  "Me guider": "Guide me",
  "Visite animée": "Animated tour",
  "Voir les 6 étapes": "See all 6 steps",
  "Masquer les étapes": "Hide steps",
  "Masquer le guide": "Hide guide",
  "Afficher le guide": "Show guide",
  "Guide": "Guide",
  "Quitter le guide": "Exit guide",
  "Formulaire complet": "Full form",
  "Continuer": "Continue",
  "Continuer →": "Continue →",
  "Enregistrer": "Save",
  "Retour": "Back",
  "Suivant": "Next",
  "Terminer": "Finish",
  "Étape enregistrée !": "Step saved!",
  "L’étape se coche après l’enregistrement": "This step checks off after saving",
  "Créez un ingrédient": "Create an ingredient",
  "Créez un produit": "Create a product",
  "Ajoutez un fournisseur": "Add a supplier",
  "Écrivez une recette": "Write a recipe",
  "Planifiez une fabrication": "Schedule production",
  "Encaissez une vente": "Record a sale",

  // Modules & Common Actions
  "Articles & stocks": "Items & stock",
  "Achats & fournisseurs": "Purchases & suppliers",
  "Mes recettes & mes prix": "My recipes & prices",
  "Production": "Production",
  "Transferts": "Transfers",
  "Simulation de prix": "Price simulation",
  "Planning de production": "Production planning",
  "Traçabilité des lots": "Batch traceability",
  "Commandes & Gâteaux": "Orders & Cakes",
  "HACCP & qualité": "HACCP & quality",
  "Clôture & pertes": "Closing & waste",
  "Caisse": "POS / Cash",
  "Fournisseur": "Supplier",
  "Fournisseurs": "Suppliers",
  "Ingrédient": "Ingredient",
  "Produit": "Product",
  "Recette": "Recipe",
  "Coût": "Cost",
  "Prix": "Price",
  "Marge": "Margin",
  "Lot": "Batch",
  "Origine": "Origin",
  "Quantité": "Quantity",
  "Fabrication": "Production",
  "Vente": "Sale",
  "Ticket": "Receipt",
  "Annuler": "Cancel",
  "Valider": "Confirm",
  "Fermer": "Close",
  "Rupture": "Out of stock",
  "Stock bas": "Low stock",
  "DLC proche": "Expiring soon",
  "DLC dépassée": "Expired",
  "Connecté ✓": "Connected ✓",
  "Hors ligne": "Offline",
};

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalizeApostrophes(text: string): string {
  return text.replace(/'/g, "’");
}

export const REGLES_DYNAMIQUES_EN: readonly (readonly [RegExp, string])[] = [
  // Explicit role suffix rules BEFORE generic catch-all
  [/^Alertes coupure Internet \(> 1 heure\) · Propriétaire$/u, "Internet outage alerts (> 1 hour) · Owner"],
  [/^Alertes coupure Internet \(> 1 heure\) · Laboratoire$/u, "Internet outage alerts (> 1 hour) · Bakery Lab"],
  [/^Alertes coupure Internet \(> 1 heure\) · Vendeur$/u, "Internet outage alerts (> 1 hour) · Cashier"],
  [/^Alertes coupure Internet \(> 1 heure\) · (.+)$/u, "Internet outage alerts (> 1 hour) · $1"],

  [/^CONTRÔLE PROPRIÉTAIRE · (.+)$/u, "OWNER CONTROL · $1"],
  [/^(.+) · Propriétaire$/u, "$1 · Owner"],
  [/^(.+) · Laboratoire$/u, "$1 · Bakery Lab"],
  [/^(.+) · Vendeur$/u, "$1 · Cashier"],
  [/^(.+) · LABORATOIRE$/u, "$1 · BAKERY LAB"],
  [/^Vue active : Laboratoire$/u, "Active view: Bakery Lab"],
  [/^Vue active : Vendeur$/u, "Active view: Cashier"],
  [/^Bonjour (.+?)\.$/u, "Hello $1."],
  [/^Bonjour (.+)$/u, "Hello $1"],
  [/^(\d+) prévue\(s\) demain$/u, "$1 scheduled tomorrow"],
  [/^(\d+) commandes? pour demain$/u, "$1 order(s) for tomorrow"],
  [/^(\d+) fournées? prévues?$/u, "$1 batch(es) scheduled"],
  [/^(\d+) tickets?$/u, "$1 receipt(s)"],
  [/^(\d+) articles? à surveiller\.?$/u, "$1 item(s) to watch"],
  [/^(\d+) à lancer\.?$/u, "$1 to start"],
  [/^Guide actif · Étape (\d+)\/(\d+)$/u, "Active guide · Step $1/$2"],
  [/^(\d+) \/ (\d+)$/u, "$1 / $2"],
  [/^DLC (.+)$/u, "Exp. $1"],
];

export function translateToEn(fr: string): string {
  const raw = fr.trim();
  if (!raw) return fr;
  const cle = normalizeApostrophes(raw);

  let out = UI_TEXT_EN[cle] ?? UI_TEXT_EN[raw] ?? cle;

  if (out === cle) {
    for (const [pattern, replacement] of REGLES_DYNAMIQUES_EN) {
      if (pattern.test(cle)) {
        out = cle.replace(pattern, replacement);
        break;
      }
    }
  }

  for (const [mot, en] of Object.entries(MOIS_EN).sort((a, b) => b[0].length - a[0].length)) {
    const motif = new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegex(mot)}(?=$|[^\\p{L}\\p{N}])`, "giu");
    out = out.replace(motif, (_all, before: string) => `${before}${en}`);
  }

  const leading = fr.match(/^\s*/)?.[0] ?? "";
  const trailing = fr.match(/\s*$/)?.[0] ?? "";
  return leading + out + trailing;
}
