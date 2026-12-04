"use client";

import { logIgnoredError } from "../lib/safe-error.ts";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { createDemoWorkspace, DEMO_STORAGE_KEY } from "@/lib/demo-workspace";
import { FREE_RECIPES_KEY_PREFIX, type FreeRecipe } from "@/lib/free-recipes";
import { reconcileFreeRecipeSnapshot } from "@/lib/recipe-linkage";
import { upgradeState, type State } from "@/lib/patisgest-store";

const DemoContext = createContext<{ data: State | null; save: (next: State) => boolean } | null>(null);

export function DemoWorkspaceProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<State | null>(null);
  useEffect(() => {
    /* eslint-disable react-hooks/set-state-in-effect -- lecture du stockage uniquement dans le navigateur */
    try {
      const saved = localStorage.getItem(DEMO_STORAGE_KEY);
      let initial = saved ? upgradeState(JSON.parse(saved) as State) : createDemoWorkspace();
      const rawRecipes = localStorage.getItem(`${FREE_RECIPES_KEY_PREFIX}demo`);
      if (rawRecipes !== null) {
        const parsed: unknown = JSON.parse(rawRecipes);
        if (Array.isArray(parsed)) {
          const synced = reconcileFreeRecipeSnapshot(initial, parsed as FreeRecipe[]);
          initial = synced.state;
          localStorage.setItem(DEMO_STORAGE_KEY,JSON.stringify(initial));
          localStorage.setItem(`${FREE_RECIPES_KEY_PREFIX}demo`,JSON.stringify(synced.recipes));
        }
      }
      // Stabiliser aussi les identifiants des commandes avant toute première mutation.
      if (!saved) localStorage.setItem(DEMO_STORAGE_KEY,JSON.stringify(initial));
      setData(initial);
    } catch { setData(createDemoWorkspace()); }
    /* eslint-enable react-hooks/set-state-in-effect */
    function syncLocal() {
      try {
        const saved = localStorage.getItem(DEMO_STORAGE_KEY);
        if (saved) setData(upgradeState(JSON.parse(saved) as State));
      } catch (ignoredErr) { /* données externes invalides */ logIgnoredError("demo-workspace", ignoredErr); }
    }
    function update(event: StorageEvent) {
      if (event.key === DEMO_STORAGE_KEY && event.newValue) {
        try { setData(upgradeState(JSON.parse(event.newValue) as State)); } catch (ignoredErr) { /* données externes invalides */ logIgnoredError("demo-workspace", ignoredErr); }
      }
    }
    window.addEventListener("storage", update);
    window.addEventListener("patisgest-demo-workspace-updated", syncLocal);
    return () => {
      window.removeEventListener("storage", update);
      window.removeEventListener("patisgest-demo-workspace-updated", syncLocal);
    };
  }, []);
  const save = useCallback((next: State) => {
    try {
      localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(next));
      setData(next);
      window.dispatchEvent(new Event("patisgest-demo-workspace-updated"));
      return true;
    } catch { return false; }
  }, []);
  return <DemoContext.Provider value={{ data, save }}>{children}</DemoContext.Provider>;
}

export function useDemoWorkspace() {
  const context = useContext(DemoContext);
  if (!context) throw new Error("DemoWorkspaceProvider manquant");
  return context;
}

export function useOptionalDemoWorkspace() {
  return useContext(DemoContext);
}
