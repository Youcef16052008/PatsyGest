"use client";

import { useActionState, useState } from "react";
import Link from "next/link";
import { analyserSauvegarde, confirmerRestauration, type RestaurationState } from "@/lib/actions-restauration";
import { MAX_OCTETS_ACTION_SAUVEGARDE, MAX_OCTETS_RESTAURATION, TABLES_EXCLUES } from "@/lib/sauvegarde";

const btn = "rounded-lg bg-violet-700 px-4 py-2 text-sm font-bold text-white disabled:opacity-50";
const btnGhost = "rounded-lg border border-slate-300 px-3 py-2 text-sm font-bold text-slate-700 disabled:opacity-50";
const input = "mt-1 w-full rounded-lg border border-slate-300 p-2 text-sm disabled:opacity-50";

type ResultatFichier = { fichier: File; etat: RestaurationState };

function useActionFichier(action: typeof analyserSauvegarde, fichier: File | null, erreurEnvoi: string) {
  const [resultat, soumettre, pending] = useActionState<ResultatFichier | null, FormData>(
    async (_prev, formData) => {
      if (!fichier) return null;
      formData.set("fichier", fichier);
      try {
        return { fichier, etat: await action({}, formData) };
      } catch {
        return { fichier, etat: { erreur: erreurEnvoi } };
      }
    },
    null,
  );
  // Le résultat d'un envoi ne concerne que le fichier effectivement soumis.
  return { etat: resultat?.fichier === fichier ? resultat.etat : null, soumettre, pending };
}

/** US-15.2 — analyser d'abord, réexpédier le même fichier pour confirmer. */
export default function SauvegardePanel() {
  // Sélecteur hors des deux formulaires : React peut les réinitialiser après
  // l'envoi sans effacer le fichier, gardé en mémoire le temps de la page.
  const [fichier, setFichier] = useState<File | null>(null);
  const [confirmation, setConfirmation] = useState("");
  const { etat: analyse, soumettre: analyser, pending: enAnalyse } = useActionFichier(
    analyserSauvegarde, fichier,
    "Impossible d’analyser le fichier. Vérifiez votre connexion et réessayez.",
  );
  const analyseValide = !!analyse?.analyse && !enAnalyse;
  const { etat: restau, soumettre: restaurer, pending: enRestau } = useActionFichier(
    confirmerRestauration, analyseValide ? fichier : null,
    "Résultat non confirmé. Vérifiez l’état des données avant de réessayer : une restauration partielle peut avoir eu lieu.",
  );
  const enCours = enAnalyse || enRestau;
  /* Deux canaux : Server Actions jusqu’à 4 Mio, puis la route dédiée jusqu’à 16 Mio.
     L’analyse est facultative sur la route ; seule la confirmation autorise une écriture. */
  const tropVolumineux = (fichier?.size ?? 0) > MAX_OCTETS_ACTION_SAUVEGARDE;
  const parRoute = tropVolumineux;
  const tropGrosPourLaRoute = (fichier?.size ?? 0) > MAX_OCTETS_RESTAURATION;
  const [routeEnCours, setRouteEnCours] = useState(false);
  const [routeEtat, setRouteEtat] = useState<RestaurationState | null>(null);

  async function restaurerParRoute(mode: "analyser" | "confirmer" = "confirmer") {
    if (!fichier || tropGrosPourLaRoute || (mode === "confirmer" && confirmation.trim().toUpperCase() !== "RESTAURER")) return;
    setRouteEtat(null);
    setRouteEnCours(true);
    try {
      const form = new FormData();
      form.set("mode", mode); form.set("fichier", fichier);
      if (mode === "confirmer") form.set("confirmation", confirmation.trim().toUpperCase());
      const reponse = await fetch("/api/sauvegarde/restaurer", {
        method: "POST",
        headers: { "X-Patisgest-Restore-Confirmation": mode === "confirmer" ? confirmation.trim().toUpperCase() : "" },
        body: form,
        cache: "no-store",
      });
      const corps: unknown = await reponse.json().catch(() => null);
      const lisible = (corps ?? {}) as {
        erreur?: unknown;
        insere?: Record<string, number> | { table: string; lignes: number }[];
        ignore?: Record<string, number>;
      };
      if (!reponse.ok) {
        setRouteEtat({
          erreur:
            typeof lisible.erreur === "string" && lisible.erreur
              ? lisible.erreur
              : "Restauration interrompue. Vérifiez l'état des données avant de réessayer.",
        });
        return;
      }
      if (mode === "analyser") {
        const donnees = lisible as { analyse?: { table: string; lignes: number }[]; total?: number; succes?: string };
        if (!Array.isArray(donnees.analyse)) { setRouteEtat({ erreur: "Analyse non confirmée. Réessayez." }); return; }
        setRouteEtat({ analyse: donnees.analyse, total: donnees.total, succes: donnees.succes });
        return;
      }
      const insere = Array.isArray(lisible.insere) ? lisible.insere : Object.entries(lisible.insere ?? {}).map(([table, lignes]) => ({ table, lignes }));
      const total = insere.reduce((n, i) => n + i.lignes, 0);
      const ignorees = Object.keys(lisible.ignore ?? {});
      setRouteEtat({
        insere,
        total,
        succes:
          `Restauration terminée : ${total} ligne(s) réinsérée(s)` +
          (ignorees.length > 0
            ? ` · ${ignorees.length} table(s) déjà présente(s) ignorée(s) (${ignorees.join(", ")}).`
            : "."),
      });
      setFichier(null);
      setConfirmation("");
    } catch {
      setRouteEtat({ erreur: "Serveur inaccessible : restauration non confirmée. Vérifiez vos données avant de réessayer." });
    } finally {
      setRouteEnCours(false);
    }
  }

  return (
    <section className="mb-6 rounded-2xl border bg-white p-5">
      <h2 className="mb-1 font-bold">Sauvegarde &amp; restauration</h2>
      <p className="mb-3 text-xs text-slate-500">
        Export JSON partiel réservé au propriétaire. Les comptes, droits et données d’équipe ne sont pas
        restaurés : ce fichier ne remplace pas une sauvegarde complète de la base et d’Auth.
        Les tables sont lues successivement, sans instantané transactionnel : des changements pendant l’export peuvent le rendre incohérent.
      </p>

      <Link href="/api/sauvegarde" prefetch={false} className={`${btn} inline-block`}>
        ⬇ Télécharger l’export partiel
      </Link>

      <details className="mt-5 rounded-xl border border-slate-200 p-3">
        <summary className="cursor-pointer text-sm font-bold text-slate-700">Restaurer une sauvegarde…</summary>

        <div className="mt-3 space-y-3">
          <label className="block text-xs font-semibold text-slate-600">
            Fichier de sauvegarde (.json)
            <input type="file" accept="application/json,.json" disabled={enCours || routeEnCours}
              onChange={(e) => {
                setFichier(e.currentTarget.files?.[0] ?? null);
                setConfirmation("");
                setRouteEtat(null);
              }}
              className={input} />
          </label>
          {fichier && (
            <p className="text-xs text-slate-500">
              {fichier.name} · {(fichier.size / 1024).toFixed(1)} Ko
            </p>
          )}
          {tropVolumineux && !tropGrosPourLaRoute && (
            <p className="text-xs text-amber-700">
              Fichier de plus de 4 Mio : il sera traité par la route dédiée (16 Mio maximum). L’aperçu est facultatif ; l’écriture exige toujours une confirmation explicite.
            </p>
          )}
          {tropGrosPourLaRoute && <p role="alert" className="text-sm text-red-700">Fichier trop volumineux (16 Mio maximum).</p>}

          {parRoute ? (
            <div className="rounded-lg bg-slate-50 p-3 text-xs text-slate-600">
              <p className="font-bold text-slate-700">Restauration directe (fichier volumineux)</p>
              <p className="mt-1">
                Vous pouvez analyser le fichier, puis taper <b>RESTAURER</b> pour autoriser l’écriture. Aucune donnée n’est restaurée pendant l’analyse.
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <button type="button" disabled={routeEnCours || tropGrosPourLaRoute} onClick={() => void restaurerParRoute("analyser")} className={btnGhost}>1. Analyser le fichier (facultatif)</button>
                <input
                  name="confirmation-route"
                  value={confirmation}
                  onChange={(e) => setConfirmation(e.target.value)}
                  placeholder="RESTAURER"
                  disabled={routeEnCours}
                  className={input + " max-w-48"}
                  aria-label="Confirmation de restauration"
                />
                <button
                  type="button"
                  disabled={routeEnCours || tropGrosPourLaRoute || confirmation.trim().toUpperCase() !== "RESTAURER"}
                  onClick={() => void restaurerParRoute()}
                  className={btn}
                >
                  {routeEnCours ? "Restauration…" : "Restaurer ce fichier"}
                </button>
              </div>
              {routeEtat?.analyse && <p role="status" className="mt-2">Contenu du fichier ({routeEtat.total} ligne(s)) : {routeEtat.analyse.filter(i => i.lignes > 0).map(i => `${i.table} : ${i.lignes}`).join(" · ") || "aucune ligne"}</p>}
              {routeEtat?.erreur && <p role="alert" className="mt-2 text-sm text-red-700">{routeEtat.erreur}</p>}
              {routeEtat?.succes && <p role="status" className="mt-2 text-sm text-emerald-700">{routeEtat.succes}</p>}
              {routeEtat?.insere && routeEtat.insere.length > 0 && (
                <ul className="mt-1 grid gap-x-4 text-slate-500 sm:grid-cols-2">
                  {routeEtat.insere.map((i) => <li key={i.table}>{i.table} : {i.lignes} ligne(s)</li>)}
                </ul>
              )}
            </div>
          ) : (
          <>
          <form action={analyser} onSubmit={() => setConfirmation("")}>
            <button type="submit" disabled={!fichier || enCours} className={btnGhost}>
              {enAnalyse ? "Analyse…" : "1. Analyser le fichier"}
            </button>
          </form>

          {!enAnalyse && analyse?.erreur && <p role="alert" className="text-sm text-red-700">{analyse.erreur}</p>}
          {analyseValide && (
            <div className="rounded-lg bg-slate-50 p-3 text-xs">
              <p role="status" className="font-bold text-slate-700">Contenu du fichier ({analyse?.total} ligne(s)) :</p>
              <ul className="mt-1 grid gap-x-4 sm:grid-cols-2">
                {analyse?.analyse?.filter((a) => a.lignes > 0).map((a) => (
                  <li key={a.table}>{a.table} : {a.lignes}</li>
                ))}
              </ul>
              <p className="mt-2 text-slate-500">
                La restauration <b>ajoute</b> des lignes et ne supprime rien. Selon la version de la base,
                une collision peut faire ignorer toute une table ou refuser la restauration. Ne l’utilisez
                pas comme procédure de retour arrière complet.
              </p>
            </div>
          )}

          <form action={restaurer} className="space-y-2 border-t border-slate-200 pt-3">
            <label className="block text-xs font-semibold text-slate-600">
              Tapez <b>RESTAURER</b> pour confirmer
              <input name="confirmation" value={confirmation} onChange={(e) => setConfirmation(e.target.value)}
                placeholder="RESTAURER" disabled={!analyseValide || enCours} className={input} />
            </label>
            {!analyseValide && !enAnalyse && <p className="text-xs text-slate-500">Analysez le fichier avant de confirmer.</p>}
            <button type="submit"
              disabled={!analyseValide || enCours || confirmation.trim().toUpperCase() !== "RESTAURER"}
              className={btn}>
              {enRestau ? "Restauration…" : "2. Confirmer la restauration"}
            </button>
          </form>

          {!enRestau && restau?.erreur && <p role="alert" className="text-sm text-red-700">{restau.erreur}</p>}
          {!enRestau && restau?.succes && <p role="status" className="text-sm text-emerald-700">{restau.succes}</p>}
          {!enRestau && restau?.insere && restau.insere.length > 0 && (
            <ul className="text-xs text-slate-500">
              {restau.insere.map((i) => <li key={i.table}>{i.table} : {i.lignes} ligne(s)</li>)}
            </ul>
          )}
          </>
          )}
        </div>
      </details>

      <div className="mt-3 text-xs text-slate-500">
        <p>Non inclus dans le fichier :</p>
        <ul>{TABLES_EXCLUES.map((e) => <li key={e.table}>{e.table} : {e.raison}.</li>)}</ul>
      </div>
    </section>
  );
}
