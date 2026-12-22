"use client";

import { logIgnoredError } from "../lib/safe-error.ts";
import { useEffect, useState, useSyncExternalStore, useTransition, type FormEvent } from "react";
import {
  applyWholesalerPayment,
  computeB2bNetDeliveryDa,
  loadWholesalerDebts,
  saveWholesalerDebts,
  sumOpenWholesalerDebtsDa,
  WHOLESALER_CATEGORY_LABELS,
  WHOLESALER_DEBTS_EVENT,
  WHOLESALER_DEBTS_STORAGE_PREFIX,
  wholesalerDebtBalanceDa,
  type WholesalerCategory,
  type WholesalerDebtEntry,
  type WholesalerPaymentMode,
} from "@/lib/dz-terrain-engine";
import {
  loadDzTerrainCloudAction,
  payWholesalerDebtCloudAction,
  upsertWholesalerDebtCloudAction,
} from "@/lib/actions-dz-terrain";
import { createCreditCloud } from "@/lib/actions-credits";
import {
  DEMO_CREDITS_KEY_PREFIX,
  starterDemoCredits,
  sumOpenCreditsDa,
  type CreditEntry,
} from "@/lib/credits";
import { whatsappUrl } from "@/lib/whatsapp";
import { dinars } from "@/lib/workspace-data";
import CreditsWorkspace from "./credits-workspace";

const PAY_MODE_LABELS: Record<WholesalerPaymentMode, string> = {
  especes: "Espèces",
  baridimob: "BaridiMob",
  cheque: "Chèque / Virement",
};

function buildB2bSlipWhatsappMessage(params: {
  shop: string;
  clientName: string;
  today: string;
  deliveredDa: number;
  returnedDa: number;
  paidNowDa: number;
  netDueDa: number;
  payMode: string;
  note: string;
  lang: "fr" | "ar";
}): string {
  const fmt = (n: number) => `${Math.round(n).toLocaleString("fr-FR")} DA`;
  if (params.lang === "ar") {
    return [
      `وصل تسليم B2B — ${params.shop} (${params.today})`,
      `الزبون: ${params.clientName}`,
      `قيمة التسليم: ${fmt(params.deliveredDa)}`,
      ...(params.returnedDa > 0 ? [`المرتجعات غير المباعة: -${fmt(params.returnedDa)}`] : []),
      ...(params.paidNowDa > 0 ? [`المدفوع اليوم (${params.payMode}): -${fmt(params.paidNowDa)}`] : []),
      `الباقي على الحساب (كريدي): ${fmt(Math.max(0, params.netDueDa - params.paidNowDa))}`,
      ...(params.note ? [`ملاحظة: ${params.note}`] : []),
    ].join("\n");
  }
  return [
    `Bon de livraison B2B — ${params.shop} (${params.today})`,
    `Client pro : ${params.clientName}`,
    `Livré ce matin : ${fmt(params.deliveredDa)}`,
    ...(params.returnedDa > 0 ? [`Retours invendus déduits : -${fmt(params.returnedDa)}`] : []),
    ...(params.paidNowDa > 0 ? [`Encaissé (${params.payMode}) : -${fmt(params.paidNowDa)}`] : []),
    `Solde ajouté au compte : ${fmt(Math.max(0, params.netDueDa - params.paidNowDa))}`,
    ...(params.note ? [`Détail : ${params.note}`] : []),
  ].join("\n");
}

/**
 * Raccourci compact B2B (Livraison Café / Hôtel + Retours invendus)
 * intégrable directement dans la Caisse rapide et dans le Carnet Crédits.
 */
export function B2bQuickDeliveryComposer({
  mode,
  scopeKey,
  shop,
  today,
  compact = false,
  onCreated,
}: {
  mode: "demo" | "supabase";
  scopeKey: string;
  shop: string;
  today: string;
  compact?: boolean;
  onCreated?: () => void;
}) {
  const [open, setOpen] = useState(!compact);
  const [clientName, setClientName] = useState("");
  const [phone, setPhone] = useState("");
  const [delivered, setDelivered] = useState("");
  const [returned, setReturned] = useState("0");
  const [paidNow, setPaidNow] = useState("0");
  const [payMode, setPayMode] = useState<"Espèces" | "BaridiMob">("Espèces");
  const [note, setNote] = useState("");
  const [pending, startTransition] = useTransition();
  const [feedback, setFeedback] = useState<{ kind: "success" | "error"; text: string; waFr?: string; waAr?: string } | null>(null);

  const calc = computeB2bNetDeliveryDa(Number(delivered) || 0, Number(returned) || 0);
  const paidNum = Math.max(0, Math.min(calc.netDueDa, Number(paidNow) || 0));
  const remainingDue = Math.max(0, Math.round((calc.netDueDa - paidNum) * 100) / 100);

  function submit(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    const cleanName = clientName.trim();
    if (!cleanName || calc.netDueDa <= 0) {
      setFeedback({ kind: "error", text: "Indiquez le nom du café/client pro et un montant livré valide." });
      return;
    }

    const fullNote = [
      `BL B2B ${today} · Livré ${Math.round(calc.deliveredDa).toLocaleString("fr-FR")} DA`,
      calc.returnedUnsoldDa > 0 ? `Retours invendus −${Math.round(calc.returnedUnsoldDa).toLocaleString("fr-FR")} DA` : null,
      paidNum > 0 ? `Payé ${Math.round(paidNum).toLocaleString("fr-FR")} DA (${payMode})` : null,
      note.trim() || null,
    ]
      .filter(Boolean)
      .join(" · ");

    const msgFr = buildB2bSlipWhatsappMessage({
      shop,
      clientName: cleanName,
      today,
      deliveredDa: calc.deliveredDa,
      returnedDa: calc.returnedUnsoldDa,
      paidNowDa: paidNum,
      netDueDa: calc.netDueDa,
      payMode,
      note: note.trim(),
      lang: "fr",
    });
    const msgAr = buildB2bSlipWhatsappMessage({
      shop,
      clientName: cleanName,
      today,
      deliveredDa: calc.deliveredDa,
      returnedDa: calc.returnedUnsoldDa,
      paidNowDa: paidNum,
      netDueDa: calc.netDueDa,
      payMode,
      note: note.trim(),
      lang: "ar",
    });
    const waFr = whatsappUrl(phone, msgFr);
    const waAr = whatsappUrl(phone, msgAr);

    if (mode === "demo") {
      try {
        const storageKey = `${DEMO_CREDITS_KEY_PREFIX}${scopeKey}`;
        const raw = window.localStorage.getItem(storageKey);
        const current: CreditEntry[] = raw ? JSON.parse(raw) : starterDemoCredits(today);
        const entry: CreditEntry = {
          id: crypto.randomUUID(),
          nomDebiteur: cleanName,
          telephone: phone.trim(),
          typeCompte: "cafe_entreprise",
          montantTotalDa: calc.netDueDa,
          montantRegleDa: paidNum,
          dateEcheance: null,
          note: fullNote,
          statut: paidNum >= calc.netDueDa ? "solde" : "ouvert",
          reglements:
            paidNum > 0
              ? [{ montantDa: paidNum, note: `Acompte livraison (${payMode})`, at: new Date().toISOString() }]
              : [],
          createdAt: new Date().toISOString(),
        };
        window.localStorage.setItem(storageKey, JSON.stringify([entry, ...current]));
        window.dispatchEvent(new Event("patisgest-credits-updated"));
      } catch (ignoredErr) {
        /* ignore */
        logIgnoredError("b2b-wholesaler-ledger", ignoredErr);
      }
      setClientName("");
      setDelivered("");
      setReturned("0");
      setPaidNow("0");
      setNote("");
      setFeedback({
        kind: "success",
        text: `Livraison B2B enregistrée · Net ajouté au carnet : ${dinars(remainingDue, false)}.`,
        waFr,
        waAr,
      });
      onCreated?.();
      return;
    }

    startTransition(async () => {
      const res = await createCreditCloud({
        nomDebiteur: cleanName,
        telephone: phone.trim(),
        typeCompte: "cafe_entreprise",
        montantTotalDa: calc.netDueDa,
        montantRegleDa: paidNum,
        note: fullNote,
      });
      if (!res.ok) {
        setFeedback({ kind: "error", text: res.erreur ?? "Impossible d’enregistrer le BL B2B." });
        return;
      }
      setClientName("");
      setDelivered("");
      setReturned("0");
      setPaidNow("0");
      setNote("");
      setFeedback({
        kind: "success",
        text: `Livraison B2B synchronisée · Solde ajouté : ${dinars(remainingDue, false)}.`,
        waFr,
        waAr,
      });
      onCreated?.();
    });
  }

  return (
    <div className="rounded-xl border border-[var(--pg-border)] bg-[var(--pg-surface)] p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <strong className="text-sm block">Livraison Café / Hôtel / Salle (B2B &amp; Cridi)</strong>
          <span className="text-xs pg-muted">
            Bon du matin, déduction des retours invendus et envoi du solde sur WhatsApp en 1 clic.
          </span>
        </div>
        {compact && (
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            className="pg-button pg-button-secondary text-xs min-h-[40px] whitespace-nowrap shrink-0"
          >
            {open ? "Fermer" : "+ Livraison B2B"}
          </button>
        )}
      </div>

      {feedback && (
        <div className="pg-notice flex flex-wrap items-center justify-between gap-2" data-kind={feedback.kind}>
          <span>{feedback.text}</span>
          {feedback.waFr && (
            <div className="flex flex-wrap gap-2">
              <a
                href={feedback.waFr}
                target="_blank"
                rel="noopener noreferrer"
                className="pg-button pg-button-secondary text-xs whitespace-nowrap shrink-0"
              >
                Reçu WhatsApp FR
              </a>
              <a
                href={feedback.waAr}
                target="_blank"
                rel="noopener noreferrer"
                className="pg-button pg-button-secondary text-xs whitespace-nowrap shrink-0"
              >
                وصل واتساب عربي
              </a>
            </div>
          )}
        </div>
      )}

      {open && (
        <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <label className="pg-field">
            Café / Client pro *
            <input
              type="text"
              className="pg-input"
              required
              value={clientName}
              onChange={(e) => setClientName(e.target.value)}
              placeholder="Ex : Café Le Jasmin, Salle El Feth…"
            />
          </label>
          <label className="pg-field">
            Téléphone WhatsApp
            <input
              type="tel"
              className="pg-input"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="0550 00 00 00"
            />
          </label>
          <label className="pg-field">
            Montant livré (DA) *
            <input
              type="number"
              min="1"
              step="10"
              required
              className="pg-input tabular-nums"
              value={delivered}
              onChange={(e) => setDelivered(e.target.value)}
              placeholder="Ex : 12 000"
            />
          </label>
          <label className="pg-field">
            Retours invendus veille (DA)
            <input
              type="number"
              min="0"
              step="10"
              className="pg-input tabular-nums"
              value={returned}
              onChange={(e) => setReturned(e.target.value)}
              placeholder="0"
            />
          </label>
          <label className="pg-field">
            Encaissé sur place (DA)
            <input
              type="number"
              min="0"
              step="10"
              className="pg-input tabular-nums"
              value={paidNow}
              onChange={(e) => setPaidNow(e.target.value)}
              placeholder="0"
            />
          </label>
          <label className="pg-field">
            Mode d’encaissement
            <select
              className="pg-input"
              value={payMode}
              onChange={(e) => setPayMode(e.target.value as "Espèces" | "BaridiMob")}
            >
              <option value="Espèces">Espèces</option>
              <option value="BaridiMob">BaridiMob</option>
            </select>
          </label>
          <label className="pg-field sm:col-span-2">
            Détail livraison (optionnel)
            <input
              type="text"
              className="pg-input"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Ex : 40 mille-feuilles + 30 croissants · 4 retours"
            />
          </label>
          <div className="flex flex-col justify-end">
            <button type="submit" disabled={pending} className="pg-button min-h-[42px] whitespace-nowrap">
              {pending
                ? "Enregistrement…"
                : `Valider BL · Reste ${Math.round(remainingDue).toLocaleString("fr-FR")} DA`}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

/**
 * Carnet complet Crédits B2B (Cafés, Hôtels, Particuliers) + Dettes Grossistes (Propriétaire).
 */
export default function B2bWholesalerLedger({
  mode,
  scopeKey,
  shop,
  today,
  initialCredits = [],
  canSeeWholesalers = true,
  sites = [],
  defaultSiteId,
}: {
  mode: "demo" | "supabase";
  scopeKey: string;
  shop: string;
  today: string;
  initialCredits?: CreditEntry[];
  canSeeWholesalers?: boolean;
  sites?: { id: string; label: string }[];
  defaultSiteId?: string;
}) {
  const [segment, setSegment] = useState<"b2b" | "grossistes">("b2b");
  const [showAddDebt, setShowAddDebt] = useState(false);
  const [payingDebtId, setPayingDebtId] = useState<string | null>(null);
  const [payAmount, setPayAmount] = useState("");
  const [payMode, setPayMode] = useState<WholesalerPaymentMode>("especes");
  const [payNote, setPayNote] = useState("");
  const [debtFeedback, setDebtFeedback] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [pending, startTransition] = useTransition();

  const debtSnapshot = useSyncExternalStore(
    (cb) => {
      window.addEventListener("storage", cb);
      window.addEventListener(WHOLESALER_DEBTS_EVENT, cb);
      return () => {
        window.removeEventListener("storage", cb);
        window.removeEventListener(WHOLESALER_DEBTS_EVENT, cb);
      };
    },
    () => {
      try {
        return window.localStorage.getItem(`${WHOLESALER_DEBTS_STORAGE_PREFIX}${scopeKey}`) ?? "__UNSET__";
      } catch {
        return "__UNSET__";
      }
    },
    () => "__UNSET__",
  );

  // Hydratation cloud des dettes grossistes (Propriétaire uniquement)
  useEffect(() => {
    if (mode !== "supabase" || !canSeeWholesalers) return;
    let active = true;
    void loadDzTerrainCloudAction().then((snap) => {
      if (!active || !snap.ok) return;
      saveWholesalerDebts(scopeKey, snap.wholesalerDebts);
    });
    return () => {
      active = false;
    };
  }, [mode, scopeKey, canSeeWholesalers]);

  const wholesalerDebts: WholesalerDebtEntry[] =
    debtSnapshot !== undefined ? loadWholesalerDebts(scopeKey, today, mode === "demo") : [];

  const openDebtsDa = sumOpenWholesalerDebtsDa(wholesalerDebts);
  const openCreditsDa = sumOpenCreditsDa(initialCredits);
  const netCridiDa = Math.round(openCreditsDa - openDebtsDa);

  function handleCreateWholesalerDebt(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setDebtFeedback(null);
    const fd = new FormData(e.currentTarget);
    const fournisseurNom = String(fd.get("fournisseurNom") ?? "").trim();
    const telephone = String(fd.get("telephone") ?? "").trim();
    const categorie = String(fd.get("categorie") ?? "matieres") as WholesalerCategory;
    const montantTotalDa = Number(fd.get("montantTotal"));
    const montantRegleDa = Math.max(0, Number(fd.get("montantRegle")) || 0);
    const dateEcheance = String(fd.get("dateEcheance") ?? "").trim() || null;
    const note = String(fd.get("note") ?? "").trim();

    if (!fournisseurNom || !Number.isFinite(montantTotalDa) || montantTotalDa <= 0 || montantRegleDa > montantTotalDa) {
      setDebtFeedback({ kind: "error", text: "Vérifiez le nom du grossiste et les montants en DA." });
      return;
    }

    const entry: WholesalerDebtEntry = {
      id: crypto.randomUUID(),
      fournisseurNom,
      telephone,
      categorie,
      montantTotalDa: Math.round(montantTotalDa),
      montantRegleDa: Math.round(montantRegleDa),
      dateEcheance,
      note,
      statut: montantRegleDa >= montantTotalDa ? "solde" : "ouvert",
      reglements:
        montantRegleDa > 0
          ? [{ montantDa: Math.round(montantRegleDa), mode: "especes", note: "Acompte initial", at: new Date().toISOString() }]
          : [],
      createdAt: new Date().toISOString(),
    };

    const next = [entry, ...wholesalerDebts];
    saveWholesalerDebts(scopeKey, next);
    e.currentTarget.reset();
    setShowAddDebt(false);

    if (mode === "supabase") {
      startTransition(async () => {
        const res = await upsertWholesalerDebtCloudAction(entry);
        setDebtFeedback({
          kind: "success",
          text: res.ok
            ? "Dette grossiste enregistrée et synchronisée."
            : "Dette enregistrée localement (en attente de synchro cloud).",
        });
      });
    } else {
      setDebtFeedback({ kind: "success", text: "Dette grossiste enregistrée." });
    }
  }

  function handlePayWholesaler(debt: WholesalerDebtEntry) {
    setDebtFeedback(null);
    const amount = Number(payAmount);
    const rem = wholesalerDebtBalanceDa(debt);
    if (!Number.isFinite(amount) || amount <= 0 || amount > rem) {
      setDebtFeedback({ kind: "error", text: `Entrez un montant entre 1 et ${Math.round(rem).toLocaleString("fr-FR")} DA.` });
      return;
    }

    const updatedEntry = applyWholesalerPayment(debt, amount, payMode, payNote);
    const next = wholesalerDebts.map((d) => (d.id === debt.id ? updatedEntry : d));
    saveWholesalerDebts(scopeKey, next);
    setPayingDebtId(null);
    setPayAmount("");
    setPayNote("");

    if (mode === "supabase") {
      startTransition(async () => {
        const res = await payWholesalerDebtCloudAction({
          debtId: debt.id,
          montantDa: amount,
          mode: payMode,
          note: payNote,
        });
        setDebtFeedback({
          kind: "success",
          text: res.ok
            ? `Versement de ${dinars(amount, false)} (${PAY_MODE_LABELS[payMode]}) synchronisé.`
            : `Versement de ${dinars(amount, false)} enregistré localement.`,
        });
      });
    } else {
      setDebtFeedback({
        kind: "success",
        text: `Versement de ${dinars(amount, false)} (${PAY_MODE_LABELS[payMode]}) enregistré.`,
      });
    }
  }

  return (
    <section
      id="carnet-credits"
      className="pg-card pg-card-pad pg-stack"
      aria-label="Carnet Crédits B2B et Dettes Grossistes"
    >
      <div className="pg-card-head">
        <div>
          <p className="text-xs font-medium pg-muted">
            Carnet Cridi DZ · Cafés, Hôtels, Salles des fêtes &amp; Grossistes
          </p>
          <h3>Crédits B2B &amp; Dettes Grossistes</h3>
          {canSeeWholesalers && (
            <p className="text-xs pg-muted tabular-nums mt-0.5">
              À encaisser B2B : <strong style={{ color: "#16a34a" }}>{dinars(openCreditsDa, false)}</strong> · À régler grossistes :{" "}
              <strong style={{ color: "#dc2626" }}>{dinars(openDebtsDa, false)}</strong> · Position nette :{" "}
              <strong>{netCridiDa >= 0 ? "+" : ""}{dinars(netCridiDa, false)}</strong>
            </p>
          )}
        </div>

        <div className="flex items-center gap-1 p-1 rounded-lg border border-[var(--pg-border)] bg-[var(--pg-subtle)]">
          <button
            type="button"
            onClick={() => setSegment("b2b")}
            className="px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            style={
              segment === "b2b"
                ? { background: "var(--pg-surface)", color: "var(--pg-ink)", boxShadow: "0 1px 2px rgba(0,0,0,0.06)" }
                : { color: "var(--pg-muted)" }
            }
          >
            Clients &amp; Cafés B2B
          </button>
          {canSeeWholesalers && (
            <button
              type="button"
              onClick={() => setSegment("grossistes")}
              className="px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              style={
                segment === "grossistes"
                  ? { background: "var(--pg-surface)", color: "var(--pg-ink)", boxShadow: "0 1px 2px rgba(0,0,0,0.06)" }
                  : { color: "var(--pg-muted)" }
              }
            >
              Dettes Grossistes ({wholesalerDebts.filter((d) => d.statut === "ouvert").length})
            </button>
          )}
        </div>
      </div>

      {segment === "b2b" && (
        <div className="space-y-4">
          <B2bQuickDeliveryComposer mode={mode} scopeKey={scopeKey} shop={shop} today={today} compact />
          <CreditsWorkspace
            mode={mode}
            scopeKey={scopeKey}
            shop={shop}
            today={today}
            initialCredits={initialCredits}
            canManageAdmin={canSeeWholesalers}
            sites={sites}
            defaultSiteId={defaultSiteId}
          />
        </div>
      )}

      {segment === "grossistes" && canSeeWholesalers && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm pg-muted tabular-nums">
              Total dû aux grossistes : <strong style={{ color: "#dc2626" }}>{dinars(openDebtsDa, false)}</strong>
            </span>
            <button
              type="button"
              onClick={() => setShowAddDebt((v) => !v)}
              className="pg-button text-xs min-h-[40px] whitespace-nowrap shrink-0"
            >
              {showAddDebt ? "Fermer" : "+ Nouvelle facture grossiste"}
            </button>
          </div>

          {debtFeedback && (
            <div className="pg-notice" data-kind={debtFeedback.kind}>
              {debtFeedback.text}
            </div>
          )}

          {showAddDebt && (
            <form
              onSubmit={handleCreateWholesalerDebt}
              className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 rounded-xl border border-[var(--pg-border)] p-4"
            >
              <label className="pg-field">
                Nom du grossiste *
                <input name="fournisseurNom" type="text" required className="pg-input" placeholder="Ex : Grossiste Amandes Blida" />
              </label>
              <label className="pg-field">
                Téléphone
                <input name="telephone" type="tel" className="pg-input" placeholder="0550 00 00 00" />
              </label>
              <label className="pg-field">
                Catégorie
                <select name="categorie" className="pg-input" defaultValue="matieres">
                  {Object.entries(WHOLESALER_CATEGORY_LABELS).map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="pg-field">
                Montant total facture (DA) *
                <input name="montantTotal" type="number" min="1" step="10" required className="pg-input tabular-nums" placeholder="65000" />
              </label>
              <label className="pg-field">
                Déjà versé (DA)
                <input name="montantRegle" type="number" min="0" step="10" defaultValue="0" className="pg-input tabular-nums" />
              </label>
              <label className="pg-field">
                Date d’échéance
                <input name="dateEcheance" type="date" className="pg-input tabular-nums" />
              </label>
              <label className="pg-field sm:col-span-2">
                Détail (beurre, amandes, boîtes…)
                <input name="note" type="text" className="pg-input" placeholder="Ex : 20 kg beurre + 15 kg amandes" />
              </label>
              <div className="flex items-end">
                <button type="submit" disabled={pending} className="pg-button w-full min-h-[42px]">
                  {pending ? "Enregistrement…" : "Enregistrer la dette"}
                </button>
              </div>
            </form>
          )}

          {wholesalerDebts.length === 0 ? (
            <p className="text-sm pg-muted py-4">
              Aucune dette grossiste enregistrée. Ajoutez vos achats à crédit (beurre, amandes, farine, boîtes) pour suivre chaque tranche payée.
            </p>
          ) : (
            <div className="divide-y divide-[var(--pg-border)] border-t border-b border-[var(--pg-border)]">
              {wholesalerDebts.map((debt) => {
                const rest = wholesalerDebtBalanceDa(debt);
                const overdue = Boolean(debt.statut === "ouvert" && debt.dateEcheance && debt.dateEcheance < today);
                const isPaying = payingDebtId === debt.id;

                return (
                  <div key={debt.id} className="py-3.5 space-y-2">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <strong className="text-sm block">{debt.fournisseurNom}</strong>
                        <p className="text-xs pg-muted tabular-nums">
                          {WHOLESALER_CATEGORY_LABELS[debt.categorie]}
                          {debt.dateEcheance ? ` · Échéance ${debt.dateEcheance}` : ""}
                          {overdue ? " · Échéance dépassée" : ""}
                          {debt.note ? ` · ${debt.note}` : ""}
                        </p>
                      </div>
                      <div className="text-end tabular-nums">
                        <strong
                          className="text-sm block"
                          style={{ color: rest > 0 ? (overdue ? "#dc2626" : "#d97706") : "#16a34a" }}
                        >
                          {rest > 0 ? `Reste ${dinars(rest, false)}` : "Soldé"}
                        </strong>
                        <span className="text-xs pg-muted">
                          Versé {dinars(debt.montantRegleDa, false)} / {dinars(debt.montantTotalDa, false)}
                        </span>
                      </div>
                    </div>

                    {debt.statut === "ouvert" && (
                      <div className="flex flex-wrap items-center gap-2">
                        {!isPaying ? (
                          <button
                            type="button"
                            onClick={() => {
                              setPayingDebtId(debt.id);
                              setPayAmount(String(Math.round(rest)));
                            }}
                            className="pg-button pg-button-secondary text-xs min-h-[38px] whitespace-nowrap shrink-0"
                          >
                            Verser une tranche
                          </button>
                        ) : (
                          <div className="flex flex-wrap items-center gap-2 w-full">
                            <input
                              type="number"
                              min="1"
                              max={rest}
                              step="10"
                              className="pg-input text-xs tabular-nums"
                              style={{ width: 130 }}
                              value={payAmount}
                              onChange={(e) => setPayAmount(e.target.value)}
                              aria-label="Montant du versement"
                            />
                            <select
                              className="pg-input text-xs"
                              style={{ width: "auto" }}
                              value={payMode}
                              onChange={(e) => setPayMode(e.target.value as WholesalerPaymentMode)}
                              aria-label="Mode de règlement"
                            >
                              <option value="especes">Espèces</option>
                              <option value="baridimob">BaridiMob</option>
                              <option value="cheque">Chèque / Virement</option>
                            </select>
                            <input
                              type="text"
                              className="pg-input text-xs flex-1 min-w-[140px]"
                              value={payNote}
                              onChange={(e) => setPayNote(e.target.value)}
                              placeholder="Note (ex. reçu n°…)"
                            />
                            <button
                              type="button"
                              disabled={pending}
                              onClick={() => handlePayWholesaler(debt)}
                              className="pg-button text-xs min-h-[38px] whitespace-nowrap shrink-0"
                            >
                              Valider
                            </button>
                            <button
                              type="button"
                              onClick={() => setPayingDebtId(null)}
                              className="pg-button pg-button-secondary text-xs min-h-[38px] whitespace-nowrap shrink-0"
                            >
                              Annuler
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
