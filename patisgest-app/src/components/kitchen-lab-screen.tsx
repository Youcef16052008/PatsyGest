"use client";

import { logIgnoredError } from "../lib/safe-error";
import { useEffect, useState, useSyncExternalStore, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { saveKitchenStageCloudAction } from "@/lib/actions-cakes";
import { submitEmployeePriceProposalCloud } from "@/lib/actions-price-alerts";
import {
  DEMO_OWNER_ALERTS_KEY_PREFIX,
  evaluateEmployeePriceSubmission,
  type OwnerPriceAlert,
  type PriceAlertProductCategory,
} from "@/lib/owner-price-guard";
import { dateLisible, plusJours, quantite, type ProductionItem } from "@/lib/workspace-data";
import { useLocale } from "./locale-provider";
import { LabRestockAlerts, OfflineOperationsPanel } from "./network-ops-suite-panel";
import { Badge, Button, EmptyState, FeedbackBanner } from "./ui";

import { type KitchenStage } from "@/lib/tomorrow-lab";
export type { KitchenStage };

export type KitchenCakeItem = {
  id: string;
  numero: string;
  client: string;
  eventDate: string;
  portions: number;
  statut: string;
  notes?: string | null;
  /** Résumé du brief pâtissier (parfums, fourrage, inscription) depuis `cake_dz_metadata.brief_json`. */
  briefSummary?: string | null;
  /** Allergies lues directement depuis `cake_dz_metadata.brief_json` en base (Track 2.4). */
  allergies?: string[];
  /** Étape d'avancement persistée en base (`cakes.kitchen_stage`). */
  kitchenStage?: KitchenStage | null;
};

const STAGE_LABEL: Record<KitchenStage, string> = {
  a_faire: "À préparer",
  en_preparation: "En préparation",
  cuisson_deco: "Cuisson / Déco",
  pret_boutique: "Prêt boutique ✓",
};

const STAGE_TONE: Record<KitchenStage, "info" | "warning" | "success"> = {
  a_faire: "info",
  en_preparation: "warning",
  cuisson_deco: "warning",
  pret_boutique: "success",
};

const STAGES_KEY_PREFIX = "patisgest.kitchen_stages.v1.";

export default function KitchenLabScreen({
  mode,
  scopeKey,
  today,
  auteurNom,
  auteurRole,
  orders,
  cakes = [],
}: {
  mode: "demo" | "supabase";
  scopeKey: string;
  today: string;
  auteurNom: string;
  auteurRole: string;
  orders: ProductionItem[] | null;
  cakes?: KitchenCakeItem[] | null;
}) {
  const tomorrow = plusJours(today, 1);
  const { locale, t } = useLocale();
  const isAr = locale === "ar";
  const isEn = locale === "en";
  const pick = (fr: string, ar: string, en: string) => (isAr ? ar : isEn ? en : fr);
  const stageLabels: Record<KitchenStage, string> = isAr
    ? {
        a_faire: "قيد الانتظار",
        en_preparation: t.stagePrep,
        cuisson_deco: t.stageBake,
        pret_boutique: t.stageReady,
      }
    : isEn
      ? {
          a_faire: "To prepare",
          en_preparation: t.stagePrep,
          cuisson_deco: t.stageBake,
          pret_boutique: t.stageReady,
        }
      : STAGE_LABEL;
  const stageStorageKey = `${STAGES_KEY_PREFIX}${scopeKey}`;
  const alertsStorageKey = `${DEMO_OWNER_ALERTS_KEY_PREFIX}${scopeKey}`;

  const stagesSnapshot = useSyncExternalStore(
    (cb) => {
      window.addEventListener("storage", cb);
      window.addEventListener("patisgest-kitchen-stages", cb);
      return () => {
        window.removeEventListener("storage", cb);
        window.removeEventListener("patisgest-kitchen-stages", cb);
      };
    },
    () => {
      try {
        return window.localStorage.getItem(stageStorageKey) ?? "{}";
      } catch {
        return "{}";
      }
    },
    () => "{}",
  );

  const stages: Record<string, KitchenStage> = (() => {
    try {
      const parsed = JSON.parse(stagesSnapshot);
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  })();

  const router = useRouter();
  const [showPriceForm, setShowPriceForm] = useState(false);
  const [priceFeedback, setPriceFeedback] = useState<{ kind: "success" | "warning" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [stageError, setStageError] = useState("");
  const [ordersLimit, setOrdersLimit] = useState(8);
  const [dbStages, setDbStages] = useState<Record<string, KitchenStage>>({});

  // Track 2.4 : synchronisation automatique Comptoir ↔ Labo toutes les 30 secondes en mode Supabase.
  useEffect(() => {
    if (mode !== "supabase") return;
    const timer = window.setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      router.refresh();
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [mode, router]);

  function setStage(targetType: "cake" | "of", targetId: string, nextStage: KitchenStage) {
    const itemId = `${targetType}-${targetId}`;
    setDbStages((prev) => ({ ...prev, [itemId]: nextStage }));
    try {
      const next = { ...stages, [itemId]: nextStage };
      window.localStorage.setItem(stageStorageKey, JSON.stringify(next));
      window.dispatchEvent(new Event("patisgest-kitchen-stages"));
      setStageError("");
    } catch (ignoredErr) {
      logIgnoredError("kitchen-lab-screen", ignoredErr);
    }
    if (mode === "supabase") {
      void saveKitchenStageCloudAction({ targetType, targetId, stage: nextStage }).then((res) => {
        if (!res.ok) {
          setStageError(res.erreur ?? "Impossible d’enregistrer l’étape au serveur.");
        }
      });
    }
  }

  function currentStage(
    itemId: string,
    rawStatut: string,
    persistedStage?: KitchenStage | null,
  ): KitchenStage {
    if (dbStages[itemId]) return dbStages[itemId];
    if (persistedStage && persistedStage !== "a_faire") return persistedStage;
    if (mode === "demo" && stages[itemId]) return stages[itemId];
    if (rawStatut === "termine" || rawStatut === "produit" || rawStatut === "livre") return "pret_boutique";
    if (rawStatut === "encours" || rawStatut === "partiel") return "en_preparation";
    return persistedStage ?? stages[itemId] ?? "a_faire";
  }

  async function handlePriceProposal(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setPriceFeedback(null);
    const fd = new FormData(e.currentTarget);
    const nomProduit = String(fd.get("nom") ?? "").trim();
    const categorie = String(fd.get("categorie") ?? "gateau_entier") as PriceAlertProductCategory;
    const prixSaisiDa = Number(fd.get("prix"));
    const coutRaw = String(fd.get("cout") ?? "").trim();
    const coutEstimeDa = coutRaw ? Number(coutRaw) : null;

    if (!nomProduit || !Number.isFinite(prixSaisiDa) || prixSaisiDa <= 0) {
      setPriceFeedback({ kind: "error", text: "Indiquez un nom et un prix positif en DA." });
      return;
    }

    if (mode === "demo") {
      const alert = evaluateEmployeePriceSubmission({
        cibleType: "nouveau_produit",
        nomProduit,
        categorie,
        prixSaisiDa,
        coutEstimeDa,
        auteurNom,
        auteurRole: auteurRole === "proprietaire" ? "labo" : auteurRole,
      });
      if (alert) {
        try {
          const raw = window.localStorage.getItem(alertsStorageKey);
          const list: OwnerPriceAlert[] = raw ? JSON.parse(raw) : [];
          window.localStorage.setItem(alertsStorageKey, JSON.stringify([alert, ...(Array.isArray(list) ? list : [])]));
          window.dispatchEvent(new Event("patisgest-owner-alerts"));
        } catch (ignoredErr) {
          /* ignore */
          logIgnoredError("kitchen-lab-screen", ignoredErr);
        }
        setPriceFeedback({
          kind: alert.severite === "critical" ? "warning" : "success",
          text:
            alert.severite === "critical"
              ? `Prix enregistré (${prixSaisiDa} DA). Alerte envoyée au patron : prix jugé très bas, vérification demandée.`
              : `Prix de « ${nomProduit} » (${prixSaisiDa} DA) enregistré. Une notification vient d’être envoyée au patron.`,
        });
      }
      e.currentTarget.reset();
      setShowPriceForm(false);
      return;
    }

    setBusy(true);
    try {
      const res = await submitEmployeePriceProposalCloud({
        cibleType: "nouveau_produit",
        nomProduit,
        categorie,
        prixSaisiDa,
        coutEstimeDa,
      });
      if (!res.ok) {
        setPriceFeedback({ kind: "error", text: res.erreur ?? "Impossible d’envoyer." });
      } else {
        setPriceFeedback({
          kind: res.alert?.severite === "critical" ? "warning" : "success",
          text:
            res.alert?.severite === "critical"
              ? `Prix enregistré (${prixSaisiDa} DA). Le patron a reçu une alerte « prix très bas ».`
              : res.alert
                ? `Proposition de prix pour « ${nomProduit} » transmise au propriétaire ✓`
                : `Proposition de prix pour « ${nomProduit} » transmise au propriétaire ✓`,
        });
        e.currentTarget.reset();
        setShowPriceForm(false);
      }
    } finally {
      setBusy(false);
    }
  }

  const todayCakes = (cakes ?? []).filter((c) => c.statut !== "annule" && c.statut !== "livre" && c.eventDate === today);
  const tomorrowCakes = (cakes ?? []).filter((c) => c.statut !== "annule" && c.statut !== "livre" && c.eventDate === tomorrow);
  const activeOrders = (orders ?? []).filter((o) => o.statut !== "annule" && (o.date === today || o.date === tomorrow || o.statut !== "termine"))
    .slice().sort((a, b) => Number(a.statut === "termine") - Number(b.statut === "termine") || (a.date || "9999").localeCompare(b.date || "9999"));

  return (
    <section className="pg-stack" aria-label={pick("Écran Cuisine et Laboratoire", "شاشة المطبخ والمخبر", "Kitchen & Lab Display")}>
      <LabRestockAlerts />
      <OfflineOperationsPanel />
      <div className="pg-card pg-card-pad flex flex-wrap items-center justify-between gap-3">
        <div>
          <span className="pg-kicker">{pick("MODE ÉCRAN CUISINE / LABO", "وضع شاشة المطبخ والمخبر", "KITCHEN LAB DISPLAY MODE")}</span>
          <h2 className="text-xl sm:text-2xl font-bold tracking-tight">{t.kitchenTitle}</h2>
          <p className="pg-muted text-sm">{t.kitchenSub}</p>
        </div>
        <Button
          type="button"
          variant={showPriceForm ? "secondary" : "primary"}
          size="pos"
          onClick={() => setShowPriceForm((v) => !v)}
        >
          {showPriceForm ? pick("Fermer", "إغلاق", "Close") : t.kitchenBtnNew}
        </Button>
      </div>

      <p className="text-[11px] pg-muted">
        En mode local, ces repères ne modifient pas le statut officiel : la base reste la source de vérité.
      </p>
      <p className="pg-kitchen-local-note">
        {mode === "supabase"
          ? pick(
              "Synchronisé en base Comptoir ↔ Labo (actualisation automatique toutes les 30 s).",
              "متزامن مباشرة بين الكاشير والمخبر (تحديث تلقائي كل 30 ثانية).",
              "Live synced between Counter POS and Kitchen Lab (auto-refreshes every 30 s).",
            )
          : pick(
              "Mode démonstration : les repères d’avancement sont enregistrés uniquement sur cet appareil.",
              "وضع تجريبي: يتم حفظ مراحل التقدم محلياً على هذا الجهاز.",
              "Demo mode: stage progress is saved locally on this device.",
            )}
      </p>
      {stageError && <FeedbackBanner tone="error">{stageError}</FeedbackBanner>}
      {priceFeedback && (
        <FeedbackBanner tone={priceFeedback.kind}>{priceFeedback.text}</FeedbackBanner>
      )}

      {showPriceForm && (
        <form onSubmit={handlePriceProposal} className="pg-card pg-card-pad pg-stack">
          <div>
            <h3>Proposer un nouveau gâteau, tarte, cake ou recette</h3>
            <p className="text-xs pg-muted">
              Vous pouvez saisir le prix tout de suite pour ne pas bloquer la vente. Le propriétaire recevra un rappel automatique (et une alerte si le prix semble trop bas).
            </p>
          </div>
          <div className="grid gap-3 sm:grid-cols-4">
            <label className="pg-field sm:col-span-2">
              Nom du gâteau / tarte / cake *
              <input name="nom" required maxLength={160} placeholder="Ex : Tarte citron meringuée" className="pg-input" />
            </label>
            <label className="pg-field">
              Catégorie
              <select name="categorie" className="pg-input">
                <option value="gateau_entier">Gâteau entier / Anniversaire</option>
                <option value="tarte">Tarte</option>
                <option value="cake">Cake</option>
                <option value="recette">Recette / Part</option>
                <option value="viennoiserie">Viennoiserie</option>
              </select>
            </label>
            <label className="pg-field">
              Prix proposé (DA) *
              <input name="prix" type="number" min={1} step="any" required placeholder="Ex : 2200" className="pg-input tabular-nums" />
            </label>
            <label className="pg-field sm:col-span-2">
              Coût matières estimé (DA, optionnel)
              <input name="cout" type="number" min={0} step="any" placeholder="Ex : 950 (aide à détecter un prix trop bas)" className="pg-input tabular-nums" />
            </label>
            <div className="sm:col-span-2 flex items-end">
              <Button type="submit" variant="primary" size="pos" loading={busy}>
                {busy ? "Envoi…" : "Enregistrer & notifier le patron"}
              </Button>
            </div>
          </div>
        </form>
      )}

      <div className="pg-kitchen-grid">
        <div className="pg-card pg-card-pad pg-stack">
          <div className="pg-card-head">
            <div>
              <h3 className="text-lg font-bold">
                {pick("Gâteaux sur commande (Aujourd’hui & Demain)", "طلبيات الكيك (اليوم وغداً)", "Custom Cakes (Today & Tomorrow)")}
              </h3>
              <p className="tabular-nums">{dateLisible(today)} &amp; {dateLisible(tomorrow)}</p>
            </div>
            {cakes !== null && (
              <Badge tone={todayCakes.length > 0 ? "warning" : "info"}>
                {todayCakes.length + tomorrowCakes.length} {pick("commande(s)", "طلبية", "order(s)")}
              </Badge>
            )}
          </div>

          {cakes === null ? (
            <FeedbackBanner tone="warning">
              {pick(
                "Les commandes ne sont pas disponibles ou la liste est incomplète.",
                "الطلبيات غير متوفرة حالياً أو القائمة غير مكتملة.",
                "Orders are currently unavailable or incomplete.",
              )}
            </FeedbackBanner>
          ) : todayCakes.length + tomorrowCakes.length === 0 ? (
            <EmptyState
              compact
              title={pick("Aucun gâteau sur commande", "لا توجد طلبيات كيك", "No custom cake orders")}
              description={pick(
                "Aucun gâteau sur commande prévu aujourd’hui ou demain.",
                "لا توجد طلبيات كيك مبرمجة اليوم أو غداً.",
                "No custom cakes scheduled for today or tomorrow.",
              )}
            />
          ) : (
            <div className="space-y-4">
              {[...todayCakes, ...tomorrowCakes].map((c) => {
                const st = currentStage(`cake-${c.id}`, c.statut, c.kitchenStage);
                const allergies = c.allergies ?? [];
                const isToday = c.eventDate === today;
                return (
                  <article
                    key={c.id}
                    className={`rounded-2xl border-2 p-4 space-y-3 transition-colors ${
                      st === "pret_boutique"
                        ? "border-[var(--pg-ok-line)] bg-[var(--pg-ok-bg)]/40"
                        : isToday
                          ? "border-[var(--pg-warn-line)] bg-[var(--pg-subtle)]"
                          : "border-[var(--pg-border)] bg-[var(--pg-subtle)]"
                    }`}
                  >
                    {/* 1. Bandeau horaire / échéance + statut (lisible à 2m) */}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone={isToday ? "warning" : "neutral"}>
                          {isToday ? pick("AUJOURD’HUI", "اليوم", "TODAY") : pick("DEMAIN", "غداً", "TOMORROW")}
                        </Badge>
                        <span className="font-mono text-xs font-semibold text-[var(--pg-muted)] tabular-nums">
                          {c.numero}
                        </span>
                      </div>
                      <Badge tone={STAGE_TONE[st]}>{stageLabels[st]}</Badge>
                    </div>

                    {/* 2. Produit / client + nombre de parts bien visible */}
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <strong className="text-lg sm:text-xl font-bold leading-snug text-[var(--pg-ink)]">
                        {c.client}
                      </strong>
                      <span className="rounded-lg bg-[var(--pg-surface)] border border-[var(--pg-border)] px-2.5 py-1 text-base font-extrabold text-[var(--pg-ink)] tabular-nums">
                        {c.portions} {pick("parts", "قطعة", "servings")}
                      </span>
                    </div>

                    {/* 3. Alerte allergie rouge à contraste maximal impossible à rater à 2m */}
                    {allergies.length > 0 && (
                      <div
                        role="alert"
                        data-testid={`kitchen-allergy-badge-${c.id}`}
                        className="rounded-xl border-2 border-red-900 bg-red-700 px-3.5 py-2.5 text-sm sm:text-base font-extrabold text-white tracking-wide shadow-sm"
                      >
                        ⚠ {pick("ALLERGIES STRICTES :", "حساسية خطيرة :", "STRICT ALLERGIES:")} {allergies.join(" · ")}
                      </div>
                    )}

                    {/* 4. Parfums, fourrage, inscription et notes atelier */}
                    {(c.briefSummary || c.notes) && (
                      <div className="rounded-xl border-s-4 border-[var(--pg-accent)] bg-[var(--pg-surface)] px-3.5 py-2.5 space-y-1">
                        {c.briefSummary && (
                          <p className="text-sm sm:text-base font-semibold text-[var(--pg-ink)] leading-snug">
                            {c.briefSummary}
                          </p>
                        )}
                        {c.notes && (
                          <p className="text-sm text-[var(--pg-muted)] leading-snug">
                            {c.notes}
                          </p>
                        )}
                      </div>
                    )}

                    {/* 5. Boutons tactiles KDS >= 48px */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
                      {(["en_preparation", "cuisson_deco", "pret_boutique"] as KitchenStage[]).map((target) => (
                        <button
                          key={target}
                          type="button"
                          onClick={() => setStage("cake", c.id, target)}
                          aria-pressed={st === target}
                          aria-label={`${stageLabels[target]} · ${c.client}`}
                          className={
                            st === target
                              ? "pg-button min-h-12 w-full justify-center text-sm font-bold"
                              : "pg-button pg-button-secondary min-h-12 w-full justify-center text-sm font-semibold"
                          }
                        >
                          {stageLabels[target]}
                        </button>
                      ))}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>

        <div className="pg-card pg-card-pad pg-stack">
          <div className="pg-card-head">
            <div>
              <h3 className="text-lg font-bold">
                {pick("Fournées & préparations atelier", "دفعات الإنتاج والتحضيرات", "Lab Batches & Prep")}
              </h3>
              <p>{pick("Cochez l’avancement au fur et à mesure", "حدّث حالة التقدم خطوة بخطوة", "Tap each stage as batches progress")}</p>
            </div>
            {orders !== null && (
              <Badge tone="info">{activeOrders.length} {pick("fournée(s)", "دفعة", "batch(es)")}</Badge>
            )}
          </div>

          {orders === null ? (
            <FeedbackBanner tone="warning">
              {pick("Les fournées ne sont pas disponibles pour le moment.", "دفعات الإنتاج غير متوفرة حالياً.", "Production batches are currently unavailable.")}
            </FeedbackBanner>
          ) : activeOrders.length === 0 ? (
            <EmptyState
              compact
              title={pick("Aucune fournée planifiée", "لا توجد دفعات مبرمجة", "No scheduled batches")}
              description={pick("Aucune fournée planifiée pour le moment.", "لا توجد دفعات إنتاج مبرمجة حالياً.", "No production batches are scheduled right now.")}
            />
          ) : (
            <div className="space-y-4">
              {activeOrders.slice(0, ordersLimit).map((o) => {
                const st = currentStage(`of-${o.id}`, o.statut);
                const isToday = o.date === today;
                return (
                  <article
                    key={o.id}
                    className={`rounded-2xl border-2 p-4 space-y-3 transition-colors ${
                      st === "pret_boutique"
                        ? "border-[var(--pg-ok-line)] bg-[var(--pg-ok-bg)]/40"
                        : "border-[var(--pg-border)] bg-[var(--pg-subtle)]"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone={isToday ? "warning" : "neutral"}>
                          {isToday ? pick("AUJOURD’HUI", "اليوم", "TODAY") : o.date ? dateLisible(o.date) : pick("Atelier", "المخبر", "Lab")}
                        </Badge>
                        {o.numero && (
                          <span className="font-mono text-xs font-semibold text-[var(--pg-muted)] tabular-nums">
                            {o.numero}
                          </span>
                        )}
                      </div>
                      <Badge tone={STAGE_TONE[st]}>{stageLabels[st]}</Badge>
                    </div>

                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <strong className="text-lg sm:text-xl font-bold leading-snug text-[var(--pg-ink)]">
                        {o.title}
                      </strong>
                      <span className="rounded-lg bg-[var(--pg-surface)] border border-[var(--pg-border)] px-2.5 py-1 text-base font-extrabold text-[var(--pg-ink)] tabular-nums">
                        × {quantite(o.planned)}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
                      {(["en_preparation", "cuisson_deco", "pret_boutique"] as KitchenStage[]).map((target) => (
                        <button
                          key={target}
                          type="button"
                          onClick={() => setStage("of", o.id, target)}
                          aria-pressed={st === target}
                          aria-label={`${stageLabels[target]} · ${o.title} · ${o.numero}`}
                          className={
                            st === target
                              ? "pg-button min-h-12 w-full justify-center text-sm font-bold"
                              : "pg-button pg-button-secondary min-h-12 w-full justify-center text-sm font-semibold"
                          }
                        >
                          {stageLabels[target]}
                        </button>
                      ))}
                    </div>
                  </article>
                );
              })}
              {activeOrders.length > ordersLimit && (
                <Button
                  type="button"
                  variant="secondary"
                  size="pos"
                  className="w-full"
                  onClick={() => setOrdersLimit((limit) => limit + 8)}
                >
                  Afficher plus de fournées ({activeOrders.length - ordersLimit} restantes)
                </Button>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
