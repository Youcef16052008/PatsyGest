"use client";

import { logIgnoredError } from "../lib/safe-error.ts";
import { useState, useSyncExternalStore } from "react";
import {
  buildDzEveningZTicket,
  computeMonthlyAttendanceSummary,
  DRAWER_CASHOUTS_EVENT,
  DRAWER_CASHOUTS_STORAGE_PREFIX,
  EXPRESS_ATTENDANCE_EVENT,
  EXPRESS_ATTENDANCE_STORAGE_PREFIX,
  loadDrawerCashOuts,
  loadExpressAttendance,
  loadWholesalerDebts,
  summarizeDrawerCashOutsForDay,
  sumOpenWholesalerDebtsDa,
  WHOLESALER_DEBTS_EVENT,
  WHOLESALER_DEBTS_STORAGE_PREFIX,
} from "@/lib/dz-terrain-engine";
import { whatsappUrl } from "@/lib/whatsapp";
import { dinars } from "@/lib/workspace-data";

function subscribeAllLiveSources(cb: () => void) {
  window.addEventListener("storage", cb);
  window.addEventListener(DRAWER_CASHOUTS_EVENT, cb);
  window.addEventListener(EXPRESS_ATTENDANCE_EVENT, cb);
  window.addEventListener(WHOLESALER_DEBTS_EVENT, cb);
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener(DRAWER_CASHOUTS_EVENT, cb);
    window.removeEventListener(EXPRESS_ATTENDANCE_EVENT, cb);
    window.removeEventListener(WHOLESALER_DEBTS_EVENT, cb);
  };
}

export default function EveningZTicketPanel({
  scopeKey,
  cashOutScopeId,
  shopName,
  todayIso,
  ownerPhoneDefault = "",
  revenueTodayDa,
  cashSalesDa,
  cardOrBaridiSalesDa,
  cashExpectedDa,
  cashCountedDa = null,
  cashVarianceDa = null,
  tomorrowCakesCount = 0,
  tomorrowCakesBalanceDa = 0,
  openB2bCreditsDa = 0,
  timbreFiscalDa = 0,
  cautionsNetEspecesDa = 0,
  available = true,
  compact = false,
  synthese,
}: {
  scopeKey: string;
  cashOutScopeId?: string;
  shopName: string;
  todayIso: string;
  ownerPhoneDefault?: string;
  revenueTodayDa: number;
  cashSalesDa: number;
  cardOrBaridiSalesDa: number;
  cashExpectedDa?: number;
  cashCountedDa?: number | null;
  cashVarianceDa?: number | null;
  tomorrowCakesCount?: number;
  tomorrowCakesBalanceDa?: number;
  openB2bCreditsDa?: number;
  timbreFiscalDa?: number;
  cautionsNetEspecesDa?: number;
  available?: boolean;
  compact?: boolean;
  /** Synthèse journalière renvoyée par le serveur ; conservée pour
   *  l'export de clôture (le panneau reste autonome hors ligne). */
  synthese?: unknown;
}) {
  const [lang, setLang] = useState<"fr" | "ar">("fr");
  const [phone, setPhone] = useState(ownerPhoneDefault);
  const [copied, setCopied] = useState(false);

  const effectiveCashScope = cashOutScopeId || scopeKey;

  const liveKey = useSyncExternalStore(
    subscribeAllLiveSources,
    () => {
      try {
        return [
          window.localStorage.getItem(`${DRAWER_CASHOUTS_STORAGE_PREFIX}${effectiveCashScope}`) ?? "",
          window.localStorage.getItem(`${EXPRESS_ATTENDANCE_STORAGE_PREFIX}${scopeKey}`) ?? "",
          window.localStorage.getItem(`${WHOLESALER_DEBTS_STORAGE_PREFIX}${scopeKey}`) ?? "",
        ].join("::");
      } catch {
        return "";
      }
    },
    () => "",
  );

  // Lecture agrégée en temps réel (dépend de liveKey)
  const cashOuts = liveKey !== undefined ? loadDrawerCashOuts(effectiveCashScope) : [];
  const dayOuts = summarizeDrawerCashOutsForDay(cashOuts, todayIso);
  const attendance = liveKey !== undefined ? loadExpressAttendance(scopeKey) : [];
  const attSummary = computeMonthlyAttendanceSummary(attendance, todayIso.slice(0, 7), todayIso);
  const debts = liveKey !== undefined ? loadWholesalerDebts(scopeKey) : [];
  const openWholesalerDebtsDa = sumOpenWholesalerDebtsDa(debts);

  const ticket = buildDzEveningZTicket({
    shopName,
    todayIso,
    revenueTodayDa,
    cashSalesDa,
    cardOrBaridiSalesDa,
    drawerMarketDa: dayOuts.achatMarcheDa,
    drawerAdvancesDa: dayOuts.avanceOuvrierDa,
    drawerOwnerDa: dayOuts.retraitPatronDa,
    cashExpectedDa: cashExpectedDa ?? cashSalesDa,
    timbreFiscalDa,
    cautionsNetEspecesDa,
    cashCountedDa,
    cashVarianceDa,
    tomorrowCakesCount,
    tomorrowCakesBalanceDa,
    openB2bCreditsDa,
    openWholesalerDebtsDa,
    todayPresentCount: attSummary.todayPresentCount,
    todayHalfCount: attSummary.todayHalfCount,
    todayAbsentCount: attSummary.todayAbsentCount,
    lang,
  });

  const waHref = whatsappUrl(phone, ticket.text);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(ticket.text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch (ignoredErr) {
      /* ignore */
      logIgnoredError("evening-zticket-panel", ignoredErr);
    }
  }

  return (
    <section
      id="bilan-soir-whatsapp"
      className="pg-card pg-card-pad pg-stack"
      aria-label="Bilan du soir WhatsApp et Ticket Z"
    >
      <div className="pg-card-head">
        <div>
          <p className="text-xs font-medium pg-muted">
            Ticket Z simplifié · 6 lignes prêtes à 21h · {todayIso}
          </p>
          <h3>Bilan du soir WhatsApp en 1 clic</h3>
          {!compact && (
            <p className="text-xs pg-muted tabular-nums mt-0.5">
              Ventes {dinars(revenueTodayDa, false)} · Sorties tiroir −{dinars(ticket.totalDrawerOutDa, false)} · Net tiroir{" "}
              <strong>{dinars(ticket.netCashAfterOutsDa, false)}</strong>
            </p>
          )}
        </div>

        <div className="flex items-center gap-1 p-1 rounded-lg border border-[var(--pg-border)] bg-[var(--pg-subtle)]">
          <button
            type="button"
            onClick={() => setLang("fr")}
            className="px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap shrink-0 cursor-pointer"
            style={lang === "fr" ? { background: "var(--pg-surface)", color: "var(--pg-ink)" } : { color: "var(--pg-muted)" }}
          >
            Français
          </button>
          <button
            type="button"
            onClick={() => setLang("ar")}
            className="px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap shrink-0 cursor-pointer"
            style={lang === "ar" ? { background: "var(--pg-surface)", color: "var(--pg-ink)" } : { color: "var(--pg-muted)" }}
          >
            العربية
          </button>
        </div>
      </div>

      {!available && <p role="status" className="pg-notice" data-kind="warning">Synthèse caisse indisponible : aucun ticket Z ne peut être envoyé.</p>}
      <div className="flex flex-wrap items-end gap-3">
        <label className="pg-field flex-1 min-w-[200px] max-w-xs">
          WhatsApp du propriétaire
          <input
            type="tel"
            className="pg-input text-sm"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="0550 00 00 00"
          />
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <a
            href={available ? waHref : undefined}
            aria-disabled={!available}
            target="_blank"
            rel="noopener noreferrer"
            className="pg-button text-xs min-h-[42px] whitespace-nowrap shrink-0"
          >
            {lang === "ar" ? "إرسال ملخص اليوم واتساب" : "Envoyer sur WhatsApp"}
          </a>
          <button
            type="button"
            disabled={!available}
            onClick={() => void handleCopy()}
            className="pg-button pg-button-secondary text-xs min-h-[42px] whitespace-nowrap shrink-0"
          >
            {copied ? "Copié ✓" : "Copier"}
          </button>
          <button
            type="button"
            disabled={!available}
            onClick={() => window.print()}
            className="pg-button pg-button-secondary text-xs min-h-[42px] whitespace-nowrap shrink-0"
          >
            Imprimer Ticket Z (80 mm)
          </button>
        </div>
      </div>

      <pre
        dir={lang === "ar" ? "rtl" : "ltr"}
        className="rounded-xl border border-[var(--pg-border)] bg-[var(--pg-subtle)] p-3.5 text-xs sm:text-sm font-sans whitespace-pre-wrap leading-relaxed tabular-nums"
      >
        {ticket.text}
      </pre>
    </section>
  );
}
