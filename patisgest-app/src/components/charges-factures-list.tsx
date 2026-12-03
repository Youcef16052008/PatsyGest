"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  createExpenseBillAction,
  deleteExpenseBillAction,
  updateExpenseBillAction,
} from "@/lib/actions-charges";
import { dinars, jourLocal } from "@/lib/workspace-data";

export type ChargeFactureRow = {
  id: string;
  date_facture: string;
  categorie: "gaz" | "electricite" | "eau" | "loyer" | "autre";
  organisme: string;
  reference: string;
  periode: string;
  montant_da: number;
  site_id: string | null;
  note: string | null;
  source: "photo_ia" | "manuel";
};

const LABELS: Record<ChargeFactureRow["categorie"], string> = {
  electricite: "Électricité",
  gaz: "Gaz",
  eau: "Eau",
  loyer: "Loyer",
  autre: "Autre",
};

export default function ChargesFacturesList({
  bills,
  sites,
  migrationMissing = false,
}: {
  bills: ChargeFactureRow[];
  sites: { id: string; label: string }[];
  migrationMissing?: boolean;
}) {
  const router = useRouter();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: "success" | "error"; text: string } | null>(null);

  // Formulaire ajout manuel rapide
  const [categorie, setCategorie] = useState<ChargeFactureRow["categorie"]>("electricite");
  const [organisme, setOrganisme] = useState("Sonelgaz");
  const [montantDa, setMontantDa] = useState("");
  const [dateFacture, setDateFacture] = useState(() => jourLocal());
  const [periode, setPeriode] = useState("");
  const [reference, setReference] = useState("");
  const [siteId, setSiteId] = useState(sites[0]?.id ?? "");
  const [note, setNote] = useState("");

  // État édition inline
  const [editOrganisme, setEditOrganisme] = useState("");
  const [editMontant, setEditMontant] = useState("");
  const [editCategorie, setEditCategorie] = useState<ChargeFactureRow["categorie"]>("electricite");
  const [editDate, setEditDate] = useState("");
  const [editPeriode, setEditPeriode] = useState("");
  const [editReference, setEditReference] = useState("");
  const [editNote, setEditNote] = useState("");
  const [editSiteId, setEditSiteId] = useState("");

  const totalDa = bills.reduce((sum, b) => sum + Number(b.montant_da || 0), 0);
  const siteNameById = new Map(sites.map((s) => [s.id, s.label]));

  if (migrationMissing) {
    return (
      <div className="pg-notice" data-kind="info">
        La table <code>charges_factures</code> sera active dès que la migration <code>64-charges-factures-et-cohesion.sql</code> sera appliquée sur votre base Supabase.
      </div>
    );
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setBusyId("create");
    setFeedback(null);
    try {
      const fd = new FormData();
      fd.set("categorie", categorie);
      fd.set("organisme", organisme);
      fd.set("montantDa", montantDa);
      fd.set("dateFacture", dateFacture);
      fd.set("periode", periode);
      fd.set("reference", reference);
      fd.set("siteId", siteId);
      fd.set("note", note);
      fd.set("source", "manuel");
      const res = await createExpenseBillAction({}, fd);
      if (res.erreur) {
        setFeedback({ kind: "error", text: res.erreur });
      } else {
        setFeedback({ kind: "success", text: res.succes ?? "Facture enregistrée." });
        setMontantDa("");
        setPeriode("");
        setReference("");
        setNote("");
        router.refresh();
      }
    } finally {
      setBusyId(null);
    }
  }

  function startEdit(bill: ChargeFactureRow) {
    setEditingId(bill.id);
    setEditOrganisme(bill.organisme);
    setEditMontant(String(bill.montant_da));
    setEditCategorie(bill.categorie);
    setEditDate(bill.date_facture);
    setEditPeriode(bill.periode);
    setEditReference(bill.reference);
    setEditNote(bill.note ?? "");
    setEditSiteId(bill.site_id ?? "");
    setFeedback(null);
  }

  async function handleUpdate(id: string) {
    setBusyId(id);
    setFeedback(null);
    try {
      const fd = new FormData();
      fd.set("id", id);
      fd.set("categorie", editCategorie);
      fd.set("organisme", editOrganisme);
      fd.set("montantDa", editMontant);
      fd.set("dateFacture", editDate);
      fd.set("periode", editPeriode);
      fd.set("reference", editReference);
      fd.set("siteId", editSiteId);
      fd.set("note", editNote);
      const res = await updateExpenseBillAction({}, fd);
      if (res.erreur) {
        setFeedback({ kind: "error", text: res.erreur });
      } else {
        setFeedback({ kind: "success", text: res.succes ?? "Facture mise à jour." });
        setEditingId(null);
        router.refresh();
      }
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(id: string) {
    setBusyId(id);
    setFeedback(null);
    try {
      const fd = new FormData();
      fd.set("id", id);
      const res = await deleteExpenseBillAction({}, fd);
      if (res.erreur) {
        setFeedback({ kind: "error", text: res.erreur });
      } else {
        setFeedback({ kind: "success", text: res.succes ?? "Facture supprimée." });
        if (editingId === id) setEditingId(null);
        router.refresh();
      }
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="pg-stack">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm pg-muted">
          {bills.length} facture(s) enregistrée(s) · Total cumulé :{" "}
          <strong className="tabular-nums">{dinars(totalDa, false)}</strong>
        </p>
      </div>

      <form onSubmit={(e) => void handleCreate(e)} className="grid gap-3 rounded-xl border p-3.5 sm:grid-cols-2 lg:grid-cols-4">
        <label className="pg-field">
          Catégorie
          <select className="pg-input" value={categorie} onChange={(e) => setCategorie(e.target.value as ChargeFactureRow["categorie"])}>
            <option value="electricite">Électricité (Sonelgaz)</option>
            <option value="gaz">Gaz</option>
            <option value="eau">Eau (SEAAL / ADE)</option>
            <option value="loyer">Loyer</option>
            <option value="autre">Autre charge</option>
          </select>
        </label>
        <label className="pg-field">
          Organisme
          <input className="pg-input" required value={organisme} onChange={(e) => setOrganisme(e.target.value)} placeholder="Sonelgaz, SEAAL…" />
        </label>
        <label className="pg-field">
          Montant (DA)
          <input className="pg-input tabular-nums" type="number" min={1} step="any" required value={montantDa} onChange={(e) => setMontantDa(e.target.value)} placeholder="18500" />
        </label>
        <label className="pg-field">
          Date
          <input className="pg-input" type="date" required value={dateFacture} onChange={(e) => setDateFacture(e.target.value)} />
        </label>
        <label className="pg-field">
          Période
          <input className="pg-input" value={periode} onChange={(e) => setPeriode(e.target.value)} placeholder="Ex : T1 2026" />
        </label>
        <label className="pg-field">
          Référence
          <input className="pg-input" value={reference} onChange={(e) => setReference(e.target.value)} placeholder="N° facture" />
        </label>
        <label className="pg-field">
          Site concerné
          <select className="pg-input" value={siteId} onChange={(e) => setSiteId(e.target.value)}>
            <option value="">Établissement global</option>
            {sites.map((s) => (
              <option key={s.id} value={s.id}>{s.label}</option>
            ))}
          </select>
        </label>
        <div className="flex items-end">
          <button type="submit" className="pg-button w-full" disabled={busyId === "create"}>
            {busyId === "create" ? "Enregistrement…" : "Ajouter la facture"}
          </button>
        </div>
      </form>

      {feedback && (
        <div className="pg-notice" data-kind={feedback.kind}>
          {feedback.text}
        </div>
      )}

      {bills.length === 0 ? (
        <p className="text-sm pg-muted">
          Aucune facture d&apos;énergie ou de loyer enregistrée pour le moment. Scannez une photo ci-dessus ou saisissez une facture manuellement.
        </p>
      ) : (
        <div className="pg-table-wrap">
          <table className="pg-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Type</th>
                <th>Organisme &amp; réf.</th>
                <th>Site</th>
                <th className="text-right">Montant</th>
                <th className="text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {bills.map((b) => (
                <tr key={b.id}>
                  {editingId === b.id ? (
                    <td colSpan={6}>
                      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4 py-2">
                        <input className="pg-input" type="date" value={editDate} onChange={(e) => setEditDate(e.target.value)} />
                        <select className="pg-input" value={editCategorie} onChange={(e) => setEditCategorie(e.target.value as ChargeFactureRow["categorie"])}>
                          <option value="electricite">Électricité</option>
                          <option value="gaz">Gaz</option>
                          <option value="eau">Eau</option>
                          <option value="loyer">Loyer</option>
                          <option value="autre">Autre</option>
                        </select>
                        <input className="pg-input" value={editOrganisme} onChange={(e) => setEditOrganisme(e.target.value)} />
                        <input className="pg-input tabular-nums" type="number" min={1} step="any" value={editMontant} onChange={(e) => setEditMontant(e.target.value)} />
                        <input className="pg-input" value={editPeriode} onChange={(e) => setEditPeriode(e.target.value)} placeholder="Période" />
                        <input className="pg-input" value={editReference} onChange={(e) => setEditReference(e.target.value)} placeholder="Référence" />
                        <select className="pg-input" value={editSiteId} onChange={(e) => setEditSiteId(e.target.value)}>
                          <option value="">Global</option>
                          {sites.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
                        </select>
                        <div className="flex gap-2">
                          <button type="button" className="pg-button text-xs" disabled={busyId === b.id} onClick={() => void handleUpdate(b.id)}>
                            Enregistrer
                          </button>
                          <button type="button" className="pg-button pg-button-secondary text-xs" onClick={() => setEditingId(null)}>
                            Annuler
                          </button>
                        </div>
                      </div>
                    </td>
                  ) : (
                    <>
                      <td className="tabular-nums">{b.date_facture}</td>
                      <td>
                        <span className="pg-badge" data-tone={b.categorie === "gaz" || b.categorie === "electricite" ? "warning" : "planned"}>
                          {LABELS[b.categorie]}
                        </span>
                      </td>
                      <td>
                        <strong>{b.organisme}</strong>
                        {(b.periode || b.reference) && (
                          <span className="block text-xs pg-muted">
                            {[b.periode, b.reference].filter(Boolean).join(" · ")}
                          </span>
                        )}
                      </td>
                      <td className="text-xs pg-muted">{b.site_id ? siteNameById.get(b.site_id) ?? "Site" : "Global"}</td>
                      <td className="text-right font-semibold tabular-nums">{dinars(Number(b.montant_da), false)}</td>
                      <td className="text-right">
                        <div className="inline-flex gap-1.5">
                          <button type="button" className="pg-button pg-button-secondary text-xs" onClick={() => startEdit(b)}>
                            Modifier
                          </button>
                          <button
                            type="button"
                            className="pg-button pg-button-secondary pg-danger text-xs"
                            disabled={busyId === b.id}
                            onClick={() => void handleDelete(b.id)}
                          >
                            Suppr.
                          </button>
                        </div>
                      </td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}