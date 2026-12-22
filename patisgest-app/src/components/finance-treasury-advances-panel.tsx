"use client";

import { useMemo, useState, useTransition, type FormEvent } from "react";
import { computeNetTreasuryPosition, computeStaffAttendanceSummary, type StaffAttendanceAdvanceEntry, type SupplierDebtEntry } from "@/lib/suite-pro-dz";
import { createDefaultMonthlyFinanceConfig, emptySiteMonthlyCharges, estSiteLabo } from "@/lib/monthly-finance";
import { dinars, type WorkspaceSite } from "@/lib/workspace-data";
import { useSuitePro } from "./suite-pro-provider";

export default function FinanceTreasuryAdvancesPanel({ sites, today, selectedSiteIds, cashOnHandDa, clientCreditsDa }: { sites: readonly WorkspaceSite[]; today: string; selectedSiteIds: readonly string[]; cashOnHandDa: number | null; clientCreditsDa: number }) {
  const suite = useSuitePro();
  const [message, setMessage] = useState("");
  const [pending, startTransition] = useTransition();
  const [advance, setAdvance] = useState(0);
  const [bankDraft, setBankDraft] = useState<string | null>(null);
  const [payments, setPayments] = useState<Record<string, string>>({});
  const attendance = suite.attendance.filter(e => selectedSiteIds.includes(e.siteId));
  const payroll = useMemo(() => computeStaffAttendanceSummary(attendance, today), [attendance, today]);
  const treasury = computeNetTreasuryPosition({ cashOnHandDa: cashOnHandDa ?? 0, bankBalanceDa: suite.bankBalanceDa, clientCreditsDa, supplierDebts: suite.debts, today });
  if (suite.role !== "proprietaire") return null;
  function save(kind: "pointage" | "dette" | "sig_config", data: Record<string, unknown>, label: string) {
    startTransition(async () => {
      const res = await suite.save(kind, data, label);
      setMessage(!res.ok ? res.erreur ?? "Enregistrement refusé" : res.queued ? "Conservé sur cet appareil — synchronisation à confirmer." : suite.mode === "demo" ? "Enregistré localement (démo)." : "Enregistré sur le serveur ✓");
    });
  }
  function submitAttendance(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget, fd = new FormData(form);
    const employeNom = String(fd.get("nom") ?? "").trim(), siteId = String(fd.get("siteId")), date = String(fd.get("date"));
    const previous = suite.attendance.find(e => e.siteId === siteId && e.date === date && e.employeNom.toLocaleLowerCase("fr") === employeNom.toLocaleLowerCase("fr"));
    const item: StaffAttendanceAdvanceEntry = { id: previous?.id ?? crypto.randomUUID(), employeNom, siteId, date, role: fd.get("role") as StaffAttendanceAdvanceEntry["role"], statut: fd.get("statut") as StaffAttendanceAdvanceEntry["statut"], salaireJourDa: Number(fd.get("salaire")), avanceDa: advance, prisAuTiroir: fd.get("tiroir") === "on" };
    if (!employeNom || !Number.isFinite(item.salaireJourDa) || item.salaireJourDa < 0 || date > today) { setMessage("Vérifiez le nom, la date et le salaire."); return; }
    save("pointage", { ...item }, `Pointage ${employeNom} ${date}`);
  }
  function submitDebt(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const fd = new FormData(event.currentTarget);
    const d: SupplierDebtEntry = { id: crypto.randomUUID(), fournisseurNom: String(fd.get("fournisseur")).trim(), categorie: String(fd.get("categorie") ?? "Achats"), montantTotalDa: Number(fd.get("montant")), montantRegleDa: Number(fd.get("regle")), dateEcheance: String(fd.get("echeance")) || null, statut: "ouvert" };
    if (!d.fournisseurNom || !Number.isFinite(d.montantTotalDa) || !Number.isFinite(d.montantRegleDa) || d.montantTotalDa <= 0 || d.montantRegleDa < 0 || d.montantRegleDa > d.montantTotalDa) { setMessage("Montants de dette invalides."); return; }
    if (d.montantRegleDa === d.montantTotalDa) d.statut = "solde";
    save("dette", { ...d }, `Dette ${d.fournisseurNom}`);
  }
  function pay(d: SupplierDebtEntry) {
    const amount = Number(payments[d.id]);
    if (!Number.isFinite(amount) || amount <= 0 || amount > d.montantTotalDa - d.montantRegleDa) { setMessage("Règlement positif, au maximum le restant dû."); return; }
    const regle = Math.round((d.montantRegleDa + amount) * 100) / 100;
    save("dette", { ...d, montantRegleDa: regle, statut: regle >= d.montantTotalDa ? "solde" : "ouvert" }, `Règlement ${d.fournisseurNom}`);
  }
  return <section className="pg-stack mt-4" aria-label="Trésorerie, équipe et avances">
    <div className="pg-card pg-card-pad pg-stack"><div className="pg-card-head"><div><p className="pg-eyebrow">Liquidité · réseau entier</p><h2>Trésorerie nette</h2></div><span className="pg-badge" data-tone={treasury.status === "tension" ? "danger" : "planned"}>{treasury.status}</span></div>
      <p className="pg-help">Tiroirs comptés + banque + créances clients − dettes fournisseurs. Le CA encaissé sur une période n’est pas le solde du tiroir. Les dettes et la banque sont consolidées au niveau du réseau.</p>
      {cashOnHandDa === null && <p className="pg-notice" data-kind="warning">Aucun solde complet de tiroir confirmé aujourd’hui : position provisoire, espèces non renseignées (0 dans la formule).</p>}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">{[["Tiroirs comptés aujourd’hui", cashOnHandDa], ["Banque", suite.bankBalanceDa], ["Crédits clients", clientCreditsDa], ["Dettes ouvertes", -treasury.supplierDebtsOpenDa], ["Position nette", treasury.netTreasuryDa]].map(([label, value]) => <div key={String(label)} className="rounded-xl border p-3"><span className="pg-help">{label}</span><strong className="block text-lg">{value === null ? "À compter" : dinars(Number(value), false)}</strong></div>)}</div>
      <div className="flex flex-wrap items-end gap-3"><label className="pg-field">Solde bancaire observé (DA)<input className="pg-input" type="number" step=".01" value={bankDraft ?? suite.bankBalanceDa} onChange={e => setBankDraft(e.target.value)} /></label><button type="button" className="pg-button pg-button-secondary" disabled={pending || bankDraft === null} onClick={() => { const n = Number(bankDraft); if (Number.isFinite(n)) { save("sig_config", { bankBalanceDa: n }, "Solde bancaire"); setBankDraft(null); } }}>Enregistrer le solde</button><span className="text-sm">Échu : <b>{dinars(treasury.overdueSupplierDebtsDa, false)}</b> ({treasury.overdueCount})</span></div>
    </div>
    <details className="pg-card pg-card-pad" open><summary className="cursor-pointer text-lg font-bold">Équipe · pointage & avances de salaire</summary>
      <p className="pg-help my-2">Une ligne par employé, site et jour. Resaisir le même jour met à jour la ligne : l’avance est le total du jour, pas un supplément. Présent = 1 journée, demi-journée = ½. Une avance réduit le net à payer et le tiroir, jamais le salaire acquis.</p>
      <form onSubmit={submitAttendance} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="pg-field">Employé<input name="nom" className="pg-input" maxLength={100} required placeholder="Nom de l’employé" /></label>
        <label className="pg-field">Site<select name="siteId" className="pg-input" defaultValue={selectedSiteIds[0]}>{sites.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}</select></label>
        <label className="pg-field">Jour<input name="date" className="pg-input" type="date" max={today} defaultValue={today} required /></label>
        <label className="pg-field">Équipe<select name="role" className="pg-input"><option value="labo">Laboratoire</option><option value="vendeur">Vente</option><option value="autre">Autre</option></select></label>
        <label className="pg-field">Présence<select name="statut" className="pg-input"><option value="present">Présent</option><option value="demi_journee">Demi-journée</option><option value="absent">Absent</option></select></label>
        <label className="pg-field">Salaire journalier (DA)<input name="salaire" className="pg-input" type="number" min={0} max={1000000} step=".01" defaultValue={1800} required /></label>
        <div className="sm:col-span-2"><div className="flex flex-wrap items-end gap-2">{[0, 500, 1000, 2000].map(n => <button key={n} type="button" className={`pg-button min-h-12 ${advance === n ? "" : "pg-button-secondary"}`} aria-pressed={advance === n} onClick={() => setAdvance(n)}>{n ? `${n.toLocaleString("fr")} DA` : "Sans avance"}</button>)}<label className="pg-field">Avance<input style={{ width: "6rem" }} className="pg-input" type="number" min={0} max={1000000} step=".01" value={advance} onChange={e => setAdvance(Number(e.target.value))} /></label></div></div>
        <label className="flex items-center gap-2 text-sm"><input name="tiroir" type="checkbox" defaultChecked />Prise sur le tiroir de ce site</label><button className="pg-button" disabled={pending}>Enregistrer le pointage</button>
      </form>
      <div className="my-4 grid gap-2 sm:grid-cols-3"><p>Salaire acquis ce mois <b className="block">{dinars(payroll.totalBrutDa, false)}</b></p><p>Avances cumulées <b className="block">{dinars(payroll.totalAvancesDa, false)}</b></p><p>Net restant à payer <b className="block">{dinars(payroll.totalNetAPayerDa, false)}</b></p></div>
      {payroll.byEmployee.length > 0 && <div className="overflow-x-auto"><table className="pg-table w-full"><thead><tr><th>Employé</th><th>Jours acquis</th><th>Brut</th><th>Avances</th><th>Net</th></tr></thead><tbody>{payroll.byEmployee.map(e => <tr key={`${e.siteId}:${e.employeNom}`}><td>{e.employeNom}<small className="block pg-muted">{sites.find(s => s.id === e.siteId)?.label}</small></td><td>{e.joursTravailles}</td><td>{dinars(e.salaireBrutDa, false)}</td><td>{dinars(e.totalAvancesDa, false)}</td><td>{dinars(e.netAPayerDa, false)}</td></tr>)}</tbody></table></div>}
      <div className="mt-3 flex flex-wrap gap-2">{[...new Set([...sites.filter(estSiteLabo).map(s => s.id),...selectedSiteIds])].map(id => { const actual = suite.config?.bySite[id]?.payrollSource === "attendance"; return <button key={id} type="button" disabled={pending} aria-pressed={actual} className="pg-button pg-button-secondary text-xs" onClick={() => { const config = suite.config ?? createDefaultMonthlyFinanceConfig(sites, suite.mode === "demo"); save("sig_config", { config: { ...config, bySite: { ...config.bySite, [id]: { ...(config.bySite[id] ?? emptySiteMonthlyCharges()), payrollSource: actual ? "daily" : "attendance" } } } }, "Source de paie SIG"); }}>{sites.find(s => s.id === id)?.label} · SIG : {actual ? "salaires acquis ✓" : "forfait journalier (activer pointage)"}</button>; })}</div>
    </details>
    <details className="pg-card pg-card-pad"><summary className="cursor-pointer text-lg font-bold">Carnet de dettes fournisseurs</summary>
      <form onSubmit={submitDebt} className="my-4 grid gap-3 sm:grid-cols-3"><label className="pg-field">Fournisseur<input name="fournisseur" className="pg-input" required maxLength={160} /></label><label className="pg-field">Catégorie<input name="categorie" className="pg-input" defaultValue="Matières et emballages" /></label><label className="pg-field">Échéance<input name="echeance" className="pg-input" type="date" /></label><label className="pg-field">Facture (DA)<input name="montant" className="pg-input" type="number" min={.01} step=".01" required /></label><label className="pg-field">Déjà réglé (DA)<input name="regle" className="pg-input" type="number" min={0} step=".01" defaultValue={0} required /></label><button disabled={pending} className="pg-button">Ajouter la dette</button></form>
      <p className="pg-help">Le règlement met à jour la dette ; il ne crée ni un nouvel achat ni une charge. Pensez à actualiser le solde bancaire observé si payé par banque.</p>
      <ul className="mt-3 divide-y">{suite.debts.filter(d => d.statut !== "solde").map(d => <li key={d.id} className="flex flex-wrap items-center gap-3 py-3"><div className="flex-1"><strong>{d.fournisseurNom}</strong><p className="text-xs pg-muted">{d.categorie} · échéance {d.dateEcheance ?? "non fixée"}</p></div><b>{dinars(d.montantTotalDa - d.montantRegleDa, false)}</b><input type="number" min={.01} step=".01" className="pg-input" style={{ width: "7rem" }} aria-label={`Règlement ${d.fournisseurNom}`} placeholder="DA réglés" value={payments[d.id] ?? ""} onChange={e => setPayments({ ...payments, [d.id]: e.target.value })} /><button type="button" className="pg-button pg-button-secondary" disabled={pending} onClick={() => pay(d)}>Régler</button></li>)}</ul>
    </details>
    {message && <p role="status" className="pg-notice">{message}</p>}
  </section>;
}
