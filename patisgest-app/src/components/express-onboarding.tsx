"use client";

import Link from "next/link";
import { useState, useSyncExternalStore, useTransition } from "react";
import { importerPackPatisserieDz, sauverBoutiqueExpress } from "@/lib/actions-onboarding";
import {
  filterPackByActivityAndVat,
  type StarterDzActivity,
  type StarterVatRegime,
} from "@/lib/pack-patisserie-dz";
import {
  ALGERIAN_CLASSICS_15,
  computeClassicShock,
  readStarterFocusMode,
  STARTER_FOCUS_EVENT,
  writeStarterFocusMode,
} from "@/lib/dz-terrain-engine";
import { useLocale } from "./locale-provider";
import { Icon } from "./workspace-icons";
import { Button, buttonClasses, FeedbackBanner } from "./ui";

function subscribeStarterFocus(cb: () => void) {
  window.addEventListener("storage", cb);
  window.addEventListener(STARTER_FOCUS_EVENT, cb);
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener(STARTER_FOCUS_EVENT, cb);
  };
}

export default function ExpressOnboarding({
  initialShopName,
  mode,
  onDemoImportPack,
}: {
  initialShopName: string;
  mode: "supabase" | "demo";
  onDemoImportPack?: (activity: StarterDzActivity, tvaRegime: StarterVatRegime) => void;
}) {
  const { locale } = useLocale();
  const isAr = locale === "ar";
  const cur = isAr ? "دج" : "DA";

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [shopName, setShopName] = useState(initialShopName);
  const [phone, setPhone] = useState("");
  const [activity, setActivity] = useState<StarterDzActivity>("mixte");
  const [tvaRegime, setTvaRegime] = useState<StarterVatRegime>("ifu_0");
  const [stockDepart, setStockDepart] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const [pending, startTransition] = useTransition();
  const starterFocus = useSyncExternalStore(subscribeStarterFocus, readStarterFocusMode, () => true);

  const eclairShock = computeClassicShock(ALGERIAN_CLASSICS_15[0], 26);

  function toggleStarterFocus() {
    const next = !starterFocus;
    writeStarterFocusMode(next);
    setFeedback({
      kind: "success",
      text: next
        ? isAr
          ? "تم تفعيل الوضع الأساسي: لوحة القيادة، الكاسة، طلبيات الكيك وحساب الأسعار."
          : "Mode Essentiel activé : le menu reste focalisé sur Tableau de bord, Caisse, Commandes gâteaux et Calcul & Prix."
        : isAr
          ? "تم عرض كل وحدات الورشة المفعّلة."
          : "Mode Atelier complet activé : tous les modules autorisés sont maintenant visibles.",
    });
  }

  function saveStep1() {
    setFeedback(null);
    if (shopName.trim().length < 2) {
      setFeedback({
        kind: "error",
        text: isAr ? "أدخل اسم المحل (حرفان على الأقل)." : "Entrez le nom de votre boutique.",
      });
      return;
    }
    if (mode === "demo") {
      setStep(2);
      return;
    }
    startTransition(async () => {
      const fd = new FormData();
      fd.set("nom", shopName.trim());
      fd.set("telephone", phone.trim());
      const res = await sauverBoutiqueExpress({}, fd);
      if (res.erreur) {
        setFeedback({ kind: "error", text: res.erreur });
      } else {
        setStep(2);
      }
    });
  }

  function importPack() {
    setFeedback(null);
    if (mode === "demo") {
      onDemoImportPack?.(activity, tvaRegime);
      setFeedback({
        kind: "success",
        text: isAr
          ? `تمت إضافة ${selectedPack.length} منتج ومادة أولية!`
          : `${selectedPack.length} produits et ingrédients ajoutés !`,
      });
      setStep(3);
      return;
    }
    startTransition(async () => {
      const res = await importerPackPatisserieDz(activity, tvaRegime, stockDepart);
      if (res.erreur) {
        setFeedback({ kind: "error", text: res.erreur });
      } else {
        setFeedback({
          kind: "success",
          text: res.succes ?? (isAr ? "تم استيراد الحزمة بنجاح!" : "Pack importé !"),
        });
        setStep(3);
      }
    });
  }

  const selectedPack = filterPackByActivityAndVat(activity, tvaRegime);
  const produitsPack = selectedPack.filter((p) => p.niveau === "produit");
  const matieresPack = selectedPack.filter((p) => p.niveau === "matiere");

  const stepsMeta = [
    { id: 1 as const, label: isAr ? "1. المحل" : "1. Boutique" },
    { id: 2 as const, label: isAr ? "2. المنتجات" : "2. Catalogue DZ" },
    { id: 3 as const, label: isAr ? "3. جاهز" : "3. Prêt à vendre" },
  ];

  return (
    <section
      className="pg-card pg-card-pad pg-stack text-start"
      aria-label={isAr ? "إعداد سريع في 10 دقائق" : "Démarrage rapide en 10 minutes"}
    >
      <div className="pg-card-head">
        <div>
          <p className="text-xs font-medium pg-muted">
            {isAr
              ? `الوضع الأساسي مفعّل · المرحلة ${step} / 3 · بيانات خاصة وقابلة للتصدير`
              : `Mode Essentiel actif par défaut · Étape ${step} / 3 · Données privées & exportables`}
          </p>
          <h2>
            {isAr
              ? "ابدأ بسرعة خلال 10 دقائق بـ 4 أدوات أساسية"
              : "Démarrez simplement avec les 4 repères essentiels"}
          </h2>
          <p>
            {isAr ? (
              <>
                لا داعي لإدخال كل شيء اليوم: محلك يبدأ بالأساسيات (<strong>لوحة القيادة</strong>،{" "}
                <strong>الكاسة</strong>، <strong>طلبيات الكيك</strong> و<strong>حساب الأسعار</strong>).
              </>
            ) : (
              <>
                Pas besoin de tout saisir aujourd’hui : votre atelier démarre en vue légère (<strong>Tableau de bord</strong>,{" "}
                <strong>Caisse</strong>, <strong>Commandes gâteaux</strong> et <strong>Calcul &amp; Prix</strong>).
              </>
            )}
          </p>
        </div>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={toggleStarterFocus}
          className="whitespace-nowrap shrink-0"
        >
          {starterFocus
            ? isAr
              ? "عرض كل الورشة"
              : "Afficher tout l’atelier"
            : isAr
              ? "العودة للوضع الأساسي"
              : "Revenir au Mode Essentiel"}
        </Button>
      </div>

      {/* Barre de progression 3 étapes */}
      <ol className="grid grid-cols-3 gap-2" aria-label={isAr ? "مراحل الإعداد" : "Étapes de configuration"}>
        {stepsMeta.map((s) => {
          const active = step === s.id;
          const done = step > s.id;
          return (
            <li
              key={s.id}
              aria-current={active ? "step" : undefined}
              className={`rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${
                active
                  ? "border-[var(--pg-accent)] bg-[var(--pg-accent)]/10 text-[var(--pg-accent)]"
                  : done
                    ? "border-[var(--pg-ok-line)] bg-[var(--pg-ok-bg)] text-[var(--pg-ok-ink)]"
                    : "border-[var(--pg-border)] bg-[var(--pg-subtle)] text-[var(--pg-muted)]"
              }`}
            >
              {done ? `✓ ${s.label}` : s.label}
            </li>
          );
        })}
      </ol>

      {/* Déclic Rentabilité */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--pg-border)] bg-[var(--pg-subtle)] p-3.5 text-sm">
        <div className="space-y-0.5">
          <strong className="block">
            {isAr ? "مثال واقعي · احسب ربحك الصافي في 5 دقائق" : "Exemple réel · Déclic rentabilité en 5 minutes"}
          </strong>
          <span className="pg-muted tabular-nums">
            {isAr
              ? `${eclairShock.item.name} بسعر ${eclairShock.item.typicalSellingPriceDa} ${cur}: المواد (${eclairShock.item.typicalRawCostDa} ${cur}) + العلبة (${eclairShock.packagingDa} ${cur}) + المصاريف (${eclairShock.overheadDa} ${cur}) = تكلفة ${eclairShock.fullCostDa} ${cur} (ربح صافي ${eclairShock.netMarginDa} ${cur}).`
              : `${eclairShock.item.name} vendu ${eclairShock.item.typicalSellingPriceDa} ${cur} : matières (${eclairShock.item.typicalRawCostDa} ${cur}) + caissette (${eclairShock.packagingDa} ${cur}) + charges (${eclairShock.overheadDa} ${cur}) = coût complet ${eclairShock.fullCostDa} ${cur} (marge nette ${eclairShock.netMarginDa} ${cur}).`}
          </span>
        </div>
        <Link
          href="/simulation"
          className={buttonClasses({ variant: "secondary", size: "sm", className: "whitespace-nowrap shrink-0 gap-1.5" })}
        >
          <span>{isAr ? "تحقق من 15 منتجاً جزائرياً" : "Vérifier mes 15 classiques DZ"}</span>
          <Icon name="arrow" size={14} />
        </Link>
      </div>

      {feedback && (
        <FeedbackBanner tone={feedback.kind}>{feedback.text}</FeedbackBanner>
      )}

      {step === 1 && (
        <div className="grid gap-3 sm:grid-cols-2 items-end">
          <label className="pg-field">
            {isAr ? "اسم المحل أو الحلويات" : "Nom de votre boutique"}
            <input
              type="text"
              className="pg-input"
              value={shopName}
              onChange={(e) => setShopName(e.target.value)}
              placeholder={isAr ? "مثال: حلويات البهجة" : "Ex : Pâtisserie El Bahdja"}
            />
          </label>
          <label className="pg-field">
            {isAr ? "رقم واتساب (اختياري)" : "Téléphone WhatsApp (optionnel)"}
            <input
              type="tel"
              className="pg-input"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="0550 00 00 00"
            />
          </label>
          <div className="sm:col-span-2 flex flex-wrap gap-2">
            <Button type="button" variant="primary" size="lg" loading={pending} onClick={saveStep1}>
              {pending ? (
                isAr ? "جارٍ الحفظ…" : "Enregistrement…"
              ) : (
                <>
                  <span>{isAr ? "متابعة" : "Continuer"}</span>
                  <Icon name="arrow" size={15} />
                </>
              )}
            </Button>
            <Button type="button" variant="secondary" size="lg" onClick={() => setStep(2)}>
              {isAr ? "تخطي هذه المرحلة" : "Passer cette étape"}
            </Button>
          </div>
        </div>
      )}

      {step === 2 && (
        <div className="pg-stack">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="pg-field">
              {isAr ? "نوع نشاطك" : "Votre activité"}
              <select
                className="pg-input"
                value={activity}
                onChange={(e) => setActivity(e.target.value as StarterDzActivity)}
              >
                <option value="mixte">
                  {isAr
                    ? "الكل: مخبزة + معجنات + حلويات + كيك ديزاين"
                    : "Tout : Boulangerie + Viennoiserie + Pâtisserie + Cake"}
                </option>
                <option value="boulangerie">
                  {isAr ? "مخبزة وخبز تقليدي" : "Boulangerie & Pains"}
                </option>
                <option value="viennoiserie">
                  {isAr ? "معجنات، كرواسون وبريوش" : "Viennoiserie & Briocherie"}
                </option>
                <option value="patisserie">
                  {isAr ? "حلويات فرنسية وتقليدية" : "Pâtisserie & Orientale"}
                </option>
                <option value="cake_shop">
                  {isAr ? "كيك ديزاين وطلبيات المناسبات" : "Cake Shop & Gâteaux sur mesure"}
                </option>
              </select>
            </label>
            <label className="pg-field">
              {isAr ? "النظام الجبائي (الجزائر · قانون المالية 2026)" : "Régime TVA (Algérie · LF 2026)"}
              <select
                className="pg-input"
                value={tvaRegime}
                onChange={(e) => setTvaRegime(e.target.value as StarterVatRegime)}
              >
                <option value="ifu_0">
                  {isAr ? "النظام الجزافي IFU — 0 % رسم" : "Artisan IFU — 0 % TVA (prix direct en DA)"}
                </option>
                <option value="reel_dz">
                  {isAr ? "النظام الحقيقي — رسم 0 % / 9 % / 19 %" : "Régime Réel — TVA Algérie (0 % pain / 9 % / 19 %)"}
                </option>
              </select>
            </label>
          </div>

          <label className="flex items-start gap-2.5 rounded-xl border border-[var(--pg-border)] bg-[var(--pg-subtle)] px-3.5 py-2.5 text-xs cursor-pointer">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 accent-[var(--pg-accent)]"
              checked={stockDepart}
              onChange={(e) => setStockDepart(e.target.checked)}
            />
            <span>
              <strong className="block text-[var(--pg-ink)]">
                {isAr
                  ? "إنشاء مخزون انطلاق اختياري (اليوم 1)"
                  : "Initialiser un stock de départ (Jour 1)"}
              </strong>
              <span className="pg-muted">
                {isAr
                  ? "إذا بقي غير محدد، لن تظهر أي تنبيهات نفاد وهمية حتى تسجّل أول وصل استلام."
                  : "Si décoché, aucune fausse alerte de rupture ne s’affiche tant que votre premier bon de réception n’est pas saisi."}
              </span>
            </span>
          </label>

          <p className="text-xs pg-muted leading-relaxed tabular-nums">
            <strong>
              {isAr
                ? `متضمّن (${produitsPack.length} منتجاً + ${matieresPack.length} مادة أولية = ${selectedPack.length} صنفاً):`
                : `Inclus (${produitsPack.length} produits + ${matieresPack.length} matières = ${selectedPack.length} références) :`}
            </strong>{" "}
            {produitsPack
              .map((p) => `${p.nom} (${p.prixDa} ${cur}${tvaRegime === "reel_dz" ? `, TVA ${p.tva}%` : ""})`)
              .join(" · ")}
          </p>

          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="primary" size="lg" loading={pending} onClick={importPack}>
              {pending
                ? isAr
                  ? "جارٍ الاستيراد…"
                  : "Import en cours…"
                : isAr
                  ? "استيراد هذه الحزمة بنقرة واحدة"
                  : "Importer ce pack en 1 clic"}
            </Button>
            <Link href="/simulation" className={buttonClasses({ variant: "secondary", size: "lg" })}>
              {isAr ? "حساب أسعاري أولاً" : "Calculer mes prix d’abord"}
            </Link>
          </div>
        </div>
      )}

      {step === 3 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--pg-ok-line)] bg-[var(--pg-ok-bg)] p-4">
          <div>
            <strong className="block text-[var(--pg-ok-ink)]">
              {isAr ? "ورشتك جاهزة للعمل!" : "Votre atelier est prêt !"}
            </strong>
            <span className="text-sm text-[var(--pg-ink)]">
              {isAr
                ? "ابدأ البيع في الكاسة، استقبل طلبية كيك عبر واتساب أو راجع هوامشك في حساب الأسعار."
                : "Encaissez au comptoir, prenez une commande WhatsApp ou vérifiez vos marges réelles dans Calcul & Prix."}
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link href="/caisse" className={buttonClasses({ variant: "primary", size: "lg", className: "gap-1.5" })}>
              <span>{isAr ? "فتح الكاسة" : "Ouvrir la caisse"}</span>
              <Icon name="arrow" size={15} />
            </Link>
            <Link href="/cake-design" className={buttonClasses({ variant: "secondary", size: "lg" })}>
              {isAr ? "طلبيات الكيك" : "Commandes gâteaux"}
            </Link>
            <Link href="/simulation" className={buttonClasses({ variant: "secondary", size: "lg" })}>
              {isAr ? "حساب الأسعار" : "Calcul & Prix"}
            </Link>
          </div>
        </div>
      )}
    </section>
  );
}
