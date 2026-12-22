import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { getMasterSession } from "@/lib/master-auth";
import { runOfflineDisconnectAlerts } from "@/lib/connectivite-cron";
import { createAdminClient } from "@/lib/supabase/admin";
import { logIgnoredError } from "@/lib/safe-error";

export const dynamic = "force-dynamic";

function checkCronSecret(request: Request): boolean {
  const secret = process.env.CRON_SECRET ?? "";
  if (!secret || secret.length < 12) return false;
  const auth = request.headers.get("authorization") ?? "";
  const headerSecret = request.headers.get("x-cron-secret") ?? "";
  const candidate = auth.startsWith("Bearer ") ? auth.slice(7).trim() : headerSecret.trim();
  if (!candidate) return false;
  const a = Buffer.from(candidate, "utf8");
  const b = Buffer.from(secret, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

async function handle(request: Request, allowMasterCookie: boolean) {
  const isCron = checkCronSecret(request);
  const master = isCron || !allowMasterCookie ? null : await getMasterSession();
  if (!isCron && !master) {
    return NextResponse.json(
      { erreur: "Non autorisé." },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    );
  }
  const summary = await runOfflineDisconnectAlerts();
  let purge: Record<string, unknown> | null = null;
  try {
    const admin = createAdminClient();
    if (admin) {
      const { data, error } = await admin.rpc("patisgest_purger_tables_techniques");
      if (!error && data && typeof data === "object") {
        purge = data as Record<string, unknown>;
      } else if (error) {
        logIgnoredError("cron-connectivite:purge", error);
      }
    }
  } catch (err) {
    logIgnoredError("cron-connectivite:purge-exception", err);
  }
  return NextResponse.json(
    purge ? { ...summary, purge } : summary,
    { status: summary.ok ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
}

/** GET réservé au planificateur CRON (secret requis, jamais de cookie pour éviter tout CSRF). */
export async function GET(request: Request) {
  return handle(request, false);
}

/** POST accepte le secret CRON ou une session Master authentifiée. */
export async function POST(request: Request) {
  return handle(request, true);
}
