import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { Role } from "./permissions.ts";

export const OWNER_SWITCH_COOKIE = "patisgest_owner_act_as";

export type OwnerSwitchTarget = {
  ownerAuthUserId: string;
  clientId: string;
  targetRole: Exclude<Role, "proprietaire">;
  targetEmail: string;
  targetNom: string;
  targetUtilisateurId: string;
  expires: number;
};

let runtimeFallbackSecret: string | null = null;

function resolveSigningSecret(explicitSecret?: string): string {
  const candidate =
    explicitSecret ??
    process.env.PATISGEST_OWNER_SWITCH_SECRET;
  if (candidate && candidate.length >= 16) return candidate;
  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "PATISGEST_OWNER_SWITCH_SECRET doit être défini en production (16 caractères minimum).",
    );
  }
  if (!runtimeFallbackSecret) {
    runtimeFallbackSecret = randomBytes(32).toString("hex");
  }
  return runtimeFallbackSecret;
}

/**
 * Signe un jeton d'accès direct Propriétaire → compte Labo ou Vendeur
 * de son propre établissement. Vérifié exclusivement côté serveur.
 */
export function signOwnerSwitchToken(
  payload: OwnerSwitchTarget,
  secret?: string,
): string {
  const key = resolveSigningSecret(secret);
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = createHmac("sha256", key).update(encoded).digest("hex");
  return `${encoded}.${sig}`;
}

export function verifyOwnerSwitchToken(
  token: string | undefined | null,
  expectedOwnerAuthUserId: string,
  expectedClientId: string,
  nowMs: number = Date.now(),
  secret?: string,
): OwnerSwitchTarget | null {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  let key: string;
  try {
    key = resolveSigningSecret(secret);
  } catch {
    return null;
  }
  const expectedSig = createHmac("sha256", key).update(encoded).digest("hex");
  const a = Buffer.from(sig, "utf8");
  const b = Buffer.from(expectedSig, "utf8");
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;

  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf8"),
    ) as Partial<OwnerSwitchTarget>;
    if (
      parsed.ownerAuthUserId !== expectedOwnerAuthUserId ||
      parsed.clientId !== expectedClientId ||
      (parsed.targetRole !== "labo" && parsed.targetRole !== "vendeur") ||
      typeof parsed.targetEmail !== "string" ||
      typeof parsed.targetNom !== "string" ||
      typeof parsed.targetUtilisateurId !== "string" ||
      typeof parsed.expires !== "number" ||
      parsed.expires <= nowMs
    ) {
      return null;
    }
    return parsed as OwnerSwitchTarget;
  } catch {
    return null;
  }
}
