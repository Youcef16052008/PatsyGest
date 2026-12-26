/**
 * Garde-fou serveur centralisé — contexte d'autorisation pour les actions server.
 *
 * Regroupe le schéma répété « session + permission d'écriture » afin d'éviter
 * la duplication dans chaque action. Le message d'erreur est celui déjà
 * attendu par le contrat utilisateur et les tests de rôles.
 */

import { getSessionContext, type SessionContext } from "./auth";
import { canWrite } from "./permissions";

export const ERREUR_ACCES_REFUSE = "Accès refusé : rôle propriétaire ou laboratoire requis.";

export type AuthorizedContext =
  | { ok: true; ctx: SessionContext }
  | { ok: false; erreur: string };

/**
 * Vérifie la session serveur et la permission d'écriture.
 * Retourne `{ ok: false, erreur }` si la session est absente ou le rôle
 * non autorisé (propriétaire / laboratoire), sinon `{ ok: true, ctx }`.
 */
export async function requireAuthorizedContext(): Promise<AuthorizedContext> {
  const ctx = await getSessionContext();
  if (!ctx || !canWrite(ctx.role)) {
    return { ok: false, erreur: ERREUR_ACCES_REFUSE };
  }
  return { ok: true, ctx };
}
