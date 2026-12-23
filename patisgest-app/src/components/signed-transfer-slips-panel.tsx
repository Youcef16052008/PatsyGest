"use client";

import { useState, type FormEvent } from "react";
import { commitLocalBatch } from "@/lib/local-batch";
import { TRANSFER_SLIPS_KEY_PREFIX, TRANSFER_SLIPS_EVENT, computeTransferDiscrepancies, type SignedTransferSlip } from "@/lib/suite-pro-dz";
import { quantite } from "@/lib/workspace-data";
import { transferStock } from "@/lib/patisgest-store";
import { useSuitePro } from "./suite-pro-provider";
import { useOptionalDemoWorkspace } from "./demo-workspace";

type Option = { id: string; label: string; unite?: string };
export default function SignedTransferSlipsPanel({ articles = [], sites = [], receptionOnly = false }: { articles?: readonly Option[]; sites?: readonly Option[]; receptionOnly?: boolean }) {
  const suite = useSuitePro(), demo = useOptionalDemoWorkspace();
  const [busy, setBusy] = useState(false), [message, setMessage] = useState("");
  const [receiving, setReceiving] = useState<string | null>(null);
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [signature, setSignature] = useState(suite.userName);
  const discrepancies = computeTransferDiscrepancies(suite.transfers);
  async function dispatch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const fd = new FormData(event.currentTarget);
    const fromSiteId = String(fd.get("from")), toSiteId = String(fd.get("to")), articleId = String(fd.get("article")), qtySent = Number(fd.get("qty")), signedByLabo = String(fd.get("signature")).trim();
    const article = articles.find(a => a.id === articleId);
    if (!article || !signedByLabo || !Number.isFinite(qtySent) || qtySent <= 0 || fromSiteId === toSiteId) { setMessage("Sélectionnez deux sites distincts, un article, une quantité et une signature."); return; }
    const data = { id: crypto.randomUUID(), fromSiteId, fromSiteLabel: sites.find(s => s.id === fromSiteId)?.label ?? "Labo", toSiteId, toSiteLabel: sites.find(s => s.id === toSiteId)?.label ?? "Boutique", signedByLabo, lines: [{ articleId, articleNom: article.label, unite: article.unite ?? "", qtySent, qtyReceived: null }] };
    setBusy(true);
    try {
      if (suite.mode === "demo") {
        if (!demo?.data) throw new Error("Stock local non chargé.");
        const next = transferStock(demo.data, articleId, qtySent, fromSiteId, toSiteId, { responsable: signedByLabo, motif: "Bon signé Suite Pro" });
        const now = new Date().toISOString();
        const slip: SignedTransferSlip = {...data,date:now.slice(0,10),createdAt:now,receivedAt:null,signedByBoutique:null,statut:"envoye_labo"};
        commitLocalBatch(localStorage,[{key:`${TRANSFER_SLIPS_KEY_PREFIX}${suite.scopeKey}`,value:[slip,...suite.transfers]}],() => demo.save(next));
        window.dispatchEvent(new Event(TRANSFER_SLIPS_EVENT));
        setMessage("Bon et lots enregistrés ensemble sur cet appareil (démo)."); return;
      }
      const res = await suite.save("transfert", data, `Bon ${data.fromSiteLabel} → ${data.toSiteLabel}`);
      setMessage(res.ok ? res.queued ? "Départ conservé hors ligne. Le stock serveur ne bougera qu’après confirmation." : "Bon signé enregistré ; stock transféré une seule fois." : res.erreur ?? "Départ refusé.");
    } catch (e) { setMessage(e instanceof Error ? e.message : "Départ refusé."); }
    finally { setBusy(false); }
  }
  async function receive(slip: SignedTransferSlip) {
    const lines = slip.lines.map(l => ({ ...l, qtyReceived: Number(quantities[l.articleId]) }));
    if (!signature.trim() || lines.some(l => quantities[l.articleId]?.trim() === "" || quantities[l.articleId] === undefined || !Number.isFinite(l.qtyReceived) || l.qtyReceived < 0)) { setMessage("Comptez chaque ligne et signez avant de valider (0 est autorisé)."); return; }
    setBusy(true);
    const res = await suite.save("reception", { id: slip.id, type: "bon", signedByBoutique: signature.trim(), lines }, `Réception ${slip.toSiteLabel}`);
    setMessage(res.ok ? res.queued ? "Réception conservée sur l’appareil, à confirmer par le serveur." : "Réception signée. Les écarts restent visibles ; aucun second transfert de stock." : res.erreur ?? "Réception refusée.");
    if (res.ok) setReceiving(null); setBusy(false);
  }
  const isPending = (id:string) => suite.queuedOps.some(op => op.payload.id === id && (op.kind === "transfert" || op.kind === "reception"));
  return <section className="pg-card pg-card-pad pg-stack" aria-label="Bons de transfert signés"><div className="pg-card-head"><div><p className="pg-eyebrow">Laboratoire → boutique</p><h2>Bons de départ & réception signée</h2></div><span className="pg-badge" data-tone={discrepancies.length ? "warning" : "planned"}>{discrepancies.length} écart(s)</span></div><p className="pg-help">Le départ déplace réellement les lots, en partant des plus anciens (date limite, prix et origine conservés). La réception atteste le comptage physique sans déplacer le stock à nouveau. Un écart doit être vérifié avant toute correction de stock.</p>
    {!receptionOnly && suite.role !== "vendeur" && articles.length > 0 && <form onSubmit={dispatch} className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-3"><label className="pg-field">Article<select name="article" className="pg-input">{articles.map(a => <option key={a.id} value={a.id}>{a.label}</option>)}</select></label><label className="pg-field">Départ<select name="from" className="pg-input">{sites.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}</select></label><label className="pg-field">Arrivée<select name="to" className="pg-input" defaultValue={sites[1]?.id}>{sites.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}</select></label><label className="pg-field">Quantité envoyée<input name="qty" type="number" step="any" min={.0001} max={1000000} className="pg-input" required /></label><label className="pg-field">Signature départ<input name="signature" maxLength={100} defaultValue={suite.userName} className="pg-input" required /></label><button className="pg-button min-h-12" disabled={busy || sites.length < 2}>{busy ? "Enregistrement…" : "Signer & enregistrer le départ"}</button></form>}
    <p role="status" className="pg-help">{suite.status}</p>
    <ul className="divide-y">{suite.transfers.slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 30).map(slip => <li key={slip.id} className="py-4 space-y-3"><div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="font-bold">{isPending(slip.id) && <small className="block text-amber-800">Enregistré sur l’appareil · confirmation serveur en attente</small>}{slip.fromSiteLabel} → {slip.toSiteLabel}</h3><p className="pg-help">{slip.date} · départ signé {slip.signedByLabo} · réf. {slip.id.slice(0, 8)}</p></div><span className="pg-badge" data-tone={slip.statut === "ecart_signale" ? "danger" : slip.receivedAt ? "success" : "planned"}>{slip.statut === "envoye_labo" ? "Réception en attente" : slip.statut === "ecart_signale" ? "Écart signalé" : "Reçu conforme"}</span></div><ul className="text-sm">{slip.lines.map(line => <li key={line.articleId} className="flex flex-wrap gap-3 py-1"><b className="flex-1">{line.articleNom}</b><span>Envoyé {quantite(line.qtySent, line.unite)}</span><span>Reçu {line.qtyReceived === null ? "à compter" : quantite(line.qtyReceived, line.unite)}</span></li>)}</ul>
      {!slip.receivedAt && <button type="button" className="pg-button pg-button-secondary min-h-12" disabled={busy || isPending(slip.id)} onClick={() => { setReceiving(receiving === slip.id ? null : slip.id); setQuantities({}); }}>Compter & signer la réception</button>}
      {receiving === slip.id && <div className="rounded-xl border p-3 space-y-3">{slip.lines.map(l => <label key={l.articleId} className="pg-field">Quantité physiquement reçue · {l.articleNom}<input className="pg-input" style={{ width: "8rem" }} type="number" step="any" min={0} inputMode="decimal" value={quantities[l.articleId] ?? ""} onChange={e => setQuantities({ ...quantities, [l.articleId]: e.target.value })} /></label>)}<label className="pg-field">Signature de réception<input maxLength={100} className="pg-input" value={signature} onChange={e => setSignature(e.target.value)} /></label><button type="button" className="pg-button" disabled={busy} onClick={() => void receive(slip)}>Valider le comptage reçu</button></div>}
      {slip.signedByBoutique && <p className="text-xs pg-muted">Réception signée {slip.signedByBoutique} · {slip.receivedAt?.slice(0, 10)}</p>}
    </li>)}</ul>{!suite.transfers.length && <p className="pg-help">Aucun bon signé. Les transferts historiques restent visibles dans le journal des stocks.</p>}{message && <p role="status" className="pg-notice">{message}</p>}
  </section>;
}
