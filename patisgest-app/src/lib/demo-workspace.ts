import {
  addDailyClosing,
  addRestockRequest,
  advanceCake,
  completeProduction,
  createCake,
  createProduction,
  createPurchase,
  createRecipe,
  payCake,
  seed,
  sell,
  sellCart,
  startProduction,
  DEMO_SITES_SEED,
  type State,
} from "./patisgest-store.ts";
import {
  buildPriceMercuriale,
  computeIngredientImpact,
  expandRecipeNeeds,
  type ImpactArticle,
  type ImpactRecipeVersion,
  type UnitConversion,
} from "./ingredient-impact.ts";
import type { FefoLot } from "./fefo-cost.ts";
import { computeTomorrowLabPlan, type TomorrowLabPlan } from "./tomorrow-lab.ts";
import {
  jourLocal,
  plusJours,
  type CatalogProduct,
  type ProductionItem,
  type SaleSummary,
  type StockLot,
  type WorkspaceSite,
} from "./workspace-data.ts";

export const DEMO_STORAGE_KEY = "patisgest-demo-v1";
/**
 * Sites de démonstration : 3 boutiques + 1 laboratoire central.
 * Les identifiants restent stables ("Boutique", "Labo", "Boutique-2", "Boutique-3")
 * pour ne pas casser les données déjà enregistrées dans le navigateur.
 */
export const DEMO_SITES: WorkspaceSite[] = DEMO_SITES_SEED.map((s) => ({
  id: s.id,
  label: s.nom,
  type: s.type,
}));
const photos: Record<string, string> = {
  eclair: "/appearance/eclair.webp",
  "demo-croissant": "/appearance/croissant.webp",
  "demo-pain": "/appearance/pain.webp",
  "demo-tarte": "/appearance/tarte.webp",
  "demo-baklawa-revente": "/recettes/baklawa.webp",
};

/** Sites de l'état de démonstration, y compris ceux ajoutés par le propriétaire. */
export function demoSitesList(state: State): WorkspaceSite[] {
  const declared = state.sites && state.sites.length > 0 ? state.sites : DEMO_SITES_SEED;
  return declared.map((s) => ({ id: s.id, label: s.nom, type: s.type }));
}
const siteLabel = (state: State, siteId: string): string =>
  (state.sites ?? DEMO_SITES_SEED).find((s) => s.id === siteId)?.nom ?? siteId;

export const demoProducts = (state: State): CatalogProduct[] =>
  state.articles
    .filter((a) => a.niveau === "produit")
    .map((a) => {
      const resolvedPhoto = a.photo || photos[a.id];
      return {
        id: a.id,
        label: a.nom,
        code: a.code,
        unit: a.unite,
        prixHT: a.prix,
        tva: a.tva,
        ...(a.origine ? { origine: a.origine } : {}),
        ...(resolvedPhoto ? { photo: resolvedPhoto } : {}),
      };
    })
    .sort((a, b) => a.label.localeCompare(b.label, "fr"));

export const demoLots = (state: State): StockLot[] =>
  state.lots.map((l) => ({
    id: l.id,
    articleId: l.articleId,
    siteId: l.site,
    numero: l.numero,
    qte: l.qte,
    dlc: l.dlc || null,
    bloque: l.bloque,
    congele: l.congele,
    recu: l.date,
  }));

export const demoOrders = (state: State): ProductionItem[] =>
  state.productions.map((p) => ({
    id: p.id,
    numero: p.numero,
    title: p.snapshot.name,
    statut: p.status,
    planned: p.planned,
    done: p.completed,
    date: p.plannedDate ?? p.date,
    site: siteLabel(state, "Labo"),
    devis: state.cakes.find((c) => c.ofId === p.id)?.numero ?? null,
    version: p.snapshot.version,
  }));

export function demoSales(state: State): SaleSummary[] {
  const names = new Map(state.articles.map((a) => [a.id, a]));
  return state.sales.slice(0, 50).map((s) => {
    const items =
      s.lines && s.lines.length > 0
        ? s.lines.map((l) => ({
            name: names.get(l.articleId)?.nom ?? "Produit non répertorié",
            quantity: l.qty,
            unit: names.get(l.articleId)?.unite,
          }))
        : [
            {
              name: names.get(s.articleId)?.nom ?? "Produit non répertorié",
              quantity: s.qty,
              unit: names.get(s.articleId)?.unite,
            },
          ];
    return {
      id: s.id,
      numero: s.numero,
      date: s.date,
      site: siteLabel(state, s.site ?? "Boutique"),
      items,
      totalTTC: s.totalTTC,
      source: s.source,
      modePaiement: s.venteACredit ? "credit" : s.modePaiement ?? null,
      paiementsDetail: s.paiementsDetail,
      timbreFiscalDa: s.timbreFiscalDa,
    };
  });
}

const DEMO_CONVERSIONS: UnitConversion[] = [
  { uniteFrom: "g", uniteTo: "kg", facteur: 0.001 },
  { uniteFrom: "ml", uniteTo: "L", facteur: 0.001 },
  { uniteFrom: "cl", uniteTo: "L", facteur: 0.01 },
];

/** Construit les versions actives `ImpactRecipeVersion` à partir de l'état de démonstration. */
export function demoImpactVersions(state: State): ImpactRecipeVersion[] {
  const artById = new Map(state.articles.map((a) => [a.id, a]));
  const subVerByProduct = new Map<string, string>();
  for (const r of state.recipes) {
    const v = r.versions.at(-1);
    const art = artById.get(r.productId);
    if (v && art?.niveau === "sous_recette") subVerByProduct.set(art.id, `${r.id}-v${v.version}`);
  }
  return state.recipes.flatMap((r, idx) => {
    const v = r.versions.at(-1);
    const art = artById.get(r.productId);
    if (!v || !art) return [];
    const isSub = art.niveau === "sous_recette";
    return [
      {
        id: `${r.id}-v${v.version}`,
        familleId: r.id,
        familleCode: `REC-${String(idx + 1).padStart(3, "0")}`,
        familleNom: r.name,
        produitId: isSub ? null : art.id,
        produitCode: art.code,
        produitNom: art.nom,
        pvHt: isSub ? 0 : art.prix,
        version: v.version,
        active: true,
        rendementQte: v.baseYield,
        rendementUnite: art.unite,
        cuissonPct: v.lossPercent,
        moMin: v.labourMinutes,
        tauxHoraire: v.hourlyRate,
        chargesPct: v.chargesPercent,
        emballage: v.packaging,
        energie: v.energy,
        fraisGeneraux: v.overhead,
        ingredients: v.ingredients.map((i) => {
          const subVerId = subVerByProduct.get(i.articleId);
          return subVerId
            ? { subVersionId: subVerId, q: i.qty, u: i.unite, parage: i.parage }
            : { articleId: i.articleId, q: i.qty, u: i.unite, parage: i.parage };
        }),
      },
    ];
  });
}

export function demoMercurialeFor(state: State, articleId: string, asOf = jourLocal()) {
  const lots = state.lots
    .filter((l) => l.site === "Labo")
    .map((l) => ({
      id: l.id,
      articleId: l.articleId,
      numero: l.numero,
      qte_rest: l.qte,
      pu: l.pu,
      dlc: l.dlc || null,
      date_reception: l.date,
      congele: l.congele,
      bloque: l.bloque,
      fournisseurNom: l.origin?.type === "purchase" ? l.origin.supplier : undefined,
    }));
  const history = (state.purchases ?? []).map((p) => ({
    articleId: p.articleId,
    datePrix: p.date,
    pu: p.pu,
    fournisseurNom: `${p.fournisseur} (${p.numero})`,
  }));
  return buildPriceMercuriale({ articleId, history, lots, asOf });
}

export function demoIngredientImpact(
  state: State,
  params: { articleId: string; ancienPu: number; sourceAncien: string; nouveauPu: number; sourceNouveau: string; asOf?: string },
) {
  const asOf = params.asOf ?? jourLocal();
  const articles: ImpactArticle[] = state.articles.map((a) => ({ id: a.id, code: a.code, nom: a.nom, unite: a.unite }));
  const target = articles.find((a) => a.id === params.articleId);
  if (!target) throw new Error("Ingrédient introuvable.");
  const lotsByArticle = new Map<string, FefoLot[]>();
  for (const l of state.lots) {
    if (l.site !== "Labo") continue;
    const arr = lotsByArticle.get(l.articleId) ?? [];
    arr.push({
      id: l.id,
      qte_rest: l.qte,
      pu: l.pu,
      dlc: l.dlc || null,
      date_reception: l.date,
      congele: l.congele,
      bloque: l.bloque,
    });
    lotsByArticle.set(l.articleId, arr);
  }
  return computeIngredientImpact({
    article: target,
    ancienPu: params.ancienPu,
    sourceAncien: params.sourceAncien,
    nouveauPu: params.nouveauPu,
    sourceNouveau: params.sourceNouveau,
    versions: demoImpactVersions(state),
    articles,
    lotsByArticle,
    conversions: DEMO_CONVERSIONS,
    asOf,
  });
}

/** Calcule le plan « Demain au labo » à partir de l'état de démonstration. */
export function demoTomorrowPlan(state: State, targetDate: string): TomorrowLabPlan {
  const allVersions = demoImpactVersions(state);
  const verByProduct = new Map(allVersions.flatMap((v) => (v.produitId ? [[v.produitId, v] as const] : [])));
  const articles: ImpactArticle[] = state.articles.map((a) => ({ id: a.id, code: a.code, nom: a.nom, unite: a.unite }));

  const products = state.articles
    .filter((a) => a.niveau === "produit")
    .map((p) => {
      const ver = verByProduct.get(p.id);
      if (!ver) return { id: p.id, code: p.code, nom: p.nom, unite: p.unite, seuil: p.seuil, recipe: null };
      const expanded = expandRecipeNeeds({
        version: ver,
        allVersions,
        articles,
        conversions: DEMO_CONVERSIONS,
      });
      return {
        id: p.id,
        code: p.code,
        nom: p.nom,
        unite: p.unite,
        seuil: p.seuil,
        recipe: {
          recipeId: ver.familleId,
          versionId: ver.id,
          version: ver.version,
          nom: ver.familleNom,
          rendementBrut: ver.rendementQte,
          moMin: ver.moMin,
          besoinsSerie: expanded.needs.map((n) => ({
            articleId: n.articleId,
            code: n.code,
            nom: n.nom,
            unite: n.unite,
            qty: n.qty,
          })),
        },
      };
    });

  const sales = state.sales.map((s) => ({
    date: s.date,
    siteId: s.site ?? "Boutique",
    source: s.source ?? "caisse",
    lignes:
      s.lines && s.lines.length > 0
        ? s.lines.map((l) => ({ articleId: l.articleId, qty: l.qty }))
        : [{ articleId: s.articleId, qty: s.qty }],
  }));

  const restockRequests = (state.restockRequests ?? []).map((r) => ({
    id: r.id,
    targetDate: r.targetDate,
    siteId: r.site,
    siteLabel: siteLabel(state, r.site),
    articleId: r.articleId,
    qty: r.qty,
    motif: r.motif,
    demandeur: r.demandeur,
    statut: r.status,
    ofNumero: r.ofId ? state.productions.find((o) => o.id === r.ofId)?.numero ?? null : null,
    transfertRef: r.transferId ? state.transfers.find((t) => t.id === r.transferId)?.ref ?? null : null,
  }));

  const confirmedOrders = (state.cakes ?? []).map((c) => {
    const prodTask = c.tasks.find((t) => t.offset === -1);
    return {
      id: c.id,
      numero: c.numero,
      clientNom: c.client,
      eventDate: c.eventDate,
      productionDate: prodTask?.dueDate ?? plusJours(c.eventDate, -1),
      statut: c.status,
      articleId: null,
      qty: c.portions,
      nbParts: c.portions,
      notes: c.notes || null,
    };
  });

  const lots = state.lots.map((l) => ({
    id: l.id,
    articleId: l.articleId,
    siteId: l.site,
    siteRole: (l.site === "Labo" ? "labo" : "boutique") as "labo" | "boutique",
    numero: l.numero,
    qte: l.qte,
    dlc: l.dlc || null,
    bloque: l.bloque,
  }));

  const existingOrders = state.productions.map((o) => ({
    id: o.id,
    numero: o.numero,
    produitId: o.snapshot.productId,
    datePrevue: o.plannedDate ?? o.date,
    statut: o.status,
    qtePrevue: o.planned,
    qteRealisee: o.completed,
    clientRef: o.clientRef ?? null,
  }));

  return computeTomorrowLabPlan({
    targetDate,
    labSiteId: "Labo",
    products,
    sales,
    restockRequests,
    confirmedOrders,
    lots,
    existingOrders,
  });
}

/** Cas illustratif initial uniquement. N’écrase jamais la démo déjà saisie. */
export function createDemoWorkspace(today = jourLocal()): State {
  let state = structuredClone(seed);
  state.sites = structuredClone(DEMO_SITES_SEED);
  // Sous-recette de démonstration pour illustrer la propagation d'une hausse matière (beurre en g → kg).
  state.articles.push({
    id: "demo-creme",
    code: "SR-001",
    nom: "Crème mousseline vanille",
    niveau: "sous_recette",
    unite: "kg",
    seuil: 2,
    prix: 0,
    tva: 19,
  });
  state.lots = state.lots.map((l, i) => ({
    ...l,
    date: plusJours(today, -i - 15),
    dlc: plusJours(today, i === 2 ? 3 : 22 - i),
    qte: l.articleId === "eclair" ? 76 : l.qte,
  }));
  state.lots.push({
    id: "lot-demo-creme",
    articleId: "demo-creme",
    site: "Labo",
    numero: "CR-DEMO-01",
    qte: 4,
    pu: 650,
    dlc: plusJours(today, 5),
    date: plusJours(today, -1),
    bloque: false,
    congele: false,
  });
  state = createRecipe(state, "Crème mousseline vanille", "demo-creme", {
    baseYield: 2,
    lossPercent: 4,
    labourMinutes: 25,
    hourlyRate: 500,
    chargesPercent: 25,
    packaging: 0,
    energy: 40,
    overhead: 30,
    ingredients: [
      { articleId: "beurre", qty: 400, parage: 0, unite: "g" },
      { articleId: "sucre", qty: 350, parage: 0, unite: "g" },
      { articleId: "farine", qty: 180, parage: 0, unite: "g" },
    ],
  });

  const produits = [
    {
      id: "demo-croissant",
      nom: "Croissant au beurre",
      code: "PF-002",
      prix: 120,
      recette: {
        baseYield: 24,
        lossPercent: 6,
        labourMinutes: 75,
        hourlyRate: 500,
        chargesPercent: 25,
        packaging: 120,
        energy: 140,
        overhead: 90,
        ingredients: [
          { articleId: "farine", qty: 1.4, parage: 0 },
          { articleId: "beurre", qty: 0.85, parage: 3 },
          { articleId: "sucre", qty: 0.18, parage: 0 },
        ],
      },
    },
    {
      id: "demo-pain",
      nom: "Pain au chocolat",
      code: "PF-003",
      prix: 150,
      recette: {
        baseYield: 20,
        lossPercent: 5,
        labourMinutes: 70,
        hourlyRate: 500,
        chargesPercent: 25,
        packaging: 140,
        energy: 130,
        overhead: 95,
        ingredients: [
          { articleId: "farine", qty: 1.3, parage: 0 },
          { articleId: "beurre", qty: 0.8, parage: 3 },
          { articleId: "sucre", qty: 0.25, parage: 0 },
        ],
      },
    },
    {
      id: "demo-tarte",
      nom: "Tartelette citron",
      code: "PF-004",
      prix: 240,
      recette: {
        baseYield: 16,
        lossPercent: 5,
        labourMinutes: 80,
        hourlyRate: 500,
        chargesPercent: 25,
        packaging: 220,
        energy: 120,
        overhead: 110,
        ingredients: [
          { articleId: "farine", qty: 0.9, parage: 0 },
          { articleId: "beurre", qty: 450, parage: 2, unite: "g" },
          { articleId: "demo-creme", qty: 1.2, parage: 0, unite: "kg" },
        ],
      },
    },
  ];
  for (const produit of produits) {
    state.articles.push({
      id: produit.id,
      nom: produit.nom,
      code: produit.code,
      prix: produit.prix,
      niveau: "produit",
      unite: "pcs",
      seuil: 10,
      tva: 19,
      origine: "recette",
      photo: photos[produit.id] ?? null,
    });
    // Stock initial réparti sur les 3 boutiques pour un pilotage multi-boutiques réaliste.
    state.lots.push(
      {
        id: `lot-${produit.id}`,
        articleId: produit.id,
        site: "Boutique",
        numero: `${produit.code}-CV`,
        qte: produit.id === "demo-tarte" ? 185 : 220,
        pu: produit.prix * 0.41,
        dlc: plusJours(today, 9),
        date: plusJours(today, -28),
        bloque: false,
        congele: false,
      },
      {
        id: `lot-${produit.id}-b2`,
        articleId: produit.id,
        site: "Boutique-2",
        numero: `${produit.code}-CAN`,
        qte: produit.id === "demo-croissant" ? 155 : 190,
        pu: produit.prix * 0.41,
        dlc: plusJours(today, 8),
        date: plusJours(today, -28),
        bloque: false,
        congele: false,
      },
      {
        id: `lot-${produit.id}-b3`,
        articleId: produit.id,
        site: "Boutique-3",
        numero: `${produit.code}-ES`,
        qte: produit.id === "demo-croissant" ? 195 : 165,
        pu: produit.prix * 0.41,
        dlc: plusJours(today, produit.id === "demo-tarte" ? 2 : 10),
        date: plusJours(today, -28),
        bloque: false,
        congele: false,
      },
    );
    state = createRecipe(state, produit.nom, produit.id, produit.recette);
  }
  // Produit d'achat-revente (hors recette maison) : boîte de Baklawa 20 kg achetée prête à revendre en boutique.
  state.articles.push({
    id: "demo-baklawa-revente",
    code: "REV-001",
    nom: "Baklawa royale (Boîte 20 kg)",
    niveau: "produit",
    unite: "kg",
    seuil: 4,
    alerteJours: 7,
    prix: 2400,
    tva: 0,
    origine: "revente",
    photo: "/recettes/baklawa.webp",
  });
  state.lots.push({
    id: "lot-demo-baklawa-revente",
    articleId: "demo-baklawa-revente",
    site: "Boutique",
    numero: "BKL-20KG-01",
    qte: 20,
    pu: 1650,
    dlc: plusJours(today, 25),
    date: plusJours(today, -3),
    bloque: false,
    congele: false,
    origin: { type: "purchase", purchaseId: "demo-bkl", supplier: "Maison Orientale (Grossiste)" },
  });
  // Ajustement stock Éclair sur les 3 boutiques
  state.lots = state.lots.map((l) =>
    l.id === "l5" ? { ...l, qte: 230, date: plusJours(today, -28), dlc: plusJours(today, 9) } : l,
  );
  state.lots.push(
    {
      id: "l5-b2",
      articleId: "eclair",
      site: "Boutique-2",
      numero: "ECL-CAN",
      qte: 185,
      pu: 100,
      dlc: plusJours(today, 8),
      date: plusJours(today, -28),
      bloque: false,
      congele: false,
    },
    {
      id: "l5-b3",
      articleId: "eclair",
      site: "Boutique-3",
      numero: "ECL-ES",
      qte: 150,
      pu: 100,
      dlc: plusJours(today, 7),
      date: plusJours(today, -28),
      bloque: false,
      congele: false,
    },
  );

  // Ventes réalistes sur 28 jours réparties sur les 3 boutiques (croissances, paniers et mix produits distincts).
  const produitsBoutique = ["eclair", ...produits.map((p) => p.id)];
  const shopProfiles = [
    {
      site: "Boutique",
      ticketsBase: 4,
      recentBoost: 1.22,
      fav: ["eclair", "demo-tarte", "demo-croissant", "demo-pain"],
      virementMod: 3,
    },
    {
      site: "Boutique-2",
      ticketsBase: 3,
      recentBoost: 1.15,
      fav: ["demo-croissant", "demo-pain", "eclair", "demo-tarte"],
      virementMod: 4,
    },
    {
      site: "Boutique-3",
      ticketsBase: 2,
      recentBoost: 0.84,
      fav: ["demo-pain", "demo-croissant", "eclair", "demo-tarte"],
      virementMod: 5,
    },
  ] as const;

  for (let i = 27; i >= 0; i--) {
    const date = plusJours(today, -i);
    const isRecent = i <= 6;
    for (let sIdx = 0; sIdx < shopProfiles.length; sIdx++) {
      const prof = shopProfiles[sIdx];
      const ticketCount = Math.max(1, Math.round((prof.ticketsBase + ((i + sIdx) % 2)) * (isRecent ? prof.recentBoost : 1)));
      for (let j = 0; j < ticketCount; j++) {
        const mode = (i + j + sIdx) % prof.virementMod === 0 ? "cheque_virement" : "especes";
        if (j === 0) {
          const pA = prof.fav[(i + sIdx) % 4];
          const pB = prof.fav[(i + sIdx + 1) % 4];
          const qA = sIdx === 0 ? 4 + (i % 3) : sIdx === 1 ? 3 + (i % 3) : 2 + (i % 2);
          const qB = sIdx === 0 ? 3 + (j % 2) : 2 + ((i + j) % 2);
          state = sellCart(
            state,
            [
              { articleId: pA, qty: qA },
              { articleId: pB, qty: qB },
            ],
            { modePaiement: mode, date, site: prof.site },
          );
        } else {
          const prodId = prof.fav[(i + j + sIdx) % 4];
          const qty = sIdx === 0 ? 3 + ((i + j) % 4) : sIdx === 1 ? 2 + ((i + j) % 4) : 2 + ((i + j) % 2);
          state = sellCart(state, [{ articleId: prodId, qty }], { modePaiement: mode, date, site: prof.site });
        }
      }
    }
  }

  // Calibrer les niveaux finaux en vitrine pour illustrer un déséquilibre réaliste
  // (Canastel bas en croissants vs Es-Sénia en surplus) et rester cohérent avec le stock restant.
  const targetStock: Record<string, number> = {
    "lot-demo-croissant": 26,
    "lot-demo-croissant-b2": 4,
    "lot-demo-croissant-b3": 44,
    "lot-demo-tarte": 22,
    "lot-demo-tarte-b2": 18,
    "lot-demo-tarte-b3": 11,
    "lot-demo-pain": 28,
    "lot-demo-pain-b2": 20,
    "lot-demo-pain-b3": 24,
    l5: 25,
    "l5-b2": 19,
    "l5-b3": 14,
    "lot-demo-baklawa-revente": 20,
  };
  state.lots = state.lots.map((l) => {
    const target = targetStock[l.id];
    if (target === undefined) return l;
    // Ne jamais augmenter un stock par rapport aux ventes réellement passées :
    // on plafonne à la quantité disponible issue du FEFO.
    return { ...l, qte: Math.min(target, l.qte) };
  });

  // Clôtures quotidiennes des 5 derniers jours sur les 3 boutiques
  // (pertes maîtrisées à Centre-Ville/Canastel, perte & écart caisse à Es-Sénia).
  const closingSeeds: { site: string; dayOffset: number; wasteFactor: number; variance: number }[] = [
    { site: "Boutique", dayOffset: -3, wasteFactor: 0.03, variance: 0 },
    { site: "Boutique", dayOffset: -2, wasteFactor: 0.04, variance: 50 },
    { site: "Boutique", dayOffset: -1, wasteFactor: 0.03, variance: 0 },
    { site: "Boutique", dayOffset: 0, wasteFactor: 0.03, variance: 0 },
    { site: "Boutique-2", dayOffset: -3, wasteFactor: 0.05, variance: 0 },
    { site: "Boutique-2", dayOffset: -2, wasteFactor: 0.04, variance: -50 },
    { site: "Boutique-2", dayOffset: -1, wasteFactor: 0.05, variance: 0 },
    { site: "Boutique-3", dayOffset: -3, wasteFactor: 0.11, variance: -150 },
    { site: "Boutique-3", dayOffset: -2, wasteFactor: 0.10, variance: -200 },
    { site: "Boutique-3", dayOffset: -1, wasteFactor: 0.12, variance: -100 },
    { site: "Boutique-3", dayOffset: 0, wasteFactor: 0.11, variance: -450 },
  ];
  for (const cs of closingSeeds) {
    const cDate = plusJours(today, cs.dayOffset);
    const baseProd = cs.site === "Boutique" ? 42 : cs.site === "Boutique-2" ? 32 : 24;
    const jete = Math.max(1, Math.round(baseProd * cs.wasteFactor));
    const vendu = Math.max(1, baseProd - jete - 2);
    const cashSalesDay = state.sales
      .filter((s) => (s.site ?? "Boutique") === cs.site && s.date.slice(0, 10) === cDate && s.modePaiement !== "cheque_virement")
      .reduce((acc, s) => acc + s.totalTTC, 0);
    const expectedCash = Math.round((5000 + cashSalesDay) * 100) / 100;
    state = addDailyClosing(
      state,
      cDate,
      cs.site,
      produitsBoutique.map((artId) => {
        const art = state.articles.find((a) => a.id === artId)!;
        return {
          articleId: art.id,
          produit: baseProd,
          vendu,
          reporte: 2,
          jete,
          casse: cs.site === "Boutique-3" ? 1 : 0,
          offert: 0,
        };
      }),
      true,
      {
        fondInitial: 5000,
        sortiesEspeces: 0,
        especesComptees: expectedCash + cs.variance,
        motifSortie: cs.variance !== 0 ? "Écart constaté au comptage" : "RAS",
      },
    );
  }

  // Lots sources Labo (épuisés après livraison) + liaison `origin` sur les 3 lots transférés
  // afin que /tracabilite reconstruise la chaîne complète sans alerte de transfert historique.
  const transferOriginByLotId: Record<string, { fromLotId: string; transferId: string }> = {
    l5: { fromLotId: "lot-lab-src-eclair", transferId: "tr-demo-1" },
    "lot-demo-croissant-b2": { fromLotId: "lot-lab-src-croissant", transferId: "tr-demo-2" },
    "lot-demo-pain-b3": { fromLotId: "lot-lab-src-pain", transferId: "tr-demo-3" },
  };
  state.lots.push(
    {
      id: "lot-lab-src-eclair",
      articleId: "eclair",
      site: "Labo",
      numero: "LAB-ECL-01",
      qte: 0,
      pu: 100,
      dlc: plusJours(today, 3),
      date: plusJours(today, -1),
      bloque: false,
      congele: false,
    },
    {
      id: "lot-lab-src-croissant",
      articleId: "demo-croissant",
      site: "Labo",
      numero: "LAB-CRO-01",
      qte: 0,
      pu: 45,
      dlc: plusJours(today, 2),
      date: plusJours(today, -1),
      bloque: false,
      congele: false,
    },
    {
      id: "lot-lab-src-pain",
      articleId: "demo-pain",
      site: "Labo",
      numero: "LAB-PAI-01",
      qte: 0,
      pu: 55,
      dlc: plusJours(today, 2),
      date: today,
      bloque: false,
      congele: false,
    },
  );
  state.lots = state.lots.map((l) => {
    const link = transferOriginByLotId[l.id];
    if (!link) return l;
    return {
      ...l,
      origin: { type: "transfer", fromLotId: link.fromLotId, transferId: link.transferId },
    };
  });

  // Transferts récents depuis le Laboratoire Central vers les 3 boutiques
  state.transfers.push(
    {
      id: "tr-demo-1",
      ref: "TR-CV01",
      date: plusJours(today, -1),
      articleId: "eclair",
      qty: 40,
      from: "Labo",
      to: "Boutique",
      lotIds: ["l5"],
      lotNumbers: ["ECL-01"],
      responsable: "Chef Labo",
      motif: "Livraison vitrine matin",
    },
    {
      id: "tr-demo-2",
      ref: "TR-CAN01",
      date: plusJours(today, -1),
      articleId: "demo-croissant",
      qty: 36,
      from: "Labo",
      to: "Boutique-2",
      lotIds: ["lot-demo-croissant-b2"],
      lotNumbers: ["PF-002-CAN"],
      responsable: "Chef Labo",
      motif: "Livraison vitrine matin",
    },
    {
      id: "tr-demo-3",
      ref: "TR-ES01",
      date: today,
      articleId: "demo-pain",
      qty: 28,
      from: "Labo",
      to: "Boutique-3",
      lotIds: ["lot-demo-pain-b3"],
      lotNumbers: ["PF-003-ES"],
      responsable: "Chef Labo",
      motif: "Réassort midi",
    },
  );

  // Hausse matière illustrative (+15 % sur le beurre au prochain bon de commande).
  state = createPurchase(state, state.suppliers[1], "beurre", 12, 805);
  // Demande boutique + commandes Cake Design réparties sur les boutiques.
  const tomorrow = plusJours(today, 1);
  state = addRestockRequest(state, {
    targetDate: tomorrow,
    site: "Boutique",
    articleId: "demo-croissant",
    qty: 36,
    motif: "Vitrine du matin + plateau entreprise",
    demandeur: "Boutique Centre-Ville",
  });
  state = createCake(state, {
    client: "Famille Benali (démo)",
    telephone: "0550 00 00 00",
    eventDate: plusJours(today, 2),
    portions: 24,
    recipeId: "recette-eclair",
    productionQty: 24,
    priceCents: 1850000,
    options: [{ name: "Fleurs sucre & cake topper", costCents: 180000, minutes: 45 }],
    notes: "Entremets vanille-citron Ø28 cm · retrait 15h",
  });
  state.cakes[0] = { ...state.cakes[0], site: "Boutique" };
  const demoCakeId = state.cakes[0].id;
  state = payCake(state, demoCakeId, 600000);
  state = advanceCake(state, demoCakeId, "confirme");

  state = createCake(state, {
    client: "Maison Khelifi (Canastel)",
    telephone: "0551 22 33 44",
    eventDate: plusJours(today, 1),
    portions: 30,
    recipeId: "recette-eclair",
    productionQty: 30,
    priceCents: 2400000,
    options: [{ name: "Pièce montée 2 étages", costCents: 350000, minutes: 60 }],
    notes: "Retrait Boutique Canastel · 17h",
  });
  const cake2Id = state.cakes[1].id;
  state.cakes[1] = { ...state.cakes[1], site: "Boutique-2" };
  state = payCake(state, cake2Id, 900000);

  state = createCake(state, {
    client: "Club Étudiants Es-Sénia",
    telephone: "0552 88 99 00",
    eventDate: plusJours(today, 3),
    portions: 18,
    recipeId: "recette-eclair",
    productionQty: 18,
    priceCents: 1250000,
    options: [],
    notes: "Retrait Boutique Es-Sénia · 11h",
  });
  state.cakes[2] = { ...state.cakes[2], site: "Boutique-3" };
  state = payCake(state, state.cakes[2].id, 450000);

  const recCroissant = state.recipes.find((r) => r.productId === "demo-croissant")!.id;
  const recPain = state.recipes.find((r) => r.productId === "demo-pain")!.id;
  const recTarte = state.recipes.find((r) => r.productId === "demo-tarte")!.id;
  state = createProduction(state, 24, recCroissant, today);
  state = createProduction(state, 32, "recette-eclair", tomorrow);
  state = createProduction(state, 28, recPain, today);
  state = startProduction(state, state.productions.at(-1)!.id);
  state = createProduction(state, 18, recTarte, today);
  const aFinir = state.productions.at(-1)!;
  state = startProduction(state, aFinir.id);
  state = completeProduction(state, aFinir.id, 18, "TP-DEMO-01", plusJours(today, 7));
  // Mise en production du jour (gâteaux, tartes, viennoiseries) alimentant la boutique aujourd'hui.
  state.dailyProductions = [
    { id: "dp-demo-eclair", date: today, articleId: "eclair", qtyProduced: 24, recordedAt: `${today}T06:30:00Z`, recordedBy: "Labo" },
    { id: "dp-demo-croissant", date: today, articleId: "demo-croissant", qtyProduced: 30, recordedAt: `${today}T06:00:00Z`, recordedBy: "Labo" },
    { id: "dp-demo-pain", date: today, articleId: "demo-pain", qtyProduced: 24, recordedAt: `${today}T06:15:00Z`, recordedBy: "Labo" },
    { id: "dp-demo-tarte", date: today, articleId: "demo-tarte", qtyProduced: 18, recordedAt: `${today}T07:00:00Z`, recordedBy: "Labo" },
  ];
  return state;
}
