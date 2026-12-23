/**
 * Export et restauration JSON partiels : ce format ne sauvegarde ni Auth,
 * ni comptes métier, droits d'accès, équipes ou historique de révocation.
 * Il ne démontre pas une restauration complète ou un retour arrière.
 * Ce module traite le format, l'ordre et un contrôle d'intégrité non cryptographique.
 *
 * Choix de conception :
 *  - **Ordre topologique** : `clients` d'abord, puis les tables sans
 *    dépendance, puis celles qui pointent vers elles. Restaurer dans le
 *    désordre violerait les clés étrangères.
 *  - **Aucune donnée dérivée** : on n'exporte pas les compteurs ; ils se
 *    recalculent. En revanche on exporte tout ce qui a une valeur métier.
 *  - **Comptes et autorisations exclus** : ni `auth.users` ni `utilisateurs`
 *    ne figurent dans cet export ; consulter `TABLES_EXCLUES`.
 *  - **Version de format** explicite : un dump d'il y a deux ans doit refuser
 *    de se restaurer dans un schéma qui a changé, pas corrompre la base.
 */

export const FORMAT_SAUVEGARDE = "patisgest-sauvegarde";
export const VERSION_FORMAT = 1;
// Laisse une marge pour l’enveloppe multipart (Next.js et hébergeur).
export const MAX_OCTETS_SAUVEGARDE = 16 * 1024 * 1024;
/** Au-delà de 4 Mio, le panneau utilise la route dédiée (Next limite les Server Actions à 4.25 MB). */
export const MAX_OCTETS_ACTION_SAUVEGARDE = 4 * 1024 * 1024;
/**
 * Plafond de la route `POST /api/sauvegarde/restaurer` (16 Mio).
 *
 * Deux plafonds volontairement : l'export et les Server Actions restent à
 * 4 Mio, seule la route de restauration accepte un dump plus gros. Relever
 * `bodySizeLimit` global exposerait TOUTES les Server Actions à 16 Mio de corps.
 *
 * Déclaré ici (module pur, sans `server-only`) pour que le panneau client
 * puisse l'afficher sans importer la route : importer un `route.ts` depuis un
 * composant client embarquait tout le graphe serveur dans le bundle.
 */
export const MAX_OCTETS_RESTAURATION = MAX_OCTETS_SAUVEGARDE;

export type RestaurationState = { erreur?: string; succes?: string; analyse?: { table: string; lignes: number }[]; total?: number; insere?: { table: string; lignes: number }[] };

/** Ordre de restauration : chaque table ne dépend que de celles avant elle. */
export const ORDRE_RESTAURATION = [
  "clients",
  "sites",
  "fournisseurs",
  "articles",
  "conversions",
  "parametres_couts",
  "recette_familles",
  "recette_versions",
  "lots",
  "mouvements",
  "historique_prix",
  "bons_commande",
  "ordres_fabrication",
  "ventes",
  "z_imports", // FK vers ventes : doit suivre ventes, pas le précéder
  "clotures",
  "transferts",
  "demandes_reassort", // FK vers clients, sites, articles, ordres_fabrication, transferts
  "cakes",
  "releve_temperatures",
  "nettoyages",
  "non_conformites",
  "taches_planning",
  // Migrations 41..59 : tables métier reliées aux ventes, articles et équipe
  "avoirs", // FK vers ventes, sites, articles, lots
  "credits_clients", // FK vers ventes
  "recettes_libres", // FK vers articles, recette_familles
  "notifications_patron",
  "demandes_donnees",
  "connectivite_alertes",
  "acces_equipe", // FK vers sites
  // Migration 62 (Suite Pro DZ)
  "sig_configurations",
  "sig_snapshots",
  "pointages_avances", // FK vers sites
  "dettes_fournisseurs",
  "alertes_vitrine", // FK vers sites, articles
  "bons_transfert_signes", // FK vers sites
  "crm_clients",
  "crm_ventes", // FK vers ventes, crm_clients
  // Migration 64 (Factures de charges : gaz, électricité, eau, loyer)
  "charges_factures", // FK vers sites
  // Migrations 65/66 (Terrain DZ : tiroir, brief gâteau, tarification, pointages, dettes)
  "sorties_tiroir", // FK vers clients (site_id en texte)
  "cake_dz_metadata", // FK vers clients et cakes
  "pricing_hub_configs", // FK vers clients
  "pointages_express", // FK vers clients et sites
  "dettes_grossistes", // FK vers clients
] as const;

/** Tables volontairement exclues, avec la raison (transparence RG-15.1). */
export const TABLES_EXCLUES: { table: string; raison: string }[] = [
  { table: "utilisateurs", raison: "rattachés à des comptes Auth Supabase (auth.users) — à recréer côté Auth" },
  { table: "acces_modules", raison: "réglages par compte non restaurés par le format actuel" },
  { table: "equipe_sites", raison: "affectations de sites non restaurées par le format actuel, si la fonctionnalité équipe est installée" },
  { table: "equipe_demandes", raison: "demandes et décisions d'adhésion non restaurées par le format actuel, si la fonctionnalité équipe est installée" },
  { table: "equipe_invitations", raison: "invitations non restaurées par le format actuel, si la fonctionnalité équipe est installée" },
  { table: "equipe_codes", raison: "codes d'équipe non restaurés par le format actuel, si la fonctionnalité équipe est installée" },
  { table: "equipe_journal_acces", raison: "journal d'accès non restauré par le format actuel, si la fonctionnalité équipe est installée" },
  { table: "equipe_admission_securite", raison: "état de sécurité de l'admission non restauré par le format actuel, si la fonctionnalité équipe est installée" },
  { table: "equipe_revocations", raison: "historique des identités révoquées non restauré par le format actuel, si la fonctionnalité équipe est installée" },
  { table: "journal_audit", raison: "piste d'audit immuable (NF-10 / RI-06) non réimportable par conception" },
  { table: "offline_operations", raison: "journal technique d'idempotence hors-ligne non lisible directement (migration 62)" },
  { table: "caisse_secrets", raison: "secret PIN patron non exporté par conception — à reconfigurer après restauration" },
  { table: "vitrine_photos", raison: "photos et métadonnées de vitrine non restaurées par le format actuel, si la vitrine est installée" },
  { table: "sous_domaines_reserves", raison: "liste globale des noms réservés non restaurée par le format actuel, si la vitrine est installée" },
  { table: "storage", raison: "fichiers Supabase Storage non inclus dans cet export JSON" },
];

/**
 * Colonne d'isolation multi-tenant, par table.
 *
 * `clients` n'a **pas** de `client_id` : sa clé est `id`, et toutes les autres
 * tables la référencent par `client_id`. Filtrer `clients` sur `client_id`
 * produit une erreur PostgREST (« column does not exist ») et fait échouer la
 * sauvegarde entière. Ce piège a été livré une fois ; il est désormais testé.
 */
export const COLONNE_TENANT: Record<string, "client_id" | "id"> = {
  clients: "id",
};

export function colonneTenant(table: string): "client_id" | "id" {
  return COLONNE_TENANT[table] ?? "client_id";
}

/**
 * Colonne de tri stable pour la pagination d'export : certaines tables
 * Suite Pro DZ n'ont pas de colonne `id` (clés primaires `client_id`, `mois` ou `vente_id`).
 */
export const COLONNE_ORDRE: Record<string, string> = {
  sig_configurations: "client_id",
  sig_snapshots: "mois",
  crm_ventes: "vente_id",
};

export function colonneOrdre(table: string): string {
  return COLONNE_ORDRE[table] ?? "id";
}

/**
 * Relation lue pour l'export : `recettes_libres` n'expose plus `SELECT *`
 * directement (S03-F003), mais la vue `recettes_libres_visibles` renvoie toutes
 * les colonnes sans masquage pour le propriétaire.
 */
export const SOURCE_LECTURE_EXPORT: Record<string, string> = {
  recettes_libres: "recettes_libres_visibles",
};

export function sourceLectureExport(table: string): string {
  return SOURCE_LECTURE_EXPORT[table] ?? table;
}

/** Colonnes autorisées après révocation du PIN dans clients. */
export const COLONNES_EXPORT: Record<string, string> = {
  clients: "id, nom, adresse, telephone, nif, nis, rc, offre, created_at, statut_abonnement, essai_duree_jours, essai_debut_at, essai_fin_at, paye_at, paye_par_master, license_version, telephone_contact_equipe, ai, regime_fiscal, profil_metier_json, plafond_sortie_vendeur_da, plafond_sorties_jour_vendeur_da, plafond_remise_vendeur_pct, encaisser_timbre_fiscal, vitrine_max_commandes_heure, stock_initialise, plafond_credit_vendeur_da, onboarding_completed, wilaya, instagram_handle, facebook_page, metiers, structure_mode, plafond_commandes_jour",
};
export function colonnesExport(table: string): string { return COLONNES_EXPORT[table] ?? "*"; }

/**
 * Tables racines : elles ne s'insèrent pas, elles existent déjà. Sur une base
 * vierge, `clients` doit être créé avant toute ligne enfant, sinon les 21 clés
 * étrangères vers `clients.id` échouent. La restauration vérifie donc que le
 * client existe, au lieu de tenter un insert.
 */
export const TABLE_RACINE = "clients";

export function estTableRacine(table: string): boolean {
  return table === TABLE_RACINE;
}

export type TableSauvegardee = { table: string; lignes: Record<string, unknown>[] };

export type Sauvegarde = {
  format: typeof FORMAT_SAUVEGARDE;
  version: number;
  /** Version du schéma SQL liée à la signature HMAC. */
  schema_version?: number;
  genere_le: string;
  client_id: string;
  client_nom: string;
  /** Tables métier incluses ; les comptes et droits sont exclus. */
  tables: TableSauvegardee[];
  /** Empreinte du contenu (détecte un fichier tronqué ou modifié). */
  empreinte: string;
  /** Signature cryptographique côté serveur (RT-08). */
  signature_hmac?: string;
  /** Tables non incluses, pour que l'utilisateur sache ce qu'il n'a pas. */
  exclues: { table: string; raison: string }[];
};

/**
 * Empreinte FNV-1a sur la sérialisation canonique : suffisante pour détecter
 * une troncature ou une altération accidentelle d'un fichier de sauvegarde
 * (ce n'est pas une signature cryptographique et ce n'est pas le but).
 */
export function empreinte(contenu: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < contenu.length; i++) {
    h ^= contenu.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

/** Sérialisation canonique : clés triées, pour une empreinte stable. */
export function canonique(valeur: unknown): string {
  if (valeur === null || typeof valeur !== "object") return JSON.stringify(valeur) ?? "null";
  if (Array.isArray(valeur)) return `[${valeur.map(canonique).join(",")}]`;
  const obj = valeur as Record<string, unknown>;
  const cles = Object.keys(obj).sort();
  return `{${cles.map((k) => `${JSON.stringify(k)}:${canonique(obj[k])}`).join(",")}}`;
}

/** Construit une sauvegarde prête à être écrite sur disque. */
export function construireSauvegarde(
  clientId: string,
  clientNom: string,
  tables: TableSauvegardee[],
  genereLe = new Date(),
): Sauvegarde {
  // Ordre imposé, même si l'appelant les fournit dans le désordre.
  const parNom = new Map(tables.map((t) => [t.table, t]));
  const ordonnees: TableSauvegardee[] = ORDRE_RESTAURATION
    .filter((t) => parNom.has(t))
    .map((t) => {
      const lignes = parNom.get(t)!.lignes ?? [];
      return { table: t, lignes: t === "clients" ? lignes.map((row) => {
        if (!row || typeof row !== "object") return row;
        const copie = { ...row }; delete copie.pin_patron_hash; return copie;
      }) : lignes };
    });
  const corps = { client_id: clientId, tables: ordonnees };
  return {
    format: FORMAT_SAUVEGARDE,
    version: VERSION_FORMAT,
    genere_le: genereLe.toISOString(),
    client_id: clientId,
    client_nom: clientNom,
    tables: ordonnees,
    empreinte: empreinte(canonique(corps)),
    exclues: TABLES_EXCLUES,
  };
}

export type Probleme = { champ: string; message: string };

/**
 * Valide un fichier de sauvegarde AVANT toute écriture en base. Une
 * restauration partielle est pire qu'un refus : on refuse en bloc.
 */
export function validerSauvegarde(brut: unknown): { ok: boolean; problemes: Probleme[] } {
  const problemes: Probleme[] = [];
  const s = brut as Partial<Sauvegarde> | null;
  if (!s || typeof s !== "object") {
    return { ok: false, problemes: [{ champ: "racine", message: "Fichier illisible : ce n'est pas du JSON." }] };
  }
  if (s.format !== FORMAT_SAUVEGARDE) {
    problemes.push({ champ: "format", message: `Ce fichier n'est pas une sauvegarde PâtisGest (format attendu « ${FORMAT_SAUVEGARDE} »).` });
  }
  if (s.version !== VERSION_FORMAT) {
    problemes.push({
      champ: "version",
      message: `Version de format ${String(s.version)} non prise en charge (attendu ${VERSION_FORMAT}). Mettez l'application à jour.`,
    });
  }
  if (!s.client_id || typeof s.client_id !== "string") {
    problemes.push({ champ: "client_id", message: "client_id absent." });
  }
  if (!Array.isArray(s.tables)) {
    problemes.push({ champ: "tables", message: "Aucune table dans le fichier." });
  } else {
    const vues = new Set<string>();
    for (const t of s.tables) {
      if (!t || typeof t.table !== "string" || !Array.isArray(t.lignes)) {
        problemes.push({ champ: "tables", message: "Entrée de table malformée." });
        continue;
      }
      if (!(ORDRE_RESTAURATION as readonly string[]).includes(t.table)) {
        problemes.push({ champ: `tables.${t.table}`, message: `Table inconnue « ${t.table} » : le fichier ne correspond pas à cette version de l'application.` });
      }
      if (vues.has(t.table)) {
        problemes.push({ champ: `tables.${t.table}`, message: `Table « ${t.table} » présente deux fois.` });
      }
      vues.add(t.table);
    }
    if (problemes.length === 0) {
      const attendu = empreinte(canonique({ client_id: s.client_id, tables: s.tables }));
      if (s.empreinte !== attendu) {
        problemes.push({ champ: "empreinte", message: "Empreinte invalide : le fichier a été modifié ou tronqué. Restauration refusée." });
      }
    }
  }
  return { ok: problemes.length === 0, problemes };
}

/** Lit et vérifie le fichier reçu, à l'analyse comme à la confirmation. */
export async function lireFichierSauvegarde(
  fichier: FormDataEntryValue | null,
  clientId: string,
): Promise<{ dump: Sauvegarde } | { erreur: string }> {
  if (!(fichier instanceof File) || fichier.size === 0) return { erreur: "Choisissez un fichier de sauvegarde." };
  if (fichier.size > MAX_OCTETS_SAUVEGARDE) return { erreur: "Fichier trop volumineux (16 Mio maximum)." };

  try {
    const brut: unknown = JSON.parse(await fichier.text());
    const validation = validerSauvegarde(brut);
    if (!validation.ok) {
      return { erreur: `Sauvegarde refusée : ${validation.problemes.map((p) => p.message).join(" ")}` };
    }
    const dump = brut as Sauvegarde;
    if (dump.client_id !== clientId) {
      return { erreur: "Cette sauvegarde appartient à un autre établissement : restauration interdite." };
    }
    return { dump };
  } catch {
    return { erreur: "Fichier illisible : ce n'est pas du JSON valide ou traitable." };
  }
}

/** Résumé lisible avant d'ajouter les lignes manquantes. */
export function resumeSauvegarde(s: Sauvegarde): { table: string; lignes: number }[] {
  return s.tables.map((t) => ({ table: t.table, lignes: t.lignes.length }));
}

export function totalLignes(s: Sauvegarde): number {
  return s.tables.reduce((n, t) => n + t.lignes.length, 0);
}

/** Nom de fichier de sauvegarde horodaté (seconde près : deux dumps/jour). */
export function nomFichierSauvegarde(clientNom: string, date = new Date()): string {
  const base = clientNom
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();
  const horo = date.toISOString().replace(/[:.]/g, "-").slice(0, 19);
  return `patisgest-sauvegarde-${base || "etablissement"}-${horo}.json`;
}