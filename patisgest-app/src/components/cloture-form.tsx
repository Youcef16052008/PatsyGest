"use client";

import { useActionState, useEffect, useState, useSyncExternalStore } from "react";
import { parseClosingInput } from "@/lib/journal-input";
import { chargerSyntheseJourCaisseAction } from "@/lib/actions-caisse";
import { useSuitePro } from "./suite-pro-provider";
import {
  ATTENTE_SERVEUR,
  messageAttenteCloture,
  snapshotAttenteClotureNavigateur,
} from "@/lib/file-attente-cloture";
import {
  computeDailyCashTruth,
  withFondInitial,
  type DailyCashSynthese,
} from "@/lib/daily-cash-truth";
import { dinars, jourLocal } from "@/lib/workspace-data";
import DrawerCashOutsBar from "./drawer-cashouts-bar";
import EveningZTicketPanel from "./evening-zticket-panel";
import { useLocale } from "./locale-provider";
import { Button, FeedbackBanner, buttonClasses } from "./ui";
import { MoneyText } from "./money-text";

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
const field = "pg-input mt-1 w-full";
const label = "block text-xs font-semibold text-[var(--pg-muted)]";

/**
 * Clôture déclarative en deux volets séparés, branchée sur la vérité comptable
 * unique serveur (`synthese_jour_caisse`) :
 * 1) Flux produits (6 quantités par produit fini).
 * 2) Tiroir-caisse (fond d'ouverture + espèces comptées ; les sorties tiroir,
 *    avoirs, règlements crédits espèces et timbre fiscal sont consolidés une seule fois côté serveur).
 */
type DailySaleLite = {
  siteId: string;
  date: string;
  totalTTC: number;
  modePaiement?: string | null;
  paiementsDetail?: unknown;
  venteACredit?: boolean | null;
  timbreFiscalDa?: number;
};

export default function ClotureForm({
  sites,
  articles,
  dailySales = [],
  dailySyntheseBySite = {},
  syntheseDate,
}: {
  sites: Option[];
  articles: Option[];
  dailySales?: DailySaleLite[];
  dailySyntheseBySite?: Record<string, DailyCashSynthese>;
  syntheseDate?: string;
}) {
  const suite = useSuitePro();
  const { locale } = useLocale();
  const isAr = locale === "ar";
  const isEn = locale === "en";
  const pick = (fr: string, ar: string, en: string) => (isAr ? ar : isEn ? en : fr);
  const localizedFlows: { key: keyof Omit<Row, "articleId">; title: string }[] = [
    { key: "produit", title: pick("Fabriqué", "مُنتَج", "Baked") },
    { key: "vendu", title: pick("Vendu", "مُباع", "Sold") },
    { key: "reporte", title: pick("Reporté", "مرحّل", "Carried") },
    { key: "jete", title: pick("Jeté", "تالف", "Wasted") },
    { key: "casse", title: pick("Casse", "مكسور", "Damaged") },
    { key: "offert", title: pick("Offert", "مهدى", "Comp") },
  ];
  const [date, setDate] = useState(jourLocal);
  const [siteId, setSiteId] = useState(sites[0]?.id ?? "");
  const [fondInitialInput, setFondInitialInput] = useState("");
  const [especesCompteesInput, setEspecesCompteesInput] = useState("");
  const [shiftLabel, setShiftLabel] = useState<"journee" | "matin" | "soir" | "ramadan_nuit">("journee");
  const [durable, setDurable] = useState("");
  const entity = `${siteId}:${date}`;
  const pendingClosing = suite.queuedOps.some(
    (op) => op.kind === "cloture" && op.payload.type === "produits" && op.payload.siteId === siteId && op.payload.date === date,
  );

  const [fetchedSyntheseByKey, setFetchedSyntheseByKey] = useState<Record<string, DailyCashSynthese | null>>({});
  const fondInitialNum = Number.isFinite(Number(fondInitialInput)) && Number(fondInitialInput) > 0 ? Number(fondInitialInput) : 0;
  const initialServerSynthese =
    (!syntheseDate || date === syntheseDate) && siteId ? dailySyntheseBySite[siteId] ?? null : null;
  const fetchKey = siteId && date ? `${siteId}:${date}` : "";

  useEffect(() => {
    if (!siteId || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
    if (initialServerSynthese) return;
    let cancelled = false;
    void chargerSyntheseJourCaisseAction({ siteId, date, fondInitialDa: 0 }).then((res) => {
      if (cancelled) return;
      if (res.ok && res.synthese) {
        setFetchedSyntheseByKey((prev) => ({ ...prev, [fetchKey]: res.synthese ?? null }));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [siteId, date, fetchKey, initialServerSynthese]);

  const serverBaseSynthese = initialServerSynthese ?? (fetchKey ? fetchedSyntheseByKey[fetchKey] ?? null : null);
  const fallbackSynthese = computeDailyCashTruth({
    fondInitialDa: fondInitialNum,
    ventes: dailySales
      .filter((s) => s.siteId === siteId && s.date.slice(0, 10) === date)
      .map((s) => ({
        totalTtc: s.totalTTC,
        modePaiement: s.modePaiement,
        paiementsDetail: s.paiementsDetail,
        venteACredit: s.venteACredit,
        timbreFiscalDa: s.timbreFiscalDa ?? 0,
      })),
  });
  const activeSynthese = serverBaseSynthese
    ? withFondInitial(serverBaseSynthese, fondInitialNum)
    : fallbackSynthese;
  const countedNum =
    especesCompteesInput.trim() !== "" && Number.isFinite(Number(especesCompteesInput))
      ? Number(especesCompteesInput)
      : null;
  const liveVarianceDa =
    countedNum !== null ? Math.round((countedNum - activeSynthese.attenduTiroirDa) * 100) / 100 : null;

  const [state, action, pending] = useActionState(
    async (_previous: { erreur?: string; succes?: string }, fd: FormData): Promise<{ erreur?: string; succes?: string }> => {
      try {
        const queuedSales = snapshotAttenteClotureNavigateur(suite.identity);
        if (queuedSales.tickets || queuedSales.illisible) return { erreur: "Synchronisez les tickets avant de clôturer." };
        const input = parseClosingInput(fd);
        const res = await suite.save("cloture", { ...input, type: "produits" }, `Clôture produits ${input.date}`);
        if (res.ok) setDurable(`${input.siteId}:${input.date}`);
        return res.ok
          ? { succes: res.queued ? "Clôture conservée sur cet appareil ; confirmation serveur en attente." : "Clôture confirmée ✓" }
          : { erreur: res.erreur };
      } catch (e) {
        return { erreur: e instanceof Error ? e.message : "Saisie invalide." };
      }
    },
    {},
  );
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
    <section className="mb-6 rounded-2xl border border-[var(--pg-line)] bg-[var(--pg-surface)] p-5 text-start">
      <h2 className="mb-1 text-lg font-bold text-[var(--pg-ink)]">
        {pick("Fermer la caisse du soir", "إغلاق الكاسة مساءً", "Close the register (evening)")}
      </h2>
      <details className="mb-3 text-xs text-[var(--pg-muted)]">
        <summary className="cursor-pointer font-semibold">
          {pick("Comment ça marche ?", "كيف تعمل العملية؟", "How does it work?")}
        </summary>
        <p className="mt-2">
          {pick(
            "Vous notez ce qui s’est vendu et vous comptez l’argent du tiroir. Rien n’est modifié dans le stock ni dans les ventes : les sorties de caisse, les crédits payés et les retours sont déjà pris en compte par PâtisGest. Une erreur ? Refaites la clôture avec la case « correction ».",
            "تسجّل ما بِيع وتعدّ نقود الدرج. لا يتغيّر المخزون ولا المبيعات: سحوبات الكاسة والديون المدفوعة والمسترجعات محتسبة في PâtisGest. أخطأت؟ أعد الإغلاق مع خيار «تصحيح».",
            "You note what was sold and count the drawer money. Nothing changes in stock or sales: cash-outs, paid credits and refunds are already handled by PâtisGest. A mistake? Redo the closing with the “correction” box.",
          )}
        </p>
      </details>
      <div className="mb-4">
        <DrawerCashOutsBar scopeKey={suite.identity.clientId} siteId={siteId} date={date} mode="supabase" compact reconcileMode />
      </div>

      {/* Synthèse serveur canonique du jour (source de vérité unique) */}
      <div className="mb-4 rounded-xl border border-[var(--pg-line)] bg-[var(--pg-subtle)] p-4 text-xs">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <strong className="uppercase tracking-wide text-[var(--pg-muted)]">
            {pick("Résumé de la journée", "ملخص الكاسة لليوم", "Today’s summary")} · {sites.find((s) => s.id === siteId)?.label ?? pick("Boutique", "المحل", "Shop")} ({date})
          </strong>
          <span className="text-[var(--pg-muted)] tabular-nums">
            {activeSynthese.ticketsCount} {pick(activeSynthese.ticketsCount > 1 ? "reçus" : "reçu", activeSynthese.ticketsCount > 1 ? "وصولات" : "وصل", activeSynthese.ticketsCount > 1 ? "receipts" : "receipt")} · {pick("Ventes nettes", "صافي المبيعات", "Net sales")}{" "}
            <strong className="text-[var(--pg-ink)]"><MoneyText value={dinars(activeSynthese.caNetTtcDa, false)} /></strong>
          </span>
        </div>
        <div className="grid gap-2.5 sm:grid-cols-3 lg:grid-cols-6 tabular-nums">
          <div className="rounded-lg border border-[var(--pg-line)] bg-[var(--pg-surface)] p-2.5">
            <span className="text-[var(--pg-muted)] block">{pick("Ventes espèces", "مبيعات نقدية", "Cash sales")}</span>
            <strong className="text-sm text-[var(--pg-ink)]">+<MoneyText value={dinars(activeSynthese.ventesEspecesDa, false)} /></strong>
          </div>
          <div className="rounded-lg border border-[var(--pg-line)] bg-[var(--pg-surface)] p-2.5">
            <span className="text-[var(--pg-muted)] block">BaridiMob / CIB</span>
            <strong className="text-sm text-[var(--pg-ink)]"><MoneyText value={dinars(activeSynthese.ventesMobileDa + activeSynthese.ventesCarteDa + activeSynthese.ventesChequeVirementDa, false)} /></strong>
            {activeSynthese.ventesMobileDa > 0 && (
              <small className="block text-[var(--pg-muted)]">BaridiMob {dinars(activeSynthese.ventesMobileDa, false)}</small>
            )}
          </div>
          <div className="rounded-lg border border-[var(--pg-line)] bg-[var(--pg-surface)] p-2.5">
            <span className="text-[var(--pg-muted)] block">{pick("Crédits", "الديون", "Credits")}</span>
            <strong className="text-sm text-[var(--pg-ink)]"><MoneyText value={dinars(activeSynthese.ventesCreditDa, false)} /></strong>
            {activeSynthese.reglementsCreditsEspecesDa > 0 && (
              <small className="block text-[var(--pg-ok-ink)]">{pick("Réglés espèces", "مدفوعة نقداً", "Cash settled")} +{dinars(activeSynthese.reglementsCreditsEspecesDa, false)}</small>
            )}
          </div>
          <div className="rounded-lg border border-[var(--pg-line)] bg-[var(--pg-surface)] p-2.5">
            <span className="text-[var(--pg-muted)] block">{pick("Retours remboursés", "مسترجعات نقدية", "Cash refunds")}</span>
            <strong className="text-sm text-[var(--pg-warn-ink)]">−<MoneyText value={dinars(activeSynthese.avoirsEspecesDa, false)} /></strong>
          </div>
          <div className="rounded-lg border border-[var(--pg-line)] bg-[var(--pg-surface)] p-2.5">
            <span className="text-[var(--pg-muted)] block">{pick("Argent sorti du tiroir", "سحوبات الدرج", "Drawer cash-outs")}</span>
            <strong className="text-sm text-[var(--pg-warn-ink)]">−<MoneyText value={dinars(activeSynthese.sortiesTiroirDa + activeSynthese.avancesSalarialesDa, false)} /></strong>
            {activeSynthese.timbreFiscalDa > 0 && (
              <small className="block text-[var(--pg-muted)]">{pick("Timbre", "الطابع", "Stamp")} +{dinars(activeSynthese.timbreFiscalDa, false)}</small>
            )}
            {(activeSynthese.cautionsEncaisseesEspecesDa > 0 || activeSynthese.cautionsRestitueesEspecesDa > 0) && (
              <small className="block text-[var(--pg-muted)]">
                {pick("Cautions", "الضمانات", "Deposits")} {activeSynthese.cautionsNetEspecesDa >= 0 ? "+" : ""}
                {dinars(activeSynthese.cautionsNetEspecesDa, false)}
              </small>
            )}
          </div>
          <div className="rounded-lg border border-[var(--pg-ok-line)] bg-[var(--pg-ok-bg)] p-2.5">
            <span className="text-[var(--pg-ok-ink)] block font-semibold">{pick("Argent qui doit être là", "المتوقع في الدرج", "Expected cash")}</span>
            <strong className="text-base font-extrabold text-[var(--pg-ok-ink)]"><MoneyText value={dinars(activeSynthese.attenduTiroirDa, false)} /></strong>
          </div>
        </div>
      </div>

      <form action={action} className="space-y-4">
        <input type="hidden" name="lineCount" value={rows.length} />
        {/* ML-10 : sortiesEspeces manuelles figées à 0 car sorties_tiroir est déduit automatiquement côté serveur. */}
        <input type="hidden" name="sortiesEspeces" value="0" />
        <div className="flex flex-wrap items-end gap-3">
          <label className={`${label} w-40`}>
            Date
            <input
              name="date"
              type="date"
              required
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className={field}
            />
          </label>
          <label className={`${label} min-w-44 flex-1`}>
            Site
            <select name="siteId" required className={field} value={siteId} onChange={(e) => setSiteId(e.target.value)}>
              {sites.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
          <label className={`${label} w-48`}>
            Équipe / Shift
            <select
              name="shiftLabel"
              className={field}
              value={shiftLabel}
              onChange={(e) => setShiftLabel(e.target.value as "journee" | "matin" | "soir" | "ramadan_nuit")}
            >
              <option value="journee">Journée complète</option>
              <option value="matin">Matin (06h–14h)</option>
              <option value="soir">Soir (14h–22h)</option>
              <option value="ramadan_nuit">Soirée / S&apos;hour Ramadan</option>
            </select>
          </label>
          <label className={`${label} flex items-center gap-2 py-2`}>
            <input name="revise" type="checkbox" className="h-4 w-4" /> Correction (nouvelle révision)
          </label>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => setRows((rs) => [...rs, emptyRow(articles[0]?.id ?? "")])}
          >
            + Produit
          </Button>
        </div>

        <div className="space-y-2">
          <h3 className="text-xs font-bold uppercase tracking-wide text-[var(--pg-muted)]">
            1. Flux produits (quantités)
          </h3>
          {rows.map((row, i) => (
            <div key={i} className="grid gap-2 rounded-lg border border-[var(--pg-line)] bg-[var(--pg-subtle)]/40 p-2.5 sm:grid-cols-7">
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
              {localizedFlows.map(({ key, title }) => (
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
                  className={buttonClasses({ variant: "ghost", size: "sm", className: "ds-btn-ghost-danger self-end" })}
                >
                  {pick("Retirer", "إزالة", "Remove")}
                </button>
              )}
            </div>
          ))}
        </div>

        <fieldset className="rounded-xl border border-[var(--pg-line)] bg-[var(--pg-subtle)] p-3">
          <legend className="px-1 text-xs font-bold uppercase tracking-wide text-[var(--pg-muted)]">
            {pick("2. Je compte l’argent du tiroir (facultatif)", "2. أعدّ نقود الدرج (اختياري)", "2. I count the drawer money (optional)")}
          </legend>
          <p className="mb-3 text-xs text-[var(--pg-muted)]">
            {pick(
              `Les sorties tiroir (${dinars(activeSynthese.sortiesTiroirDa, false)}), avoirs espèces (${dinars(activeSynthese.avoirsEspecesDa, false)}), règlements crédits espèces (${dinars(activeSynthese.reglementsCreditsEspecesDa, false)}) et timbre fiscal (${dinars(activeSynthese.timbreFiscalDa, false)}) sont déjà pris en compte automatiquement — ne les ressaisissez jamais.`,
              `سحوبات الدرج (${dinars(activeSynthese.sortiesTiroirDa, false)}) والمسترجعات (${dinars(activeSynthese.avoirsEspecesDa, false)}) وتسديدات الديون (${dinars(activeSynthese.reglementsCreditsEspecesDa, false)}) والطابع (${dinars(activeSynthese.timbreFiscalDa, false)}) محتسبة تلقائياً.`,
              `Drawer cash-outs (${dinars(activeSynthese.sortiesTiroirDa, false)}), cash refunds (${dinars(activeSynthese.avoirsEspecesDa, false)}), cash credit payments (${dinars(activeSynthese.reglementsCreditsEspecesDa, false)}), and fiscal stamp (${dinars(activeSynthese.timbreFiscalDa, false)}) are already factored in automatically.`,
            )}
          </p>
          <div className="grid gap-3 sm:grid-cols-3">
            <label className={label}>
              {pick("Monnaie du matin (DA)", "صرف الصباح (دج)", "Opening change (DA)")}
              <input
                name="fondInitial"
                type="number"
                min={0}
                step="0.01"
                placeholder={pick("Ex. 5000", "مثال: 5000", "e.g. 5000")}
                value={fondInitialInput}
                onChange={(e) => setFondInitialInput(e.target.value)}
                className={`${field} tabular-nums`}
              />
            </label>
            <label className={label}>
              {pick("Argent compté dans le tiroir (DA)", "النقود المعدودة (دج)", "Counted cash (DA)")}
              <input
                name="especesComptees"
                type="number"
                min={0}
                step="0.01"
                placeholder={`${pick("Attendu", "المتوقع", "Expected")} : ${Math.round(activeSynthese.attenduTiroirDa)}`}
                value={especesCompteesInput}
                onChange={(e) => setEspecesCompteesInput(e.target.value)}
                className={`${field} font-bold tabular-nums`}
              />
            </label>
            <label className={label}>
              {pick("Expliquer un écart (facultatif)", "تبرير الفارق (اختياري)", "Explain a difference (optional)")}
              <input
                name="motifSortie"
                type="text"
                maxLength={160}
                placeholder={pick("Ex. monnaie rendue, vérification soir…", "مثال: صرف، تدقيق المساء…", "e.g. change given, evening audit…")}
                className={field}
              />
            </label>
          </div>
          {liveVarianceDa !== null && (
            <div
              role="status"
              className={`mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-3 tabular-nums ${
                liveVarianceDa === 0
                  ? "border-[var(--pg-ok-line)] bg-[var(--pg-ok-bg)] text-[var(--pg-ok-ink)]"
                  : liveVarianceDa < 0
                    ? "border-[var(--pg-bad-line)] bg-[var(--pg-bad-bg)] text-[var(--pg-bad-ink)]"
                    : "border-[var(--pg-warn-line)] bg-[var(--pg-warn-bg)] text-[var(--pg-warn-ink)]"
              }`}
            >
              <div>
                <span className="block text-xs font-bold uppercase tracking-wide">
                  {liveVarianceDa === 0
                    ? pick("Réconciliation parfaite · 0 DA d’écart ✓", "مطابقة تامة · فارق 0 دج ✓", "Perfect reconciliation · 0 DA variance ✓")
                    : liveVarianceDa < 0
                      ? pick("Manquant en caisse détecté", "عجز في الكاسة", "Cash shortage detected")
                      : pick("Excédent en caisse détecté", "فائض في الكاسة", "Cash overage detected")}
                </span>
                <span className="text-xs opacity-90">
                  {pick("Attendu", "المتوقع", "Expected")} : {dinars(activeSynthese.attenduTiroirDa)} · {pick("Compté", "المعدود", "Counted")} : {dinars(countedNum ?? 0)}
                </span>
              </div>
              <strong className="text-lg font-extrabold">
                {liveVarianceDa > 0 ? `+${dinars(liveVarianceDa)}` : dinars(liveVarianceDa)}
              </strong>
            </div>
          )}
        </fieldset>

        {avertissementFile && (
          <div data-testid="file-attente">
            <FeedbackBanner tone="warning">{avertissementFile}</FeedbackBanner>
          </div>
        )}
        <Button
          type="submit"
          variant="primary"
          loading={pending}
          disabled={durable === entity || pendingClosing || articles.length === 0 || attente.tickets > 0 || attente.illisible}
        >
          {pending ? pick("Enregistrement…", "جارٍ الحفظ…", "Saving…") : pick("Enregistrer la clôture", "حفظ الإغلاق", "Save daily closing")}
        </Button>
        {pendingClosing && (
          <FeedbackBanner tone="warning">
            Cette clôture est déjà conservée, à synchroniser avant toute correction.
          </FeedbackBanner>
        )}
        {state.erreur && <FeedbackBanner tone="error">{state.erreur}</FeedbackBanner>}
        {state.succes && <FeedbackBanner tone="success">{state.succes}</FeedbackBanner>}
      </form>
      <div className="mt-5">
        <EveningZTicketPanel
          scopeKey={suite.identity.clientId}
          cashOutScopeId={suite.identity.clientId}
          shopName={sites.find((s) => s.id === siteId)?.label ?? "Boutique"}
          todayIso={date}
          revenueTodayDa={activeSynthese.caNetTtcDa}
          cashSalesDa={activeSynthese.ventesEspecesDa}
          cardOrBaridiSalesDa={
            activeSynthese.ventesCarteDa +
            activeSynthese.ventesMobileDa +
            activeSynthese.ventesChequeVirementDa
          }
          cashCountedDa={countedNum}
          cashVarianceDa={liveVarianceDa}
          synthese={activeSynthese}
          compact
        />
      </div>
    </section>
  );
}
