/**
 * Guide Étape 7 — « Fêtes & Ramadan » : 12 spécialités algériennes authentiques
 * pré-tarifiées (DA 2025–2026), simulateur financier complet (matières + MO +
 * boîtes + gaz/huile), comparaison « En stock vs Reste à acheter » et export
 * presse-papier / WhatsApp.
 *
 * Les prix sont des repères de marché pour devis rapides — pas un barème officiel.
 */

import { normalizeAlgerianPhone } from "./whatsapp.ts";

export type FeteIngredient = {
  nom: string;
  qtyPerUnit: number;
  unite: "g" | "kg" | "ml" | "L" | "pcs";
  prixUnitaireDa: number; // prix par kg, par L ou par pièce selon l'unité de base
};

export type FeteOccasion = {
  id: "ramadan" | "aid_fitr" | "aid_adha" | "mariage" | "anniversaire" | "fete_entreprise";
  label: string;
  description: string;
};

export const FETE_OCCASIONS: readonly FeteOccasion[] = [
  { id: "ramadan", label: "Ramadan", description: "Dattes, makrout, griwech, tcharek — les incontournables de la table Ramadan." },
  { id: "aid_fitr", label: "Aïd El-Fitr", description: "Baklawa, kalb el louz, cornes de gazelle — le plateau de l'Aïd." },
  { id: "aid_adha", label: "Aïd El-Adha", description: "Gâteaux salés et sucrés pour les journées de l'Aïd." },
  { id: "mariage", label: "Mariages & Fiançailles", description: "Pièces montées, baklawa luxe, tourtes — prestations sur commande." },
  { id: "anniversaire", label: "Anniversaires", description: "Number cakes, entremets, cupcakes — commandes à la pièce." },
  { id: "fete_entreprise", label: "Fêtes d'entreprise", description: "Plateaux buffet, mini-pâtisseries, coffrets — quantités professionnelles." },
];

export type FeteSpecialty = {
  id: string;
  nom: string;
  uniteVente: string;
  prixVenteUniteDa: number;
  /** Prix matière estimé par unité de vente (DA). */
  coutMatiereUniteDa: number;
  /** Main-d'œuvre estimée par unité de vente (DA). */
  mainOeuvreUniteDa: number;
  saisons: ("ramadan" | "aid_fitr" | "aid_adha" | "mariage" | "anniversaire" | "fete_entreprise")[];
  ingredients: FeteIngredient[];
};

/** 12 spécialités algériennes authentiques, tarifées DA 2025–2026 (repères marché). */
export const FETE_SPECIALTIES: FeteSpecialty[] = [
  {
    id: "fete-baklawa",
    nom: "Baklawa Amandes",
    uniteVente: "kg",
    prixVenteUniteDa: 4200,
    coutMatiereUniteDa: 3050,
    mainOeuvreUniteDa: 450,
    saisons: ["aid_fitr", "mariage", "aid_adha", "ramadan"],
    ingredients: [
      { nom: "Amandes mondées", qtyPerUnit: 750, unite: "g", prixUnitaireDa: 2600 },
      { nom: "Farine pâtissière", qtyPerUnit: 350, unite: "g", prixUnitaireDa: 95 },
      { nom: "Beurre", qtyPerUnit: 200, unite: "g", prixUnitaireDa: 1400 },
      { nom: "Miel", qtyPerUnit: 350, unite: "g", prixUnitaireDa: 2200 },
      { nom: "Sucre", qtyPerUnit: 150, unite: "g", prixUnitaireDa: 110 },
    ],
  },
  {
    id: "fete-kalb-el-louz",
    nom: "Kalb El Louz",
    uniteVente: "kg",
    prixVenteUniteDa: 3400,
    coutMatiereUniteDa: 1950,
    mainOeuvreUniteDa: 400,
    saisons: ["ramadan", "aid_fitr", "mariage"],
    ingredients: [
      { nom: "Semoule grosse", qtyPerUnit: 700, unite: "g", prixUnitaireDa: 140 },
      { nom: "Sucre", qtyPerUnit: 600, unite: "g", prixUnitaireDa: 110 },
      { nom: "Amandes mondées", qtyPerUnit: 500, unite: "g", prixUnitaireDa: 2600 },
      { nom: "Beurre", qtyPerUnit: 250, unite: "g", prixUnitaireDa: 1400 },
      { nom: "Eau de fleur d'oranger", qtyPerUnit: 60, unite: "ml", prixUnitaireDa: 1800 },
    ],
  },
  {
    id: "fete-makrout-assel",
    nom: "Makrout El Assel",
    uniteVente: "kg",
    prixVenteUniteDa: 1800,
    coutMatiereUniteDa: 950,
    mainOeuvreUniteDa: 300,
    saisons: ["ramadan", "aid_fitr", "aid_adha"],
    ingredients: [
      { nom: "Semoule moyenne", qtyPerUnit: 600, unite: "g", prixUnitaireDa: 120 },
      { nom: "Pâte de dattes", qtyPerUnit: 350, unite: "g", prixUnitaireDa: 900 },
      { nom: "Beurre", qtyPerUnit: 150, unite: "g", prixUnitaireDa: 1400 },
      { nom: "Miel", qtyPerUnit: 300, unite: "g", prixUnitaireDa: 2200 },
      { nom: "Huile de friture", qtyPerUnit: 200, unite: "ml", prixUnitaireDa: 220 },
    ],
  },
  {
    id: "fete-tcharek",
    nom: "Tcharek (plateau 50 pcs)",
    uniteVente: "plateau",
    prixVenteUniteDa: 4800,
    coutMatiereUniteDa: 2600,
    mainOeuvreUniteDa: 900,
    saisons: ["ramadan", "aid_fitr", "mariage"],
    ingredients: [
      { nom: "Farine pâtissière", qtyPerUnit: 1.1, unite: "kg", prixUnitaireDa: 95 },
      { nom: "Beurre", qtyPerUnit: 450, unite: "g", prixUnitaireDa: 1400 },
      { nom: "Amandes mondées", qtyPerUnit: 500, unite: "g", prixUnitaireDa: 2600 },
      { nom: "Sucre glace", qtyPerUnit: 500, unite: "g", prixUnitaireDa: 160 },
      { nom: "Sucre", qtyPerUnit: 250, unite: "g", prixUnitaireDa: 110 },
    ],
  },
  {
    id: "fete-cornes-gazelle",
    nom: "Cornes de gazelle (kg)",
    uniteVente: "kg",
    prixVenteUniteDa: 3600,
    coutMatiereUniteDa: 2150,
    mainOeuvreUniteDa: 600,
    saisons: ["aid_fitr", "mariage", "ramadan"],
    ingredients: [
      { nom: "Farine pâtissière", qtyPerUnit: 400, unite: "g", prixUnitaireDa: 95 },
      { nom: "Amandes mondées", qtyPerUnit: 600, unite: "g", prixUnitaireDa: 2600 },
      { nom: "Sucre glace", qtyPerUnit: 350, unite: "g", prixUnitaireDa: 160 },
      { nom: "Beurre", qtyPerUnit: 150, unite: "g", prixUnitaireDa: 1400 },
      { nom: "Eau de fleur d'oranger", qtyPerUnit: 50, unite: "ml", prixUnitaireDa: 1800 },
    ],
  },
  {
    id: "fete-griwech",
    nom: "Griwech au miel & sésame (kg)",
    uniteVente: "kg",
    prixVenteUniteDa: 1700,
    coutMatiereUniteDa: 900,
    mainOeuvreUniteDa: 350,
    saisons: ["ramadan", "aid_fitr", "aid_adha"],
    ingredients: [
      { nom: "Farine pâtissière", qtyPerUnit: 650, unite: "g", prixUnitaireDa: 95 },
      { nom: "Beurre", qtyPerUnit: 180, unite: "g", prixUnitaireDa: 1400 },
      { nom: "Miel", qtyPerUnit: 350, unite: "g", prixUnitaireDa: 2200 },
      { nom: "Graines de sésame", qtyPerUnit: 80, unite: "g", prixUnitaireDa: 1200 },
      { nom: "Huile de friture", qtyPerUnit: 250, unite: "ml", prixUnitaireDa: 220 },
    ],
  },
  {
    id: "fete-zlab",
    nom: "Zlab / Tfital (plateau 30 pcs)",
    uniteVente: "plateau",
    prixVenteUniteDa: 3200,
    coutMatiereUniteDa: 1500,
    mainOeuvreUniteDa: 700,
    saisons: ["ramadan", "aid_fitr"],
    ingredients: [
      { nom: "Farine pâtissière", qtyPerUnit: 900, unite: "g", prixUnitaireDa: 95 },
      { nom: "Œufs", qtyPerUnit: 12, unite: "pcs", prixUnitaireDa: 45 },
      { nom: "Sucre", qtyPerUnit: 500, unite: "g", prixUnitaireDa: 110 },
      { nom: "Levure chimique", qtyPerUnit: 40, unite: "g", prixUnitaireDa: 400 },
      { nom: "Huile de friture", qtyPerUnit: 700, unite: "ml", prixUnitaireDa: 220 },
    ],
  },
  {
    id: "fete-mhajeb",
    nom: "Mhajeb / Ghorayeb amandes (kg)",
    uniteVente: "kg",
    prixVenteUniteDa: 3300,
    coutMatiereUniteDa: 1900,
    mainOeuvreUniteDa: 500,
    saisons: ["ramadan", "aid_fitr", "mariage"],
    ingredients: [
      { nom: "Amandes mondées", qtyPerUnit: 500, unite: "g", prixUnitaireDa: 2600 },
      { nom: "Sucre glace", qtyPerUnit: 300, unite: "g", prixUnitaireDa: 160 },
      { nom: "Blancs d'œufs", qtyPerUnit: 6, unite: "pcs", prixUnitaireDa: 50 },
      { nom: "Eau de fleur d'oranger", qtyPerUnit: 40, unite: "ml", prixUnitaireDa: 1800 },
    ],
  },
  {
    id: "fete-dattes-chocolat",
    nom: "Dattes fourrées chocolat (plateau 25 pcs)",
    uniteVente: "plateau",
    prixVenteUniteDa: 4200,
    coutMatiereUniteDa: 2300,
    mainOeuvreUniteDa: 600,
    saisons: ["ramadan", "aid_fitr", "fete_entreprise", "mariage"],
    ingredients: [
      { nom: "Dattes Majhoul / Ghars", qtyPerUnit: 1.2, unite: "kg", prixUnitaireDa: 1300 },
      { nom: "Chocolat noir", qtyPerUnit: 600, unite: "g", prixUnitaireDa: 2400 },
      { nom: "Amandes mondées", qtyPerUnit: 300, unite: "g", prixUnitaireDa: 2600 },
      { nom: "Beurre", qtyPerUnit: 100, unite: "g", prixUnitaireDa: 1400 },
    ],
  },
  {
    id: "fete-bambaloni",
    nom: "Bambaloni (plateau 24 pcs)",
    uniteVente: "plateau",
    prixVenteUniteDa: 3600,
    coutMatiereUniteDa: 1700,
    mainOeuvreUniteDa: 800,
    saisons: ["aid_fitr", "ramadan", "anniversaire", "fete_entreprise"],
    ingredients: [
      { nom: "Farine pâtissière", qtyPerUnit: 800, unite: "g", prixUnitaireDa: 95 },
      { nom: "Levure boulangère", qtyPerUnit: 30, unite: "g", prixUnitaireDa: 600 },
      { nom: "Sucre", qtyPerUnit: 250, unite: "g", prixUnitaireDa: 110 },
      { nom: "Œufs", qtyPerUnit: 4, unite: "pcs", prixUnitaireDa: 45 },
      { nom: "Huile de friture", qtyPerUnit: 600, unite: "ml", prixUnitaireDa: 220 },
    ],
  },
  {
    id: "fete-tourte-aux-amandes",
    nom: "Tourte aux amandes (pièce 8 parts)",
    uniteVente: "pièce",
    prixVenteUniteDa: 2800,
    coutMatiereUniteDa: 1500,
    mainOeuvreUniteDa: 450,
    saisons: ["mariage", "anniversaire", "aid_fitr"],
    ingredients: [
      { nom: "Farine pâtissière", qtyPerUnit: 300, unite: "g", prixUnitaireDa: 95 },
      { nom: "Amandes mondées", qtyPerUnit: 400, unite: "g", prixUnitaireDa: 2600 },
      { nom: "Sucre", qtyPerUnit: 250, unite: "g", prixUnitaireDa: 110 },
      { nom: "Œufs", qtyPerUnit: 4, unite: "pcs", prixUnitaireDa: 45 },
      { nom: "Beurre", qtyPerUnit: 150, unite: "g", prixUnitaireDa: 1400 },
    ],
  },
  {
    id: "fete-kaab-el-ghazal",
    nom: "Kaab El Ghazal (plateau 20 pcs)",
    uniteVente: "plateau",
    prixVenteUniteDa: 4500,
    coutMatiereUniteDa: 2500,
    mainOeuvreUniteDa: 850,
    saisons: ["mariage", "aid_fitr", "anniversaire"],
    ingredients: [
      { nom: "Farine pâtissière", qtyPerUnit: 700, unite: "g", prixUnitaireDa: 95 },
      { nom: "Beurre", qtyPerUnit: 500, unite: "g", prixUnitaireDa: 1400 },
      { nom: "Amandes mondées", qtyPerUnit: 350, unite: "g", prixUnitaireDa: 2600 },
      { nom: "Sucre glace", qtyPerUnit: 300, unite: "g", prixUnitaireDa: 160 },
      { nom: "Eau de fleur d'oranger", qtyPerUnit: 60, unite: "ml", prixUnitaireDa: 1800 },
    ],
  },
];

/* ── Simulateur financier & comparaison stock (guide Étape 7) ──────────────── */

export type FeteStockSnapshot = Record<string, { enStock: number; unite: string }>;

export type FetePlanLine = {
  specialiteId: string;
  nom: string;
  quantite: number;
  uniteVente: string;
  prixVenteUniteDa: number;
  totalVenteDa: number;
};

export type FeteIngredientResult = {
  nom: string;
  unite: string;
  besoinTotal: number;
  enStock: number;
  aAcheter: number;
  coutTotalDa: number;
  coutAchatDa: number;
};

export type FeteFinancialResult = {
  lignes: FetePlanLine[];
  ingredients: FeteIngredientResult[];
  totalMatieresDa: number;
  totalMainOeuvreDa: number;
  totalBoitesDa: number;
  totalGazHuileDa: number;
  coutCompletDa: number;
  chiffreAffairesDa: number;
  beneficeNetDa: number;
  margePct: number | null;
};

export type FetePlanInput = { specialiteId: string; quantite: number };

const BOITE_PAR_UNITE_DA = 120;
const GAZ_HUILE_PAR_UNITE_DA = 90;

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

function toBase(unite: "g" | "kg" | "ml" | "L" | "pcs"): { base: "kg" | "L" | "pcs"; factor: number } {
  if (unite === "g") return { base: "kg", factor: 0.001 };
  if (unite === "kg") return { base: "kg", factor: 1 };
  if (unite === "ml") return { base: "L", factor: 0.001 };
  if (unite === "L") return { base: "L", factor: 1 };
  return { base: "pcs", factor: 1 };
}

/**
 * Simulateur financier complet (guide Étape 7) : matières + MO + boîtes +
 * gaz/huile, comparaison « En stock vs Reste à acheter » à partir d'un
 * instantané du stock (nom d'article → { enStock, unite }).
 */
export function computeFeteFinancials(
  plan: readonly FetePlanInput[],
  stockSnapshot: FeteStockSnapshot = {},
  options: { prixMOHoraireDa?: number; moMinutesParUnite?: number } = {},
  specialties: readonly FeteSpecialty[] = FETE_SPECIALTIES,
): FeteFinancialResult {
  const prixMO = options.prixMOHoraireDa ?? 450;
  const moMinutes = options.moMinutesParUnite ?? 40;

  const lignes: FetePlanLine[] = [];
  const agg = new Map<string, { besoin: number; base: "kg" | "L" | "pcs"; prix: number }>();
  let totalMatieres = 0;
  let totalMO = 0;
  let totalBoites = 0;
  let totalGazHuile = 0;
  let chiffre = 0;

  for (const line of plan) {
    const spec = specialties.find((s) => s.id === line.specialiteId);
    if (!spec) continue;
    const qty = Math.max(0, Number(line.quantite) || 0);
    if (qty <= 0) continue;
    lignes.push({
      specialiteId: spec.id,
      nom: spec.nom,
      quantite: qty,
      uniteVente: spec.uniteVente,
      prixVenteUniteDa: spec.prixVenteUniteDa,
      totalVenteDa: round2(qty * spec.prixVenteUniteDa),
    });
    chiffre += qty * spec.prixVenteUniteDa;
    totalMO += qty * ((prixMO * moMinutes) / 60);
    totalBoites += qty * BOITE_PAR_UNITE_DA;
    totalGazHuile += qty * GAZ_HUILE_PAR_UNITE_DA;
    for (const ing of spec.ingredients) {
      const { base, factor } = toBase(ing.unite);
      const besoin = qty * ing.qtyPerUnit * factor;
      const key = `${ing.nom}|${base}`;
      const prev = agg.get(key);
      if (prev) prev.besoin += besoin;
      else agg.set(key, { besoin, base, prix: ing.prixUnitaireDa });
    }
    totalMatieres += qty * spec.coutMatiereUniteDa;
  }

  const ingredients: FeteIngredientResult[] = [];
  let coutAchat = 0;
  for (const [key, value] of agg) {
    const [nom] = key.split("|");
    const snapshotEntry = Object.entries(stockSnapshot).find(([stockNom]) =>
      stockNom.trim().toLowerCase() === nom.trim().toLowerCase(),
    );
    const enStockBrut = snapshotEntry?.[1]?.enStock ?? 0;
    let enStock = enStockBrut;
    if (snapshotEntry && snapshotEntry[1].unite === "g") enStock = enStockBrut / 1000;
    if (snapshotEntry && snapshotEntry[1].unite === "ml") enStock = enStockBrut / 1000;
    const aAcheter = Math.max(0, round2(value.besoin - enStock));
    const coutLigne = round2(value.besoin * value.prix);
    const coutAchatLigne = round2(aAcheter * value.prix);
    coutAchat += coutAchatLigne;
    ingredients.push({
      nom,
      unite: value.base,
      besoinTotal: round2(value.besoin),
      enStock: round2(Math.min(enStock, value.besoin)),
      aAcheter,
      coutTotalDa: coutLigne,
      coutAchatDa: coutAchatLigne,
    });
  }
  ingredients.sort((a, b) => b.coutAchatDa - a.coutAchatDa);

  const coutComplet = round2(totalMatieres + totalMO + totalBoites + totalGazHuile);
  const benefice = round2(chiffre - coutComplet);
  return {
    lignes,
    ingredients,
    totalMatieresDa: round2(totalMatieres),
    totalMainOeuvreDa: round2(totalMO),
    totalBoitesDa: round2(totalBoites),
    totalGazHuileDa: round2(totalGazHuile),
    coutCompletDa: coutComplet,
    chiffreAffairesDa: round2(chiffre),
    beneficeNetDa: benefice,
    margePct: chiffre > 0 ? round2((benefice / chiffre) * 100) : null,
  };
}

/** Liste de courses consolidée (historique) — conservée pour compatibilité. */
export type FeteMarketLine = {
  nom: string;
  quantiteAffichee: string;
  quantiteBase: number;
  uniteBase: "kg" | "L" | "pcs";
  coutEstimeDa: number;
};

export type FeteShoppingListPlan = {
  lignesMarche: FeteMarketLine[];
  budgetAchatsDa: number;
  chiffreAffairesEstimeDa: number;
  beneficeEstimeDa: number;
};

/** Alias historique conservé pour les appelants existants. */
export type FeteShoppingPlan = FeteShoppingListPlan;

const LEGACY_FETE_CATALOG: Record<
  string,
  {
    prixVenteDa: number;
    ingredients: readonly { nom: string; unite: "kg" | "L" | "pcs"; qteParUnite: number; prixUnitaireDa: number }[];
  }
> = {
  "fete-baklawa": {
    prixVenteDa: 3200,
    ingredients: [
      { nom: "Amandes mondées", unite: "kg", qteParUnite: 0.45, prixUnitaireDa: 2050 },
      { nom: "Farine pâtissière", unite: "kg", qteParUnite: 0.3, prixUnitaireDa: 95 },
      { nom: "Smen / Beurre clarifié", unite: "kg", qteParUnite: 0.15, prixUnitaireDa: 1200 },
      { nom: "Miel", unite: "kg", qteParUnite: 0.35, prixUnitaireDa: 680 },
      { nom: "Sucre semoule", unite: "kg", qteParUnite: 0.12, prixUnitaireDa: 115 },
    ],
  },
  "fete-makrout-assel": {
    prixVenteDa: 1600,
    ingredients: [
      { nom: "Semoule moyenne", unite: "kg", qteParUnite: 0.55, prixUnitaireDa: 115 },
      { nom: "Pâte de dattes (Ghars)", unite: "kg", qteParUnite: 0.32, prixUnitaireDa: 480 },
      { nom: "Smen / Beurre fondu", unite: "kg", qteParUnite: 0.18, prixUnitaireDa: 1200 },
      { nom: "Miel", unite: "kg", qteParUnite: 0.3, prixUnitaireDa: 420 },
      { nom: "Huile de friture", unite: "L", qteParUnite: 0.2, prixUnitaireDa: 170 },
    ],
  },
};

function canonicalMarketIngredientName(nom: string): string {
  const lower = nom.toLowerCase();
  if (lower.startsWith("miel")) return "Miel";
  return nom;
}

/**
 * Calcule la liste consolidée de marché pour les fêtes algériennes (API rétrocompatible
 * prenant en charge les identifiants `fete-*` historiques ainsi que `FETE_SPECIALTIES`).
 */
export function computeFetesShoppingList(
  quantities: Record<string, number>,
  specialties: FeteSpecialty[] = FETE_SPECIALTIES,
): FeteShoppingListPlan {
  const modernIds = new Set(specialties.map((s) => s.id));
  const modernQuantities = Object.entries(quantities)
    .filter(([id]) => modernIds.has(id))
    .map(([specialiteId, quantite]) => ({ specialiteId, quantite: Number(quantite) || 0 }));
  const plan = computeFeteFinancials(modernQuantities, {}, {}, specialties);
  const lines = new Map<string, FeteMarketLine>();
  for (const ingredient of plan.ingredients) {
    lines.set(`${ingredient.nom}|${ingredient.unite}`, {
      nom: ingredient.nom,
      quantiteAffichee: `${ingredient.besoinTotal} ${ingredient.unite}`,
      quantiteBase: ingredient.besoinTotal,
      uniteBase: ingredient.unite as "kg" | "L" | "pcs",
      coutEstimeDa: ingredient.coutTotalDa,
    });
  }

  let chiffreAffaires = plan.chiffreAffairesDa;
  let benefice = plan.beneficeNetDa;

  // Les identifiants des anciens plateaux restent acceptés lorsqu'ils ne font
  // pas partie du catalogue moderne, sans écraser les tarifs 2025–2026.
  for (const [id, rawQty] of Object.entries(quantities)) {
    if (modernIds.has(id)) continue;
    const legacy = LEGACY_FETE_CATALOG[id];
    const qty = Number(rawQty);
    if (!legacy || !Number.isFinite(qty) || qty <= 0) continue;
    chiffreAffaires += qty * legacy.prixVenteDa;
    let legacyCost = 0;
    for (const ingredient of legacy.ingredients) {
      const nom = canonicalMarketIngredientName(ingredient.nom);
      const key = `${nom}|${ingredient.unite}`;
      const quantite = qty * ingredient.qteParUnite;
      const cout = quantite * ingredient.prixUnitaireDa;
      const previous = lines.get(key);
      if (previous) {
        previous.quantiteBase = Math.round((previous.quantiteBase + quantite) * 1000) / 1000;
        previous.coutEstimeDa = Math.round(previous.coutEstimeDa + cout);
      } else {
        lines.set(key, {
          nom,
          quantiteAffichee: "",
          quantiteBase: Math.round(quantite * 1000) / 1000,
          uniteBase: ingredient.unite,
          coutEstimeDa: Math.round(cout),
        });
      }
      legacyCost += cout;
    }
    benefice += qty * legacy.prixVenteDa - legacyCost;
  }

  const lignesMarche = [...lines.values()]
    .map((line) => ({
      ...line,
      quantiteAffichee: `${line.uniteBase === "pcs" ? Math.ceil(line.quantiteBase) : Math.round(line.quantiteBase * 100) / 100} ${line.uniteBase}`,
    }))
    .sort((a, b) => b.coutEstimeDa - a.coutEstimeDa);
  const budgetAchatsDa = Math.round(lignesMarche.reduce((sum, line) => sum + line.coutEstimeDa, 0));

  return {
    lignesMarche,
    budgetAchatsDa,
    chiffreAffairesEstimeDa: Math.round(chiffreAffaires),
    beneficeEstimeDa: Math.round(benefice),
  };
}

/** Texte presse-papier de la liste de courses (guide Étape 7). */
export function formatMarketListText(result: FeteFinancialResult): string {
  const fmt = (n: number) => `${new Intl.NumberFormat("fr-DZ").format(Math.round(n))} DA`;
  const lines: string[] = ["*Liste de courses — Fêtes & Ramadan (PâtisGest)*", ""];
  if (result.lignes.length) {
    lines.push("*Commandes :*", ...result.lignes.map((l) => `• ${l.nom} : ${l.quantite} ${l.uniteVente} (${fmt(l.totalVenteDa)})`), "");
  }
  lines.push("*Ingrédients : à acheter / en stock*", ...result.ingredients.map((i) => `• ${i.nom} : besoin ${i.besoinTotal} ${i.unite} — en stock ${i.enStock} ${i.unite} — à acheter ${i.aAcheter} ${i.unite} (~${fmt(i.coutAchatDa)})`));
  lines.push(
    "",
    `*Matières :* ${fmt(result.totalMatieresDa)}`,
    `*Main-d'œuvre :* ${fmt(result.totalMainOeuvreDa)}`,
    `*Boîtes :* ${fmt(result.totalBoitesDa)}`,
    `*Gaz / huile :* ${fmt(result.totalGazHuileDa)}`,
    `*Chiffre d'affaires estimé :* ${fmt(result.chiffreAffairesDa)}`,
    `*Bénéfice net estimé :* ${fmt(result.beneficeNetDa)}`,
  );
  return lines.join("\n");
}

/** Génère un lien WhatsApp pré-rempli avec la liste d'achats consolidée. */
export function whatsappMarketListUrl({
  phone,
  titre,
  plan,
}: {
  phone?: string | null;
  titre: string;
  plan: FeteShoppingListPlan;
}): string {
  const normalized = normalizeAlgerianPhone(phone ?? "");
  const lines = [
    `PâtisGest — Liste d'achats (${titre})`,
    ...plan.lignesMarche.map(
      (l) => `• ${l.nom} : ${l.quantiteBase} ${l.uniteBase} (~${l.coutEstimeDa.toLocaleString("fr-DZ")} DA)`,
    ),
    "",
    `Budget achats estimé : ${plan.budgetAchatsDa.toLocaleString("fr-DZ")} DA`,
    `CA estimé : ${plan.chiffreAffairesEstimeDa.toLocaleString("fr-DZ")} DA`,
    `Bénéfice estimé : ${plan.beneficeEstimeDa.toLocaleString("fr-DZ")} DA`,
  ];
  return whatsappTextUrl(lines.join("\n"), normalized);
}

/** URL WhatsApp prête pour la liste de courses formatée (guide Étape 7). */
export function whatsappTextUrl(text: string, phone?: string | null): string {
  const num = normalizeAlgerianPhone(phone ?? "");
  const encoded = encodeURIComponent(text);
  return num ? `https://wa.me/${num}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
}