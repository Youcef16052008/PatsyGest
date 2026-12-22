"use client";
import { logIgnoredError } from "../lib/safe-error.ts";
import { cashVarianceFromDeclaration } from "@/lib/reconciliation";
import { useMemo, useSyncExternalStore } from "react";
import { DEMO_CREDITS_KEY_PREFIX, starterDemoCredits, type CreditEntry } from "@/lib/credits";
import { DEMO_OWNER_ALERTS_KEY_PREFIX, type OwnerPriceAlert } from "@/lib/owner-price-guard";
import { demoLots, demoOrders, DEMO_SITES } from "@/lib/demo-workspace";
import { cakeTotals, recipeCost } from "@/lib/patisgest-store";
import { serieVentes, type WorkspaceSite } from "@/lib/workspace-data";
import { demoActualPurchases30Days } from "@/lib/suite-pro-demo";
import type {
  MultiShopClosing,
  MultiShopSale,
  MultiShopTransfer,
} from "@/lib/multi-boutique-analytics";
import PilotDashboard, { type DashboardUpcomingCake } from "./pilot-dashboard";
import {
  filterPackByActivityAndVat,
  type StarterDzActivity,
  type StarterVatRegime,
} from "@/lib/pack-patisserie-dz";
import type { Role } from "@/lib/permissions";
import DashboardWorkspace from "./dashboard-workspace";
import DemoCaisse from "./demo-caisse";
import { useDemoWorkspace } from "./demo-workspace";
import { useTranslator } from "./locale-provider";

import { FREE_RECIPES_KEY_PREFIX, type FreeRecipe } from "@/lib/free-recipes";
import { buildUnitCostMapFromState } from "@/lib/recipe-linkage";

function readDemoFreeRecipesSnapshot(): string {
  try {
    return window.localStorage.getItem(`${FREE_RECIPES_KEY_PREFIX}demo`) ?? "";
  } catch {
    return "";
  }
}

/** Conversion Dinars → centimes entiers : supprime toute dérive IEEE-754. */
const cents = (n: number) => Math.round((Number(n) + Number.EPSILON) * 100);

export default function DemoDashboard({ nom, shop, role }: { nom: string; shop: string; role: Role }) {
  const { data, save } = useDemoWorkspace();
  const tx = useTranslator();
  const today = useMemo(
    () =>
      new Intl.DateTimeFormat("en-CA", {
        timeZone: "Africa/Algiers",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(new Date()),
    [],
  );

  const activeSites: WorkspaceSite[] = DEMO_SITES;

  const demoCreditsSnapshot = useSyncExternalStore(
    (cb) => {
      window.addEventListener("storage", cb);
      window.addEventListener("patisgest-credits-updated", cb);
      return () => {
        window.removeEventListener("storage", cb);
        window.removeEventListener("patisgest-credits-updated", cb);
      };
    },
    () => {
      try {
        return window.localStorage.getItem(`${DEMO_CREDITS_KEY_PREFIX}demo`) ?? "__SEED__";
      } catch {
        return "__SEED__";
      }
    },
    () => "",
  );

  const demoAlertsSnapshot = useSyncExternalStore(
    (cb) => {
      window.addEventListener("storage", cb);
      window.addEventListener("patisgest-owner-alerts", cb);
      return () => {
        window.removeEventListener("storage", cb);
        window.removeEventListener("patisgest-owner-alerts", cb);
      };
    },
    () => {
      try {
        return window.localStorage.getItem(`${DEMO_OWNER_ALERTS_KEY_PREFIX}demo`) ?? "[]";
      } catch {
        return "[]";
      }
    },
    () => "[]",
  );

  const demoFreeRecipesSnapshot = useSyncExternalStore(
    (cb) => {
      window.addEventListener("storage", cb);
      window.addEventListener("patisgest-free-recipes-updated", cb);
      return () => {
        window.removeEventListener("storage", cb);
        window.removeEventListener("patisgest-free-recipes-updated", cb);
      };
    },
    readDemoFreeRecipesSnapshot,
    () => "",
  );

  const initialCredits = useMemo<CreditEntry[]>(() => {
    if (!demoCreditsSnapshot) return [];
    if (demoCreditsSnapshot === "__SEED__") return starterDemoCredits(today);
    try {
      const parsed = JSON.parse(demoCreditsSnapshot);
      return Array.isArray(parsed) ? parsed : starterDemoCredits(today);
    } catch {
      return starterDemoCredits(today);
    }
  }, [demoCreditsSnapshot, today]);

  const initialOwnerAlerts = useMemo<OwnerPriceAlert[]>(() => {
    try {
      const parsed = JSON.parse(demoAlertsSnapshot);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }, [demoAlertsSnapshot]);

  const freeRecipesList = useMemo<FreeRecipe[]>(() => {
    if (!demoFreeRecipesSnapshot) return [];
    try {
      const parsed = JSON.parse(demoFreeRecipesSnapshot);
      return Array.isArray(parsed) ? (parsed as FreeRecipe[]) : [];
    } catch {
      return [];
    }
  }, [demoFreeRecipesSnapshot]);

  const owner = role === "proprietaire";

  /**
   * Toutes les collections dérivées sont mémoïsées : un nouveau tableau à chaque
   * rendu invalidait le `useMemo` du pilotage multi-boutiques (recalcul complet
   * de l'agrégat ventes à chaque frappe ailleurs dans la page).
   */
  const derived = useMemo(() => {
    if (!data) return null;

    const boutiqueSites = activeSites.filter((s) => s.type === "boutique");
    const shopIds = boutiqueSites.map((s) => s.id);

    const closing = owner
      ? boutiqueSites.map((s) => {
          const items = data.closings
            .filter((c) => c.date === today && c.site === s.id)
            .sort((a, b) => b.revision - a.revision);
          return {
            id: s.id,
            site: s.label,
            closed: items.length > 0,
            cashDeclared: items[0]?.caisseBilan != null,
          };
        })
      : null;

    const unitCostsByArticleId = owner ? buildUnitCostMapFromState(data, freeRecipesList, today) : {};
    const materialUnitCostsByArticleId = owner ? buildUnitCostMapFromState(data, freeRecipesList, today,"materials") : {};
    const actualPurchasesBySite = demoActualPurchases30Days(data,today);
    const productRecipeCount = data.recipes.filter((r) =>
      data.articles.some((a) => a.id === r.productId && a.niveau === "produit"),
    ).length;

    // Calcul du bénéfice estimé du jour à partir des recettes réelles et coûts d'achat-revente
    let estimatedMarginDa: number | null = null;
    let estimatedMarginPct: number | null = null;
    if (owner) {
      const unitCostByProduct = new Map<string, number>();
      for (const [artId, uc] of Object.entries(unitCostsByArticleId)) {
        if (uc != null && Number.isFinite(uc)) unitCostByProduct.set(artId, uc);
      }
      for (const r of data.recipes) {
        if (unitCostByProduct.has(r.productId)) continue;
        try {
          const c = recipeCost(data, r.id);
          if (c.missingPrices.length === 0 && Number.isFinite(c.perUnit)) {
            unitCostByProduct.set(r.productId, c.perUnit);
          }
        } catch (ignoredErr) {
          /* ignore incomplete recipe */
          logIgnoredError("demo-dashboard", ignoredErr);
        }
      }
      const todaySales = data.sales.filter((s) => s.date.slice(0, 10) === today);
      if (todaySales.length > 0) {
        let rev = 0;
        let cost = 0;
        let missingCost = false;
        for (const s of todaySales) {
          rev += s.totalTTC;
          const lines = s.lines && s.lines.length > 0 ? s.lines : [{ articleId: s.articleId, qty: s.qty }];
          for (const l of lines) {
            const uc = unitCostByProduct.get(l.articleId);
            if (uc != null) cost += uc * l.qty;
            else missingCost = true;
          }
        }
        estimatedMarginDa = missingCost ? null : Math.round(rev - cost);
        estimatedMarginPct = !missingCost && rev > 0 ? Math.round(((rev - cost) / rev) * 1000) / 10 : null;
      } else {
        estimatedMarginDa = 0;
        estimatedMarginPct = null;
      }
    }

    const upcomingCakes: DashboardUpcomingCake[] = data.cakes
      .slice()
      .sort((a, b) => a.eventDate.localeCompare(b.eventDate))
      .map((c) => {
        const t = cakeTotals(c);
        return {
          id: c.id,
          numero: c.numero,
          // Les commandes de démonstration sont rattachées au comptoir principal.
          siteId: "Boutique",
          client: c.client,
          telephone: owner ? c.telephone || null : null,
          eventDate: c.eventDate,
          portions: c.portions,
          prixTotalDa: owner ? c.priceCents / 100 : 0,
          acompteDa: owner ? t.paid / 100 : 0,
          resteDa: owner ? t.balance / 100 : 0,
          statut: c.status,
          notes: c.notes || null,
        };
      });

    const mappedSales = owner
      ? data.sales.map((s) => ({
          date: s.date,
          totalTTC: s.totalTTC,
          modePaiement: s.venteACredit ? "credit" : s.modePaiement ?? "especes",
          lignes:
            s.lines?.map((l) => ({
              articleId: l.articleId,
              qty: l.qty,
              totalTTC: l.totalTTC,
            })) ?? [{ articleId: s.articleId, qty: s.qty, totalTTC: s.totalTTC }],
        }))
      : null;

    const multiShopSales: MultiShopSale[] = owner
      ? data.sales.map((s) => ({
          // Les données de démonstration peuvent contenir plusieurs boutiques.
          siteId: s.site ?? "Boutique",
          date: s.date,
          totalTTC: s.totalTTC,
          modePaiement: s.venteACredit ? "credit" : s.modePaiement ?? "especes",
          lignes:
            s.lines?.map((l) => ({
              articleId: l.articleId,
              qty: l.qty,
              totalTTC: l.totalTTC,
            })) ?? [{ articleId: s.articleId, qty: s.qty, totalTTC: s.totalTTC }],
        }))
      : [];

    // Espèces attendues en tiroir, en centimes exacts : ni virements/chèques, ni carte.
    const cashCentsBySiteDay = new Map<string, number>();
    for (const s of multiShopSales) {
      if (s.modePaiement !== "especes" && s.modePaiement != null) continue;
      const key = `${s.siteId}::${s.date.slice(0, 10)}`;
      const value = cents(s.totalTTC || 0);
      if (Number.isFinite(value) && value >= 0) {
        cashCentsBySiteDay.set(key, (cashCentsBySiteDay.get(key) ?? 0) + value);
      }
    }

    const multiShopClosings: MultiShopClosing[] = owner
      ? data.closings.map((c) => {
          const cb = c.caisseBilan;
          const salesCashCents = cashCentsBySiteDay.get(`${c.site}::${c.date.slice(0, 10)}`) ?? 0;
          const ecart = cashVarianceFromDeclaration(cb, salesCashCents / 100);
          return {
            siteId: c.site,
            date: c.date,
            revision: c.revision,
            caisseBilan: cb
              ? { fond_ouverture: cb.fondInitial, especes_comptees: cb.especesComptees, ecart }
              : null,
            lignes: c.lines.map((l) => ({
              articleId: l.articleId,
              produit: l.produit,
              vendu: l.vendu,
              reporte: l.reporte,
              jete: l.jete,
              casse: l.casse,
              offert: l.offert,
              priceHT: l.priceHT,
            })),
          };
        })
      : [];

    const multiShopTransfers: MultiShopTransfer[] = owner
      ? data.transfers.map((t) => ({
          id: t.id,
          date: t.date,
          fromSiteId: t.from,
          toSiteId: t.to,
          articleId: t.articleId,
          qty: t.qty,
        }))
      : [];

    const articles = data.articles.map((a) => ({
      id: a.id,
      nom: a.nom,
      code: a.code,
      niveau: a.niveau,
      unite: a.unite,
      seuil: a.seuil,
      origine: a.origine,
      prixTTC: owner ? Math.round(a.prix * (1 + a.tva / 100) * 100) / 100 : 0,
    }));

    const sellerArticles = data.articles.map((a) => ({ ...a, prix: 0, tva: 0 }));
    const lots = demoLots(data);
    const orders = demoOrders(data);
    const series = owner ? serieVentes(data.sales, today, 30) : null;

    return {
      shopIds,
      closing,
      estimatedMarginDa,
      estimatedMarginPct,
      unitCostsByArticleId, materialUnitCostsByArticleId, actualPurchasesBySite,
      productRecipeCount,
      upcomingCakes,
      mappedSales,
      multiShopSales,
      multiShopClosings,
      multiShopTransfers,
      articles,
      sellerArticles,
      lots,
      orders,
      series,
    };
    // `activeSites` est une constante de module (DEMO_SITES) : inutile dans les dépendances.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, owner, today, freeRecipesList]);

  function importPackIntoDemo(activity: StarterDzActivity = "mixte", tvaRegime: StarterVatRegime = "ifu_0") {
    if (!data) return;
    const existingCodes = new Set(data.articles.map((a) => a.code.toLowerCase()));
    const selected = filterPackByActivityAndVat(activity, tvaRegime);
    const added = selected
      .filter((item) => !existingCodes.has(item.code.toLowerCase()))
      .map((item) => ({
        id: crypto.randomUUID(),
        code: item.code,
        nom: item.nom,
        niveau: item.niveau,
        unite: item.unite,
        seuil: item.seuil,
        prix: item.pvHt,
        tva: item.tva,
      }));
    if (added.length > 0) {
      save({ ...data, articles: [...data.articles, ...added] });
    }
  }

  if (!data || !derived) return <p role="status">{tx("Chargement de la démo…")}</p>;
  if (role !== "vendeur") {
    return (
      <PilotDashboard
        transfertsEnabled
        caisseEnabled
        nom={nom}
        shop={shop}
        today={today}
        owner={owner}
        articles={derived.articles}
        lots={derived.lots}
        orders={derived.orders}
        series={derived.series}
        sales={derived.mappedSales}
        shopIds={derived.shopIds}
        sites={activeSites}
        multiShopSales={derived.multiShopSales}
        multiShopClosings={derived.multiShopClosings}
        multiShopTransfers={derived.multiShopTransfers}
        closing={derived.closing}
        estimatedMarginDa={derived.estimatedMarginDa}
        estimatedMarginPct={derived.estimatedMarginPct}
        unitCostsByArticleId={derived.unitCostsByArticleId} materialUnitCostsByArticleId={derived.materialUnitCostsByArticleId} actualPurchasesBySite={derived.actualPurchasesBySite}
        recipeCount={derived.productRecipeCount}
        upcomingCakes={derived.upcomingCakes}
        mode="demo"
        scopeKey="demo"
        initialCredits={owner ? initialCredits : []}
        initialOwnerAlerts={owner ? initialOwnerAlerts : []}
        dailyEntries={data.dailyProductions ?? []}
        onDemoImportPack={importPackIntoDemo}
      />
    );
  }
  const seller = true;
  return (
    <DashboardWorkspace
      nom={nom}
      shop={shop}
      today={today}
      seller={seller}
      canReadRecipes={false}
      series={null}
      articles={derived.sellerArticles}
      lots={derived.lots}
      orders={null}
      caisse={<DemoCaisse dashboard shop={shop} canEdit={false} canManageCreditsAdmin={false} />}
    />
  );
}
