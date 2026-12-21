/**
 * Messages d'erreur Postgres → message utilisateur (Sprint 6, durcissement).
 *
 * Deux familles très différentes arrivent du driver Supabase :
 *
 *  1. **Nos propres messages métier** — `raise exception 'Conversion d unite
 *     manquante : g -> kg (MP-FAR).'` remontés en code `P0001`. Ils sont écrits
 *     en français, sans nom de table : ils doivent être affichés tels quels,
 *     c'est ce qui aide l'utilisateur à corriger sa saisie.
 *
 *  2. **Erreurs techniques** — `duplicate key value violates unique constraint
 *     "ofs_client_ref_uniq"`, `permission denied for table parametres_couts`,
 *     `relation "public.x" does not exist`… Elles exposent le schéma, les noms
 *     de contraintes et parfois des fragments de données. Elles ne doivent
 *     jamais atteindre l'écran : on affiche un message générique et on garde le
 *     détail en console pour le support.
 *
 * Pur et testable.
 */

export type ErreurBase = { code?: string | null; message?: string | null } | null | undefined;

/** Code Postgres des exceptions levées par nos `raise exception` (plpgsql). */
export const CODE_METIER = "P0001";

/** Vrai si l'erreur vient de notre code métier (message affichable). */
const MOTIFS_TECHNIQUES_P0001 = /(?:\b(?:sql|schema|relation|table|column|constraint|function|uuid|tenant|query|select|insert|update|delete|detail|hint)\b|public\.|auth\.|\b(p_client|p_site|client_id|site_id)\b|violates|duplicate key|\bstack\b)/i;

/** N’affiche que des exceptions métier courtes, lisibles et sans détail de schéma. */
export function estErreurMetier(e: ErreurBase): boolean {
  const message = typeof e?.message === "string" ? e.message.trim() : "";
  return !!e && e.code === CODE_METIER && message.length > 0 && message.length <= 240 && !MOTIFS_TECHNIQUES_P0001.test(message);
}

/**
 * Message à afficher. `contexte` est le préfixe métier (« Vente refusée »).
 * Renvoie `${contexte} : <message métier>` pour P0001, sinon un message
 * générique qui indique à l'utilisateur quoi faire.
 */
export function messageUtilisateur(e: ErreurBase, contexte: string): string {
  if (estErreurMetier(e)) return `${contexte} : ${(e!.message as string).trim()}`;
  const code = e?.code ?? "";
  // Cas nommé avant le générique : l’utilisateur doit savoir QUOI corriger.
  // « Vérifiez la saisie » ne dit pas qu’il vient de saisir deux fois le même
  // numéro d’arrivage, et c’est pourtant la seule chose à faire.
  if (code === "23505" && (e?.message ?? "").includes("lots_reception_unique")) {
    return `${contexte} : ce numéro d’arrivage existe déjà pour ce produit. Modifiez l’arrivage existant ou changez de numéro.`;
  }
  if (code === "23505" || code === "23514" || code === "23503") {
    // Violation d’unicité / de contrainte / clé étrangère : déjà gérée en amont
    // par nos fonctions métier, donc ici c’est un cas limite de concurrence.
    return `${contexte} : cette information existe déjà ou n’est pas autorisée. Vérifiez votre saisie et réessayez.`;
  }
  if (code === "23502") {
    // NOT NULL : typiquement une sauvegarde incomplète ou un fichier édité.
    return `${contexte} : il manque une information obligatoire. Vérifiez les champs remplis.`;
  }
  if (code === "42501") {
    // Droits insuffisants : le commerçant n’a pas à lire « permission denied ».
    return `${contexte} : vous n’avez pas accès à cette action. Prévenez le patron.`;
  }
  if (code === "42P01" || code === "42703") {
    // Objet absent = déploiement partiel de notre côté, pas une faute du client.
    return `${contexte} : cette option est en cours d’activation sur votre compte. Contactez le support PâtisGest.`;
  }
  // S13-F001 : trois situations très différentes étaient fusionnées dans le
  // même message « impossible de joindre la base », y compris une session
  // expirée (l’utilisateur cherchait alors un problème réseau inexistant).
  if (code === "PGRST301") {
    return `${contexte} : votre session a expiré. Reconnectez-vous puis réessayez.`;
  }
  if (code === "PGRST116") {
    return `${contexte} : l’élément demandé est introuvable. Rechargez la page puis réessayez.`;
  }
  if (code === "" || code === "PGRST000" || code === "PGRST001" || code === "08006" || code === "57014") {
    return `${contexte} : pas de connexion internet pour le moment. Réessayez dans un instant.`;
  }
  return `${contexte} : impossible d’enregistrer pour le moment. Réessayez dans un instant ou appelez le support.`;
}

/** Détail technique pour les logs serveur (jamais renvoyé à l'écran). */
export function detailTechnique(e: ErreurBase): string {
  return `${e?.code ?? "sans-code"} ${e?.message ?? "sans message"}`.trim();
}

/** Garder l’opération en file quand le résultat de l’écriture reste inconnu. */
export function echecHttpReessayable(status: number): boolean {
  // 408 = le serveur a renoncé avant la réponse : l'ordre d'écriture reste
  // inconnu, exactement comme un 0 (réseau coupé). Le sortir de la file
  // reviendrait à perdre silencieusement une vente (S13-F001).
  return status === 0 || status === 401 || status === 408 || status === 429 || status >= 500;
}
