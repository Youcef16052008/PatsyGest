"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent, type MouseEvent } from "react";
import {
  createProduction,
  createRecipe,
  sellCart,
  type Article,
} from "@/lib/patisgest-store";
import type { CleOnboarding } from "@/lib/onboarding";
import { useDemoWorkspace } from "./demo-workspace";
import { markDemoGuideStepDone } from "./guided-onboarding-card";
import { useLocale } from "./locale-provider";

const STEP_INDEX: Record<CleOnboarding, number> = {
  matieres: 1,
  produits: 2,
  fournisseurs: 3,
  recettes: 4,
  "premier-of": 5,
  "premiere-vente": 6,
};

export default function DemoModuleGuide({
  cle,
  modulePath,
}: {
  cle: CleOnboarding;
  modulePath: string;
}) {
  const { data, save } = useDemoWorkspace();
  const { locale } = useLocale();
  const arrow = locale === "ar" ? "←" : "→";
  const stepNum = STEP_INDEX[cle];

  const [substep, setSubstep] = useState(0);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");

  // Localized defaults for each guided step
  const [nom, setNom] = useState(() => {
    if (cle === "matieres") return locale === "ar" ? "دقيق ممتاز T45" : locale === "en" ? "Pastry Flour T45" : "Farine pâtissière T45";
    if (cle === "produits") return locale === "ar" ? "إكلير بالشوكولاتة" : locale === "en" ? "Chocolate Éclair" : "Éclair chocolat";
    if (cle === "fournisseurs") return locale === "ar" ? "مطاحن الأطلس" : locale === "en" ? "Atlas Mills" : "Moulins de l’Atlas";
    if (cle === "recettes") return locale === "ar" ? "وصفة إكلير منزلي" : locale === "en" ? "House Éclair Recipe" : "Recette Éclair maison";
    return "";
  });
  const [code, setCode] = useState(() => {
    if (cle === "matieres") return "FAR-T45";
    if (cle === "produits") return "PRD-ECL";
    return "";
  });
  const [unite, setUnite] = useState(cle === "matieres" ? "kg" : "pcs");
  const [prix, setPrix] = useState(cle === "produits" ? "180" : "95");
  const [quantite, setQuantite] = useState(cle === "premier-of" ? "24" : "2");

  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    inputRef.current?.focus({ preventScroll: true });
  }, [substep]);

  if (!data) {
    return (
      <p role="status">
        {locale === "ar" ? "جارٍ تحميل العرض التجريبي…" : locale === "en" ? "Loading demo…" : "Chargement de la démo…"}
      </p>
    );
  }

  const pills =
    cle === "matieres" || cle === "produits"
      ? locale === "ar"
        ? ["1 · الاسم والرمز", "2 · الوحدة والسعر", "3 · الحفظ"]
        : locale === "en"
          ? ["1 · Name & code", "2 · Unit & price", "3 · Save"]
          : ["1 · Nom et code", "2 · Type et unité", "3 · Enregistrer"]
      : locale === "ar"
        ? ["1 · التفاصيل", "2 · الكمية", "3 · الحفظ"]
        : locale === "en"
          ? ["1 · Details", "2 · Quantity", "3 · Save"]
          : ["1 · Détails", "2 · Paramètres", "3 · Enregistrer"];

  const isLast = substep === 2;

  function handleNext(e: MouseEvent<HTMLButtonElement>) {
    e.preventDefault();
    setError("");
    if (substep === 0 && (cle === "matieres" || cle === "produits" || cle === "fournisseurs" || cle === "recettes") && !nom.trim()) {
      setError(locale === "ar" ? "الاسم مطلوب." : locale === "en" ? "Name is required." : "Le nom est requis.");
      return;
    }
    setSubstep((s) => Math.min(2, s + 1));
  }

  function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!isLast) {
      setSubstep((s) => Math.min(2, s + 1));
      return;
    }
    if (!data) return;
    setError("");

    try {
      let nextState = data;

      if (cle === "matieres" || cle === "produits") {
        const cleanNom = nom.trim();
        if (!cleanNom) {
          setError(locale === "ar" ? "الاسم مطلوب." : locale === "en" ? "Name is required." : "Le nom est requis.");
          return;
        }
        const baseCode = (code.trim() || `${cle === "matieres" ? "MAT" : "PRD"}-${Math.floor(100 + Math.random() * 900)}`).toUpperCase();
        const uniqueCode = data.articles.some((a) => a.code.toLowerCase() === baseCode.toLowerCase())
          ? `${baseCode}-${Math.floor(10 + Math.random() * 89)}`
          : baseCode;
        const prixNum = Math.max(0, Number(prix) || (cle === "produits" ? 180 : 0));
        const article: Article = {
          id: crypto.randomUUID(),
          code: uniqueCode,
          nom: cleanNom,
          niveau: cle === "produits" ? "produit" : "matiere",
          unite: unite.trim() || (cle === "produits" ? "pcs" : "kg"),
          seuil: cle === "produits" ? 5 : 2,
          alerteJours: 7,
          prix: prixNum,
          tva: 0,
        };
        nextState = { ...data, articles: [...data.articles, article] };
      } else if (cle === "fournisseurs") {
        const cleanSupplier = nom.trim() || "Fournisseur Démo";
        const exists = data.suppliers.some((s) => s.toLowerCase() === cleanSupplier.toLowerCase());
        nextState = exists ? data : { ...data, suppliers: [...data.suppliers, cleanSupplier] };
      } else if (cle === "recettes") {
        const product = data.articles.find((a) => a.niveau === "produit") ?? data.articles[0];
        const matiere = data.articles.find((a) => a.niveau === "matiere" && a.id !== product?.id);
        if (product && matiere) {
          const baseName = nom.trim() || "Recette guidée";
          const uniqueName = data.recipes.some((r) => r.name.toLowerCase() === baseName.toLowerCase())
            ? `${baseName} #${data.recipes.length + 1}`
            : baseName;
          nextState = createRecipe(data, uniqueName, product.id, {
            baseYield: Math.max(1, Number(quantite) || 12),
            lossPercent: 5,
            chargesPercent: 10,
            labourMinutes: 30,
            hourlyRate: 600,
            packaging: 15,
            energy: 20,
            overhead: 10,
            ingredients: [{ articleId: matiere.id, qty: 0.5, parage: 0 }],
          });
        }
      } else if (cle === "premier-of") {
        const recipe = data.recipes[0];
        const qty = Math.max(1, Number(quantite) || 12);
        if (recipe) {
          nextState = createProduction(data, qty, recipe.id);
        }
      } else if (cle === "premiere-vente") {
        const product = data.articles.find((a) => a.niveau === "produit" && a.prix > 0);
        const qty = Math.max(1, Number(quantite) || 1);
        if (product) {
          nextState = sellCart(data, [{ articleId: product.id, qty }], {
            modePaiement: "especes",
          });
        }
      }

      if (save(nextState)) {
        markDemoGuideStepDone(cle);
        setSaved(true);
      } else {
        setError(locale === "ar" ? "تعذر الحفظ المحلي." : locale === "en" ? "Local save failed." : "Enregistrement local impossible.");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erreur lors de l’enregistrement.");
    }
  }

  const headerLabel =
    locale === "ar"
      ? `الدليل النشط · الخطوة ${stepNum}/6`
      : locale === "en"
        ? `Active guide · Step ${stepNum}/6`
        : `Guide actif · Étape ${stepNum}/6`;

  const exitLabel =
    locale === "ar" ? "إنهاء الدليل ↗" : locale === "en" ? "Exit guide ↗" : "Quitter le guide ↗";

  if (saved) {
    return (
      <section className="pg-card pg-card-pad pg-stack">
        <div className="pg-guide-topbar">
          <span>{headerLabel}</span>
          <Link href={`/${modulePath}`} className="pg-guide-exit">
            {exitLabel}
          </Link>
        </div>
        <div className="pg-guide-step-enter flex flex-col items-start gap-3 py-2">
          <span className="pg-guide-saved-pill">
            ✓ {locale === "ar" ? "تم حفظ الخطوة!" : locale === "en" ? "Step saved!" : "Étape enregistrée !"}
          </span>
          <p className="text-sm pg-muted">
            {locale === "ar"
              ? "تم تحديث تقدمك على لوحة التحكم."
              : locale === "en"
                ? "Your dashboard progress has been updated."
                : "Votre progression sur le tableau de bord est mise à jour."}
          </p>
          <div className="flex flex-wrap gap-2">
            <Link href="/tableau-de-bord" className="pg-guide-primary-btn">
              {locale === "ar" ? "العودة إلى لوحة التحكم" : locale === "en" ? "Back to dashboard" : "Retour au tableau de bord"} {arrow}
            </Link>
            <Link href={`/${modulePath}`} className="pg-button pg-button-secondary">
              {locale === "ar" ? "عرض الوحدة الكاملة" : locale === "en" ? "Open full module" : "Formulaire complet"}
            </Link>
          </div>
        </div>
      </section>
    );
  }

  const cueText =
    substep === 0
      ? locale === "ar"
        ? "↓ ابدأ هنا : أدخل الاسم للمتابعة"
        : locale === "en"
          ? "↓ Start here: enter the name to continue"
          : "↓ Commencez ici : saisissez le nom pour continuer"
      : substep === 1
        ? locale === "ar"
          ? "↓ الخطوة التالية : اضبط الوحدة أو الكمية"
          : locale === "en"
            ? "↓ Next: adjust unit or quantity"
            : "↓ Ensuite : vérifiez l’unité ou la quantité"
        : locale === "ar"
          ? "↓ جاهز : اضغط على حفظ لإكمال هذه الخطوة"
          : locale === "en"
            ? "↓ Ready: click Save to complete this step"
            : "↓ Prêt : cliquez sur Enregistrer pour valider l’étape";

  return (
    <section className="pg-card pg-card-pad pg-stack">
      <div className="pg-guide-topbar">
        <span>{headerLabel}</span>
        <Link href={`/${modulePath}`} className="pg-guide-exit">
          {exitLabel}
        </Link>
      </div>

      <ol className="pg-guide-stepper" aria-label="Étapes du formulaire guidé">
        {pills.map((label, idx) => (
          <li
            key={label}
            className="pg-guide-pill"
            data-state={idx === substep ? "active" : idx < substep ? "done" : "todo"}
          >
            {idx < substep ? "✓ " : ""}
            {label}
          </li>
        ))}
      </ol>

      <p className="pg-guide-cue">{cueText}</p>

      <form onSubmit={handleSubmit} className="pg-stack">
        {substep === 0 && (
          <div className="pg-guide-step-enter pg-stack">
            {(cle === "matieres" || cle === "produits" || cle === "fournisseurs" || cle === "recettes") ? (
              <>
                <label className="block text-sm font-semibold">
                  {locale === "ar" ? "الاسم" : locale === "en" ? "Name" : "Nom"}
                  <input
                    ref={inputRef}
                    type="text"
                    value={nom}
                    onChange={(e) => setNom(e.target.value)}
                    className="pg-guide-focus-input"
                    required
                  />
                </label>
                {(cle === "matieres" || cle === "produits") && (
                  <label className="block text-sm font-semibold">
                    {locale === "ar" ? "الرمز" : locale === "en" ? "Code" : "Code"}
                    <input
                      type="text"
                      value={code}
                      onChange={(e) => setCode(e.target.value)}
                      className="pg-input mt-1 w-full"
                    />
                  </label>
                )}
              </>
            ) : (
              <label className="block text-sm font-semibold">
                {locale === "ar" ? "الكمية" : locale === "en" ? "Quantity" : "Quantité"}
                <input
                  ref={inputRef}
                  type="number"
                  min={1}
                  value={quantite}
                  onChange={(e) => setQuantite(e.target.value)}
                  className="pg-guide-focus-input"
                  required
                />
              </label>
            )}
          </div>
        )}

        {substep === 1 && (
          <div className="pg-guide-step-enter pg-stack">
            {(cle === "matieres" || cle === "produits") ? (
              <>
                <label className="block text-sm font-semibold">
                  {locale === "ar" ? "الوحدة" : locale === "en" ? "Unit" : "Unité"}
                  <input
                    ref={inputRef}
                    type="text"
                    value={unite}
                    onChange={(e) => setUnite(e.target.value)}
                    className="pg-guide-focus-input"
                  />
                </label>
                {cle === "produits" && (
                  <label className="block text-sm font-semibold">
                    {locale === "ar" ? "سعر البيع (دج)" : locale === "en" ? "Selling price (DA)" : "Prix de vente (DA)"}
                    <input
                      type="number"
                      min={0}
                      value={prix}
                      onChange={(e) => setPrix(e.target.value)}
                      className="pg-input mt-1 w-full"
                    />
                  </label>
                )}
              </>
            ) : (
              <label className="block text-sm font-semibold">
                {locale === "ar" ? "الكمية / العدد" : locale === "en" ? "Quantity / Count" : "Quantité / Nombre"}
                <input
                  ref={inputRef}
                  type="number"
                  min={1}
                  value={quantite}
                  onChange={(e) => setQuantite(e.target.value)}
                  className="pg-guide-focus-input"
                />
              </label>
            )}
          </div>
        )}

        {substep === 2 && (
          <div className="pg-guide-step-enter rounded-xl border p-4" style={{ background: "var(--pg-subtle)" }}>
            <p className="text-sm font-semibold">
              {locale === "ar" ? "ملخص قبل الحفظ" : locale === "en" ? "Summary before saving" : "Récapitulatif avant enregistrement"}
            </p>
            <p className="mt-1 text-sm pg-muted">
              {nom ? `${nom}` : `${locale === "ar" ? "الكمية" : locale === "en" ? "Quantity" : "Quantité"} : ${quantite}`}
              {cle === "matieres" || cle === "produits" ? ` · ${unite}` : ""}
              {cle === "produits" ? ` · ${prix} DA` : ""}
            </p>
          </div>
        )}

        {error && (
          <p role="alert" className="text-sm font-semibold text-red-700">
            {error}
          </p>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
          <div className="flex flex-wrap items-center gap-2">
            {substep > 0 && (
              <button
                type="button"
                onClick={() => setSubstep((s) => Math.max(0, s - 1))}
                className="pg-button pg-button-secondary"
              >
                {locale === "ar" ? "رجوع" : locale === "en" ? "Back" : "Retour"}
              </button>
            )}
            <Link href={`/${modulePath}`} className="pg-text-link text-xs">
              {locale === "ar" ? "النموذج الكامل" : locale === "en" ? "Full form" : "Formulaire complet"}
            </Link>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isLast ? (
              <button key="guide-submit-btn" type="submit" className="pg-guide-primary-btn">
                {locale === "ar" ? "حفظ" : locale === "en" ? "Save" : "Enregistrer"}
              </button>
            ) : (
              <button
                key="guide-next-btn"
                type="button"
                onClick={handleNext}
                className="pg-guide-primary-btn"
              >
                {locale === "ar" ? "متابعة" : locale === "en" ? "Continue" : "Continuer"} {arrow}
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3 text-xs pg-muted">
          <span>
            {locale === "ar"
              ? "تُعلَّم الخطوة كمكتملة بعد الحفظ"
              : locale === "en"
                ? "This step checks off after saving"
                : "L’étape se coche après l’enregistrement"}
          </span>
          <span className="pg-guide-check-badge">
            ✓ {stepNum}/6 {locale === "ar" ? "عند الحفظ" : locale === "en" ? "on save" : "à l’enregistrement"}
          </span>
        </div>
      </form>
    </section>
  );
}
