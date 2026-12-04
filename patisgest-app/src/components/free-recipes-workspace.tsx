"use client";

import { logIgnoredError } from "../lib/safe-error.ts";
import { useEffect, useMemo, useState, useSyncExternalStore, useTransition, type ReactNode } from "react";
import Link from "next/link";
import {
  deleteFreeRecipeCloud,
  saveFreeRecipeCloud,
  syncLocalRecipesToCloud,
} from "@/lib/actions-free-recipes";
import { submitEmployeePriceProposalCloud } from "@/lib/actions-price-alerts";
import {
  computeRecipeNetAnalysis,
  MONTHLY_FINANCE_BRIDGE_EVENT,
  MONTHLY_FINANCE_BRIDGE_PREFIX,
  type SigOverheadBridge,
} from "@/lib/monthly-finance";
import {
  DEMO_OWNER_ALERTS_KEY_PREFIX,
  evaluateEmployeePriceSubmission,
  type OwnerPriceAlert,
} from "@/lib/owner-price-guard";
import {
  computeFreeRecipeSummary,
  countSubRecipeUsages, subRecipeQuantity, wouldCreateSubRecipeCycle,
  defaultPriceBasisForUnit,
  FREE_RECIPES_KEY_PREFIX,
  lineCostDa,
  starterFreeRecipes,
  type FreeIngredientLine,
  type FreePriceBasis,
  type FreeRecipe,
  type FreeUnit,
  type StockSuggestion,
} from "@/lib/free-recipes";
import {
  freeRecipesFromState,
  removeFreeRecipeFromState,
  syncFreeRecipeToState,
} from "@/lib/recipe-linkage";
import { checkRecipeStockAvailability, produceFromFreeRecipe, type State } from "@/lib/patisgest-store";
import FetesPlanner from "./fetes-planner";
import RecipeWeighingModal from "./recipe-weighing-modal";
import PortionEstimator from "./portion-estimator";
import { Icon } from "./workspace-icons";
import { jourLocal } from "@/lib/workspace-data";
import {
  compressImageFileToDataUrl,
  defaultRecipePhoto,
  RECIPE_PHOTOS,
} from "@/lib/pastry-visuals";

/*
 * Écran « Recettes » volontairement court.
 *
 * Constat de terrain : une recette servait à tout — nom, parts, unité, photo,
 * cinq champs par ingrédient, base de prix, emballage, cuisson, marge… Trois
 * quarts des champs n'étaient utiles qu'une fois par mois.
 *
 * Règle appliquée ici : ce qui sert à CHAQUE recette est visible ; le reste est
 * replié derrière « Plus d'options » (photo, emballage, cuisson, lien au stock,
 * notes). Un seul chemin pour créer : nom → ingrédients → prix → enregistrer.
 */

type Tab = "libre" | "calculateur" | "fetes";

const UNITS: FreeUnit[] = ["g", "kg", "ml", "cl", "L", "pcs"];
const money = (n: number) => `${new Intl.NumberFormat("fr-DZ", { maximumFractionDigits: 2 }).format(n)} DA`;
const unitsLabel = (u: string) => (u === "pcs" ? "pièces" : u);

/** Photo affichée : choix explicite, sinon illustration déduite du nom. */
function photoDe(recipe: FreeRecipe): string | null {
  return recipe.photo ?? defaultRecipePhoto(recipe.nom);
}

function makeEmptyRecipe(): FreeRecipe {
  return {
    id: crypto.randomUUID(),
    nom: "",
    portions: 12,
    unitePortion: "parts",
    emballageDa: 0,
    cuissonMoDa: 0,
    prixVenteDa: 0,
    notes: "",
    updatedAt: jourLocal(),
    ingredients: [
      { id: crypto.randomUUID(), nom: "", qty: 500, unite: "g", prix: 0, basePrix: "par_kg", stockArticleId: null },
    ],
  };
}

export default function FreeRecipesWorkspace({
  scopeKey,
  hidePricingUi = false,
  stockSuggestions = [],
  canEdit = true,
  sessionMode = null,
  canReadCosts = false,
  userRole = "proprietaire",
  userName = "Équipe",
  initialCloudRecipes,
  cloudTableAvailable = false,
  demoState = null,
  onDemoStateChange,
}: {
  scopeKey: string;
  hidePricingUi?: boolean;
  stockSuggestions?: StockSuggestion[];
  canEdit?: boolean;
  sessionMode?: "supabase" | "demo" | null;
  canReadCosts?: boolean;
  userRole?: string;
  userName?: string;
  initialCloudRecipes?: FreeRecipe[];
  cloudTableAvailable?: boolean;
  demoState?: State | null;
  onDemoStateChange?: (next: State) => boolean | void;
}) {
  const [weighingRecipe, setWeighingRecipe] = useState<FreeRecipe | null>(null);
  const [tab, setTab] = useState<Tab>("libre");
  const storageKey = `${FREE_RECIPES_KEY_PREFIX}${scopeKey}`;

  const [recipes, setRecipes] = useState<FreeRecipe[]>(() => {
    if (cloudTableAvailable && Array.isArray(initialCloudRecipes)) {
      return initialCloudRecipes;
    }
    if (sessionMode === "demo" && demoState) {
      return freeRecipesFromState(demoState);
    }
    return sessionMode === "supabase" ? [] : starterFreeRecipes();
  });
  const [loaded, setLoaded] = useState(false);
  const [editing, setEditing] = useState<FreeRecipe | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string>("");
  const [photoStatus, setPhotoStatus] = useState<string>("");
  const [localOnlyRecipes, setLocalOnlyRecipes] = useState<FreeRecipe[]>([]);
  const [syncPending, startSyncTransition] = useTransition();
  const [showExtra, setShowExtra] = useState(false);
  const [search, setSearch] = useState("");
  const [recipeFilter, setRecipeFilter] = useState<
    "toutes" | "a_valider" | "marge_faible" | "cout_incomplet" | "sous_recettes"
  >("toutes");
  /** Passerelle SIG : appliquer ou non la quote-part réelle de charges fixes. */
  const [applySigOverhead, setApplySigOverhead] = useState(true);

  /**
   * Le pont SIG n'est lu et exploité que par le propriétaire : un vendeur ou un
   * laborantin ne doit jamais déduire la structure de coûts de l'établissement
   * depuis l'écran Recettes.
   */
  const isOwnerCosts = canReadCosts && !hidePricingUi && userRole === "proprietaire";
  const sigBridgeKey = `${MONTHLY_FINANCE_BRIDGE_PREFIX}${scopeKey}`;
  const rawSigBridge = useSyncExternalStore(
    (cb) => {
      window.addEventListener("storage", cb);
      window.addEventListener(MONTHLY_FINANCE_BRIDGE_EVENT, cb);
      return () => {
        window.removeEventListener("storage", cb);
        window.removeEventListener(MONTHLY_FINANCE_BRIDGE_EVENT, cb);
      };
    },
    () => {
      try {
        return window.localStorage.getItem(sigBridgeKey) ?? window.localStorage.getItem(`patisgest-sig-overhead-bridge-v1-${scopeKey}`);
      } catch {
        return null;
      }
    },
    () => null,
  );

  const sigBridge = useMemo<SigOverheadBridge | null>(() => {
    if (!isOwnerCosts || !rawSigBridge) return null;
    try {
      const parsed = JSON.parse(rawSigBridge) as Partial<SigOverheadBridge>;
      if (typeof parsed.overheadRatePct !== "number" || !Number.isFinite(parsed.overheadRatePct)) return null;
      return {
        overheadRatePct: parsed.overheadRatePct,
        externalRatePct: Number(parsed.externalRatePct) || 0,
        payrollRatePct: Number(parsed.payrollRatePct) || 0,
        grossMarginPct: Number(parsed.grossMarginPct) || 0,
        updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : "",
      };
    } catch {
      return null;
    }
  }, [isOwnerCosts, rawSigBridge]);

  /** Taux de charges de structure réellement appliqué aux fiches recette. */
  const effectiveOverheadPct =
    isOwnerCosts && applySigOverhead && sigBridge && sigBridge.overheadRatePct > 0
      ? sigBridge.overheadRatePct
      : 0;

  useEffect(() => {
    /* eslint-disable react-hooks/set-state-in-effect */
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (raw !== null) {
        const parsed = JSON.parse(raw) as FreeRecipe[];
        if (Array.isArray(parsed)) {
          if (cloudTableAvailable && Array.isArray(initialCloudRecipes)) {
            const cloudById = new Map(initialCloudRecipes.map(r => [r.id, r]));
            const unsynced = parsed.filter(r => !cloudById.has(r.id) || r.updatedAt > cloudById.get(r.id)!.updatedAt);
            setLocalOnlyRecipes(unsynced);
            setRecipes([...unsynced, ...initialCloudRecipes.filter(r => !unsynced.some(l => l.id === r.id))]);
          } else {
            // Respecter même une liste vide `[]` si l'utilisateur a supprimé toutes ses recettes.
            setRecipes(parsed);
          }
        }
      } else if (cloudTableAvailable && Array.isArray(initialCloudRecipes)) {
        setRecipes(initialCloudRecipes);
      } else if (sessionMode === "demo" && demoState) {
        const syncedInitial = freeRecipesFromState(demoState);
        setRecipes(syncedInitial);
        try {
          window.localStorage.setItem(storageKey, JSON.stringify(syncedInitial));
        } catch (ignoredErr) {
          /* ignore */
          logIgnoredError("free-recipes-workspace", ignoredErr);
        }
      }
    } catch (ignoredErr) {
      /* ignore corrupted local data */
      logIgnoredError("free-recipes-workspace", ignoredErr);
    }
    setLoaded(true);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [storageKey, cloudTableAvailable, initialCloudRecipes, sessionMode, demoState]);

  function persist(next: FreeRecipe[]) {
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(next));
      window.dispatchEvent(new Event("patisgest-free-recipes-updated"));
      setRecipes(next); return true;
    } catch { setFeedback("Stockage local plein ou indisponible : recette non confirmée sur cet appareil."); return false; }
  }

  const activeSummary = useMemo(
    () => (editing ? computeFreeRecipeSummary(editing, recipes) : null),
    [editing, recipes],
  );

  const recipeHealthStats = useMemo(() => {
    const summaries = recipes.map((r) => computeFreeRecipeSummary(r, recipes));
    const priced = summaries.filter((s) => s.margePct !== null);
    const avgMarginPct =
      priced.length > 0
        ? Math.round((priced.reduce((sum, s) => sum + (s.margePct ?? 0), 0) / priced.length) * 10) / 10
        : null;
    const lowMarginCount = priced.filter((s) => (s.margePct ?? 100) < 55).length;
    const toValidateCount = recipes.filter((r) => r.statutPrix !== "valide").length;
    const incompleteCount = summaries.filter((s) => !s.costsComplete).length;
    return { avgMarginPct, lowMarginCount, toValidateCount, incompleteCount };
  }, [recipes]);

  const visibles = useMemo(() => {
    const q = search.trim().toLocaleLowerCase("fr");
    return recipes.filter((r) => {
      if (q && !r.nom.toLocaleLowerCase("fr").includes(q)) return false;
      if (recipeFilter === "a_valider") return r.statutPrix !== "valide";
      if (recipeFilter === "marge_faible") {
        const s = computeFreeRecipeSummary(r, recipes);
        return s.margePct !== null && s.margePct < 55;
      }
      if (recipeFilter === "cout_incomplet") {
        return !computeFreeRecipeSummary(r, recipes).costsComplete;
      }
      if (recipeFilter === "sous_recettes") {
        const cat = (r.categorie ?? "").toLocaleLowerCase("fr");
        const usedAsSub = recipes.some((x) => x.ingredients.some((l) => l.subRecipeId === r.id));
        return cat.includes("sous-recette") || cat.includes("base") || usedAsSub;
      }
      return true;
    });
  }, [recipes, search, recipeFilter]);

  /** Ouvre le formulaire, ou le referme : une seule action, un seul bouton. */
  function nouvelleRecette() {
    setEditing(makeEmptyRecipe());
    setShowExtra(false);
    setPhotoStatus("");
    setFeedback("");
  }

  /** Photo choisie dans la galerie livrée, ou retirée. */
  function chooseRecipePhoto(src: string | null) {
    if (!editing) return;
    setEditing({ ...editing, photo: src });
    setPhotoStatus(src ? "Photo choisie — enregistrez la recette pour la garder." : "Photo retirée.");
  }

  /**
   * Photo prise au téléphone ou choisie dans la pellicule : elle est réduite
   * et compressée ici (520 px, JPEG 0,72) avant de partir en base — jamais
   * l'original de plusieurs Mo.
   */
  async function onRecipePhotoFile(file: File | undefined) {
    if (!file || !editing) return;
    if (!file.type.startsWith("image/")) {
      setPhotoStatus("Choisissez une photo (JPEG, PNG, WebP).");
      return;
    }
    try {
      setPhotoStatus("Préparation de la photo…");
      const compressed = await compressImageFileToDataUrl(file, 520, 0.72);
      setEditing({ ...editing, photo: compressed });
      setPhotoStatus(`Photo prête (${Math.round(compressed.length / 1024)} Ko) — enregistrez la recette.`);
    } catch {
      setPhotoStatus("Impossible de lire cette image.");
    }
  }

  function saveDraft() {
    if (!editing) return;
    const cleanName = editing.nom.trim();
    if (!cleanName) {
      setFeedback("Écrivez d’abord le nom de la recette.");
      return;
    }
    const cleanIngredients = editing.ingredients.filter((l) => l.nom.trim() !== "");
    if (cleanIngredients.length === 0) {
      setFeedback("Ajoutez au moins un ingrédient : il faut juste son nom et sa quantité.");
      return;
    }
    let saved: FreeRecipe = {
      ...editing,
      nom: cleanName,
      portions: Math.max(.0001, Number(editing.portions) || 1),
      unitePortion: editing.unitePortion.trim() || "parts",
      ingredients: cleanIngredients,
      updatedAt: new Date().toISOString(),
    };
    const summary = computeFreeRecipeSummary(saved, recipes);
    if (summary.invalidUnitLineIds.length || summary.missingSubRecipeIds.length) { setFeedback("Base manquante ou unités incompatibles : choisissez masse avec masse, volume avec volume, ou pièces avec pièces."); return; }
    if (summary.hasCycle || saved.ingredients.some(l => l.subRecipeId && wouldCreateSubRecipeCycle(saved.id,l.subRecipeId!,recipes))) { setFeedback("Cycle de sous-recettes refusé. Une base ne peut pas dépendre d’elle-même."); return; }
    if (saved.ingredients.some(l => { if (!l.subRecipeId) return false; const sub=recipes.find(r=>r.id===l.subRecipeId); return !sub || subRecipeQuantity(l.qty,l.unite,sub.unitePortion) === null; })) { setFeedback("Base absente ou unité incompatible : choisissez la même dimension (g/kg, ml/L ou pièces)."); return; }

    // Liaison automatique avec Production du jour, Caisse rapide, Commandes & Tableau de bord
    let linkedAcrossModules = false;
    if (sessionMode === "demo" && demoState && onDemoStateChange) {
      try {
        const graph = [saved, ...recipes.filter(r => r.id !== saved.id)];
        const synced = syncFreeRecipeToState(demoState, saved, { allRecipes: graph });
        saved = { ...saved, linkedArticleId: synced.linkedArticleId, linkedRecipeId: synced.linkedRecipeId };
        let nextState = synced.state;
        for (const parent of graph) if (parent.id !== saved.id && wouldCreateSubRecipeCycle(saved.id,parent.id,graph)) nextState = syncFreeRecipeToState(nextState,parent,{allRecipes:graph}).state;
        if (onDemoStateChange(nextState) === false) { setFeedback("Enregistrement local impossible, recette non enregistrée."); return; }
      } catch(e) { setFeedback(e instanceof Error ? e.message : "Liaison impossible."); return; }
      linkedAcrossModules = true;
    }

    const exists = recipes.some((r) => r.id === saved.id);
    const next = exists ? recipes.map((r) => (r.id === saved.id ? saved : r)) : [saved, ...recipes];
    if (sessionMode !== "supabase") {
      if (!persist(next)) return;
      setEditing(null);
      setShowExtra(false);
    }

    const isEmployee = userRole !== "proprietaire" && saved.prixVenteDa > 0;
    if (sessionMode === "demo" && isEmployee) {
      const alert = evaluateEmployeePriceSubmission({
        cibleType: "recette_libre",
        cibleId: saved.id,
        nomProduit: saved.nom,
        categorie: "recette",
        prixSaisiDa: saved.prixVenteDa,
        coutEstimeDa: summary.coutParPart,
        auteurNom: userName,
        auteurRole: userRole,
      });
      if (alert) {
        try {
          const alertKey = `${DEMO_OWNER_ALERTS_KEY_PREFIX}${scopeKey}`;
          const raw = window.localStorage.getItem(alertKey);
          const list: OwnerPriceAlert[] = raw ? JSON.parse(raw) : [];
          window.localStorage.setItem(alertKey, JSON.stringify([alert, ...(Array.isArray(list) ? list : [])]));
          window.dispatchEvent(new Event("patisgest-owner-alerts"));
        } catch (ignoredErr) {
          /* ignore */
          logIgnoredError("free-recipes-workspace", ignoredErr);
        }
        setFeedback(
          alert.severite === "critical"
            ? `Recette « ${saved.nom} » enregistrée · Le patron est averti : ce prix est très bas.`
            : `Recette « ${saved.nom} » enregistrée · Le patron vérifiera ce prix.`,
        );
        return;
      }
    }

    if (sessionMode === "supabase") {
      if (!persist(next)) return;
      setLocalOnlyRecipes(current => [saved, ...current.filter(r => r.id !== saved.id)]);
    }
    if (sessionMode === "supabase" && cloudTableAvailable) {
      startSyncTransition(async () => {
        const res = await saveFreeRecipeCloud(saved);
        const finalId = res.ok && res.id ? res.id : saved.id;
        if (res.ok) {
          persist(next.map((r) => (r.id === saved.id ? res.recipe ?? { ...r, id: finalId } : { ...r, ingredients:r.ingredients.map(l => l.subRecipeId === saved.id ? {...l,subRecipeId:finalId} : l) })));
          setLocalOnlyRecipes(current => current.filter(r => r.id !== saved.id));
          setEditing(null);
          setShowExtra(false);
        }
        if (res.ok && isEmployee) {
          await submitEmployeePriceProposalCloud({
            cibleType: "recette_libre",
            cibleId: finalId,
            nomProduit: saved.nom,
            categorie: "recette",
            prixSaisiDa: saved.prixVenteDa,
            coutEstimeDa: summary.coutParPart,
          });
        }
        setFeedback(
          res.ok
            ? isEmployee
              ? `Recette « ${saved.nom} » enregistrée · Le patron est averti du prix ✓`
              : `Recette « ${saved.nom} » enregistrée ✓`
            : `Recette non enregistrée : ${res.erreur ?? "réessayez"}. Votre saisie est conservée.`,
        );
      });
    } else if (sessionMode === "supabase") {
      setEditing(null); setFeedback("Recette enregistrée sur cet appareil seulement. Migration 62 / connexion requise pour synchroniser le catalogue.");
    } else {
      setFeedback(
        linkedAcrossModules
          ? `Recette « ${saved.nom} » enregistrée et reliée à Production, Caisse & Commandes ✓`
          : `Recette « ${saved.nom} » enregistrée ✓`,
      );
    }
  }

  async function removeRecipe(id: string) {
    if (countSubRecipeUsages(id, recipes) > 0) { setFeedback("Cette base est utilisée : retirez-la des recettes parentes avant de la supprimer."); return; }
    const target = recipes.find((r) => r.id === id);
    if (sessionMode === "supabase") {
      const result = await deleteFreeRecipeCloud(id);
      if (!result.ok) { setFeedback(result.erreur ?? "Suppression refusée."); return; }
    }
    if (sessionMode === "demo" && demoState && onDemoStateChange && target) {
      if (onDemoStateChange(removeFreeRecipeFromState(demoState, target)) === false) { setFeedback("Suppression locale impossible."); return; }
    }
    persist(recipes.filter((r) => r.id !== id));
    setConfirmDeleteId(null);
    if (editing?.id === id) setEditing(null);
    setFeedback("Recette supprimée et retirée de la production du jour.");
  }

  function syncLocalToCloud() {
    if (localOnlyRecipes.length === 0) return;
    startSyncTransition(async () => {
      const res = await syncLocalRecipesToCloud(localOnlyRecipes);
      if (res.ok) {
        setLocalOnlyRecipes([]);
        if (res.recipes) persist(res.recipes);
        setFeedback(`${res.count} recette(s) enregistrée(s) en ligne ✓`);
      } else {
        setFeedback(res.erreur ?? "Enregistrement en ligne indisponible pour l’instant.");
      }
    });
  }

  async function duplicateRecipe(recipe: FreeRecipe) {
    let copy: FreeRecipe = {
      ...structuredClone(recipe),
      id: crypto.randomUUID(),
      nom: `${recipe.nom} (copie)`,
      linkedArticleId: null,
      linkedRecipeId: null,
      ingredients: recipe.ingredients.map((l) => ({ ...l, id: crypto.randomUUID() })),
    };
    if (sessionMode === "demo" && demoState && onDemoStateChange) {
      const synced = syncFreeRecipeToState(demoState, copy, {allRecipes:recipes});
      copy = { ...copy, linkedArticleId: synced.linkedArticleId, linkedRecipeId: synced.linkedRecipeId };
      onDemoStateChange(synced.state);
    }
    if (sessionMode === "supabase") {
      const result = await saveFreeRecipeCloud(copy);
      if (!result.ok || !result.id) { setFeedback(result.erreur ?? "Copie impossible."); return; }
      copy = result.recipe ?? { ...copy, id: result.id };
    }
    persist([copy, ...recipes]);
    setFeedback(`Copie de « ${recipe.nom} » ajoutée et reliée au catalogue.`);
  }

  function addIngredientRow() {
    if (!editing) return;
    setEditing({
      ...editing,
      ingredients: [
        ...editing.ingredients,
        { id: crypto.randomUUID(), nom: "", qty: 100, unite: "g", prix: 0, basePrix: "par_kg", stockArticleId: null },
      ],
    });
  }

  function updateLine(lineId: string, patch: Partial<FreeIngredientLine>) {
    if (!editing) return;
    setEditing({
      ...editing,
      ingredients: editing.ingredients.map((l) => (l.id === lineId ? { ...l, ...patch } : l)),
    });
  }

  // Guide Étape 5 : disponibilité stock + fournée en 1 clic (FEFO).
  const [batchCount, setBatchCount] = useState(1);
  const [batchBusy, setBatchBusy] = useState(false);

  const availability = useMemo(() => {
    if (!demoState || !editing) return null;
    const lines = editing.ingredients
      .filter((l) => l.stockArticleId && l.qty > 0)
      .map((l) => ({ articleId: l.stockArticleId!, qty: l.qty }));
    if (!lines.length) return null;
    return checkRecipeStockAvailability(demoState, lines, Math.max(1, Math.round(batchCount) || 1));
  }, [demoState, editing, batchCount]);

  function startBatch() {
    if (!editing || !demoState || !onDemoStateChange || batchBusy) return;
    const lines = editing.ingredients
      .filter((l) => l.stockArticleId && l.qty > 0)
      .map((l) => ({ articleId: l.stockArticleId!, qty: l.qty, unite: l.unite }));
    if (!lines.length) {
      setFeedback("Liez au moins un ingrédient à votre stock Labo avant de lancer une fournée.");
      return;
    }
    if (!editing.linkedArticleId) {
      setFeedback("Enregistrez d'abord la recette pour la relier à un article du catalogue.");
      return;
    }
    const count = Math.max(1, Math.round(batchCount) || 1);
    setBatchBusy(true);
    try {
      const result = produceFromFreeRecipe(
        demoState,
        { nom: editing.nom.trim() || "Recette libre", ingredients: lines, linkedArticleId: editing.linkedArticleId },
        count,
      );
      if (onDemoStateChange(result.state) === false) {
        setFeedback("Fournée impossible : l'état local n'a pas accepté la mise à jour.");
        return;
      }
      setFeedback(
        `Fournée lancée : ${count} ${count > 1 ? "lots" : "lot"} de « ${editing.nom.trim() || "Recette libre"} » en stock Boutique · ${result.consumed} ingrédient${result.consumed > 1 ? "s" : ""} déduits du stock Labo en FEFO.`,
      );
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : "Fournée impossible.");
    } finally {
      setBatchBusy(false);
    }
  }

  function linkIngredientToStock(lineId: string, articleId: string) {
    if (!editing) return;
    if (!articleId) {
      updateLine(lineId, { stockArticleId: null });
      return;
    }
    const art = stockSuggestions.find((a) => a.id === articleId);
    if (!art) return;
    const unitNorm = (UNITS.includes(art.unite as FreeUnit) ? art.unite : "kg") as FreeUnit;
    updateLine(lineId, {
      stockArticleId: art.id,
      nom: art.nom,
      unite: unitNorm,
      basePrix: defaultPriceBasisForUnit(unitNorm),
      ...(canReadCosts && art.prixUnitaireDa != null ? { prix: art.prixUnitaireDa } : {}),
    });
  }

  // Guide Étape 7 : instantané du stock (démo) pour « En stock vs Reste à acheter ».
  const stockSnapshotForFetes = useMemo(() => {
    const snapshot: Record<string, { enStock: number; unite: string }> = {};
    if (!demoState) return snapshot;
    for (const article of demoState.articles) {
      const dispo = demoState.lots
        .filter((l) => l.articleId === article.id && l.site === "Labo" && !l.bloque && l.qte > 0)
        .reduce((sum, l) => sum + l.qte, 0);
      if (dispo > 0) snapshot[article.nom] = { enStock: dispo, unite: article.unite };
    }
    return snapshot;
  }, [demoState]);

  // Guide Étape 5 : l'onglet « Fiches stock / Versions » est supprimé définitivement.
  const onglets: { id: Tab; label: string; icon: "book" | "trend" | "cake" }[] = [
    { id: "libre", label: "Mes recettes", icon: "book" },
    { id: "calculateur", label: "Taille du moule", icon: "trend" },
    { id: "fetes", label: "Fêtes & Ramadan", icon: "cake" },
  ];

  return (
    <div className="pg-stack">
      <div className="pg-recipe-top">
        {hidePricingUi && userRole === "proprietaire" && <Link href="/simulation" className="pg-button pg-button-secondary">Calcul &amp; Prix →</Link>}
        <div className="pg-segment" role="tablist" aria-label="Outils de recettes">
          {onglets.filter(o=>!hidePricingUi || o.id!=="calculateur").map((o) => (
            <button key={o.id} type="button" role="tab" aria-selected={tab === o.id} onClick={() => setTab(o.id)}>
              <Icon name={o.icon} size={16} /> {o.label}
            </button>
          ))}
        </div>
        {tab === "libre" && canEdit && (
          <button type="button" className="pg-button" onClick={() => (editing ? setEditing(null) : nouvelleRecette())}>
            <Icon name={editing ? "close" : "plus"} size={17} /> {editing ? "Fermer" : "Nouvelle recette"}
          </button>
        )}
      </div>

      {tab === "libre" && recipes.length > 0 && (
        <div className="pg-kpis" aria-label="Indicateurs des recettes" data-testid="recettes-kpis">
          <div className="pg-kpi">
            <span className="pg-kpi-label">Recettes maison</span>
            <strong className="pg-kpi-value">{recipes.length}</strong>
            <span className="pg-kpi-sub">fiches enregistrées</span>
          </div>
          <div className="pg-kpi">
            <span className="pg-kpi-label">Prix à valider</span>
            <strong className="pg-kpi-value">{recipeHealthStats.toValidateCount}</strong>
            <span className="pg-kpi-sub">à relire par le patron</span>
          </div>
          <div className="pg-kpi">
            <span className="pg-kpi-label">Coûts incomplets</span>
            <strong className="pg-kpi-value">{recipeHealthStats.incompleteCount}</strong>
            <span className="pg-kpi-sub">prix ou unité à compléter</span>
          </div>
          {canReadCosts && (
            <>
              <div className="pg-kpi">
                <span className="pg-kpi-label">Marge moyenne</span>
                <strong className="pg-kpi-value">
                  {recipeHealthStats.avgMarginPct !== null
                    ? `${recipeHealthStats.avgMarginPct.toFixed(1)} %`
                    : "—"}
                </strong>
                <span className="pg-kpi-sub">sur les recettes chiffrées</span>
              </div>
              <div className="pg-kpi">
                <span className="pg-kpi-label">Marge &lt; 55 %</span>
                <strong className="pg-kpi-value">{recipeHealthStats.lowMarginCount}</strong>
                <span className="pg-kpi-sub">prix à revoir</span>
              </div>
            </>
          )}
        </div>
      )}

      {feedback && (
        <p role="status" className="pg-notice" data-kind="success">
          {feedback}
        </p>
      )}

      {sessionMode === "supabase" && cloudTableAvailable && localOnlyRecipes.length > 0 && (
        <div className="pg-notice flex flex-wrap items-center justify-between gap-2" data-kind="warning">
          <span>
            <strong>{localOnlyRecipes.length} recette(s)</strong> enregistrée(s) sur cet appareil seulement.
          </span>
          <button type="button" disabled={syncPending} onClick={syncLocalToCloud} className="pg-button text-xs">
            {syncPending ? "Envoi…" : "Enregistrer en ligne"}
          </button>
        </div>
      )}

      {tab === "libre" && (
        <>
          {/* Passerelle Rentabilité & SIG → coût complet réel (propriétaire uniquement) */}
          {isOwnerCosts && (
            <div
              className="rounded-2xl border px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
              style={{ borderColor: "var(--pg-border)", background: "var(--pg-surface)" }}
            >
              {sigBridge && sigBridge.overheadRatePct > 0 ? (
                <>
                  <div className="space-y-0.5 tabular-nums">
                    <div className="font-bold text-[var(--pg-ink)]">
                      Passerelle Rentabilité &amp; SIG · Charges de structure :{" "}
                      <span style={{ color: "var(--pg-accent)" }}>
                        {sigBridge.overheadRatePct.toFixed(1).replace(".", ",")} % du CA
                      </span>
                    </div>
                    <p className="text-[var(--pg-muted)]">
                      Frais fixes ({sigBridge.externalRatePct.toFixed(1).replace(".", ",")} %) + salaires (
                      {sigBridge.payrollRatePct.toFixed(1).replace(".", ",")} %) issus de votre bilan mensuel.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    <label className="inline-flex items-center gap-2 font-semibold cursor-pointer text-[var(--pg-ink)]">
                      <input
                        type="checkbox"
                        checked={applySigOverhead}
                        onChange={(e) => setApplySigOverhead(e.target.checked)}
                      />
                      <span>Intégrer dans mes coûts &amp; paliers DA</span>
                    </label>
                    <Link
                      href="/tableau-de-bord#rentabilite-sig"
                      className="font-semibold underline whitespace-nowrap"
                      style={{ color: "var(--pg-link)" }}
                    >
                      Ajuster mes charges →
                    </Link>
                  </div>
                </>
              ) : (
                <>
                  <div>
                    <strong className="block text-[var(--pg-ink)]">Passerelle Rentabilité &amp; SIG</strong>
                    <span className="text-[var(--pg-muted)]">
                      Renseignez vos charges mensuelles (loyer, Sonelgaz, salaires) pour calculer automatiquement votre
                      coût complet réel par part et vos paliers de prix en DA.
                    </span>
                  </div>
                  <Link
                    href="/tableau-de-bord#rentabilite-sig"
                    className="pg-button pg-button-secondary text-xs whitespace-nowrap shrink-0"
                  >
                    Ouvrir Rentabilité &amp; SIG →
                  </Link>
                </>
              )}
            </div>
          )}

          {/* Bandeau de liaison multi-modules Recettes ↔ Production ↔ Caisse ↔ Commandes + Stock revente */}
          <section
            aria-label="Liaison des recettes aux modules"
            className="rounded-2xl border border-[var(--pg-border)] bg-[var(--pg-surface)] p-4"
          >
            <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
              <div className="space-y-1">
                <p className="text-xs font-semibold uppercase tracking-wider text-[var(--pg-muted)]">
                  Synchronisation automatique
                </p>
                <p className="text-sm font-semibold text-[var(--pg-ink)]">
                  {recipes.length > 0
                    ? `${recipes.length} recette${recipes.length > 1 ? "s" : ""} maison${sessionMode === "demo" ? " reliées à Production, Caisse & Commandes" : " enregistrées"}`
                    : "Aucune recette enregistrée — la production et la caisse maison sont en pause"}
                  {canReadCosts && recipeHealthStats.avgMarginPct !== null && (
                    <span
                      className="ml-2 font-bold tabular-nums"
                      style={{
                        color:
                          recipeHealthStats.avgMarginPct >= 55
                            ? "#16a34a"
                            : recipeHealthStats.avgMarginPct >= 40
                              ? "#d97706"
                              : "#dc2626",
                      }}
                    >
                      · Marge moy. {recipeHealthStats.avgMarginPct.toFixed(1)} %
                    </span>
                  )}
                </p>
                <p className="text-xs text-[var(--pg-muted)]">
                  Les produits achetés prêts à revendre (ex : Baklawa en boîte de 20 kg) ne nécessitent pas de recette : gérez-les dans{" "}
                  <Link href="/stocks" className="font-semibold text-[var(--pg-accent)] hover:underline">
                    Mes stocks → Achat-revente
                  </Link>
                  .
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <Link
                  href="/production"
                  className="rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg)] px-3 py-1.5 font-semibold text-[var(--pg-ink)] hover:border-[var(--pg-accent)]"
                >
                  Production →
                </Link>
                <Link
                  href="/caisse"
                  className="rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg)] px-3 py-1.5 font-semibold text-[var(--pg-ink)] hover:border-[var(--pg-accent)]"
                >
                  Caisse →
                </Link>
                <Link
                  href="/cake-design"
                  className="rounded-lg border border-[var(--pg-border)] bg-[var(--pg-bg)] px-3 py-1.5 font-semibold text-[var(--pg-ink)] hover:border-[var(--pg-accent)]"
                >
                  Commandes →
                </Link>
              </div>
            </div>
          </section>

          {editing && activeSummary && (
            <section className="pg-card pg-card-pad pg-stack" aria-label="Fiche de la recette">
              <div className="pg-card-head">
                <div>
                  <span className="pg-kicker">{recipes.some((r) => r.id === editing.id) ? "Modifier" : "Nouvelle recette"}</span>
                  <h2>{editing.nom.trim() || "Ma recette"}</h2>
                </div>
              </div>

              {/* 1 — L'essentiel : un nom, combien de parts, à quel prix. */}
              <div className="pg-recipe-essentiel">
                <label className="pg-field pg-field-wide">
                  Nom de la recette
                  <input
                    className="pg-input"
                    placeholder="Ex : Mille-feuille, Baklawa, Tarte citron…"
                    value={editing.nom}
                    onChange={(e) => setEditing({ ...editing, nom: e.target.value })}
                  />
                </label>
                <label className="pg-field">
                  Combien de parts / pièces ?
                  <input
                    className="pg-input"
                    type="number"
                    inputMode="decimal"
                    min={.0001}
                    step="any"
                    value={editing.portions}
                    onChange={(e) => setEditing({ ...editing, portions: Math.max(1, Number(e.target.value) || 1) })}
                  />
                </label>
                {canReadCosts && (
                  <label className="pg-field">
                    Prix de vente (DA)
                    <input
                      className="pg-input"
                      type="number"
                      inputMode="decimal"
                      min={0}
                      step="any"
                      placeholder="0"
                      value={editing.prixVenteDa || ""}
                      onChange={(e) => setEditing({ ...editing, prixVenteDa: Number(e.target.value) || 0 })}
                    />
                  </label>
                )}
              </div>

              {/* 2 — Les ingrédients : une ligne = un nom, une quantité, un prix. */}
              <div className="pg-stack">
                <div className="pg-card-head" style={{ marginBottom: 0 }}>
                  <div>
                    <h3 className="pg-section-title">Ingrédients</h3>
                    <p>Un ingrédient par ligne. Le total se calcule tout seul.</p>
                    <p className="pg-hint">{recipes.length} recette{recipes.length > 1 ? "s" : ""} enregistrée{recipes.length > 1 ? "s" : ""}</p>
                  </div>
                  <button type="button" className="pg-button pg-button-secondary" onClick={addIngredientRow}>
                    <Icon name="plus" size={16} /> Ajouter un ingrédient
                  </button>
                </div>

                <div className="pg-stack">
                  {editing.ingredients.map((line, index) => (
                    <div key={line.id} className="pg-recipe-line">
                      <div className="pg-recipe-line-fields">
                        <label className="pg-field">Source
                          <select className="pg-input" value={line.subRecipeId ?? ""} onChange={e => { const sub=recipes.find(r=>r.id===e.target.value); updateLine(line.id, sub ? {subRecipeId:sub.id,stockArticleId:null,nom:sub.nom,prix:0,unite:UNITS.includes(sub.unitePortion as FreeUnit) ? sub.unitePortion as FreeUnit : "pcs",basePrix:defaultPriceBasisForUnit(sub.unitePortion)} : {subRecipeId:null}); }}>
                            <option value="">Matière / ingrédient</option>{recipes.filter(r=>r.id!==editing.id).map(r=><option key={r.id} value={r.id} disabled={wouldCreateSubRecipeCycle(editing.id,r.id,recipes)}>Base : {r.nom}</option>)}
                          </select>
                        </label>
                        <label className="pg-field pg-recipe-line-name">
                          Ingrédient {index + 1}
                          <input
                            className="pg-input"
                            placeholder="Ex : Farine, Beurre, Amandes…"
                            value={line.nom}
                            readOnly={Boolean(line.subRecipeId)}
                            onChange={(e) => updateLine(line.id, { nom: e.target.value })}
                          />
                        </label>
                        <label className="pg-field">
                          Quantité
                          <input
                            className="pg-input"
                            type="number"
                            inputMode="decimal"
                            min={0}
                            step="any"
                            value={line.qty}
                            onChange={(e) => updateLine(line.id, { qty: Number(e.target.value) || 0 })}
                          />
                        </label>
                        <label className="pg-field">
                          Unité
                          <select
                            className="pg-input"
                            value={line.unite}
                            onChange={(e) => updateLine(line.id, { unite: e.target.value as FreeUnit })}
                          >
                            {UNITS.map((u) => (
                              <option key={u} value={u}>
                                {u === "pcs" ? "pièces" : u}
                              </option>
                            ))}
                          </select>
                        </label>
                        {canReadCosts && !line.subRecipeId && (
                          <label className="pg-field">
                            Prix au {line.basePrix === "total" ? "total" : line.basePrix === "par_L" ? "litre" : line.basePrix === "par_unite" ? "pièce" : "kilo"} (DA)
                            <input
                              className="pg-input"
                              type="number"
                              inputMode="decimal"
                              min={0}
                              step="any"
                              value={line.prix}
                              onChange={(e) => updateLine(line.id, { prix: Number(e.target.value) || 0 })}
                            />
                          </label>
                        )}
                        <div className="pg-recipe-line-end">
                          {canReadCosts && <span className="pg-badge">{money(activeSummary?.lineCosts[line.id] ?? lineCostDa(line))}</span>}
                          {editing.ingredients.length > 1 && (
                            <button
                              type="button"
                              className="pg-icon-button"
                              aria-label={`Retirer ${line.nom || `l’ingrédient ${index + 1}`}`}
                              onClick={() =>
                                setEditing({ ...editing, ingredients: editing.ingredients.filter((l) => l.id !== line.id) })
                              }
                            >
                              <Icon name="close" size={16} />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* 3 — Le résultat, en clair : coût complet réel, paliers de prix en DA, marge nette. */}
              {canReadCosts && (() => {
                const netAnalysis =
                  effectiveOverheadPct > 0
                    ? computeRecipeNetAnalysis({
                        directCostPerPortionDa: activeSummary.coutParPart,
                        sellingPriceDa: activeSummary.prixVente,
                        overheadRatePct: effectiveOverheadPct,
                      })
                    : null;
                return (
                  <div className="space-y-2">
                    {editing.cuissonMoDa <= 0 && (
                      <p
                        role="status"
                        className="rounded-lg border px-3 py-2 text-xs"
                        style={{
                          borderColor: "var(--pg-warn-line)",
                          background: "var(--pg-warn-bg)",
                          color: "var(--pg-warn-ink)",
                        }}
                      >
                        <strong>Point de vigilance :</strong> « Cuisson / Gaz / Main-d’œuvre » est à 0 DA.
                        {netAnalysis
                          ? ` La quote-part globale SIG (${netAnalysis.overheadRatePct.toFixed(1).replace(".", ",")} %) est appliquée ci-dessous pour estimer le coût complet réel.`
                          : " Pensez à estimer le temps et la cuisson ou à activer vos charges fixes depuis Rentabilité & SIG."}
                      </p>
                    )}
                    {!activeSummary.costsComplete && <p role="status" className="pg-notice" data-kind="warning">Coût incomplet : prix absent, base manquante ou unités incompatibles. Le théorique matières et la marge ne seront pas considérés comme complets.</p>}
                    <div className="pg-recipe-resume">
                      <div>
                        <span>Coût des ingrédients</span>
                        <b>{money(activeSummary.coutTotal)}</b>
                        <small>
                          soit {money(activeSummary.coutParPart)} / {unitsLabel(editing.unitePortion)}
                        </small>
                      </div>
                      <div>
                        <span>{netAnalysis ? "Coût complet réel / part" : "Prix conseillé"}</span>
                        {netAnalysis ? (
                          <>
                            <b>{money(netAnalysis.fullCostPerPortionDa)}</b>
                            <small>
                              dont +{money(netAnalysis.overheadShareDa)} de charges de structure
                            </small>
                          </>
                        ) : (
                          <>
                            <div className="pg-recipe-suggestions">
                              {activeSummary.conseils.map((c) => (
                                <button
                                  key={c.coef}
                                  type="button"
                                  className="pg-filter"
                                  aria-pressed={editing.prixVenteDa === c.prix}
                                  onClick={() => setEditing({ ...editing, prixVenteDa: c.prix })}
                                >
                                  {money(c.prix)}
                                </button>
                              ))}
                            </div>
                            <small>Touchez un prix pour le garder.</small>
                          </>
                        )}
                      </div>
                      <div>
                        <span>{netAnalysis ? "Paliers de prix (DA)" : "Ce que vous gagnez"}</span>
                        {netAnalysis ? (
                          <>
                            <div className="pg-recipe-suggestions">
                              {netAnalysis.tiers.map((t) => (
                                <button
                                  key={t.id}
                                  type="button"
                                  className="pg-filter"
                                  title={`Marge nette réelle : ${money(t.netMarginDa)} (${t.netMarginPct} %)`}
                                  aria-pressed={editing.prixVenteDa === t.priceDa}
                                  onClick={() => setEditing({ ...editing, prixVenteDa: t.priceDa })}
                                >
                                  {t.label} · {t.priceDa.toLocaleString("fr-FR")} DA
                                </button>
                              ))}
                            </div>
                            <small>Touchez un palier pour le garder.</small>
                          </>
                        ) : (
                          <b className={activeSummary.beneficeParPart >= 0 ? "pg-money-ok" : "pg-money-bad"}>
                            {activeSummary.prixVente > 0 ? money(activeSummary.beneficeParPart) : "—"}
                          </b>
                        )}
                      </div>
                      <div>
                        <span>{netAnalysis ? "Marge nette réelle" : "Marge"}</span>
                        <b
                          className={
                            (netAnalysis ? netAnalysis.netMarginDa : activeSummary.beneficeParPart) >= 0
                              ? "pg-money-ok"
                              : "pg-money-bad"
                          }
                        >
                          {activeSummary.prixVente <= 0
                            ? "—"
                            : netAnalysis
                              ? `${money(netAnalysis.netMarginDa)} (${netAnalysis.netMarginPct ?? 0} %)`
                              : money(activeSummary.beneficeParPart)}
                        </b>
                        <small>
                          {activeSummary.prixVente <= 0
                            ? "Entrez le prix de vente"
                            : netAnalysis
                              ? "après charges fixes réelles"
                              : `par ${unitsLabel(editing.unitePortion)} · marge ${activeSummary.margePct ?? 0} %`}
                        </small>
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* 4 — Le reste, replié : utile une fois par mois, pas tous les jours. */}
              <div className="pg-recipe-more">
                <button type="button" className="pg-text-link" aria-expanded={showExtra} onClick={() => setShowExtra(!showExtra)}>
                  <Icon name="settings" size={16} /> Plus d’options (photo, emballage, cuisson, notes)
                  <Icon name="down" size={15} />
                </button>
                {showExtra && (
                  <div className="pg-stack pg-recipe-more-body">
                    <div className="pg-recipe-photo-editor">
                      <div className="pg-recipe-photo-frame">
                        {photoDe(editing) ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={photoDe(editing) as string}
                            alt={`Photo de ${editing.nom.trim() || "la recette"}`}
                            width={520}
                            height={389}
                            decoding="async"
                          />
                        ) : (
                          <span className="pg-recipe-photo-empty"><Icon name="book" size={22} /> Aucune photo</span>
                        )}
                      </div>
                      <div className="pg-stack">
                        <strong className="text-sm">Photo de la recette</strong>
                        <p className="text-xs pg-muted">Facultatif : aide à retrouver la recette d’un coup d’œil.</p>
                        <label className="pg-button pg-button-secondary w-fit cursor-pointer">
                          <Icon name="plus" size={16} /> Choisir une photo
                          <input
                            type="file"
                            accept="image/jpeg,image/png,image/webp"
                            className="sr-only"
                            onChange={(e) => {
                              void onRecipePhotoFile(e.target.files?.[0]);
                              e.currentTarget.value = "";
                            }}
                          />
                        </label>
                        <div className="pg-photo-choices" role="group" aria-label="Photos proposées">
                          {RECIPE_PHOTOS.map((p) => (
                            <button
                              key={p.src}
                              type="button"
                              className="pg-photo-choice"
                              aria-pressed={editing.photo === p.src}
                              title={p.label}
                              aria-label={`Photo ${p.label}`}
                              onClick={() => chooseRecipePhoto(p.src)}
                            >
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img src={p.src} alt="" width={120} height={90} loading="lazy" decoding="async" />
                            </button>
                          ))}
                        </div>
                        {editing.photo && (
                          <button type="button" className="pg-button pg-button-secondary w-fit" onClick={() => chooseRecipePhoto(null)}>
                            <Icon name="close" size={15} /> Retirer la photo
                          </button>
                        )}
                        {photoStatus && <p className="text-xs pg-muted" role="status">{photoStatus}</p>}
                      </div>
                    </div>

                    {canReadCosts && (
                      <div className="grid gap-3 sm:grid-cols-2">
                        <label className="pg-field">
                          Emballage / boîte (DA)
                          <input
                            className="pg-input"
                            type="number"
                            inputMode="decimal"
                            min={0}
                            step="any"
                            value={editing.emballageDa || ""}
                            placeholder="0"
                            onChange={(e) => setEditing({ ...editing, emballageDa: Number(e.target.value) || 0 })}
                          />
                        </label>
                        <label className="pg-field">
                          Gaz, four, main-d’œuvre (DA)
                          <input
                            className="pg-input"
                            type="number"
                            inputMode="decimal"
                            min={0}
                            step="any"
                            value={editing.cuissonMoDa || ""}
                            placeholder="0"
                            onChange={(e) => setEditing({ ...editing, cuissonMoDa: Number(e.target.value) || 0 })}
                          />
                        </label>
                      </div>
                    )}

                    <label className="pg-field">
                      Notes de préparation
                      <input
                        className="pg-input"
                        placeholder="Ex : four 175 °C pendant 35 min"
                        value={editing.notes}
                        onChange={(e) => setEditing({ ...editing, notes: e.target.value })}
                      />
                    </label>

                    {availability && (
                      <div className="pg-stack" data-testid="recette-availability">
                        <strong className="text-sm">Disponibilité stock Labo</strong>
                        <div className="pg-stock-check" data-tone={availability.canProduce ? "ok" : "short"}>
                          <span className="pg-badge" data-tone={availability.canProduce ? "success" : "warning"}>
                            {availability.canProduce
                              ? `Stock suffisant pour ${Math.max(1, Math.round(batchCount) || 1)} fournée${(Math.round(batchCount) || 1) > 1 ? "s" : ""}`
                              : `Manquant pour ${Math.max(1, Math.round(batchCount) || 1)} fournée${(Math.round(batchCount) || 1) > 1 ? "s" : ""}`}
                          </span>
                          <label className="pg-field pg-stock-batch">
                            Nombre de fournées
                            <input
                              className="pg-input"
                              type="number"
                              min={1}
                              step={1}
                              value={batchCount}
                              onChange={(e) => setBatchCount(Math.max(1, Math.round(Number(e.target.value) || 1)))}
                            />
                          </label>
                        </div>
                        {!availability.canProduce && (
                          <>
                            {availability.shortages.map((sh) => (
                              <p key={sh.articleId} className="pg-help" data-tone="short">
                                {sh.nom} : {sh.requis} {sh.unite} requis · {sh.disponible} {sh.unite} en stock Labo (max {availability.maxBatches} fournée{availability.maxBatches > 1 ? "s" : ""}).
                              </p>
                            ))}
                            {availability.maxBatches > 0 && (
                              <button
                                type="button"
                                className="pg-button pg-button-secondary"
                                onClick={() => setBatchCount(availability.maxBatches)}
                              >
                                Préparer {availability.maxBatches} fournée{availability.maxBatches > 1 ? "s" : ""} possible{availability.maxBatches > 1 ? "s" : ""}
                              </button>
                            )}
                          </>
                        )}
                        {canEdit && demoState && (
                          <button
                            type="button"
                            className="pg-button pg-batch-button"
                            disabled={batchBusy || !availability.canProduce}
                            onClick={startBatch}
                            data-testid="batch-produce"
                          >
                            {batchBusy ? "Fournée en cours…" : `Lancer la fournée (${Math.max(1, Math.round(batchCount) || 1)})`}
                          </button>
                        )}
                        <p className="pg-help">
                          La fournée déduit les ingrédients du stock Labo (FEFO : péremption la plus proche d’abord) et crée le lot produit en stock Boutique.
                        </p>
                      </div>
                    )}

                    {stockSuggestions.length > 0 && (
                      <div className="pg-stack">
                        <strong className="text-sm">Lier un ingrédient à votre stock (facultatif)</strong>
                        <p className="text-xs pg-muted">
                          Une fois lié, le prix d’achat et les quantités suivent votre stock automatiquement.
                        </p>
                        {editing.ingredients.map((line, index) => (
                          <label key={`lien-${line.id}`} className="pg-field">
                            {line.nom.trim() || `Ingrédient ${index + 1}`} — article du stock
                            <select
                              className="pg-input"
                              value={line.stockArticleId ?? ""}
                              onChange={(e) => linkIngredientToStock(line.id, e.target.value)}
                            >
                              <option value="">Pas lié (je saisis le prix à la main)</option>
                              {stockSuggestions.map((s) => (
                                <option key={s.id} value={s.id}>
                                  {s.nom} ({s.unite}{s.prixUnitaireDa != null ? ` · ${s.prixUnitaireDa} DA` : ""})
                                </option>
                              ))}
                            </select>
                          </label>
                        ))}
                      </div>
                    )}

                    <label className="pg-field">
                      On compte en… (parts, pièces, gâteaux)
                      <input
                        className="pg-input"
                        value={editing.unitePortion}
                        onChange={(e) => setEditing({ ...editing, unitePortion: e.target.value })}
                      />
                    </label>

                    {canReadCosts && (
                      <div className="grid gap-2 sm:grid-cols-3">
                        {(
                          [
                            { basis: "par_kg", label: "Le prix est au kilo (DA/kg)" },
                            { basis: "par_L", label: "Le prix est au litre (DA/L)" },
                            { basis: "par_unite", label: "Le prix est à la pièce (DA/pièce)" },
                          ] as { basis: FreePriceBasis; label: string }[]
                        ).map((o) => (
                          <button
                            key={o.basis}
                            type="button"
                            className="pg-button pg-button-secondary"
                            onClick={() =>
                              setEditing({
                                ...editing,
                                ingredients: editing.ingredients.map((l) => ({ ...l, basePrix: o.basis })),
                              })
                            }
                          >
                            {o.label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="pg-recipe-actions">
                <button type="button" className="pg-button" onClick={saveDraft} disabled={syncPending}>
                  <Icon name="check" size={17} /> {syncPending ? "Enregistrement…" : "Enregistrer la recette"}
                </button>
              </div>
            </section>
          )}

          {!loaded ? (
            <p className="pg-muted text-sm">Chargement de vos recettes…</p>
          ) : recipes.length === 0 ? (
            <div className="pg-card pg-card-pad pg-empty">
              <b>Aucune recette encore</b>
              <p>Touchez « Nouvelle recette », écrivez les ingrédients : vous verrez aussitôt le coût et le prix juste.</p>
            </div>
          ) : (
            <>
              <div className="pg-recipe-toolbar">
                <div className="pg-filter-row" role="group" aria-label="Filtrer les recettes">
                  {[
                    { id: "toutes", label: "Toutes" },
                    { id: "sous_recettes", label: "Sous-recettes / bases" },
                    { id: "a_valider", label: "Prix à valider" },
                    ...(canReadCosts
                      ? [
                          { id: "marge_faible", label: "Marge < 55 %" },
                          { id: "cout_incomplet", label: "Coût incomplet" },
                        ]
                      : []),
                  ].map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      className="pg-filter"
                      aria-pressed={recipeFilter === f.id}
                      onClick={() => setRecipeFilter(f.id as typeof recipeFilter)}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
                {recipes.length > 4 && (
                  <div className="pg-search">
                    <Icon name="search" size={17} />
                    <input
                      type="search"
                      className="pg-input"
                      aria-label="Chercher une recette"
                      placeholder="Chercher une recette…"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                    />
                  </div>
                )}
              </div>
              <p className="pg-list-count" role="status">
                {visibles.length} recette{visibles.length > 1 ? "s" : ""} affichée
                {visibles.length > 1 ? "s" : ""}
              </p>
              {visibles.length === 0 ? (
                <div className="pg-card pg-card-pad pg-empty"><b>Aucune recette à ce nom</b><p>Essayez un autre mot.</p></div>
              ) : (
                <div className="grid gap-4 lg:grid-cols-2">
                  {visibles.map((r) => {
                    const s = computeFreeRecipeSummary(r, recipes);
                    return (
                      <article key={r.id} className="pg-card pg-card-pad pg-stack pg-recipe-card">
                        {photoDe(r) && (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            className="pg-recipe-photo"
                            src={photoDe(r) as string}
                            alt={`${r.nom} — photo`}
                            width={900}
                            height={672}
                            loading="lazy"
                            decoding="async"
                          />
                        )}
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div>
                            <h3 className="text-lg font-extrabold">{r.nom}</h3>
                            <p className="text-xs pg-muted">
                              {r.portions} {unitsLabel(r.unitePortion)} · {r.ingredients.length} ingrédient{r.ingredients.length > 1 ? "s" : ""}
                            </p>
                          </div>
                          <div className="text-right">
                            {canReadCosts ? (
                              <span className="pg-badge" data-tone="success">
                                {money(s.coutParPart)} / {unitsLabel(r.unitePortion)}
                              </span>
                            ) : !hidePricingUi && r.prixVenteDa > 0 ? (
                              <span className="pg-badge" data-tone="planned">
                                {r.statutPrix === "valide" ? "Prix validé" : "Prix proposé"} : {money(r.prixVenteDa)}
                              </span>
                            ) : null}
                          </div>
                        </div>

                        {canReadCosts && (() => {
                          const cardNet =
                            effectiveOverheadPct > 0
                              ? computeRecipeNetAnalysis({
                                  directCostPerPortionDa: s.coutParPart,
                                  sellingPriceDa: s.prixVente,
                                  overheadRatePct: effectiveOverheadPct,
                                })
                              : null;
                          const displayedMarginDa = cardNet ? cardNet.netMarginDa : s.beneficeParPart;
                          const displayedMarginPct = cardNet ? cardNet.netMarginPct : s.margePct;
                          return (
                            <div className="space-y-1.5">
                              <div className="pg-recipe-figs">
                                <div>
                                  <span>{cardNet ? "Coût complet / part" : `Coût / ${unitsLabel(r.unitePortion)}`}</span>
                                  <b className="tabular-nums">
                                    {money(cardNet ? cardNet.fullCostPerPortionDa : s.coutParPart)}
                                  </b>
                                </div>
                                <div>
                                  <span>{cardNet ? "Palier conseillé" : "Votre prix"}</span>
                                  <b className="tabular-nums">
                                    {cardNet
                                      ? `${cardNet.tiers[1].priceDa.toLocaleString("fr-FR")} DA`
                                      : s.prixVente > 0
                                        ? money(s.prixVente)
                                        : "—"}
                                  </b>
                                </div>
                                <div>
                                  <span>{cardNet ? "Marge nette réelle" : "Marge"}</span>
                                  <b
                                    className="tabular-nums"
                                    style={{
                                      color:
                                        displayedMarginPct == null
                                          ? "var(--pg-muted)"
                                          : displayedMarginPct >= 55
                                            ? "#16a34a"
                                            : displayedMarginPct >= 40
                                              ? "#d97706"
                                              : "#dc2626",
                                    }}
                                  >
                                    {s.prixVente <= 0
                                      ? "—"
                                      : cardNet
                                        ? `${money(displayedMarginDa)} (${displayedMarginPct ?? 0} %)`
                                        : displayedMarginPct !== null
                                          ? `${displayedMarginPct.toFixed(1)} %`
                                          : "—"}
                                  </b>
                                </div>
                              </div>
                              {cardNet && r.cuissonMoDa <= 0 && (
                                <p className="text-[11px] font-semibold" style={{ color: "var(--pg-warn-ink)" }}>
                                  Cuisson / main-d’œuvre à 0 DA · charges SIG (
                                  {cardNet.overheadRatePct.toFixed(1).replace(".", ",")} %) incluses
                                </p>
                              )}
                            </div>
                          );
                        })()}

                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--pg-muted)]">
                          <span>{sessionMode === "demo" ? "Reliée : Production · Caisse · Commandes" : "Fiche recette enregistrée"}</span>
                          {canReadCosts && s.margePct !== null && s.margePct < 55 && (
                            <span className="font-semibold text-[#d97706]">
                              Prix conseillé : {money(s.conseils[1].prix)}
                            </span>
                          )}
                        </div>

                        <details className="pg-recipe-details">
                          <summary>
                            Voir les ingrédients
                            <Icon name="down" size={15} />
                          </summary>
                          <ul>
                            {r.ingredients.map((l) => (
                              <li key={l.id} className="flex justify-between gap-2 py-1.5">
                                <span>{l.nom} · <span className="pg-muted">{l.qty} {l.unite}</span></span>
                                {canReadCosts && <b>{money(s.lineCosts[l.id] ?? lineCostDa(l))}</b>}
                              </li>
                            ))}
                            {canReadCosts && s.fraisFixes > 0 && (
                              <li className="flex justify-between gap-2 py-1.5 pg-muted">
                                <span>Emballage + cuisson</span>
                                <b>{money(s.fraisFixes)}</b>
                              </li>
                            )}
                          </ul>
                          {r.notes && <p className="text-xs pg-muted italic">{r.notes}</p>}
                        </details>

                        <button type="button" className="pg-button min-h-14" onClick={() => setWeighingRecipe(r)}>⚖ Peser · mains farinées</button>
                        {s.subRecipeCount > 0 && <p className="pg-help">{s.subRecipeCount} base(s) réutilisée(s) · coûts en cascade</p>}
                        {canEdit && (
                          <div className="pg-recipe-card-actions">
                            <button type="button" className="pg-button pg-button-secondary" onClick={() => setEditing(structuredClone(r))}>
                              Modifier
                            </button>
                            <button type="button" className="pg-button pg-button-secondary" onClick={() => duplicateRecipe(r)}>
                              Copier
                            </button>
                            {userRole === "proprietaire" && (
                              confirmDeleteId === r.id ? (
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    className="pg-button bg-red-600 text-white hover:bg-red-700"
                                    onClick={() => removeRecipe(r.id)}
                                  >
                                    Confirmer
                                  </button>
                                  <button
                                    type="button"
                                    className="pg-button pg-button-secondary"
                                    onClick={() => setConfirmDeleteId(null)}
                                  >
                                    Annuler
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  className="pg-button pg-button-secondary text-red-700"
                                  onClick={() => setConfirmDeleteId(r.id)}
                                >
                                  Supprimer
                                </button>
                              )
                            )}
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </>
      )}

      {!hidePricingUi && tab === "calculateur" && (
        <PortionEstimator sessionMode={sessionMode} canReadCosts={canReadCosts} />
      )}

      {tab === "fetes" && <FetesPlanner scopeKey={scopeKey} stockSnapshot={stockSnapshotForFetes} />}

      <RecipeWeighingModal recipe={weighingRecipe} onClose={() => setWeighingRecipe(null)} scopeKey={scopeKey} />
    </div>
  );
}
