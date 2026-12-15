"use client";

import { useMemo, useState, type FormEvent } from "react";
import {
  addDailyClosing,
  closingStats,
  type ClosingInputLine,
  type DailyClosing,
  type State,
} from "@/lib/patisgest-store";
import {
  computeCashReconciliation,
  computeReconciliation,
  parseCashDrawerDeclaration,
  type ClosingRecord,
  type SaleRecord,
} from "@/lib/reconciliation";
import ReconPanel from "./recon-panel";
import { useSuitePro } from "./suite-pro-provider";
import { computeAdvancesDeductionForSiteDay } from "@/lib/suite-pro-dz";
import { jourLocal } from "@/lib/workspace-data";
import DrawerCashOutsBar from "./drawer-cashouts-bar";
import EveningZTicketPanel from "./evening-zticket-panel";

const box = "pg-card pg-card-pad";
const field = "pg-input";
const btn = "pg-button";
const money = (n: number) => new Intl.NumberFormat("fr-DZ", { maximumFractionDigits: 2 }).format(n) + " DA";
const format = (n: number) => new Intl.NumberFormat("fr-DZ", { maximumFractionDigits: 4 }).format(n);
const flux = [
  ["produit", "Fabriqué"],
  ["vendu", "Vendu"],
  ["reporte", "Reporté"],
  ["jete", "Jeté"],
  ["casse", "Casse / erreur"],
  ["offert", "Offert / don / personnel"],
] as const;

type Props = { data: State; save: (state: State) => boolean; notify: (message: string) => void };

function Detail({ entry }: { entry: DailyClosing }) {
  const stats = closingStats(entry);
  return (
    <>
      <div className="grid gap-2 sm:grid-cols-3">
        <div className="rounded-lg bg-slate-50 p-3">
          <span className="text-xs text-slate-500">CA déclaré estimé</span>
          <p className="font-bold">{money(stats.caHT)}</p>
        </div>
        <div className="rounded-lg bg-slate-50 p-3">
          <span className="text-xs text-slate-500">Manque à gagner estimé</span>
          <p className="font-bold">{money(stats.manque)}</p>
        </div>
        <div className="rounded-lg bg-slate-50 p-3">
          <span className="text-xs text-slate-500">Taux de perte</span>
          <p className="font-bold">
            {stats.lossRate === null ? "Non calculable" : `${format(stats.lossRate)} %`}
          </p>
        </div>
      </div>
      {!stats.unit && (
        <p className="mt-2 text-xs text-amber-800">
          Unités différentes : pas de taux global. Consultez les taux par produit.
        </p>
      )}
      <div className="mt-3 overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="text-xs text-slate-500">
              <th className="p-2">Produit</th>
              {flux.map(([key, label]) => (
                <th className="p-2" key={key}>
                  {label}
                </th>
              ))}
              <th className="p-2">Perte</th>
            </tr>
          </thead>
          <tbody>
            {entry.lines.map((l) => (
              <tr className="border-t" key={l.articleId}>
                <td className="p-2">
                  <b>{l.name}</b>
                  <br />
                  <span className="text-xs text-slate-500">
                    {l.unit} · PV {money(l.priceHT)}
                  </span>
                </td>
                {flux.map(([key]) => (
                  <td className="p-2" key={key}>
                    {format(l[key])}
                  </td>
                ))}
                <td className="p-2">
                  {l.produit > 0 ? `${format(((l.jete + l.casse) / l.produit) * 100)} %` : "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {entry.caisseBilan && (
        <p className="mt-2 text-xs text-slate-600">
          <strong>Tiroir déclaré :</strong> fond {money(entry.caisseBilan.fondInitial)} · sorties{" "}
          {money(entry.caisseBilan.sortiesEspeces)} · espèces comptées{" "}
          {money(entry.caisseBilan.especesComptees)}
          {entry.caisseBilan.motifSortie ? ` · ${entry.caisseBilan.motifSortie}` : ""}
        </p>
      )}
    </>
  );
}

export function ClosingOperations(props: Props) {
  const { data, save, notify } = props;
  const suite = useSuitePro();
  const products = data.articles.filter((a) => a.niveau === "produit");
  const [rows, setRows] = useState([0]);
  const [nextKey, setNextKey] = useState(1);
  const [closingDate, setClosingDate] = useState(jourLocal);
  const [closingSite, setClosingSite] = useState("Boutique");
  const advances = computeAdvancesDeductionForSiteDay(suite.attendance, closingSite, closingDate);

  const { productRecon, cashRecon } = useMemo(() => {
    const byId = new Map(data.articles.map((a) => [a.id, a]));
    const closings: ClosingRecord[] = data.closings.map((c) => ({
      id: c.id,
      date: c.date,
      siteId: c.site,
      revision: c.revision,
      lignes: c.lines.map((l) => ({
        articleId: l.articleId,
        code: byId.get(l.articleId)?.code ?? l.articleId,
        name: l.name,
        vendu: l.vendu,
        produit: l.produit,
        reporte: l.reporte,
        jete: l.jete,
        casse: l.casse,
        offert: l.offert,
      })),
      caisseBilan: c.caisseBilan ?? null,
    }));
    const sales: SaleRecord[] = data.sales.map((s) => ({
      date: s.date.slice(0, 10),
      siteId: s.site ?? "Boutique",
      lignes:
        s.lines && s.lines.length > 0
          ? s.lines.map((l) => ({ articleId: l.articleId, qty: l.qty }))
          : s.articleId
            ? [{ articleId: s.articleId, qty: s.qty }]
            : [],
      totalTTC: s.totalTTC,
      modePaiement: s.venteACredit ? "credit" : s.modePaiement ?? null,
      source: s.source ?? null,
    }));
    return {
      productRecon: computeReconciliation(closings, sales),
      cashRecon: computeCashReconciliation(closings, sales),
    };
  }, [data.articles, data.closings, data.sales]);

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const ids = f.getAll("article");
    const arrays = Object.fromEntries(flux.map(([key]) => [key, f.getAll(key)])) as Record<
      (typeof flux)[number][0],
      FormDataEntryValue[]
    >;
    const lines: ClosingInputLine[] = ids.map((articleId, i) => ({
      articleId: String(articleId),
      produit: Number(arrays.produit[i]),
      vendu: Number(arrays.vendu[i]),
      reporte: Number(arrays.reporte[i]),
      jete: Number(arrays.jete[i]),
      casse: Number(arrays.casse[i]),
      offert: Number(arrays.offert[i]),
    }));
    try {
      const declaration = parseCashDrawerDeclaration({
        fondInitial: f.get("fondInitial"),
        sortiesEspeces: f.get("sortiesEspeces"),
        especesComptees: f.get("especesComptees"),
        motifSortie: f.get("motifSortie"),
      });
      let caisseBilan = declaration ? { ...declaration, avances_salariales_da: computeAdvancesDeductionForSiteDay(suite.attendance, String(f.get("site")), String(f.get("date"))) } : null;
      if (caisseBilan) {
        const sales: SaleRecord[] = data.sales.filter(s => (s.site ?? "Boutique") === String(f.get("site")) && s.date.slice(0, 10) === String(f.get("date"))).map(s => ({ date: s.date.slice(0, 10), siteId: s.site ?? "Boutique", lignes: [], totalTTC: s.totalTTC, modePaiement: s.modePaiement, venteACredit: s.venteACredit, source: s.source }));
        const recon = computeCashReconciliation([{ id: "new", date: String(f.get("date")), siteId: String(f.get("site")), revision: 1, lignes: [], caisseBilan }], sales)[0];
        if (recon) caisseBilan = { ...caisseBilan, especes_attendues: Math.round((recon.attenduTiroir - recon.fondInitial) * 100) / 100, attendu_tiroir_da: recon.attenduTiroir, ecart: recon.ecartEspeces };
      }
      const next = addDailyClosing(
        data,
        String(f.get("date")),
        String(f.get("site")),
        lines,
        f.get("revise") === "on",
        caisseBilan,
      );
      if (save(next)) {
        form.reset();
        setRows([0]);
        setNextKey(1);
        notify("Clôture enregistrée localement (quantités et tiroir séparés, sans modifier les stocks).");
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : "Clôture impossible.");
    }
  }

  const groups = new Map<string, DailyClosing[]>();
  for (const c of data.closings) {
    const key = `${c.date}|${c.site}`;
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }
  const grouped = Array.from(groups.values())
    .map((group) => group.slice().sort((a, b) => b.revision - a.revision))
    .sort((a, b) => b[0].date.localeCompare(a[0].date));

  const todayDate = jourLocal();
  const todayDemoSales = data.sales.filter((s) => s.date.slice(0, 10) === todayDate);
  const demoRevenueTodayDa = todayDemoSales.reduce((acc, s) => acc + (Number(s.totalTTC) || 0), 0);
  const demoCashSalesDa = todayDemoSales
    .filter((s) => !s.modePaiement || s.modePaiement === "especes")
    .reduce((acc, s) => acc + (Number(s.totalTTC) || 0), 0);
  const demoCardOrBaridiDa = Math.max(0, demoRevenueTodayDa - demoCashSalesDa);

  return (
    <>
      <section className={box}>
        <h2 className="font-bold">Saisir une clôture · produits &amp; tiroir-caisse</h2>
        <p className="mt-2 text-sm text-slate-600">
          1) Quantités produits (fabriqué, vendu, reporté, jeté, casse, offert) · 2) Comptage facultatif du
          tiroir-caisse en DA. Saisie déclarative : ne modifie ni les stocks ni les ventes.
        </p>
        <div className="mt-3">
          <DrawerCashOutsBar scopeKey="demo" date={closingDate} siteId={closingSite} mode="demo" compact reconcileMode />
        </div>
        <form onSubmit={submit} className="mt-4 space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-xs font-semibold text-slate-600">
              Date
              <input
                name="date"
                type="date"
                required
                value={closingDate}
                onChange={e => setClosingDate(e.target.value)}
                className={field}
              />
            </label>
            <label className="text-xs font-semibold text-slate-600">
              Site
              <select name="site" value={closingSite} onChange={e => setClosingSite(e.target.value)} className={field}>
                <option>Boutique</option>
                <option>Labo</option>
              </select>
            </label>
          </div>
          <div className="space-y-4">
            {rows.map((row, index) => (
              <fieldset key={row} className="rounded-xl border p-3">
                <legend className="px-1 text-sm font-bold">Produit {index + 1}</legend>
                <div className="grid gap-3 sm:grid-cols-3">
                  <label className="text-xs font-semibold text-slate-600">
                    Produit
                    <select name="article" required className={field}>
                      {products.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.nom} ({a.unite})
                        </option>
                      ))}
                    </select>
                  </label>
                  {flux.map(([key, label]) => (
                    <label className="text-xs font-semibold text-slate-600" key={key}>
                      {label}
                      <input
                        name={key}
                        type="number"
                        min="0"
                        max="1000000000"
                        step="0.0001"
                        defaultValue="0"
                        required
                        className={field}
                      />
                    </label>
                  ))}
                </div>
                <button
                  type="button"
                  disabled={rows.length === 1}
                  onClick={() => setRows(rows.filter((k) => k !== row))}
                  className="mt-2 text-sm font-semibold text-red-700 disabled:opacity-30"
                >
                  Retirer ce produit
                </button>
              </fieldset>
            ))}
          </div>
          <button
            type="button"
            onClick={() => {
              setRows([...rows, nextKey]);
              setNextKey(nextKey + 1);
            }}
            className="block text-sm font-bold text-violet-700"
          >
            + Ajouter un produit
          </button>

          <fieldset className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <legend className="px-1 text-xs font-bold uppercase tracking-wide text-slate-600">
              Comptage tiroir-caisse (en DA · facultatif, séparé des produits)
            </legend>
            <p className="mt-2 text-xs text-slate-600">dont avances de salaire : {money(advances)} (déduites du tiroir si prises en espèces).</p>
            <div className="mt-2 grid gap-3 sm:grid-cols-4">
              <label className="text-xs font-semibold text-slate-600">
                Fond de caisse initial (DA)
                <input name="fondInitial" type="number" min="0" step="0.01" placeholder="Ex. 5000" className={field} />
              </label>
              <label className="text-xs font-semibold text-slate-600">
                Sorties d&apos;espèces (DA)
                <input name="sortiesEspeces" type="number" min="0" step="0.01" placeholder="Ex. 0" className={field} />
              </label>
              <label className="text-xs font-semibold text-slate-600">
                Espèces comptées (DA)
                <input name="especesComptees" type="number" min="0" step="0.01" placeholder="Ex. 12500" className={field} />
              </label>
              <label className="text-xs font-semibold text-slate-600">
                Motif de sortie / note
                <input name="motifSortie" maxLength={200} placeholder="Monnaie, petit achat…" className={field} />
              </label>
            </div>
          </fieldset>

          <label className="flex items-start gap-2 text-sm text-slate-600">
            <input name="revise" type="checkbox" className="mt-1" /> Corriger une clôture existante pour cette
            date et ce site (une nouvelle révision est conservée).
          </label>
          <button disabled={!products.length} className={`${btn} disabled:opacity-50`}>
            Enregistrer la clôture
          </button>
          {!products.length && <p className="text-sm text-red-700">Créez d’abord un produit fini.</p>}
        </form>
        <div className="mt-5">
          <EveningZTicketPanel
            scopeKey="demo"
            cashOutScopeId="demo"
            shopName="Boutique"
            todayIso={todayDate}
            revenueTodayDa={demoRevenueTodayDa}
            cashSalesDa={demoCashSalesDa}
            cardOrBaridiSalesDa={demoCardOrBaridiDa}
            compact
          />
        </div>
      </section>

      <ReconPanel
        entries={productRecon}
        cashEntries={cashRecon}
        siteLabels={{ Boutique: "Boutique", Labo: "Labo" }}
      />

      <section className={box}>
        <h2 className="mb-3 font-bold">Historique des clôtures</h2>
        {!grouped.length && <p className="text-sm text-slate-500">Aucune clôture enregistrée.</p>}
        <div className="space-y-4">
          {grouped.map((group) => (
            <div key={`${group[0].date}-${group[0].site}`} className="rounded-xl border p-4">
              <h3 className="mb-3 font-bold">
                {group[0].date} · {group[0].site} · Révision {group[0].revision}
              </h3>
              <Detail entry={group[0]} />
              {group.length > 1 && (
                <details className="mt-4">
                  <summary className="cursor-pointer text-sm font-bold text-violet-700">
                    Anciennes révisions ({group.length - 1})
                  </summary>
                  {group.slice(1).map((c) => (
                    <div className="mt-3 border-t pt-3" key={c.id}>
                      <h4 className="mb-2 text-sm font-bold">Révision {c.revision}</h4>
                      <Detail entry={c} />
                    </div>
                  ))}
                </details>
              )}
            </div>
          ))}
        </div>
      </section>
    </>
  );
}
