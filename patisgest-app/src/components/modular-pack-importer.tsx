"use client";

import { useMemo, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useLocale } from "./locale-provider";
import { Button, FeedbackBanner } from "./ui";
import { importerCatalogueMaitreDzAction, type OnboardingActionState } from "@/lib/actions-onboarding";
import { FAMILY_DEFINITIONS, PACK_DEFINITIONS, PACK_ORDER, resolvePacksSelection, type CatalogueLocale, type MasterCatalogueTvaRegime, type PackCode } from "@/lib/catalogue-maitre-dz";
import { FREE_RECIPES_KEY_PREFIX, type FreeRecipe } from "@/lib/free-recipes";
import { freeRecipesFromState } from "@/lib/recipe-linkage";
import type { State } from "@/lib/patisgest-store";

export type DemoMasterCatalogImportArgs = { selectedPacks: PackCode[]; selectedFamilies?: string[]; tvaRegime?: MasterCatalogueTvaRegime; stockDepart?: boolean; locale?: CatalogueLocale };

export function syncDemoFreeRecipesStorage(state: State, scopeKey = "demo"): void {
  if (typeof window === "undefined") return;
  const key = `${FREE_RECIPES_KEY_PREFIX}${scopeKey}`;
  try {
    const linked = freeRecipesFromState(state);
    const previous = JSON.parse(window.localStorage.getItem(key) ?? "[]") as FreeRecipe[];
    const locals = Array.isArray(previous) ? previous.filter((r) => !r.linkedArticleId && !r.linkedRecipeId) : [];
    window.localStorage.setItem(key, JSON.stringify([...locals, ...linked]));
    window.dispatchEvent(new Event("patisgest-free-recipes-updated"));
  } catch (error) {
    console.warn("Impossible de synchroniser les recettes du catalogue dans le stockage local.", error);
  }
}

export default function ModularPackImporter({ mode, variant, onDemoImportCatalog, onSuccess, secondaryActionSlot }: { mode: "supabase" | "demo"; variant: "onboarding" | "settings"; onDemoImportCatalog?: (args: DemoMasterCatalogImportArgs) => { ok?: boolean; succes?: string; erreur?: string } | void; onSuccess?: (res: OnboardingActionState) => void; secondaryActionSlot?: ReactNode }) {
  const { locale } = useLocale();
  const language: CatalogueLocale = locale === "ar" || locale === "en" ? locale : "fr";
  const router = useRouter();
  const [selected, setSelected] = useState<PackCode[]>([]);
  const [families, setFamilies] = useState<string[] | null>(null);
  const [showFamilies, setShowFamilies] = useState(false);
  const [tvaRegime, setTvaRegime] = useState<MasterCatalogueTvaRegime>("ifu_0");
  const [stockDepart, setStockDepart] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: "error" | "success"; text: string } | null>(null);
  const [pending, startTransition] = useTransition();
  const activeFamilies = useMemo(() => {
    const belongsToSelectedPack = (code: string) =>
      selected.some((pk) =>
        (pk === "PM" && ["patisserie_individuelle", "gateaux_entiers"].includes(code)) ||
        (pk === "PT" && code === "gateaux_traditionnels_dz") ||
        (pk === "V" && ["viennoiserie_sucree", "sales_comptoir"].includes(code)) ||
        (pk === "B" && ["pains_quotidiens", "pains_traditionnels_dz", "pains_speciaux_snacking"].includes(code)) ||
        (pk === "C" && ["cake_design_evenements", "sweet_table_coffee_shop"].includes(code)),
      );
    return FAMILY_DEFINITIONS.filter((f) => belongsToSelectedPack(f.code)).map((f) => f.code);
  }, [selected]);
  const selectedFamilies = families ?? undefined;
  const stats = resolvePacksSelection(selected, selectedFamilies, language).stats;
  const isAr = language === "ar";
  const isEn = language === "en";
  const togglePack = (pack: PackCode) => { setFamilies(null); setSelected((current) => current.includes(pack) ? current.filter((x) => x !== pack) : [...current, pack].sort((a, b) => PACK_ORDER.indexOf(a) - PACK_ORDER.indexOf(b))); };
  const toggleFamily = (family: string) => setFamilies((current) => { const selectedNow = current ?? activeFamilies; return selectedNow.includes(family) ? selectedNow.filter((x) => x !== family) : [...selectedNow, family]; });
  async function submit() {
    setFeedback(null);
    if (!selected.length) { setFeedback({ tone: "error", text: isAr ? "اختر حزمة واحدة على الأقل." : isEn ? "Select at least one pack." : "Sélectionnez au moins un pack métier." }); return; }
    const args: DemoMasterCatalogImportArgs = { selectedPacks: selected, selectedFamilies: selectedFamilies, tvaRegime, stockDepart, locale: language };
    if (mode === "demo") {
      const result = onDemoImportCatalog?.(args);
      const state = { ok: !result?.erreur, erreur: result?.erreur, succes: result?.succes ?? "Catalogue importé." };
      setFeedback({ tone: state.erreur ? "error" : "success", text: state.erreur ?? state.succes! });
      if (!state.erreur) onSuccess?.(state);
      return;
    }
    startTransition(async () => {
      const result = await importerCatalogueMaitreDzAction(args);
      setFeedback({ tone: result.erreur ? "error" : "success", text: result.erreur ?? result.succes ?? "Catalogue importé." });
      if (!result.erreur) { onSuccess?.(result); router.refresh(); }
    });
  }
  const phrase = isAr ? `${stats.materialsCount} مكوّنات + ${stats.recipesTotalCount} وصفة جاهزة للبدء (يمكن تعديلها أو حذفها لاحقاً)` : isEn ? `${stats.materialsCount} ingredients + ${stats.recipesTotalCount} recipes ready to start (all can be edited or deleted later)` : `${stats.materialsCount} ingrédients + ${stats.recipesTotalCount} recettes prêts à démarrer (tout est modifiable ou supprimable ensuite)`;
  return <section className="pg-stack" aria-label={isAr ? "كتالوج المهن" : isEn ? "Modular business catalog" : "Catalogue métier modulaire"}>
    <div className="grid gap-3 sm:grid-cols-2">{PACK_DEFINITIONS.filter((p) => p.code !== "PT").map((p) => <label key={p.code} className="pg-card pg-card-pad flex cursor-pointer items-center gap-3"><input type="checkbox" checked={selected.includes(p.code)} onChange={() => togglePack(p.code)} /><span><strong>{p[language]}</strong><small className="block pg-muted">{p.code === "PM" ? "Pâtisserie moderne" : p.code === "V" ? "Viennoiserie & salés" : p.code === "B" ? "Boulangerie" : "Cake Shop & Cake Design"}</small></span></label>)}</div>
    {selected.includes("PM") && <label className="flex items-start gap-2 rounded-xl border p-3 text-sm"><input type="checkbox" checked={selected.includes("PT")} onChange={() => togglePack("PT")} /><span>{isAr ? "إضافة الحلويات التقليدية الجزائرية" : isEn ? "Include traditional Algerian cakes (Baklawa, Makrout, Kalb El Louz, Tcharek…)" : "Inclure les gâteaux traditionnels algériens (Baklawa, Makrout, Kalb El Louz, Tcharek…)"}</span></label>}
    <p className="text-sm font-semibold" role="status">{phrase}</p>
    <details open={showFamilies} onToggle={(e) => setShowFamilies(e.currentTarget.open)}><summary className="cursor-pointer text-sm font-semibold">{isAr ? "اختيار العائلات (اختياري)" : isEn ? "Choose families (optional)" : "Choisir mes familles (facultatif)"}</summary><div className="mt-2 grid gap-2 sm:grid-cols-2">{activeFamilies.map((code) => { const f = FAMILY_DEFINITIONS.find((item) => item.code === code)!; return <label key={code} className="flex gap-2 text-sm"><input type="checkbox" checked={families === null || families.includes(code)} onChange={() => toggleFamily(code)} />{f[language]}</label>; })}</div></details>
    <div className="grid gap-3 sm:grid-cols-2"><label className="pg-field">{isAr ? "النظام الضريبي" : isEn ? "Tax regime" : "Régime TVA"}<select className="pg-input" value={tvaRegime} onChange={(e) => setTvaRegime(e.target.value as MasterCatalogueTvaRegime)}><option value="ifu_0">IFU · 0 %</option><option value="reel_dz">Réel TVA Algérie</option></select></label><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={stockDepart} onChange={(e) => setStockDepart(e.target.checked)} />{isAr ? "تهيئة مخزون اليوم الأول بسعر الشراء التقديري" : isEn ? "Initialize day-one stock at estimated purchase cost — never the selling price" : "Initialiser un stock de départ Jour 1 valorisé au prix d’achat estimé — jamais au prix de vente"}</label></div>
    <p className="text-xs pg-muted">{isAr ? "أسعار الجملة التقديرية في الجزائر 2026 — تتحدث مع أول فاتورة." : isEn ? "Estimated Algeria 2026 wholesale prices — updated after your first invoice." : "Prix de gros Algérie 2026 estimés — ils se mettront à jour automatiquement dès votre première facture."}</p>
    {feedback && <FeedbackBanner tone={feedback.tone}>{feedback.text}</FeedbackBanner>}
    <div className="flex flex-wrap items-center gap-2"><Button type="button" variant="primary" loading={pending} disabled={pending || !selected.length} onClick={submit}>{isAr ? "استيراد الكتالوج" : isEn ? "Import catalog" : variant === "onboarding" ? "Importer mon catalogue" : "Ajouter ce pack métier"}</Button>{secondaryActionSlot}</div>
  </section>;
}
