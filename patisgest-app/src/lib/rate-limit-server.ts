import { headers } from "next/headers";
import {
  extractClientIpFromHeaders,
  type RateLimitDecision,
  type createRateLimiter,
} from "./rate-limit";
import { logIgnoredError } from "./safe-error";
import { createAdminClient } from "./supabase/admin";

type MemoryLimiter = ReturnType<typeof createRateLimiter>;

const RPC_ABSENTE = new Set(["42883", "PGRST202"]);

export async function getRequestClientIp(): Promise<string> {
  try {
    return extractClientIpFromHeaders(await headers());
  } catch {
    return "unknown";
  }
}

/**
 * Consomme un jeton de limitation de débit dans PostgreSQL (`patisgest_rate_limit_check`,
 * migration 68) afin de bloquer les attaques par force brute même en déploiement
 * serverless multi-instances. En production Supabase, une panne ou une configuration absente bloque les tentatives ;
 * le repli mémoire est réservé aux environnements de développement/démo sans base.
 */
export async function consumePersistentRateLimit(
  bucket: string,
  limit: number,
  windowSeconds: number,
  fallbackLimiter: MemoryLimiter,
): Promise<RateLimitDecision> {
  const cleanBucket = bucket.trim().slice(0, 180);
  if (!cleanBucket) {
    return { allowed: false, remaining: 0, retryAfterMs: 60_000 };
  }

  const onFailure = () => process.env.NODE_ENV === "production" && Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL)
    ? { allowed: false, remaining: 0, retryAfterMs: 60_000 }
    : fallbackLimiter.consume(cleanBucket);

  try {
    const admin = createAdminClient();
    if (!admin) return onFailure();
    const { data, error } = await admin.rpc("patisgest_rate_limit_check", {
      p_bucket: cleanBucket,
      p_limit: Math.max(1, Math.floor(limit)),
      p_window_seconds: Math.max(1, Math.floor(windowSeconds)),
    });
    if (error) {
      if (typeof error.code === "string" && RPC_ABSENTE.has(error.code)) {
        return onFailure();
      }
      logIgnoredError("rate-limit-server:check", error);
      return onFailure();
    }
    const row = (data ?? {}) as {
      ok?: boolean;
      remaining?: number;
      retry_after_sec?: number;
    };
    if (typeof row.ok !== "boolean") return onFailure();
    const allowed = row.ok;
    const remaining = Math.max(0, Number(row.remaining ?? 0) || 0);
    const retryAfterSec = Math.max(0, Number(row.retry_after_sec ?? 0) || 0);
    return {
      allowed,
      remaining,
      retryAfterMs: allowed ? 0 : Math.max(1_000, retryAfterSec * 1_000),
    };
  } catch (err) {
    logIgnoredError("rate-limit-server:check", err);
    return onFailure();
  }
}

export async function resetPersistentRateLimit(
  bucket: string,
  fallbackLimiter: MemoryLimiter,
): Promise<void> {
  const cleanBucket = bucket.trim().slice(0, 180);
  if (!cleanBucket) return;

  fallbackLimiter.reset(cleanBucket);

  try {
    const admin = createAdminClient();
    if (!admin) return;
    const { error } = await admin.rpc("patisgest_rate_limit_reset", {
      p_bucket: cleanBucket,
    });
    if (error && !(typeof error.code === "string" && RPC_ABSENTE.has(error.code))) {
      logIgnoredError("rate-limit-server:reset", error);
    }
  } catch (err) {
    logIgnoredError("rate-limit-server:reset", err);
  }
}
