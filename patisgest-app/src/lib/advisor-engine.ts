import {
  analyzeShopHealth,
  sanitizeOverheadConfig,
  type ShopHealthReport,
  type ShopOverheadConfig,
} from "./shop-advisor.ts";
import {
  computeDashboardExecutiveAnalytics,
  type DashboardExecutiveAnalytics,
  type ProductCostItem,
} from "./dashboard-analytics.ts";
import { productVelocity, type DashboardSale } from "./dashboard-insights.ts";
import type { DailyProductionSummary } from "./daily-production.ts";
import type { StockArticle, StockLot, VentesJour } from "./workspace-data.ts";

export type EngineCategory = "marges" | "ventes" | "production" | "stock" | "tresorerie";
export type EngineSeverity = "critique" | "urgent" | "conseil" | "opportunite" | "bravo";

export type EnginePillar = {
  id: EngineCategory;
  label: string;
  score: number; // 0..100
  tone: "success" | "warning" | "danger";
  summary: string;
};

export type EngineAdvice = {
  id: string;
  severity: EngineSeverity;
  category: EngineCategory;
  metricBadge: string;
  title: string;
  diagnosis: string;
  recommendation: string;
  estimatedMonthlyGainDa: number | null;
  actionLabel: string;
  actionHref: string;
};

export type ProAdvisorReport = {
  score: number;
  status: "excellent" | "sain" | "vigilance" | "critique";
  statusLabel: string;
  headline: string;
  pillars: EnginePillar[];
  advices: EngineAdvice[];
  health: ShopHealthReport;
  analytics: DashboardExecutiveAnalytics;
  potentialMonthlyGainDa: number;
};

const da = (n: number) => `${Math.round(n).toLocaleString("fr-FR")} DA`;

function clampScore(n: number): number {
  return Math.max(0, Math.min(100, Math.round(n)));
}

function pillarTone(score: number): "success" | "warning" | "danger" {
  if (score >= 75) return "success";
  if (score >= 50) return "warning";
  return "danger";
}

/**
 * Moteur de Conseils Pro — 100 % déterministe, calculé sur les données réelles :
 * recettes, marges produit par produit, ventes 7j/30j, production du jour,
 * charges fixes, crédits clients et fraîcheur/ruptures de stock.
 */
export function buildProAdvisorReport(input: {
  today: string;
  config?: Partial<ShopOverheadConfig> | null;
  series: VentesJour[] | null;
  sales: DashboardSale[] | null;
  articles: (StockArticle & { prixTTC?: number; origine?: "recette" | "revente" })[] | null;
  lots: StockLot[] | null;
  shopIds: string[] | null;
  unitCostsByArticleId: Record<string, number | null>;
  openCreditsDa: number;
  cakeDepositsDa?: number;
  cakeBalanceDa?: number;
  pendingPriceAlertsCount: number;
  estimatedMarginPct?: number | null;
  dailyProduction?: DailyProductionSummary | null;
  recipeCount?: number;
}): ProAdvisorReport {
  const cfg = sanitizeOverheadConfig(input.config);
  const analytics = computeDashboardExecutiveAnalytics({
    today: input.today,
    series: input.series,
    sales: input.sales,
    articles: input.articles,
    lots: input.lots,
    unitCostsByArticleId: input.unitCostsByArticleId,
    openCreditsDa: input.openCreditsDa,
    cakeDepositsDa: input.cakeDepositsDa ?? 0,
    cakeBalanceDa: input.cakeBalanceDa ?? 0,
    targetFoodCostPct: cfg.targetFoodCostPct,
  });

  const effectiveMarginPct =
    analytics.weightedMarginPct ?? input.estimatedMarginPct ?? null;

  const health = analyzeShopHealth({
    today: input.today,
    config: cfg,
    series: input.series,
    sales: input.sales,
    articles: input.articles,
    lots: input.lots,
    shopIds: input.shopIds,
    openCreditsDa: input.openCreditsDa,
    pendingPriceAlertsCount: input.pendingPriceAlertsCount,
    estimatedMarginPct: effectiveMarginPct,
  });

  const advices: EngineAdvice[] = [];

  // 0. Aucune recette dans la boutique -> bloque la production et la vente maison
  if (input.recipeCount === 0) {
    advices.push({
      id: "no-recipes-yet",
      severity: "critique",
      category: "production",
      metricBadge: "0 recette",
      title: "Aucune recette enregistrée : la production maison est à l’arrêt",
      diagnosis:
        "Sans fiche recette dans « Mes recettes & mes prix », aucun gâteau maison ne peut être envoyé en Production, en Commandes ou en Caisse.",
      recommendation:
        "Créez vos premières recettes avec leurs ingrédients et prix de vente pour débloquer la production quotidienne et le calcul automatique de vos marges.",
      estimatedMonthlyGainDa: null,
      actionLabel: "Créer ma première recette",
      actionHref: "/recettes",
    });
  }

  // 1. Produits vendus à perte (prix <= coût)
  for (const item of analytics.lossMakingProducts.slice(0, 2)) {
    const recPrice = item.recommendedPriceDa ?? Math.ceil(((item.coutUnitaireDa ?? 100) * 2.5) / 10) * 10;
    advices.push({
      id: `loss-product-${item.articleId}`,
      severity: "critique",
      category: "marges",
      metricBadge: `Perte ${da(Math.abs(item.margeDa ?? 0))}/u`,
      title: `Vente à perte sur « ${item.nom} » — ajustement immédiat requis`,
      diagnosis: `Votre coût de revient est de ${da(item.coutUnitaireDa ?? 0)} pour un prix de vente de ${da(item.prixVenteTtcDa)} (${item.margePct ?? 0} % de marge). Chaque vente réduit votre trésorerie.`,
      recommendation: `Relevez le prix de vente à au moins ${da(recPrice)} pour restaurer une marge saine (≥ 55 % en fabrication maison).`,
      estimatedMonthlyGainDa: item.estimatedMonthlyGainDa,
      actionLabel: "Corriger le prix",
      actionHref: "/recettes",
    });
  }

  // 2. Produits à marge trop faible (profit trop bas -> conseil précis d'augmentation de prix)
  const lowMarginNonLoss = analytics.lowMarginProducts.filter(
    (p) => (p.margeDa ?? 0) > 0 && p.recommendedPriceDa != null,
  );
  if (lowMarginNonLoss.length > 0) {
    const worst: ProductCostItem = lowMarginNonLoss
      .slice()
      .sort((a, b) => (a.margePct ?? 100) - (b.margePct ?? 100))[0];
    const deltaDa = (worst.recommendedPriceDa ?? worst.prixVenteTtcDa) - worst.prixVenteTtcDa;
    const otherCount = lowMarginNonLoss.length - 1;
    advices.push({
      id: `raise-price-${worst.articleId}`,
      severity: (worst.margePct ?? 100) < 40 ? "critique" : "urgent",
      category: "marges",
      metricBadge: `Marge ${worst.margePct?.toFixed(0) ?? 0} %`,
      title: `Bénéfice trop bas sur « ${worst.nom} » : augmentez le prix de +${da(deltaDa)}`,
      diagnosis: `Coût de revient ${da(worst.coutUnitaireDa ?? 0)} vs prix actuel ${da(worst.prixVenteTtcDa)} (marge ${worst.margePct?.toFixed(1)} %, soit un coût matières de ${worst.foodCostPct?.toFixed(0)} %).${otherCount > 0 ? ` ${otherCount} autre${otherCount > 1 ? "s" : ""} produit${otherCount > 1 ? "s" : ""} ont aussi une marge insuffisante.` : ""}`,
      recommendation: `Passez le prix de « ${worst.nom} » à ${da(worst.recommendedPriceDa ?? worst.prixVenteTtcDa)} (ou optimisez le coût matières) pour sécuriser ~${Math.round(100 - cfg.targetFoodCostPct)} % de marge brute.`,
      estimatedMonthlyGainDa: worst.estimatedMonthlyGainDa,
      actionLabel: "Ajuster mes prix",
      actionHref: "/recettes",
    });
  } else if (effectiveMarginPct != null && effectiveMarginPct < 50) {
    const suggestedLiftPct = Math.max(5, Math.min(25, Math.round((55 - effectiveMarginPct) * 0.7)));
    const monthlyGain =
      analytics.revenue30dDa > 0 ? Math.round((analytics.revenue30dDa * suggestedLiftPct) / 100) : null;
    advices.push({
      id: "global-margin-low",
      severity: effectiveMarginPct < 38 ? "critique" : "urgent",
      category: "marges",
      metricBadge: `Marge ${effectiveMarginPct.toFixed(0)} %`,
      title: `Rentabilité globale trop faible (${effectiveMarginPct.toFixed(0)} %) — révisez votre grille tarifaire`,
      diagnosis: `Votre marge moyenne est inférieure au standard rentable en pâtisserie artisanale (55–68 %). Vos charges fixes risquent d’absorber tout le bénéfice.`,
      recommendation: `Envisagez une hausse ciblée de +${suggestedLiftPct} % sur vos produits phares ou créez des coffrets/packs à plus forte valeur ajoutée.`,
      estimatedMonthlyGainDa: monthlyGain,
      actionLabel: "Revoir les recettes & prix",
      actionHref: "/recettes",
    });
  } else if (effectiveMarginPct != null && effectiveMarginPct >= 58) {
    advices.push({
      id: "margin-healthy",
      severity: "bravo",
      category: "marges",
      metricBadge: `Marge ${effectiveMarginPct.toFixed(0)} %`,
      title: `Excellente maîtrise de vos marges (${effectiveMarginPct.toFixed(0)} % de marge brute)`,
      diagnosis: `Votre coût matières moyen (${(100 - effectiveMarginPct).toFixed(0)} %) est parfaitement dans la cible professionnelle (28–38 %).`,
      recommendation:
        "Protégez cette marge en mettant à jour vos coûts d’ingrédients (beurre, chocolat, amandes) dès qu’une facture fournisseur augmente.",
      estimatedMonthlyGainDa: null,
      actionLabel: "Simuler une hausse matières",
      actionHref: "/simulation",
    });
  }

  // 3. Produits sans prix de vente ou alertes prix employé
  if (health.zeroPriceProductsCount > 0 || input.pendingPriceAlertsCount > 0) {
    advices.push({
      id: "unpriced-or-pending",
      severity: "urgent",
      category: "marges",
      metricBadge:
        input.pendingPriceAlertsCount > 0
          ? `${input.pendingPriceAlertsCount} à valider`
          : `${health.zeroPriceProductsCount} sans prix`,
      title:
        input.pendingPriceAlertsCount > 0
          ? `${input.pendingPriceAlertsCount} prix proposé(s) par l’équipe en attente de validation`
          : `${health.zeroPriceProductsCount} produit(s) fini(s) n’ont pas de prix de vente`,
      diagnosis:
        "Un produit sans prix validé ne peut pas être encaissé proprement ou risque d’être vendu sous son coût réel.",
      recommendation:
        "Validez vos tarifs dans « Mes recettes & mes prix » pour garantir une marge positive sur tout le catalogue.",
      estimatedMonthlyGainDa: null,
      actionLabel: "Valider les tarifs",
      actionHref: "/recettes",
    });
  }

  // 4. Point mort quotidien & mensuel (Trésorerie / Ventes)
  if (health.dailyBreakEvenDa > 0) {
    if (health.remainingToBreakEvenTodayDa > 0) {
      const gapPct = Math.round((health.remainingToBreakEvenTodayDa / health.dailyBreakEvenDa) * 100);
      const unitHint = health.equivalentTopProduct
        ? `soit ~${health.equivalentTopProduct.units} ${health.equivalentTopProduct.unit} de ${health.equivalentTopProduct.nom}`
        : health.equivalentTickets
          ? `soit ~${health.equivalentTickets} tickets clients`
          : "";
      advices.push({
        id: "daily-breakeven",
        severity: gapPct > 60 ? "urgent" : "conseil",
        category: "ventes",
        metricBadge: `${health.todayProgressPct} % du seuil`,
        title: `Encore ${da(health.remainingToBreakEvenTodayDa)} pour atteindre votre seuil du jour`,
        diagnosis: `Vos charges fixes représentent ${da(health.dailyFixedCostsDa)}/jour. Avec ${health.grossMarginPct} % de marge brute, votre point mort est de ${da(health.dailyBreakEvenDa)}/jour (${unitHint || "en cours"}).`,
        recommendation:
          "Mettez en avant vos meilleures marges au comptoir (formules goûter, boîtes de 6 pièces) et relancez les commandes de gâteaux sur WhatsApp.",
        estimatedMonthlyGainDa: null,
        actionLabel: "Ouvrir la caisse",
        actionHref: "/caisse",
      });
    } else {
      advices.push({
        id: "daily-breakeven-surplus",
        severity: "bravo",
        category: "ventes",
        metricBadge: `+${da(Math.max(0, health.todayNetResultDa))} net`,
        title: `Point mort du jour dépassé (${health.todayProgressPct} % atteint)`,
        diagnosis: `Vos ${da(health.dailyFixedCostsDa)} de charges quotidiennes sont couverts. Chaque nouvelle vente augmente directement votre bénéfice net.`,
        recommendation:
          "Vérifiez vos stocks vitrine pour ne pas manquer les ventes de fin de journée et préparez la clôture du soir.",
        estimatedMonthlyGainDa: null,
        actionLabel: "Clôture du soir",
        actionHref: "/cloture",
      });
    }
  }

  // 5. Tendance 7 jours vs semaine précédente
  if (analytics.weekGrowthPct !== null) {
    if (analytics.weekGrowthPct <= -10) {
      advices.push({
        id: "sales-drop-7d",
        severity: analytics.weekGrowthPct <= -20 ? "critique" : "urgent",
        category: "ventes",
        metricBadge: `${analytics.weekGrowthPct.toFixed(1)} % vs sem.`,
        title: `Chiffre d’affaires en recul de ${Math.abs(analytics.weekGrowthPct).toFixed(1)} % sur 7 jours`,
        diagnosis: `Cette semaine : ${da(analytics.revenue7dDa)} contre ${da(analytics.prev7dRevenueDa)} la semaine précédente.`,
        recommendation:
          "Vérifiez s’il y a eu des ruptures le matin sur vos produits stars, proposez une offre découverte week-end et relancez vos clients fidèles.",
        estimatedMonthlyGainDa: Math.round(Math.max(0, analytics.prev7dRevenueDa - analytics.revenue7dDa) * 4),
        actionLabel: "Voir la production",
        actionHref: "/production",
      });
    } else if (analytics.weekGrowthPct >= 10) {
      advices.push({
        id: "sales-growth-7d",
        severity: "opportunite",
        category: "ventes",
        metricBadge: `+${analytics.weekGrowthPct.toFixed(1)} % vs sem.`,
        title: `Belle progression des ventes (+${analytics.weekGrowthPct.toFixed(1)} % cette semaine)`,
        diagnosis: `Vos ventes atteignent ${da(analytics.revenue7dDa)} sur 7 jours (contre ${da(analytics.prev7dRevenueDa)} la semaine passée).`,
        recommendation:
          "Anticipez vos achats de matières premières (farine, beurre, amandes) et augmentez légèrement les fournées sur vos 3 produits les plus vendus.",
        estimatedMonthlyGainDa: null,
        actionLabel: "Préparer les achats",
        actionHref: "/achats",
      });
    }
  }

  // 6. Production du jour : taux d'écoulement / surproduction / anti-gaspi
  const prod = input.dailyProduction;
  if (prod && prod.totalProduced > 0 && prod.sellThroughPct !== null) {
    if (prod.sellThroughPct < 55 && prod.totalRemaining >= 10) {
      advices.push({
        id: "overproduction-risk",
        severity: "conseil",
        category: "production",
        metricBadge: `${prod.sellThroughPct} % écoulé`,
        title: `Risque d’invendus : ${prod.totalRemaining} pièce(s) encore en vitrine (${100 - prod.sellThroughPct} %)`,
        diagnosis: `Sur ${prod.totalProduced} pièces fabriquées aujourd’hui, ${prod.totalSold} ont été vendues (valeur restante : ${da(prod.totalRemainingValueDa)}).`,
        recommendation:
          "Activez une vente flash fin de journée (-20 % à -25 %) sur les produits frais et réduisez la fournée de demain de 15 % sur les références les plus lentes.",
        estimatedMonthlyGainDa: Math.round(prod.totalRemainingValueDa * 0.4 * 15),
        actionLabel: "Ajuster la production",
        actionHref: "/production",
      });
    } else if (prod.sellThroughPct >= 88 && prod.outOfStockCount > 0) {
      advices.push({
        id: "underproduction-opportunity",
        severity: "opportunite",
        category: "production",
        metricBadge: `${prod.sellThroughPct} % écoulé`,
        title: `Forte demande : ${prod.outOfStockCount} produit(s) déjà épuisé(s) en vitrine`,
        diagnosis: `Vous avez écoulé ${prod.sellThroughPct} % de la fournée du jour et certains produits sont déjà à 0 en caisse.`,
        recommendation:
          "Lancez une fournée complémentaire ou augmentez la quantité du matin de +15 % à +20 % pour ne pas perdre de ventes.",
        estimatedMonthlyGainDa: null,
        actionLabel: "Relancer une fournée",
        actionHref: "/production",
      });
    }
  }

  // 7. Stock : ruptures rapides, DLC proches ou périmées
  const velocity = productVelocity(input.sales, input.articles, input.lots, input.today, input.shopIds) ?? [];
  const fastRunningOut = velocity.filter((v) => v.days < 1.5);
  if (analytics.stockHealth.expiredCount > 0 || analytics.stockHealth.expiringSoonCount > 0) {
    advices.push({
      id: "stock-dlc-alert",
      severity: analytics.stockHealth.expiredCount > 0 ? "critique" : "urgent",
      category: "stock",
      metricBadge:
        analytics.stockHealth.expiredCount > 0
          ? `${analytics.stockHealth.expiredCount} périmé(s)`
          : `${analytics.stockHealth.expiringSoonCount} DLC ≤ 48h`,
      title:
        analytics.stockHealth.expiredCount > 0
          ? `Action fraîcheur urgente : ${analytics.stockHealth.expiredCount} lot(s) dépassé(s)`
          : `Anti-gaspillage : ${analytics.stockHealth.expiringSoonCount} lot(s) arrivent à DLC sous 48h`,
      diagnosis:
        "Des lots périmés ou proches de la date limite pèsent directement sur vos pertes et la qualité servie aux clients.",
      recommendation:
        analytics.stockHealth.expiredCount > 0
          ? "Écartez immédiatement les lots dépassés du stock et utilisez en priorité FEFO les lots proches de la DLC."
          : "Utilisez ces matières dans la prochaine fournée ou proposez une offre anti-gaspi en fin de journée.",
      estimatedMonthlyGainDa: null,
      actionLabel: "Gérer les lots DLC",
      actionHref: "/stocks?filtre=alerte",
    });
  } else if (fastRunningOut.length > 0 || analytics.stockHealth.outOfStockCount > 0) {
    const names = fastRunningOut
      .slice(0, 2)
      .map((v) => `${v.nom} (~${v.days.toFixed(1)}j)`)
      .join(", ");
    advices.push({
      id: "stock-low-runway",
      severity: "urgent",
      category: "stock",
      metricBadge: `${analytics.stockHealth.healthyPct} % stock sain`,
      title: names
        ? `Rupture imminente sur vos meilleures ventes : ${names}`
        : `${analytics.stockHealth.outOfStockCount} article(s) en rupture de stock`,
      diagnosis: `Seuls ${analytics.stockHealth.healthyPct} % de vos articles sont au-dessus de leur seuil de sécurité.`,
      recommendation:
        "Réapprovisionnez vos matières critiques ou transférez le stock du laboratoire vers la boutique avant le pic d’affluence.",
      estimatedMonthlyGainDa: null,
      actionLabel: "Vérifier les stocks",
      actionHref: "/stocks?filtre=alerte",
    });
  }

  // 8. Trésorerie & Crédits clients
  if (input.openCreditsDa > 0 && (health.creditExposurePct ?? 0) >= 12) {
    advices.push({
      id: "credits-exposure",
      severity: (health.creditExposurePct ?? 0) >= 25 ? "critique" : "urgent",
      category: "tresorerie",
      metricBadge: `${health.creditExposurePct} % du CA`,
      title: `${da(input.openCreditsDa)} de trésorerie immobilisée en crédits clients`,
      diagnosis: `Les crédits en cours représentent ${health.creditExposurePct} % de votre chiffre d’affaires 30 jours (seuil recommandé : < 12 %).`,
      recommendation:
        "Relancez vos clients et cafés partenaires sur WhatsApp aujourd’hui et limitez les nouveaux crédits jusqu’à encaissement.",
      estimatedMonthlyGainDa: Math.round(input.openCreditsDa * 0.5),
      actionLabel: "Ouvrir le carnet de crédits",
      actionHref: "#carnet-credits",
    });
  }

  // Si aucun conseil critique/urgent/conseil, ajouter un conseil d'optimisation pro
  if (advices.length === 0) {
    advices.push({
      id: "steady-optimization",
      severity: "opportunite",
      category: "ventes",
      metricBadge: "Boutique saine",
      title: "Vos indicateurs sont au vert — accélérez le panier moyen",
      diagnosis:
        "Aucun blocage critique n’est détecté sur vos marges, vos stocks ou votre trésorerie.",
      recommendation:
        "Augmentez votre ticket moyen de +15 % en créant des boîtes assorties (6 ou 12 pièces) et en mettant en avant vos gâteaux sur commande.",
      estimatedMonthlyGainDa:
        analytics.revenue30dDa > 0 ? Math.round(analytics.revenue30dDa * 0.1) : null,
      actionLabel: "Nouvelle commande gâteau",
      actionHref: "/cake-design",
    });
  }

  // Calcul des 5 piliers transparents (0..100 chacun)
  const marginScore = clampScore(
    effectiveMarginPct == null
      ? 60
      : effectiveMarginPct >= 60
        ? 95 - analytics.lossMakingProducts.length * 25 - lowMarginNonLoss.length * 8
        : effectiveMarginPct >= 50
          ? 78 - analytics.lossMakingProducts.length * 25 - lowMarginNonLoss.length * 8
          : effectiveMarginPct >= 38
            ? 52 - analytics.lossMakingProducts.length * 20
            : 25,
  );

  const salesScore = clampScore(
    (health.dailyBreakEvenDa > 0 ? Math.min(100, Math.round(health.todayProgressPct * 0.75 + 25)) : 70) +
      (analytics.weekGrowthPct != null
        ? analytics.weekGrowthPct >= 5
          ? 10
          : analytics.weekGrowthPct <= -15
            ? -22
            : analytics.weekGrowthPct < 0
              ? -8
              : 0
        : 0),
  );

  const productionScore = clampScore(
    input.recipeCount === 0
      ? 15
      : prod && prod.sellThroughPct != null
        ? prod.sellThroughPct >= 70 && prod.sellThroughPct <= 95
          ? 92
          : prod.sellThroughPct > 95
            ? 82
            : prod.sellThroughPct >= 50
              ? 68
              : 42
        : 78,
  );

  const stockScore = clampScore(
    analytics.stockHealth.healthyPct -
      analytics.stockHealth.expiredCount * 15 -
      analytics.stockHealth.expiringSoonCount * 6 -
      fastRunningOut.length * 8,
  );

  const treasuryScore = clampScore(
    100 -
      ((health.creditExposurePct ?? 0) > 35
        ? 45
        : (health.creditExposurePct ?? 0) > 15
          ? 25
          : (health.creditExposurePct ?? 0) > 8
            ? 10
            : 0) -
      (health.monthlyBreakEvenDa > 0 && health.monthCoveragePct < 80 ? 20 : 0),
  );

  const pillars: EnginePillar[] = [
    {
      id: "marges",
      label: "Rentabilité & Prix",
      score: marginScore,
      tone: pillarTone(marginScore),
      summary:
        effectiveMarginPct != null
          ? `Marge brute ~${effectiveMarginPct.toFixed(0)} %`
          : "Coûts à renseigner",
    },
    {
      id: "ventes",
      label: "Dynamique Ventes",
      score: salesScore,
      tone: pillarTone(salesScore),
      summary:
        analytics.weekGrowthPct != null
          ? `${analytics.weekGrowthPct >= 0 ? "+" : ""}${analytics.weekGrowthPct.toFixed(1)} % vs sem. préc.`
          : `${health.todayProgressPct} % du seuil jour`,
    },
    {
      id: "production",
      label: "Production & Pertes",
      score: productionScore,
      tone: pillarTone(productionScore),
      summary:
        input.recipeCount === 0
          ? "Aucune recette"
          : prod && prod.sellThroughPct != null
            ? `${prod.sellThroughPct} % écoulé ce jour`
            : "Flux stable",
    },
    {
      id: "stock",
      label: "Santé Stock",
      score: stockScore,
      tone: pillarTone(stockScore),
      summary: `${analytics.stockHealth.healthyPct} % références saines`,
    },
    {
      id: "tresorerie",
      label: "Trésorerie & Crédits",
      score: treasuryScore,
      tone: pillarTone(treasuryScore),
      summary:
        input.openCreditsDa > 0
          ? `${da(input.openCreditsDa)} en crédits`
          : "Aucun crédit bloqué",
    },
  ];

  // Score global pondéré : Marges (30%), Ventes (25%), Production (15%), Stock (15%), Trésorerie (15%)
  const score = clampScore(
    marginScore * 0.3 +
      salesScore * 0.25 +
      productionScore * 0.15 +
      stockScore * 0.15 +
      treasuryScore * 0.15,
  );

  const status: ProAdvisorReport["status"] =
    score >= 82 ? "excellent" : score >= 68 ? "sain" : score >= 48 ? "vigilance" : "critique";
  const statusLabel =
    status === "excellent"
      ? "Performance excellente"
      : status === "sain"
        ? "Boutique saine"
        : status === "vigilance"
          ? "Vigilance recommandée"
          : "Action prioritaire requise";

  const sevRank: Record<EngineSeverity, number> = {
    critique: 0,
    urgent: 1,
    conseil: 2,
    opportunite: 3,
    bravo: 4,
  };
  advices.sort((a, b) => sevRank[a.severity] - sevRank[b.severity]);

  const topAdvice = advices[0];
  const headline = topAdvice ? topAdvice.title : "Vos indicateurs sont suivis en temps réel.";

  const potentialMonthlyGainDa = advices.reduce(
    (sum, a) => sum + Math.max(0, a.estimatedMonthlyGainDa ?? 0),
    0,
  );

  return {
    score,
    status,
    statusLabel,
    headline,
    pillars,
    advices,
    health,
    analytics,
    potentialMonthlyGainDa,
  };
}
