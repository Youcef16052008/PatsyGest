"use client";

import { useActionState, useEffect, useState, useSyncExternalStore } from "react";
import { parseClosingInput } from "@/lib/journal-input";
import { useSuitePro } from "./suite-pro-provider";
import {
  ATTENTE_SERVEUR,
  messageAttenteCloture,
  snapshotAttenteClotureNavigateur,
} from "@/lib/file-attente-cloture";
import { chargerSyntheseJourCaisseAction } from "@/lib/actions-caisse";
import { computeDailyCashTruth, withFondInitial, type DailyCashSynthese } from "@/lib/daily-cash-truth";
import { dinars, jourLocal } from "@/lib/workspace-data";
import DrawerCashOutsBar from "./drawer-cashouts-bar";
import EveningZTicketPanel from "./evening-zticket-panel";

type Option = { id: string; label: string };
type Row = {
  articleId: string;
  produit: string;
  vendu: string;
  reporte: string;
  jete: string;
  casse: string;
  offert: string;
};

const emptyRow = (articleId = ""): Row => ({
  articleId,
  produit: "",
  vendu: "",
  reporte: "",
  jete: "",
  casse: "",
  offert: "",
});
const field = "mt-1 w-full rounded-lg border border-slate-300 p-2 text-sm";
const label = "block text-xs font-semibold text-slate-600";
const btn = "rounded-lg bg-violet-700 px-4 py-2 text-sm font-bold text-white disabled:opacity-50";
const flows: { key: keyof Omit<Row, "articleId">; title: string }[] = [
  { key: "produit", title: "Fabriqué" },
  { key: "vendu", title: "Vendu" },
  { key: "reporte", title: "Reporté" },
  { key: "jete", title: "Jeté" },
  { key: "casse", title: "Casse" },
  { key: "offert", title: "Offert" },
];

/**
 * Clôture déclarative en deux volets séparés :
 * 1) Flux produits (6 quantités par produit fini).
 * 2) Tiroir-caisse (DA TTC : fond d'ouverture, espèces comptées, note d'écart) — facultatif.
 */
type DailySaleLite = { siteId: string; date: string; totalTTC: number; modePaiement?: string | null; paiementsDetail?: unknown; venteACredit?: boolean | null; timbreFiscalDa?: number };
export default function ClotureForm({ sites, articles, dailySales, dailySyntheseBySite = {}, syntheseDate }: { sites: Option[]; articles: Option[]; dailySales?: DailySaleLite[]; dailySyntheseBySite?: Record<string, DailyCashSynthese>; syntheseDate?: string }) {
  const suite = useSuitePro();
  const [date, setDate] = useState(jourLocal);
  const [siteId, setSiteId] = useState(sites[0]?.id ?? "");
  const [durable, setDurable] = useState("");
  const [synthese, setSynthese] = useState<DailyCashSynthese | null>(null);
  const [syntheseKey, setSyntheseKey] = useState("");
  const [syntheseErreur, setSyntheseErreur] = useState("");
  const [fond, setFond] = useState(0);
  const [counted, setCounted] = useState("");
  const fetchKey = `${siteId}:${date}`;
  const initialServer = (!syntheseDate || date === syntheseDate) ? dailySyntheseBySite[siteId] ?? null : null;
  useEffect(() => {
    let active = true;
    if (!siteId || !date || initialServer) return;
    void chargerSyntheseJourCaisseAction({ siteId, date, fondInitialDa: 0 }).then(res => {
      if (!active) return;
      setSyntheseKey(`${siteId}:${date}`); setSynthese(res.synthese ?? null); setSyntheseErreur(!res.ok || !res.synthese ? res.erreur ?? "Synthèse indisponible." : "");
    }).catch(() => { if (active) { setSyntheseKey(`${siteId}:${date}`); setSynthese(null); setSyntheseErreur("Synthèse serveur indisponible."); } });
    return () => { active = false; };
  }, [siteId, date, initialServer]);
  const entity = `${siteId}:${date}`;
  const baseSynthese = initialServer ?? (syntheseKey === fetchKey ? synthese : null);
  const fallback = dailySales && date === syntheseDate ? computeDailyCashTruth({ fondInitialDa: 0, ventes: dailySales.filter(s => s.siteId === siteId && s.date.slice(0,10) === date).map(s => ({ totalTtc: s.totalTTC, modePaiement: s.modePaiement, paiementsDetail: s.paiementsDetail, venteACredit: s.venteACredit, timbreFiscalDa: s.timbreFiscalDa })) }) : null;
  const currentSynthese = baseSynthese ? withFondInitial(baseSynthese, fond) : fallback ? withFondInitial(fallback, fond) : null;
  const currentSyntheseErreur = !currentSynthese && syntheseKey === fetchKey ? syntheseErreur : "";
  const countedNum = counted.trim() !== "" && Number.isFinite(Number(counted)) ? Number(counted) : null;
  const variance = currentSynthese && countedNum !== null ? Math.round((countedNum-currentSynthese.attenduTiroirDa)*100)/100 : null;
  const pendingClosing = suite.queuedOps.some(op => op.kind === "cloture" && op.payload.type === "produits" && op.payload.siteId === siteId && op.payload.date === date);
  const [state, action, pending] = useActionState(async (_previous: { erreur?: string; succes?: string }, fd: FormData): Promise<{ erreur?: string; succes?: string }> => {
    try {
      const queuedSales = snapshotAttenteClotureNavigateur(suite.identity);
      if (queuedSales.tickets || queuedSales.illisible) return { erreur: "Synchronisez les tickets avant de clôturer." };
      const input = parseClosingInput(fd);
      const res = await suite.save("cloture", { ...input, type: "produits" }, `Clôture produits ${input.date}`);
      if (res.ok) setDurable(`${input.siteId}:${input.date}`);
      return res.ok ? { succes: res.queued ? "Clôture conservée sur cet appareil ; confirmation serveur en attente." : "Clôture confirmée ✓" } : { erreur: res.erreur };
    } catch(e) { return { erreur: e instanceof Error ? e.message : "Saisie invalide." }; }
  }, {});
  const [rows, setRows] = useState<Row[]>([emptyRow(articles[0]?.id ?? "")]);
  const update = (i: number, patch: Partial<Row>) =>
    setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  /**
   * Ventes encore en file locale (coupure réseau). On ne clôture pas un tiroir
   * qui contient leur argent sans le dire explicitement.
   */
  const attente = useSyncExternalStore(
    (cb) => {
      window.addEventListener("storage", cb);
      window.addEventListener("patisgest-sale-queue", cb);
      return () => {
        window.removeEventListener("storage", cb);
        window.removeEventListener("patisgest-sale-queue", cb);
      };
    },
    () => snapshotAttenteClotureNavigateur(suite.identity),
    () => ATTENTE_SERVEUR,
  );
  const avertissementFile = messageAttenteCloture(attente);

  return (
    <section className="mb-6 rounded-2xl border bg-white p-5">
      <h2 className="mb-1 font-bold">Clôture du jour · produits &amp; tiroir</h2>
      <p className="mb-3 text-xs text-slate-500">
        Déclaratif : ne modifie ni stocks ni ventes. Les corrections passent par une nouvelle révision
        (case « correction »). Les quantités produits et le comptage du tiroir-caisse sont enregistrés séparément.
      </p>
      <div className="mb-4">
        <DrawerCashOutsBar scopeKey={suite.identity.clientId} date={date} siteId={siteId} sites={sites} mode="supabase" role="proprietaire" compact reconcileMode />
      </div>
      {currentSynthese && <div className="mb-4 rounded-xl border p-3 text-xs" aria-label="Synthèse caisse"><strong>{baseSynthese ? "Synthèse caisse serveur" : "Synthèse des ventes disponibles"} · {sites.find(s=>s.id===siteId)?.label} · {date}</strong><div className="mt-2 grid gap-2 sm:grid-cols-3"><span>CA net TTC : <b>{dinars(currentSynthese.caNetTtcDa,false)}</b></span><span>Ventes espèces : <b>{dinars(currentSynthese.ventesEspecesDa,false)}</b></span><span>Carte / mobile : <b>{dinars(currentSynthese.ventesCarteDa+currentSynthese.ventesMobileDa,false)}</b></span><span>Crédits : <b>{dinars(currentSynthese.ventesCreditDa,false)}</b></span><span>Sorties / avances : <b>{dinars(currentSynthese.sortiesTiroirDa+currentSynthese.avancesSalarialesDa,false)}</b></span><span>Attendu tiroir : <b>{dinars(currentSynthese.attenduTiroirDa,false)}</b></span></div></div>}
      <form action={action} className="space-y-4">
        <input type="hidden" name="lineCount" value={rows.length} />
        <input type="hidden" name="sortiesEspeces" value="0" />
        <div className="flex flex-wrap items-end gap-3">
          <label className={`${label} w-40`}>
            Date
            <input
              name="date"
              type="date"
              required
              value={date}
              onChange={e => setDate(e.target.value)}
              className={field}
            />
          </label>
          <label className={`${label} min-w-44 flex-1`}>
            Site
            <select name="siteId" required className={field} value={siteId} onChange={e => setSiteId(e.target.value)}>
              {sites.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
          <label className={`${label} flex items-center gap-2 py-2`}>
            <input name="revise" type="checkbox" className="h-4 w-4" /> Correction (nouvelle révision)
          </label>
          <button
            type="button"
            onClick={() => setRows((rs) => [...rs, emptyRow(articles[0]?.id ?? "")])}
            className="rounded-lg border px-3 py-2 text-sm font-bold"
          >
            + Produit
          </button>
        </div>

        <div className="space-y-2">
          <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">
            1. Flux produits (quantités)
          </h3>
          {rows.map((row, i) => (
            <div key={i} className="grid gap-2 rounded-lg border p-2 sm:grid-cols-7">
              <label className={`${label} sm:col-span-2`}>
                Produit
                <select
                  name={`line${i}_article`}
                  required
                  value={row.articleId}
                  onChange={(e) => update(i, { articleId: e.target.value })}
                  className={field}
                >
                  {articles.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.label}
                    </option>
                  ))}
                </select>
              </label>
              {flows.map(({ key, title }) => (
                <label key={key} className={label}>
                  {title}
                  <input
                    name={`line${i}_${key}`}
                    type="number"
                    min={0}
                    step="0.0001"
                    required
                    value={row[key]}
                    onChange={(e) => update(i, { [key]: e.target.value } as Partial<Row>)}
                    className={field}
                  />
                </label>
              ))}
              {rows.length > 1 && (
                <button
                  type="button"
                  onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}
                  className="self-end text-xs font-bold text-red-700"
                >
                  Retirer
                </button>
              )}
            </div>
          ))}
        </div>

        <fieldset className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
          <legend className="px-1 text-xs font-bold uppercase tracking-wide text-slate-600">
            2. Comptage tiroir-caisse (en DA · facultatif, séparé des produits)
          </legend>
          <p className="mb-2 text-xs text-slate-500">
            Espèces attendues = fond initial + ventes espèces − sorties manuelles − avances de salaire (automatiques, ne pas les ressaisir dans les sorties). Les règlements chèque/virement,
            et imports Z sont affichés à part dans le rapprochement.
          </p>
          <div className="grid gap-3 sm:grid-cols-4">
            <label className={label}>
              Fond de caisse initial (DA)
              <input
                name="fondInitial"
                type="number"
                min={0}
                step="0.01"
                placeholder="Ex. 5000"
              onChange={e => setFond(Math.max(0, Number(e.target.value) || 0))}
                className={field}
              />
            </label>
            <label className={label}>
              Espèces comptées (DA)
              <input
                name="especesComptees"
                type="number"
                min={0}
                step="0.01"
                placeholder={currentSynthese ? `Attendu : ${Math.round(currentSynthese.attenduTiroirDa)}` : "Ex. 34200"}
                value={counted}
                onChange={e=>setCounted(e.target.value)}
                className={field}
              />
            </label>
            <label className={label}>
              Motif de sortie / note
              <input
                name="motifSortie"
                type="text"
                maxLength={200}
                placeholder="Monnaie, petit achat…"
                className={field}
              />
            </label>
          </div>
          {variance !== null && <p role="status" className="mt-2 text-xs font-semibold">Écart estimé : {dinars(variance)} (attendu {dinars(currentSynthese!.attenduTiroirDa)})</p>}
        </fieldset>

        {avertissementFile && (
          <p role="alert" data-testid="file-attente" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
            {avertissementFile}
          </p>
        )}
        <button
          disabled={pending || durable === entity || pendingClosing || articles.length === 0 || attente.tickets > 0 || attente.illisible}
          className={btn}
        >
          {pending ? "Enregistrement…" : "Enregistrer la clôture"}
        </button>
        {pendingClosing && <p role="status" className="text-sm text-amber-800">Cette clôture est déjà conservée, à synchroniser avant toute correction.</p>}
        {state.erreur && <p role="alert" className="text-sm text-red-700">{state.erreur}</p>}
        {state.succes && <p role="status" className="text-sm text-emerald-700">{state.succes}</p>}
      </form>
      {currentSyntheseErreur && <p role="status" className="pg-help mt-3">{currentSyntheseErreur} Le ticket Z ne peut pas être confirmé.</p>}
      <div className="mt-5">
        <EveningZTicketPanel
          scopeKey={suite.identity.clientId}
          cashOutScopeId={suite.identity.clientId}
          shopName={sites.find((s) => s.id === siteId)?.label ?? "Boutique"}
          todayIso={date}
          revenueTodayDa={currentSynthese?.caNetTtcDa ?? 0}
          cashSalesDa={currentSynthese?.ventesEspecesDa ?? 0}
          cardOrBaridiSalesDa={currentSynthese ? currentSynthese.ventesCarteDa + currentSynthese.ventesMobileDa : 0}
          cashExpectedDa={currentSynthese?.attenduTiroirDa}
          cashCountedDa={currentSynthese ? countedNum : undefined}
          cashVarianceDa={variance}
          cautionsNetEspecesDa={currentSynthese?.cautionsNetEspecesDa ?? 0}
          timbreFiscalDa={currentSynthese?.timbreFiscalDa ?? 0}
          available={Boolean(currentSynthese)}
          compact
        />
      </div>
    </section>
  );
}
