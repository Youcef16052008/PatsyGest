import "server-only";

import { createHash } from "node:crypto";
import { cookies } from "next/headers";
import { cache } from "react";
import { createClient } from "./supabase/server";
import {
  clampTrialDays,
  signTrialLicense,
  type SubscriptionStatus,
  type TrialLicensePayload,
} from "./trial-crypto";

import { resoudreStatutEssaiSurTimeout, type CachedTrialEntry, type ClientTrialStatus } from "./trial-timeout-policy";
export type { ClientTrialStatus } from "./trial-timeout-policy";

/*
 * Déduplication par requête HTTP.
 *
 * Le layout a besoin du statut complet (jeton signé pour le client) et la
 * garde de session n'a besoin que de `verrouille` : les deux doivent partager
 * UN SEUL appel RPC par requête, sinon chaque page en déclencherait deux ou
 * trois.
 *
 * Deux mécanismes complémentaires :
 *  • `cache()` de React — vrai périmètre « requête » sous Next (RSC, actions,
 *    routes). Hors rendu React, la fonction s'exécute simplement sans cache :
 *    jamais d'erreur, seulement moins d'économies.
 *  • déduplication en vol PAR ÉTABLISSEMENT — deux appels simultanés du même
 *    compte dans le même tick partagent la même promesse, cache React ou pas
 *    (utile en test et hors rendu). Deux comptes ne se partagent jamais.
 *
 * Sur panne : repli borné par session, sans effacer un verrou connu.
 * Sans cache identifié, le contrat historique retourne null. La garde auth
 * conserve son comportement existant : ce changement n'est pas un verrou
 * fail-closed global et ne modifie pas le mode gratuit.
 */
const DELAI_RPC_ESSAI_MS = 5_000;
let delaiRpcMs = DELAI_RPC_ESSAI_MS;

/**
 * S16-F002 : la déduplication en vol était UNE variable de module, donc
 * partagée par tous les établissements. Deux requêtes simultanées de deux
 * comptes distincts hors rendu React (route handler, action, test) recevaient
 * la même promesse : le second client lisait le statut du premier.
 *
 * La clé est le condensat du cookie de session Supabase : deux comptes ne
 * partagent jamais une lecture, un même compte n'en fait qu'une.
 */
const essaisEnVol = new Map<string, Promise<ClientTrialStatus | null>>();
// Cache serveur best-effort, non durable, borné pour éviter une fuite mémoire.
const derniersStatuts = new Map<string, CachedTrialEntry>();
const MAX_STATUTS_CACHES = 500;

async function cleDeRequete(): Promise<string> {
  try {
    const store = await cookies();
    const jeton = store
      .getAll()
      .filter((cookie) => /^sb-.*-auth-token(?:\.\d+)?$/.test(cookie.name))
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((cookie) => `${cookie.name}=${cookie.value}`)
      .join("|");
    if (!jeton) return "anonyme";
    return createHash("sha256").update(jeton).digest("hex").slice(0, 32);
  } catch {
    // Hors contexte Next (test, script) : une clé unique suffit.
    return "anonyme";
  }
}

/**
 * Une promesse RPC sans réponse ne doit pas rester partagée par tous les rendus
 * de la requête. Après la borne, on rend `null` au résolveur de repli
 * et on libère la place dans `essaisEnVol` pour l'appel
 * suivant.
 */
function lireStatutEssaiBorne(): Promise<ClientTrialStatus | null> {
  let minuteur: ReturnType<typeof setTimeout> | undefined;
  const rpc = Promise.resolve().then(() => lireStatutEssaiServeur());
  // Le RPC peut rejeter après l'expiration : éviter un rejet non traité.
  void rpc.catch(() => {});
  const limite = new Promise<ClientTrialStatus | null>((resolve) => {
    minuteur = setTimeout(() => resolve(null), delaiRpcMs);
  });
  return Promise.race([rpc, limite]).finally(() => {
    if (minuteur !== undefined) clearTimeout(minuteur);
  });
}

async function lireStatutEssaiMemoise(): Promise<ClientTrialStatus | null> {
  const cle = await cleDeRequete();
  // Sans identité, ne partager ni cache ni promesse RPC entre requêtes.
  if (cle === "anonyme") return lireStatutEssaiBorne();
  const dejaEnVol = essaisEnVol.get(cle);
  if (dejaEnVol) return dejaEnVol;
  const promesse = lireStatutEssaiBorne().then(fresh => {
    const previous = derniersStatuts.get(cle);
    const resolved = resoudreStatutEssaiSurTimeout(fresh, previous);
    if (fresh) {
      derniersStatuts.delete(cle);
      derniersStatuts.set(cle, { status: fresh, verifiedAtMs: Date.now() });
      if (derniersStatuts.size > MAX_STATUTS_CACHES) {
        const oldest = derniersStatuts.keys().next().value;
        if (oldest !== undefined) derniersStatuts.delete(oldest);
      }
    }
    return resolved;
  }).finally(() => { essaisEnVol.delete(cle); });
  essaisEnVol.set(cle, promesse);
  return promesse;
}

/** Statut d'essai partagé pour la requête courante (un seul RPC). */
export const lireStatutEssaiPartage: () => Promise<ClientTrialStatus | null> =
  cache(lireStatutEssaiMemoise);

/**
 * Réinitialise la déduplication en vol (tests uniquement). Le délai peut être
 * réduit pour prouver la borne sans attendre cinq secondes en CI.
 */
export function reinitialiserStatutEssaiPartage(delaiTestMs?: number): void {
  essaisEnVol.clear();
  derniersStatuts.clear();
  delaiRpcMs = Number.isFinite(delaiTestMs) && (delaiTestMs ?? 0) > 0
    ? Math.floor(delaiTestMs!)
    : DELAI_RPC_ESSAI_MS;
}

export async function lireStatutEssaiServeur(): Promise<ClientTrialStatus | null> {
  try {
    const db = await createClient();
    const { data, error } = await db.rpc("lire_statut_essai_client");
    if (error || !data || typeof data !== "object") return null;
    const row = data as Record<string, unknown>;
    const clientId = String(row.client_id ?? "");
    const clientNom = String(row.client_nom ?? "Votre établissement");
    const statutRaw = String(row.statut_abonnement ?? "essai");
    const statutAbonnement: SubscriptionStatus =
      statutRaw === "paye" || statutRaw === "suspendu" ? statutRaw : "essai";
    const essaiDureeJours = clampTrialDays(row.essai_duree_jours);
    const essaiDebutAt = String(row.essai_debut_at ?? new Date().toISOString());
    const essaiFinAt = String(row.essai_fin_at ?? new Date(Date.now() + essaiDureeJours * 86_400_000).toISOString());
    const payeAt = row.paye_at ? String(row.paye_at) : null;
    const licenseVersion = Number(row.license_version ?? 1) || 1;
    const serverNow = String(row.server_now ?? new Date().toISOString());
    const verrouille = Boolean(row.verrouille);
    const utilisateurTelephone = row.utilisateur_telephone ? String(row.utilisateur_telephone) : null;

    const startedAtMs = Date.parse(essaiDebutAt) || Date.now();
    const expiresAtMs = Date.parse(essaiFinAt) || startedAtMs + essaiDureeJours * 86_400_000;
    const nowMs = Date.parse(serverNow) || Date.now();
    const joursRestants =
      statutAbonnement === "paye"
        ? 999
        : Math.max(0, Math.ceil((expiresAtMs - nowMs) / 86_400_000));

    const payload: TrialLicensePayload = {
      clientId,
      clientNom,
      statut: statutAbonnement,
      trialDays: essaiDureeJours,
      startedAtMs,
      expiresAtMs,
      issuedAtMs: nowMs,
      licenseVersion,
    };
    const { token, publicJwk } = signTrialLicense(payload);

    return {
      clientId,
      clientNom,
      statutAbonnement,
      essaiDureeJours,
      essaiDebutAt,
      essaiFinAt,
      payeAt,
      licenseVersion,
      serverNow,
      verrouille,
      joursRestants,
      utilisateurTelephone,
      signedBundle: {
        token,
        publicJwk: Object.fromEntries(Object.entries(publicJwk)),
        payload,
      },
    };
  } catch {
    return null;
  }
}
