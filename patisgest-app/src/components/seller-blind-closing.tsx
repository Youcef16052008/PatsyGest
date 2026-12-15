"use client";

import { useState, useSyncExternalStore, useTransition, type FormEvent } from "react";
import { useSuitePro } from "./suite-pro-provider";
import { useLocale } from "./locale-provider";
import { ATTENTE_SERVEUR, snapshotAttenteClotureNavigateur } from "@/lib/file-attente-cloture";
import { dinars, jourLocal } from "@/lib/workspace-data";

import { Badge, Button, FeedbackBanner, Tabs } from "./ui";
import { Icon } from "./workspace-icons";

type SiteOption = { id: string; label: string };

const DENOMINATIONS = [2000, 1000, 500, 200, 100, 50, 20, 10] as const;

export default function SellerBlindClosing({
  sites,
  mode,
  today = jourLocal(),
}: {
  sites: SiteOption[];
  mode: "demo" | "supabase";
  today?: string;
}) {
  const suite = useSuitePro();
  const { locale } = useLocale();
  const isAr = locale === "ar";
  const isEn = locale === "en";
  const pick = (fr: string, ar: string, en: string) => (isAr ? ar : isEn ? en : fr);
  const cur = isAr ? "دج" : "DA";
  const [queued, setQueued] = useState(false);
  const attente = useSyncExternalStore(cb => { window.addEventListener("storage",cb); window.addEventListener("patisgest-sale-queue",cb); return () => { window.removeEventListener("storage",cb); window.removeEventListener("patisgest-sale-queue",cb); }; },() => snapshotAttenteClotureNavigateur(suite.identity),() => ATTENTE_SERVEUR);
  const [siteId, setSiteId] = useState(() => sites[0]?.id ?? "");
  const pendingClosing = suite.queuedOps.some(op => op.kind === "cloture" && op.payload.type !== "produits" && op.payload.siteId === siteId && op.payload.date === today);
  const [fondInitial, setFondInitial] = useState("0");
  const [shiftLabel, setShiftLabel] = useState<"journee" | "matin" | "soir" | "ramadan_nuit">("journee");
  const [counts, setCounts] = useState<Record<number, string>>({});
  const [manualTotal, setManualTotal] = useState("");
  const [useBreakdown, setUseBreakdown] = useState(true);
  const [note, setNote] = useState("");
  const [notice, setNotice] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [done, setDone] = useState(false);
  const [pending, startTransition] = useTransition();

  const breakdownSum = DENOMINATIONS.reduce(
    (sum, billet) => sum + billet * Math.max(0, Math.floor(Number(counts[billet]) || 0)),
    0,
  );
  const countedDa = useBreakdown
    ? breakdownSum
    : Math.max(0, Math.round((Number(manualTotal) || 0) * 100) / 100);
  const fondDa = Math.max(0, Math.round((Number(fondInitial) || 0) * 100) / 100);

  function bumpBill(billet: number, delta: number) {
    setCounts((prev) => {
      const current = Math.max(0, Math.floor(Number(prev[billet]) || 0));
      const next = Math.max(0, current + delta);
      return { ...prev, [billet]: next === 0 ? "" : String(next) };
    });
  }

  function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setNotice(null);
    if (!siteId) {
      setNotice({ kind: "error", text: pick("Choisissez votre boutique avant de valider.", "اختر محلك قبل التأكيد.", "Select your shop before submitting.") });
      return;
    }
    if (countedDa < 0 || !Number.isFinite(countedDa)) {
      setNotice({ kind: "error", text: pick("Saisissez un montant compté valide.", "أدخل مبلغاً معدوداً صحيحاً.", "Enter a valid counted amount.") });
      return;
    }

    if (attente.tickets || attente.illisible) {
      setNotice({
        kind: "error",
        text: pick(
          "Synchronisez les tickets ou faites vérifier la file avant de compter.",
          "زامن التذاكر أولاً قبل إرسال جرد الصندوق.",
          "Sync queued receipts before submitting the cash count.",
        ),
      });
      return;
    }
    const shiftPrefix =
      shiftLabel === "matin"
        ? "[Matin] "
        : shiftLabel === "soir"
          ? "[Soir] "
          : shiftLabel === "ramadan_nuit"
            ? "[Ramadan/S'hour] "
            : "";
    startTransition(async () => {
      const res = await suite.save("cloture", { date: today, siteId, shiftLabel, fondInitial: fondDa, especesComptees: countedDa, note: `${shiftPrefix}${note.trim()}`.trim() }, `Comptage boutique ${today}`);
      if (res.ok) {
        setDone(!res.queued);
        setQueued(Boolean(res.queued));
        setNotice({
          kind: "success",
          text: res.queued
            ? pick(
                "Comptage conservé sur cet appareil, transmission en attente du réseau.",
                "تم حفظ الجرد محلياً، في انتظار عودة الشبكة.",
                "Count saved on this device and queued for sync.",
              )
            : mode === "demo"
              ? pick("Comptage enregistré localement (démo).", "تم حفظ الجرد محلياً (تجريبي).", "Cash count saved locally (demo).")
              : pick("Comptage transmis au propriétaire ✓", "تم إرسال الجرد إلى المالك ✓", "Cash count submitted to owner ✓"),
        });
      } else {
        setNotice({ kind: "error", text: res.erreur ?? pick("Comptage non enregistré.", "تعذر حفظ الجرد.", "Could not save count.") });
      }
    });
  }

  return (
    <section className="pg-card pg-card-pad pg-stack text-start">
      <div className="pg-card-head">
        <div>
          <h2>{pick("Compter ma caisse en fin de journée", "جرد الصندوق في نهاية اليوم", "End-of-day cash drawer count")}</h2>
          <p>
            {pick(
              "Comptez les billets et pièces présents dans votre tiroir. Le rapprochement complet reste réservé au propriétaire.",
              "عدّ الأوراق والقطع النقدية الموجودة في الدرج. المقارنة الكاملة تبقى لصاحب المحل فقط.",
              "Count the bills and coins in your cash drawer. Full variance reconciliation remains visible to the owner only.",
            )}
          </p>
        </div>
        <Badge tone={done ? "success" : "accent"} size="md">
          {done ? pick("Comptage envoyé ✓", "تم إرسال الجرد ✓", "Count sent ✓") : `${pick("Date", "التاريخ", "Date")} : ${today}`}
        </Badge>
      </div>

      {(queued || pendingClosing) && (
        <FeedbackBanner tone="warning">
          {pick(
            "Comptage conservé sur cet appareil, confirmation serveur en attente.",
            "تم حفظ الجرد على هذا الجهاز، في انتظار التأكيد عند عودة الإنترنت.",
            "Count saved on this device; awaiting server confirmation.",
          )}
        </FeedbackBanner>
      )}
      {(attente.tickets > 0 || attente.illisible) && (
        <FeedbackBanner tone="warning">
          {pick(
            "Tickets non synchronisés : vérifiez la caisse avant de clôturer.",
            "توجد تذاكر غير متزامنة: راجع الصندوق قبل الإغلاق.",
            "Unsynced receipts found: verify the drawer before closing.",
          )}
        </FeedbackBanner>
      )}

      <form onSubmit={handleSubmit} className="pg-stack">
        {/* Étape 1 : Contexte boutique & shift */}
        <div className="space-y-2">
          <p className="text-xs font-bold uppercase tracking-wide text-[var(--pg-muted)]">
            {pick("1. Boutique, équipe & fond de départ", "1. المحل والوردية", "1. Shop, shift & opening float")}
          </p>
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="text-xs font-semibold text-[var(--pg-muted)]">
              {pick("Boutique", "المحل", "Shop")}
              <select
                className="pg-input mt-1 w-full"
                value={siteId}
                onChange={(e) => setSiteId(e.target.value)}
                required
              >
                {sites.length === 0 && (
                  <option value="">{pick("Aucune boutique attribuée", "لا يوجد محل مرتبط", "No assigned shop")}</option>
                )}
                {sites.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs font-semibold text-[var(--pg-muted)]">
              {pick("Équipe / Shift", "الفترة / الوردية", "Shift")}
              <select
                className="pg-input mt-1 w-full"
                value={shiftLabel}
                onChange={(e) => setShiftLabel(e.target.value as "journee" | "matin" | "soir" | "ramadan_nuit")}
              >
                <option value="journee">{pick("Journée complète", "يوم كامل", "Full day")}</option>
                <option value="matin">{pick("Matin (06h–14h)", "الصباح (06–14)", "Morning (06:00–14:00)")}</option>
                <option value="soir">{pick("Soir (14h–22h)", "المساء (14–22)", "Evening (14:00–22:00)")}</option>
                <option value="ramadan_nuit">{pick("Soirée / S'hour Ramadan", "السهرة / السحور (رمضان)", "Ramadan Night / Suhoor")}</option>
              </select>
            </label>
            <label className="text-xs font-semibold text-[var(--pg-muted)]">
              {pick(`Fond de caisse de départ (${cur})`, `رصيد الافتتاح (${cur})`, `Opening float (${cur})`)}
              <input
                type="number"
                min={0}
                step="1"
                className="pg-input mt-1 w-full tabular-nums"
                value={fondInitial}
                onChange={(e) => setFondInitial(e.target.value)}
              />
            </label>
          </div>
        </div>

        {/* Étape 2 : Comptage billets/pièces algériens ou total direct */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-bold uppercase tracking-wide text-[var(--pg-muted)]">
              {pick("2. Comptage des espèces du tiroir", "2. عدّ النقود في الدرج", "2. Count drawer cash")}
            </p>
            <Tabs
              variant="segmented"
              idPrefix="seller-closing-mode"
              ariaLabel={pick("Méthode de comptage", "طريقة العد", "Counting method")}
              value={useBreakdown ? "breakdown" : "manual"}
              onChange={(v) => setUseBreakdown(v === "breakdown")}
              tabs={[
                { id: "breakdown", label: pick("Billets & pièces", "بالأوراق والقطع", "Bills & coins") },
                { id: "manual", label: pick("Total direct", "المجموع مباشرة", "Direct total") },
              ]}
            />
          </div>

          {useBreakdown ? (
            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
              {DENOMINATIONS.map((billet) => {
                const qty = Math.max(0, Math.floor(Number(counts[billet]) || 0));
                const subTotal = billet * qty;
                return (
                  <div
                    key={billet}
                    className={`rounded-xl border p-3 transition-colors ${
                      qty > 0
                        ? "border-[var(--pg-tint-border)] bg-[var(--pg-tint)]"
                        : "border-[var(--pg-line)] bg-[var(--pg-subtle)]"
                    }`}
                  >
                    <div className="mb-2 flex items-baseline justify-between gap-2">
                      <span className="text-sm font-extrabold tabular-nums text-[var(--pg-ink)]">
                        {billet} {cur}
                      </span>
                      <span className="text-xs font-bold tabular-nums text-[var(--pg-link)]">
                        {subTotal > 0 ? `${subTotal.toLocaleString("fr-FR")} ${cur}` : "—"}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => bumpBill(billet, -1)}
                        disabled={qty === 0}
                        aria-label={pick(`Retirer un billet de ${billet} DA`, `إنقاص ورقة ${billet} دج`, `Remove one ${billet} DA bill`)}
                        className="pg-icon-button min-h-11 min-w-11 shrink-0"
                      >
                        <Icon name="minus" size={16} />
                      </button>
                      <input
                        type="number"
                        min={0}
                        step="1"
                        inputMode="numeric"
                        placeholder="0"
                        aria-label={pick(`Nombre de billets ou pièces de ${billet} DA`, `عدد أوراق أو قطع ${billet} دج`, `Count of ${billet} DA bills or coins`)}
                        className="pg-input min-h-11 min-w-0 flex-1 text-center font-bold tabular-nums"
                        value={counts[billet] ?? ""}
                        onChange={(e) =>
                          setCounts((prev) => ({ ...prev, [billet]: e.target.value }))
                        }
                      />
                      <button
                        type="button"
                        onClick={() => bumpBill(billet, 1)}
                        aria-label={pick(`Ajouter un billet de ${billet} DA`, `إضافة ورقة ${billet} دج`, `Add one ${billet} DA bill`)}
                        className="pg-icon-button min-h-11 min-w-11 shrink-0"
                      >
                        <Icon name="plus" size={16} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <label className="block max-w-sm text-xs font-semibold text-[var(--pg-muted)]">
              {pick(`Total des espèces comptées dans le tiroir (${cur})`, `مجموع النقود المعدودة (${cur})`, `Total cash counted in drawer (${cur})`)}
              <input
                type="number"
                min={0}
                step="1"
                required
                placeholder={pick("Ex : 24500", "مثال: 24500", "e.g. 24500")}
                className="pg-input mt-1 w-full text-lg font-bold tabular-nums"
                value={manualTotal}
                onChange={(e) => setManualTotal(e.target.value)}
              />
            </label>
          )}
        </div>

        {/* Étape 3 : Total compté & validation */}
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[var(--pg-tint-border)] bg-[var(--pg-tint)] p-4">
          <div>
            <span className="block text-xs font-bold uppercase tracking-wide text-[var(--pg-muted)]">
              {pick("Total compté dans mon tiroir", "المجموع المعدود في الدرج", "Total counted in drawer")}
            </span>
            <strong className="mt-0.5 block text-2xl font-extrabold tabular-nums text-[var(--pg-ink)]">
              {isAr ? `${Math.round(countedDa).toLocaleString("fr-FR")} ${cur}` : dinars(countedDa, false)}
            </strong>
          </div>
          <label className="min-w-60 flex-1 text-xs font-semibold text-[var(--pg-muted)]">
            {pick("Remarque éventuelle (facultatif)", "ملاحظة (اختياري)", "Optional note")}
            <input
              type="text"
              maxLength={200}
              placeholder={pick("Ex : Monnaie laissée pour demain matin", "مثال: صرف متروك للغد", "e.g. Change left for tomorrow morning")}
              className="pg-input mt-1 w-full"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </label>
        </div>

        {notice && (
          <FeedbackBanner tone={notice.kind === "error" ? "error" : "success"}>
            {notice.text}
          </FeedbackBanner>
        )}

        <div>
          <Button
            type="submit"
            variant="primary"
            size="pos"
            loading={pending}
            loadingLabel={pick("Enregistrement…", "جارٍ الحفظ…", "Saving…")}
            disabled={queued || pendingClosing || !siteId || attente.tickets > 0 || attente.illisible}
          >
            {pick("Valider mon comptage de fin de journée", "تأكيد جرد نهاية اليوم", "Submit end-of-day cash count")}
          </Button>
        </div>
      </form>
    </section>
  );
}
