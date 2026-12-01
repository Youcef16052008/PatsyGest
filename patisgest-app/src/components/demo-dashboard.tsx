"use client";
import { useSyncExternalStore } from "react";
import { DEMO_CREDITS_KEY_PREFIX, starterDemoCredits, type CreditEntry } from "@/lib/credits";
import { DEMO_OWNER_ALERTS_KEY_PREFIX, type OwnerPriceAlert } from "@/lib/owner-price-guard";
import { demoLots, demoOrders, demoSitesList } from "@/lib/demo-workspace";
import type { MultiShopClosing, MultiShopSale, MultiShopTransfer } from "@/lib/multi-boutique-analytics";
import { cakeTotals, recipeCost } from "@/lib/patisgest-store";
import { serieVentes, type WorkspaceSite } from "@/lib/workspace-data";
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

export default function DemoDashboard({ nom, shop, role, demoSites }: { nom: string; shop: string; role: Role; demoSites?: WorkspaceSite[] }) {
  const { data, save } = useDemoWorkspace();
  const tx = useTranslator();
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Algiers", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  /**
   * Sites de l'état démo (3 boutiques + labo, plus ceux ajoutés par le
   * propriétaire). Le répertoire serveur fait foi quand il est fourni, sinon on
   * retombe sur l'état localStorage pour rester utilisable hors serveur.
   */
  const activeSites: WorkspaceSite[] =
    demoSites && demoSites.length > 0 ? demoSites : demoSitesList(data ?? ({} as Parameters<typeof demoSitesList>[0]));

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

  const initialCredits: CreditEntry[] = (() => {
    if (!demoCreditsSnapshot) return [];
    if (demoCreditsSnapshot === "__SEED__") return starterDemoCredits(today);
    try {
      const parsed = JSON.parse(demoCreditsSnapshot);
      return Array.isArray(parsed) ? parsed : starterDemoCredits(today);
    } catch {
      return starterDemoCredits(today);
    }
  })();

  const initialOwnerAlerts: OwnerPriceAlert[] = (() => {
    try {
      const parsed = JSON.parse(demoAlertsSnapshot);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  })();

  const freeRecipesList: FreeRecipe[] = (() => {
    if (!demoFreeRecipesSnapshot) return [];
    try {
      const parsed = JSON.parse(demoFreeRecipesSnapshot);
      return Array.isArray(parsed) ? (parsed as FreeRecipe[]) : [];
    } catch {
      return [];
    }
  })();

  function importPackIntoDemo(activity: StarterDzActivity = "mixte", tvaRegime: StarterVatRegime = "ifu_0") {
    if (!data) return;
    const existingCodes = new Set(data.articles.map((a) => a.code.toLowerCase()));
    const selected = filterPackByActivityAndVat(activity, tvaRegime);
    const added = selected.filter((item) => !existingCodes.has(item.code.toLowerCase())).map((item) => ({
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
  if (!data) return <p role="status">{tx("Chargement de la démo…")}</p>;
  if (role !== "vendeur") {
    const owner = role === "proprietaire";
    const closing =
      owner && data
        ? activeSites.filter((s) => s.type === "boutique").map((s) => {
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

    const unitCostsByArticleId = owner && data ? buildUnitCostMapFromState(data, freeRecipesList, today) : {};
    const productRecipeCount = data.recipes.filter((r) =>
      data.articles.some((a) => a.id === r.productId && a.niveau === "produit"),
    ).length;

    // Calcul du bénéfice estimé du jour à partir des recettes réelles et coûts d'achat-revente
    let estimatedMarginDa: number | null = null;
    let estimatedMarginPct: number | null = null;
    if (owner && data) {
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
        } catch {
          /* ignore incomplete recipe */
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

    const upcomingCakes: DashboardUpcomingCake[] =
      data
        ? data.cakes
            .slice()
            .sort((a, b) => a.eventDate.localeCompare(b.eventDate))
            .map((c) => {
              const t = cakeTotals(c);
              return {
                id: c.id,
                numero: c.numero,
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
            })
        : [];

    const mappedSales =
      owner && data
        ? data.sales.map((s) => ({
            date: s.date,
            totalTTC: s.totalTTC,
            modePaiement: s.modePaiement ?? "especes",
            lignes:
              s.lines?.map((l) => ({
                articleId: l.articleId,
                qty: l.qty,
                totalTTC: l.totalTTC,
              })) ?? [{ articleId: s.articleId, qty: s.qty, totalTTC: s.totalTTC }],
          }))
        : null;

    // Vue exécutive multi-boutiques : ventes, clôtures (avec écart caisse calculé)
    // et transferts convertis depuis l'état de démonstration.
    const multiShopSales: MultiShopSale[] =
      owner && data
        ? data.sales.map((s) => ({
            siteId: s.site ?? "Boutique",
            date: s.date,
            totalTTC: s.totalTTC,
            modePaiement: s.modePaiement ?? "especes",
            lignes:
              s.lines?.map((l) => ({
                articleId: l.articleId,
                qty: l.qty,
                totalTTC: l.totalTTC,
              })) ?? [{ articleId: s.articleId, qty: s.qty, totalTTC: s.totalTTC }],
          }))
        : [];

    const cashBySiteDay = new Map<string, number>();
    for (const s of multiShopSales) {
      if (s.modePaiement === "cheque_virement" || s.modePaiement === "carte") continue;
      const key = `${s.siteId}::${s.date.slice(0, 10)}`;
      cashBySiteDay.set(key, (cashBySiteDay.get(key) ?? 0) + s.totalTTC);
    }

    const multiShopClosings: MultiShopClosing[] =
      owner && data
        ? data.closings.map((c) => {
            const cb = c.caisseBilan;
            let ecart: number | undefined;
            if (cb) {
              const expected =
                (cb.fondInitial ?? 0) +
                (cashBySiteDay.get(`${c.site}::${c.date.slice(0, 10)}`) ?? 0) -
                (cb.sortiesEspeces ?? 0);
              ecart = Math.round(((cb.especesComptees ?? 0) - expected) * 100) / 100;
            }
            return {
              siteId: c.site,
              date: c.date,
              revision: c.revision,
              caisseBilan: cb
                ? {
                    fond_ouverture: cb.fondInitial,
                    especes_comptees: cb.especesComptees,
                    ecart,
                  }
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

    const multiShopTransfers: MultiShopTransfer[] =
      owner && data
        ? data.transfers.map((t) => ({
            id: t.id,
            date: t.date,
            fromSiteId: t.from,
            toSiteId: t.to,
            articleId: t.articleId,
            qty: t.qty,
          }))
        : [];

    return (
      <PilotDashboard
        nom={nom}
        shop={shop}
        today={today}
        owner={owner}
        articles={
          data?.articles.map((a) => ({
            id: a.id,
            nom: a.nom,
            code: a.code,
            niveau: a.niveau,
            unite: a.unite,
            seuil: a.seuil,
            origine: a.origine,
            prixTTC: owner ? Math.round(a.prix * (1 + a.tva / 100) * 100) / 100 : 0,
          })) ?? null
        }
        lots={data ? demoLots(data) : null}
        orders={data ? demoOrders(data) : null}
        series={owner && data ? serieVentes(data.sales, today, 30) : null}
        sales={mappedSales}
        shopIds={activeSites.filter((s) => s.type === "boutique").map((s) => s.id)}
        sites={activeSites}
        multiShopSales={multiShopSales}
        multiShopClosings={multiShopClosings}
        multiShopTransfers={multiShopTransfers}
        closing={closing}
        estimatedMarginDa={estimatedMarginDa}
        estimatedMarginPct={estimatedMarginPct}
        unitCostsByArticleId={unitCostsByArticleId}
        recipeCount={productRecipeCount}
        upcomingCakes={upcomingCakes}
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
      articles={data?.articles.map((a) => ({ ...a, prix: 0, tva: 0 })) ?? null}
      lots={data ? demoLots(data) : null}
      orders={null}
      caisse={<DemoCaisse dashboard shop={shop} canEdit={false} canManageCreditsAdmin={false} />}
    />
  );
}
