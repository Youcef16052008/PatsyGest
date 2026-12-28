import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { headers } from "next/headers";
import { createRateLimiter, extractClientIpFromHeaders } from "@/lib/rate-limit";
import { createClient } from "@supabase/supabase-js";
import { previewBloqueeCourante } from "@/lib/preview-guard";
import { admissionServiceRolePilote } from "@/lib/preview-service-key";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Suivi de votre gâteau — PâtisGest", robots: { index: false, follow: false }, referrer: "no-referrer" };
const limiter = createRateLimiter({ maxAttempts: 30, windowMs: 60_000 });
const STATUS: Record<string, { label: string; step: number }> = {
  devis: { label: "Votre demande a été reçue", step: 0 }, acompte: { label: "Réservation enregistrée", step: 0 },
  confirme: { label: "Votre gâteau est en préparation", step: 1 }, produit: { label: "Votre gâteau est prêt", step: 2 }, livre: { label: "Commande remise · merci !", step: 3 }, annule: { label: "Commande annulée", step: -1 },
};
/** Visiteur anonyme : projection serveur uniquement, sans table cakes ni session propriétaire. */
export default async function CakeTrackingPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  if (!/^[a-f0-9]{32}$/.test(code)) notFound();
  let order: { statut: string; dateEvent: string; nbParts: number } | null = null;
  let unavailable = false;
  // La clé privilégiée reste dans ce Server Component, jamais dans un bundle client.
  // Le RPC est révoqué à anon/authenticated pour imposer ce passage borné.
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const allowed = limiter.consume(extractClientIpFromHeaders(await headers())).allowed;
  if (!allowed || !url || !key || previewBloqueeCourante() || !admissionServiceRolePilote(process.env.VERCEL_ENV, process.env.PATISGEST_ISOLATED_TEST_BUILD, key)) unavailable = true;
  else {
    try {
      const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }, global: { fetch: (input, init) => fetch(input, { ...init, cache: "no-store", signal: AbortSignal.timeout(7000) }) } });
      const { data, error } = await db.rpc("suivi_gateaux_public", { p_code: code });
      unavailable = Boolean(error);
      if (!error && data && typeof data === "object" && typeof data.statut === "string") order = { statut: data.statut, dateEvent: String(data.dateEvent), nbParts: Number(data.nbParts) };
    } catch { unavailable = true; }
  }
  if (!unavailable && !order) notFound();
  const state = order ? STATUS[order.statut] ?? { label: "Réservation en cours de traitement", step: 0 } : null;
  return <main className="mx-auto flex min-h-[80dvh] max-w-lg flex-col justify-center px-5 py-12"><section className="rounded-3xl border bg-white p-7 shadow-sm"><p className="text-xs font-bold uppercase tracking-widest text-amber-800">PâtisGest · suivi de commande</p><h1 className="my-4 text-3xl font-bold text-stone-900">{unavailable ? "Suivi momentanément indisponible" : state?.label}</h1>{unavailable ? <p className="text-sm text-stone-600">Réessayez un peu plus tard ou contactez directement votre pâtisserie. Aucun renseignement personnel n’est affiché sur cette page.</p> : <><p className="text-stone-600">Retrait prévu le {order!.dateEvent} · {order!.nbParts} parts</p>{state!.step >= 0 && <ol className="mt-7 space-y-4">{["Réservation reçue", "Préparation au laboratoire", "Prêt à retirer", "Commande remise"].map((label, i) => <li key={label} aria-current={state!.step === i ? "step" : undefined} className={`flex items-center gap-3 rounded-xl border px-4 py-3 ${i <= state!.step ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "text-stone-400"}`}><span aria-hidden="true">{i <= state!.step ? "✓" : "○"}</span>{label}</li>)}</ol>}</>}<p className="mt-7 border-t pt-4 text-xs text-stone-500">Lien personnel à conserver : il n’affiche ni nom, ni téléphone, ni adresse, ni prix. Les étapes reflètent les validations de votre pâtisserie.</p></section></main>;
}
