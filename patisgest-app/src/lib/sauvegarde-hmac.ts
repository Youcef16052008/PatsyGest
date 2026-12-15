import { createHmac, timingSafeEqual } from "node:crypto";
import { canonique, type Sauvegarde } from "./sauvegarde.ts";
import { VERSION_SCHEMA_REQUISE } from "./schema-version.ts";

export const PREFIXE_SIGNATURE_HMAC = "hmac-sha256:";
const MIN_SECRET_LENGTH = 16;
const MIN_PRODUCTION_SECRET_LENGTH = 32;

function longueurMinimaleSecret(): number {
  return process.env.NODE_ENV === "production" || process.env.VERCEL_ENV === "production"
    ? MIN_PRODUCTION_SECRET_LENGTH
    : MIN_SECRET_LENGTH;
}

/**
 * Résout le secret serveur HMAC pour la signature des sauvegardes (RT-08).
 * Jamais exposé côté client (`NEXT_PUBLIC_*` interdit).
 */
export function resoudreSecretHmacSauvegarde(overrideSecret?: string): string | null {
  const raw = (overrideSecret ?? process.env.BACKUP_HMAC_SECRET ?? "").trim();
  if (raw.length >= longueurMinimaleSecret()) return raw;
  return null;
}

/** Construit la charge canonique signée (lie client_id, format, version, schema_version et tables). */
export function chargeCanoniqueHmac(dump: Sauvegarde, schemaVersion?: number): string {
  return canonique({
    format: dump.format,
    version: dump.version,
    schema_version: schemaVersion ?? dump.schema_version ?? VERSION_SCHEMA_REQUISE,
    client_id: dump.client_id,
    tables: dump.tables,
  });
}

/** Calcule le condensat hexadécimal HMAC-SHA256 d'une sauvegarde. */
export function calculerSignatureHmacSauvegarde(
  dump: Sauvegarde,
  secret: string,
  schemaVersion?: number,
): string {
  if (!secret || secret.trim().length < longueurMinimaleSecret()) {
    throw new Error(`BACKUP_HMAC_SECRET absent ou trop court (${longueurMinimaleSecret()} caractères minimum).`);
  }
  const digest = createHmac("sha256", secret.trim())
    .update(chargeCanoniqueHmac(dump, schemaVersion), "utf8")
    .digest("hex");
  return `${PREFIXE_SIGNATURE_HMAC}${digest}`;
}

/** Retourne une copie signée de la sauvegarde prête pour l'export HTTP. */
export function signerSauvegardeHmac(
  dump: Sauvegarde,
  secret: string,
  schemaVersion: number = VERSION_SCHEMA_REQUISE,
): Sauvegarde {
  const withSchema: Sauvegarde = {
    ...dump,
    schema_version: schemaVersion,
  };
  return {
    ...withSchema,
    signature_hmac: calculerSignatureHmacSauvegarde(withSchema, secret, schemaVersion),
  };
}

/**
 * Vérification cryptographique stricte AVANT toute analyse ou appel SQL `restaurer_sauvegarde` (RT-08) :
 *  1. `dump.client_id` doit correspondre exactement au `clientId` authentifié.
 *  2. `dump.signature_hmac` doit être présent au format `hmac-sha256:<64 hex>`.
 *  3. Comparaison en temps constant (`timingSafeEqual`) contre le HMAC recalculé.
 */
export function verifierSignatureHmacSauvegarde(
  dump: Sauvegarde,
  expectedClientId: string,
  secret: string | null,
): { ok: true } | { ok: false; erreur: string } {
  if (!expectedClientId || dump.client_id !== expectedClientId) {
    return {
      ok: false,
      erreur: "Cette sauvegarde appartient à un autre établissement : restauration interdite.",
    };
  }
  if (!secret || secret.trim().length < longueurMinimaleSecret()) {
    return {
      ok: false,
      erreur: "Clé serveur BACKUP_HMAC_SECRET non configurée : restauration bloquée par sécurité.",
    };
  }
  const provided = typeof dump.signature_hmac === "string" ? dump.signature_hmac.trim() : "";
  if (!provided.startsWith(PREFIXE_SIGNATURE_HMAC)) {
    return {
      ok: false,
      erreur: "Signature cryptographique HMAC absente ou invalide : fichier refusé.",
    };
  }
  const expected = calculerSignatureHmacSauvegarde(dump, secret, dump.schema_version);
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return {
      ok: false,
      erreur: "Signature HMAC invalide : la sauvegarde a été modifiée ou clonée. Restauration refusée.",
    };
  }
  return { ok: true };
}
