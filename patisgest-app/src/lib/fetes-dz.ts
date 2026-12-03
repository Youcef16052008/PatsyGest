/**
 * B.3 — Mode « Saison & Fêtes Algériennes » (Ramadan, Aïd El-Fitr, Aïd El-Adha, Mariages).
 * Agrège les plateaux / kg commandés en une liste de courses consolidée pour le marché.
 */

import { normalizeAlgerianPhone } from "./whatsapp.ts";

export type FeteIngredient = {
  nom: string;
  qtyPerUnit: number;
  unite: "g" | "kg" | "ml" | "L" | "pcs";
  prixUnitaireDa: number; // prix par kg, par L ou par pièce selon l'unité de base
};

export type FeteSpecialty = {
  id: string;
  nom: string;
  uniteVente: string;
  prixVenteUniteDa: number;
  saisons: ("ramadan" | "aid_fitr" | "aid_adha" | "mariage")[];
  ingredients: FeteIngredient[];
};

export const FETE_SPECIALTIES: FeteSpecialty[] = [
  {
    id: "fete-baklawa",
    nom: "Baklawa aux amandes (kg)",
    uniteVente: "kg",
    prixVenteUniteDa: 3200,
    saisons: ["aid_fitr", "mariage", "aid_adha"],
    ingredients: [
      { nom: "Amandes blanchies", qtyPerUnit: 550, unite: "g", prixUnitaireDa: 1900 },
      { nom: "Farine pâtissière", qtyPerUnit: 350, unite: "g", prixUnitaireDa: 95 },
      { nom: "Smen / Beurre fondu", qtyPerUnit: 200, unite: "g", prixUnitaireDa: 900 },
      { nom: "Miel pur + eau fleur d’oranger", qtyPerUnit: 350, unite: "g", prixUnitaireDa: 1100 },
      { nom: "Sucre cristallisé", qtyPerUnit: 150, unite: "g", prixUnitaireDa: 110 },
    ],
  },
  {
    id: "fete-makrout-assel",
    nom: "Makrout El Assel / Dattes (kg)",
    uniteVente: "kg",
    prixVenteUniteDa: 1600,
    saisons: ["aid_fitr", "ramadan", "aid_adha"],
    ingredients: [
      { nom: "Semoule moyenne", qtyPerUnit: 600, unite: "g", prixUnitaireDa: 120 },
      { nom: "Pâte de dattes (Ghars)", qtyPerUnit: 350, unite: "g", prixUnitaireDa: 450 },
      { nom: "Smen / Beurre fondu", qtyPerUnit: 200, unite: "g", prixUnitaireDa: 900 },
      { nom: "Miel pur + eau fleur d’oranger", qtyPerUnit: 300, unite: "g", prixUnitaireDa: 1100 },
      { nom: "Huile de friture", qtyPerUnit: 200, unite: "ml", prixUnitaireDa: 160 },
    ],
  },
  {
    id: "fete-makrout-louz",
    nom: "Makrout El Louz (kg)",
    uniteVente: "kg",
    prixVenteUniteDa: 3600,
    saisons: ["aid_fitr", "mariage"],
    ingredients: [
      { nom: "Amandes blanchies", qtyPerUnit: 700, unite: "g", prixUnitaireDa: 1900 },
      { nom: "Sucre cristallisé", qtyPerUnit: 350, unite: "g", prixUnitaireDa: 110 },
      { nom: "Œufs frais", qtyPerUnit: 4, unite: "pcs", prixUnitaireDa: 22 },
      { nom: "Sucre glace", qtyPerUnit: 150, unite: "g", prixUnitaireDa: 160 },
      { nom: "Citron (zeste)", qtyPerUnit: 2, unite: "pcs", prixUnitaireDa: 25 },
    ],
  },
  {
    id: "fete-tcharek",
    nom: "Tcharek Msaker (plateau 50 pcs)",
    uniteVente: "plateau",
    prixVenteUniteDa: 4500,
    saisons: ["aid_fitr", "mariage"],
    ingredients: [
      { nom: "Farine pâtissière", qtyPerUnit: 1.1, unite: "kg", prixUnitaireDa: 95 },
      { nom: "Smen / Beurre fondu", qtyPerUnit: 450, unite: "g", prixUnitaireDa: 900 },
      { nom: "Amandes blanchies", qtyPerUnit: 500, unite: "g", prixUnitaireDa: 1900 },
      { nom: "Sucre glace", qtyPerUnit: 500, unite: "g", prixUnitaireDa: 160 },
      { nom: "Sucre cristallisé", qtyPerUnit: 250, unite: "g", prixUnitaireDa: 110 },
    ],
  },
  {
    id: "fete-kalb-louz",
    nom: "Kalb El Louz (plateau 24 parts)",
    uniteVente: "plateau",
    prixVenteUniteDa: 2800,
    saisons: ["ramadan"],
    ingredients: [
      { nom: "Semoule grosse (Kalb El Louz)", qtyPerUnit: 1.5, unite: "kg", prixUnitaireDa: 140 },
      { nom: "Sucre cristallisé", qtyPerUnit: 1.2, unite: "kg", prixUnitaireDa: 110 },
      { nom: "Amandes blanchies", qtyPerUnit: 250, unite: "g", prixUnitaireDa: 1900 },
      { nom: "Smen / Beurre fondu", qtyPerUnit: 250, unite: "g", prixUnitaireDa: 900 },
    ],
  },
  {
    id: "fete-griwech",
    nom: "Griwech au miel & sésame (kg)",
    uniteVente: "kg",
    prixVenteUniteDa: 1500,
    saisons: ["ramadan", "aid_fitr", "aid_adha"],
    ingredients: [
      { nom: "Farine pâtissière", qtyPerUnit: 650, unite: "g", prixUnitaireDa: 95 },
      { nom: "Beurre / Margarine feuilletage", qtyPerUnit: 180, unite: "g", prixUnitaireDa: 650 },
      { nom: "Miel pur + eau fleur d’oranger", qtyPerUnit: 350, unite: "g", prixUnitaireDa: 1100 },
      { nom: "Graines de sésame", qtyPerUnit: 80, unite: "g", prixUnitaireDa: 750 },
      { nom: "Huile de friture", qtyPerUnit: 250, unite: "ml", prixUnitaireDa: 160 },
    ],
  },
];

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
  const byId = new Map(specialties.map((s) => [s.id, s]));
  const map = new Map<string, FeteMarketLine>();
  let chiffreAffairesEstimeDa = 0;

  for (const [id, rawQty] of Object.entries(quantities)) {
    const qty = Math.max(0, Number(rawQty ?? 0));
    if (!Number.isFinite(qty) || qty <= 0) continue;

    const legacy = LEGACY_FETE_CATALOG[id];
    const modern = byId.get(id);
    if (!legacy && !modern) continue;

    const prixVente = legacy ? legacy.prixVenteDa : modern!.prixVenteUniteDa;
    const ingredients = legacy
      ? legacy.ingredients.map((i) => ({
          nom: i.nom,
          unite: i.unite,
          qteParUnite: i.qteParUnite,
          prixUnitaireDa: i.prixUnitaireDa,
        }))
      : modern!.ingredients.map((i) => ({
          nom: i.nom,
          unite: (i.unite === "g" ? "kg" : i.unite === "ml" ? "L" : i.unite) as "kg" | "L" | "pcs",
          qteParUnite:
            i.unite === "g" || i.unite === "ml" ? i.qtyPerUnit / 1000 : i.qtyPerUnit,
          prixUnitaireDa: i.prixUnitaireDa,
        }));
    chiffreAffairesEstimeDa += qty * prixVente;

    for (const ing of ingredients) {
      const nomCanonique = canonicalMarketIngredientName(ing.nom);
      const key = `${nomCanonique}__${ing.unite}`;
      const prev = map.get(key) ?? {
        nom: nomCanonique,
        quantiteAffichee: "",
        quantiteBase: 0,
        uniteBase: ing.unite,
        coutEstimeDa: 0,
      };
      const addQty = qty * ing.qteParUnite;
      prev.quantiteBase = Math.round((prev.quantiteBase + addQty) * 1000) / 1000;
      prev.coutEstimeDa = Math.round(prev.coutEstimeDa + addQty * ing.prixUnitaireDa);
      map.set(key, prev);
    }
  }

  const lignesMarche = [...map.values()]
    .map((l) => ({
      ...l,
      quantiteAffichee: `${l.uniteBase === "pcs" ? Math.ceil(l.quantiteBase) : Math.round(l.quantiteBase * 100) / 100} ${l.uniteBase}`,
    }))
    .sort((a, b) => b.coutEstimeDa - a.coutEstimeDa);
  const budgetAchatsDa = Math.round(lignesMarche.reduce((s, l) => s + l.coutEstimeDa, 0));
  chiffreAffairesEstimeDa = Math.round(chiffreAffairesEstimeDa);
  const beneficeEstimeDa = Math.round(chiffreAffairesEstimeDa - budgetAchatsDa);

  return {
    lignesMarche,
    budgetAchatsDa,
    chiffreAffairesEstimeDa,
    beneficeEstimeDa,
  };
}

/** Génère un lien WhatsApp (`https://wa.me/213...`) pré-rempli avec la liste d'achats. */
export function whatsappMarketListUrl({
  phone,
  titre,
  plan,
}: {
  phone?: string | null;
  titre: string;
  plan: FeteShoppingListPlan;
}): string {
  const digits = (phone ?? "").replace(/\D/g, "");
  const normalized = digits.startsWith("0") ? `213${digits.slice(1)}` : digits;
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
  const texte = encodeURIComponent(lines.join("\n"));
  return normalized ? `https://wa.me/${normalized}?text=${texte}` : `https://wa.me/?text=${texte}`;
}
