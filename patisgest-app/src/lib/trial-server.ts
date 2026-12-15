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
import {
  GRACE_CACHE_ESSAI_MS,
  resoudreStatutEssaiSurTimeout,
  type CachedTrialEntry,
  type ClientTrialStatus,
} from "./trial-timeout-policy";

export {
  GRACE_CACHE_ESSAI_MS,
  resoudreStatutEssaiSurTimeout,
  type CachedTrialEntry,
  type ClientTrialStatus,
};

/*
 * Déduplication par requête HTTP + cache serveur vérifié à grâce bornée (Lot B.2).
 *
 * - En cas de latence ou timeout RPC (> 5 s), on NE déverrouille PAS en fail-open
 *   un compte précédemment connu comme verrouillé ou dont l'essai est expiré :
 *   on réutilise le dernier statut vérifié tant qu'il reste dans la fenêtre de grâce
 *   (15 minutes), et on recalcule l'expiration locale à l'horloge serveur.
 */
const DELAI_RPC_ESSAI_MS = 5_000;
const MAX_CACHE_ENTRIES = 512;

let delaiRpcMs = DELAI_RPC_ESSAI_MS;

const essaisEnVol = new Map<string, Promise<ClientTrialStatus | null>>();
const cacheStatutVerifie = new Map<string, CachedTrialEntry>();

function enregistrerStatutVerifie(cle: string, status: ClientTrialStatus, nowMs = Date.now()): void {
  if (cacheStatutVerifie.size >= MAX_CACHE_ENTRIES && !cacheStatutVerifie.has(cle)) {
    const oldest = cacheStatutVerifie.keys().next().value;
    if (oldest) cacheStatutVerifie.delete(oldest);
  }
  cacheStatutVerifie.set(cle, { status, verifiedAtMs: nowMs });
}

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
    return "anonyme";
  }
}

function lireStatutEssaiBorne(cle: string): Promise<ClientTrialStatus | null> {
  let minuteur: ReturnType<typeof setTimeout> | undefined;
  const rpc = Promise.resolve()
    .then(() => lireStatutEssaiServeur())
    .then((res) => {
      if (res && cle !== "anonyme") enregistrerStatutVerifie(cle, res);
      return res;
    });
  void rpc.catch(() => {});
  const limite = new Promise<ClientTrialStatus | null>((resolve) => {
    minuteur = setTimeout(() => {
      resolve(cle === "anonyme" ? null : resoudreStatutEssaiSurTimeout(null, cacheStatutVerifie.get(cle)));
    }, delaiRpcMs);
  });
  return Promise.race([rpc, limite]).finally(() => {
    if (minuteur !== undefined) clearTimeout(minuteur);
  });
}

async function lireStatutEssaiMemoise(): Promise<ClientTrialStatus | null> {
  const cle = await cleDeRequete();
  if (cle === "anonyme") return lireStatutEssaiBorne(cle);
  const dejaEnVol = essaisEnVol.get(cle);
  if (dejaEnVol) return dejaEnVol;
  const promesse = lireStatutEssaiBorne(cle).then((fresh) => {
    if (cle === "anonyme") return fresh;
    return resoudreStatutEssaiSurTimeout(fresh, cacheStatutVerifie.get(cle));
  }).finally(() => {
    essaisEnVol.delete(cle);
  });
  essaisEnVol.set(cle, promesse);
  return promesse;
}

/** Statut d'essai partagé pour la requête courante (un seul RPC). */
export const lireStatutEssaiPartage: () => Promise<ClientTrialStatus | null> =
  cache(lireStatutEssaiMemoise);

/** Réinitialise la déduplication en vol et le cache vérifié (tests uniquement). */
export function reinitialiserStatutEssaiPartage(delaiTestMs?: number): void {
  essaisEnVol.clear();
  cacheStatutVerifie.clear();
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
