export type StarterDzSector = "boulangerie" | "viennoiserie" | "patisserie" | "cake_shop" | "commun";
export type StarterDzActivity = "mixte" | "boulangerie" | "viennoiserie" | "patisserie" | "cake_shop";
export type StarterVatRegime = "ifu_0" | "reel_dz";

export type StarterDzArticle = {
  code: string;
  nom: string;
  niveau: "produit" | "matiere";
  unite: string;
  seuil: number;
  /** Prix final affiché au comptoir (DA). */
  prixDa: number;
  /** Taux de TVA algérien (LF 2026) au régime réel : 0 % (pain/exonéré), 9 % (réduit), 19 % (normal). */
  tvaReel: 0 | 9 | 19;
  secteur: StarterDzSector;
};

export const PACK_PATISSERIE_DZ: StarterDzArticle[] = [
  // Boulangerie algérienne (LF 2026 : pain subventionné exonéré 0 %)
  { code: "PF-BGO", nom: "Baguette ordinaire (subventionnée)", niveau: "produit", unite: "pcs", seuil: 100, prixDa: 10, tvaReel: 0, secteur: "boulangerie" },
  { code: "PF-BAG", nom: "Baguette améliorée / traditionnelle", niveau: "produit", unite: "pcs", seuil: 60, prixDa: 15, tvaReel: 0, secteur: "boulangerie" },
  { code: "PF-PCM", nom: "Pain complet / céréales", niveau: "produit", unite: "pcs", seuil: 20, prixDa: 50, tvaReel: 9, secteur: "boulangerie" },
  { code: "PF-KHD", nom: "Khobz Dar / Pain maison", niveau: "produit", unite: "pcs", seuil: 20, prixDa: 70, tvaReel: 9, secteur: "boulangerie" },
  { code: "PF-MAT", nom: "Matlouh traditionnel", niveau: "produit", unite: "pcs", seuil: 20, prixDa: 60, tvaReel: 9, secteur: "boulangerie" },
  { code: "PF-SND", nom: "Pain sandwich / Burger", niveau: "produit", unite: "pcs", seuil: 30, prixDa: 40, tvaReel: 9, secteur: "boulangerie" },
  // Viennoiserie
  { code: "PF-BRI", nom: "Brioche artisanale", niveau: "produit", unite: "pcs", seuil: 12, prixDa: 160, tvaReel: 19, secteur: "viennoiserie" },
  { code: "PF-CRO", nom: "Croissant au beurre", niveau: "produit", unite: "pcs", seuil: 24, prixDa: 60, tvaReel: 19, secteur: "viennoiserie" },
  { code: "PF-PAC", nom: "Pain au chocolat", niveau: "produit", unite: "pcs", seuil: 24, prixDa: 70, tvaReel: 19, secteur: "viennoiserie" },
  { code: "PF-CHP", nom: "Chausson aux pommes", niveau: "produit", unite: "pcs", seuil: 12, prixDa: 90, tvaReel: 19, secteur: "viennoiserie" },
  // Pâtisserie française & orientale
  { code: "PF-MIL", nom: "Mille-feuille vanille", niveau: "produit", unite: "pcs", seuil: 12, prixDa: 180, tvaReel: 19, secteur: "patisserie" },
  { code: "PF-ECL", nom: "Éclair au chocolat", niveau: "produit", unite: "pcs", seuil: 12, prixDa: 200, tvaReel: 19, secteur: "patisserie" },
  { code: "PF-TAR", nom: "Tartelette fruits", niveau: "produit", unite: "pcs", seuil: 10, prixDa: 240, tvaReel: 19, secteur: "patisserie" },
  { code: "PF-BAK", nom: "Baklawa amandes", niveau: "produit", unite: "kg", seuil: 3, prixDa: 3200, tvaReel: 19, secteur: "patisserie" },
  { code: "PF-MAK", nom: "Makrout el louz / miel", niveau: "produit", unite: "kg", seuil: 4, prixDa: 1800, tvaReel: 19, secteur: "patisserie" },
  { code: "PF-KAL", nom: "Kalb El Louz", niveau: "produit", unite: "pcs", seuil: 20, prixDa: 120, tvaReel: 19, secteur: "patisserie" },
  // Cake Shop & Sur-mesure
  { code: "PF-ANN", nom: "Gâteau anniversaire (10 parts)", niveau: "produit", unite: "pcs", seuil: 2, prixDa: 3800, tvaReel: 19, secteur: "cake_shop" },
  { code: "PF-BEN", nom: "Bento Cake personnalisé", niveau: "produit", unite: "pcs", seuil: 4, prixDa: 1600, tvaReel: 19, secteur: "cake_shop" },
  { code: "PF-CUP", nom: "Boîte 6 Cupcakes décorés", niveau: "produit", unite: "boîte", seuil: 4, prixDa: 1200, tvaReel: 19, secteur: "cake_shop" },
  // Matières premières essentielles algériennes (TVA LF 2026)
  { code: "MP-FSB", nom: "Farine subventionnée (sac 50 kg)", niveau: "matiere", unite: "kg", seuil: 100, prixDa: 20, tvaReel: 0, secteur: "boulangerie" },
  { code: "MP-FAR", nom: "Farine libre T45 / T55 pâtissière", niveau: "matiere", unite: "kg", seuil: 25, prixDa: 95, tvaReel: 9, secteur: "commun" },
  { code: "MP-SEM", nom: "Semoule fine / moyenne / grosse", niveau: "matiere", unite: "kg", seuil: 25, prixDa: 115, tvaReel: 9, secteur: "commun" },
  { code: "MP-LEV", nom: "Levure boulangère fraîche", niveau: "matiere", unite: "kg", seuil: 3, prixDa: 420, tvaReel: 9, secteur: "boulangerie" },
  { code: "MP-AME", nom: "Améliorant pain boulanger", niveau: "matiere", unite: "kg", seuil: 2, prixDa: 1400, tvaReel: 19, secteur: "boulangerie" },
  { code: "MP-BEU", nom: "Beurre de tourage / pâtissier", niveau: "matiere", unite: "kg", seuil: 10, prixDa: 950, tvaReel: 19, secteur: "commun" },
  { code: "MP-SME", nom: "Smen / Beurre clarifié", niveau: "matiere", unite: "kg", seuil: 5, prixDa: 1200, tvaReel: 19, secteur: "patisserie" },
  { code: "MP-SUC", nom: "Sucre cristallisé", niveau: "matiere", unite: "kg", seuil: 15, prixDa: 110, tvaReel: 9, secteur: "commun" },
  { code: "MP-LAI", nom: "Lait entier", niveau: "matiere", unite: "L", seuil: 12, prixDa: 90, tvaReel: 9, secteur: "commun" },
  { code: "MP-OEU", nom: "Œufs frais (plateau 30)", niveau: "matiere", unite: "pcs", seuil: 60, prixDa: 22, tvaReel: 9, secteur: "commun" },
  { code: "MP-AMA", nom: "Amandes blanchies / mondées", niveau: "matiere", unite: "kg", seuil: 5, prixDa: 2050, tvaReel: 19, secteur: "patisserie" },
  { code: "MP-PIS", nom: "Pistaches décortiquées", niveau: "matiere", unite: "kg", seuil: 2, prixDa: 3600, tvaReel: 19, secteur: "patisserie" },
  { code: "MP-MIE", nom: "Miel pur", niveau: "matiere", unite: "kg", seuil: 4, prixDa: 750, tvaReel: 9, secteur: "patisserie" },
  { code: "MP-MAZ", nom: "Eau de fleur d'oranger (Mazhar)", niveau: "matiere", unite: "L", seuil: 4, prixDa: 320, tvaReel: 19, secteur: "patisserie" },
  { code: "MP-CHO", nom: "Chocolat noir pâtissier", niveau: "matiere", unite: "kg", seuil: 4, prixDa: 1800, tvaReel: 19, secteur: "commun" },
  { code: "MP-CRE", nom: "Crème fraîche 35 %", niveau: "matiere", unite: "L", seuil: 6, prixDa: 780, tvaReel: 19, secteur: "commun" },
];

export function filterPackByActivityAndVat(
  activity: StarterDzActivity = "mixte",
  tvaRegime: StarterVatRegime = "ifu_0",
) {
  const items = PACK_PATISSERIE_DZ.filter(
    (item) => activity === "mixte" || item.secteur === "commun" || item.secteur === activity,
  );
  return items.map((item) => {
    const tva = tvaRegime === "ifu_0" ? 0 : item.tvaReel;
    const pvHt = tva > 0 ? Math.round((item.prixDa / (1 + tva / 100)) * 100) / 100 : item.prixDa;
    return { ...item, tva, pvHt };
  });
}
