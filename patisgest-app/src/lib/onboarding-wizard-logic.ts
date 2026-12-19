import {
  FAMILY_DEFINITIONS,
  PACK_ORDER,
  resolvePacksSelection,
  type CatalogueLocale,
  type FamilyDefinition,
  type PackCode,
} from "./catalogue-maitre-dz";
import { findWilayaDz, formatWilayaLabel } from "./wilayas-dz";

export type StructureMode = "mono" | "multi";
export type RegimeFiscalOnboarding = "IFU" | "REEL";
export type WizardLocale = "fr" | "ar" | "en";

export type OnboardingWizardInput = {
  nomBoutique: string;
  wilaya: string;
  telephone?: string;
  adresse?: string;
  regimeFiscal: RegimeFiscalOnboarding;
  structureMode: StructureMode;
  metiers: PackCode[];
  excludedFamilies?: string[];
  stockDepart: boolean;
  pinPatron?: string;
  instagramHandle?: string;
  facebookPage?: string;
  nomProprietaire?: string;
  locale?: WizardLocale;
};

export type ValidatedOnboardingPayload = {
  nomBoutique: string;
  wilaya: string;
  wilayaCode: string;
  telephone: string | null;
  adresse: string | null;
  regimeFiscal: RegimeFiscalOnboarding;
  structureMode: StructureMode;
  metiers: PackCode[];
  selectedFamilies: string[] | undefined;
  stockDepart: boolean;
  pinPatron: string | null;
  instagramHandle: string | null;
  facebookPage: string | null;
  nomProprietaire: string | null;
  locale: CatalogueLocale;
};

function isPackCode(value: unknown): value is PackCode {
  return typeof value === "string" && (PACK_ORDER as readonly string[]).includes(value);
}

export function normalizePackCodes(packs: readonly unknown[]): PackCode[] {
  const set = new Set(packs.filter(isPackCode));
  return PACK_ORDER.filter((pack) => set.has(pack));
}

/** Règle métier : PT est une option de PM et PM ne peut pas être seul supprimé. */
export function toggleWizardMetier(
  current: readonly PackCode[],
  code: PackCode,
): PackCode[] {
  const set = new Set(normalizePackCodes(current));
  if (code === "PT") {
    if (set.has("PT")) set.delete("PT");
    else {
      set.add("PM");
      set.add("PT");
    }
    const next = normalizePackCodes([...set]);
    return next.length > 0 ? next : ["PM"];
  }

  if (code === "PM") {
    if (set.has("PM")) {
      set.delete("PM");
      set.delete("PT");
    } else set.add("PM");
    const next = normalizePackCodes([...set]);
    return next.length > 0 ? next : normalizePackCodes(current);
  }

  if (set.has(code)) set.delete(code);
  else set.add(code);
  const next = normalizePackCodes([...set]);
  return next.length > 0 ? next : normalizePackCodes(current);
}

export function getAvailableFamiliesForPacks(
  packs: readonly PackCode[],
): FamilyDefinition[] {
  const normalized = normalizePackCodes(packs);
  return FAMILY_DEFINITIONS.filter((family) =>
    family.packs.some((pack) => normalized.includes(pack)),
  );
}

export function computeActiveSelectedFamilies(
  packs: readonly PackCode[],
  excludedFamilyIds: readonly string[],
): string[] | undefined {
  const available = getAvailableFamiliesForPacks(packs);
  if (available.length === 0) return undefined;
  const excludedSet = new Set(excludedFamilyIds);
  const active = available.map((family) => family.id).filter((id) => !excludedSet.has(id));
  // Une sélection vide réaffiche tout plutôt que de produire un catalogue vide.
  if (active.length === 0) return available.map((family) => family.id);
  return active.length === available.length ? undefined : active;
}

export function toggleFamilyExclusion(
  packs: readonly PackCode[],
  excludedFamilyIds: readonly string[],
  familyId: string,
): string[] {
  const available = getAvailableFamiliesForPacks(packs);
  if (!available.some((family) => family.id === familyId)) return [...excludedFamilyIds];

  const excludedSet = new Set(excludedFamilyIds);
  if (excludedSet.has(familyId)) {
    excludedSet.delete(familyId);
    return [...excludedSet];
  }

  const remainingActive = available.filter(
    (family) => family.id !== familyId && !excludedSet.has(family.id),
  );
  if (remainingActive.length === 0) return [...excludedFamilyIds];
  excludedSet.add(familyId);
  return [...excludedSet];
}

export type OnboardingCatalogPreview = {
  materialsCount: number;
  baseRecipesCount: number;
  productsCount: number;
  recipesTotalCount: number;
  totalUniqueCount: number;
  availableFamilies: FamilyDefinition[];
  activeFamilyIds: string[];
  selectedFamiliesArg: string[] | undefined;
};

export function computeCatalogPreview(
  selectedPacks: readonly PackCode[],
  excludedFamilyIds: readonly string[] = [],
  locale: CatalogueLocale = "fr",
): OnboardingCatalogPreview {
  const validPacks = normalizePackCodes(selectedPacks);
  const safePacks: PackCode[] = validPacks.length > 0 ? validPacks : ["PM"];
  const availableFamilies = getAvailableFamiliesForPacks(safePacks);
  const selectedFamiliesArg = computeActiveSelectedFamilies(safePacks, excludedFamilyIds);
  const activeFamilyIds = selectedFamiliesArg ?? availableFamilies.map((family) => family.id);
  const resolved = resolvePacksSelection(safePacks, selectedFamiliesArg, locale);

  return {
    materialsCount: resolved.stats.materialsCount,
    baseRecipesCount: resolved.stats.baseRecipesCount,
    productsCount: resolved.stats.productsCount,
    recipesTotalCount: resolved.stats.recipesTotalCount,
    totalUniqueCount: resolved.stats.totalUniqueCount,
    availableFamilies,
    activeFamilyIds,
    selectedFamiliesArg,
  };
}

/** En mono-boutique, les transferts inter-sites sont désactivés dès le Jour 1. */
export function resolveOnboardingModulesPolicy(
  structureMode: StructureMode,
): { disabledModules: string[]; enabledModules: string[] } {
  if (structureMode === "mono") {
    return { disabledModules: ["transferts"], enabledModules: [] };
  }
  return { disabledModules: [], enabledModules: ["transferts"] };
}

export function cleanInstagramHandle(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/^@+/, "").slice(0, 80);
  return cleaned.length > 0 ? cleaned : null;
}

export type ValidationResult =
  | { ok: true; data: ValidatedOnboardingPayload }
  | { ok: false; step: 1 | 2 | 3 | 4; error: string };

export function validateOnboardingInput(
  raw: OnboardingWizardInput,
  localeInput: WizardLocale = "fr",
): ValidationResult {
  const locale: WizardLocale = localeInput === "ar" || localeInput === "en" ? localeInput : "fr";
  // Le typage TypeScript ne suffit pas à une Server Action : valider aussi le runtime.
  const source: Partial<OnboardingWizardInput> = raw && typeof raw === "object" ? raw : {};

  const nomBoutique = String(source.nomBoutique ?? "").trim();
  if (nomBoutique.length < 2 || nomBoutique.length > 100) {
    return {
      ok: false,
      step: 1,
      error:
        locale === "ar"
          ? "أدخل اسم المحل (من حرفين إلى 100 حرف)."
          : locale === "en"
            ? "Enter your shop name (2 to 100 characters)."
            : "Entrez le nom de votre boutique (2 à 100 caractères).",
    };
  }

  const wilaya = findWilayaDz(typeof source.wilaya === "string" ? source.wilaya : null);
  if (!wilaya) {
    return {
      ok: false,
      step: 1,
      error:
        locale === "ar"
          ? "اختر الولاية من القائمة."
          : locale === "en"
            ? "Select your wilaya from the list."
            : "Choisissez votre wilaya dans la liste.",
    };
  }

  const telephone = String(source.telephone ?? "").trim().slice(0, 40) || null;
  if (telephone && telephone.replace(/\D/g, "").length < 6) {
    return {
      ok: false,
      step: 1,
      error:
        locale === "ar"
          ? "رقم الهاتف غير مكتمل."
          : locale === "en"
            ? "Phone number looks incomplete."
            : "Le numéro de téléphone semble incomplet.",
    };
  }

  const adresse = String(source.adresse ?? "").trim().slice(0, 200) || null;
  const instagramHandle = cleanInstagramHandle(
    typeof source.instagramHandle === "string" ? source.instagramHandle : null,
  );
  const facebookPage = String(source.facebookPage ?? "").trim().slice(0, 160) || null;
  const nomProprietaire = String(source.nomProprietaire ?? "").trim().slice(0, 100) || null;
  const regimeFiscal: RegimeFiscalOnboarding = source.regimeFiscal === "REEL" ? "REEL" : "IFU";
  const structureMode: StructureMode = source.structureMode === "multi" ? "multi" : "mono";

  const normalizedMetiers = normalizePackCodes(
    Array.isArray(source.metiers) ? source.metiers : [],
  );
  // Un appel direct ne peut pas contourner la règle PT → PM de l'interface.
  const metiers = normalizedMetiers.includes("PT") && !normalizedMetiers.includes("PM")
    ? normalizePackCodes(["PM", ...normalizedMetiers])
    : normalizedMetiers;
  if (metiers.length === 0) {
    return {
      ok: false,
      step: 2,
      error:
        locale === "ar"
          ? "اختر نشاطاً واحداً على الأقل لمحلك."
          : locale === "en"
            ? "Select at least one trade for your shop."
            : "Sélectionnez au moins un métier pour votre boutique.",
    };
  }

  const selectedFamilies = computeActiveSelectedFamilies(
    metiers,
    Array.isArray(source.excludedFamilies)
      ? source.excludedFamilies.filter((id): id is string => typeof id === "string")
      : [],
  );

  const rawPin = String(source.pinPatron ?? "").trim();
  if (rawPin.length > 0 && !/^\d{4,8}$/.test(rawPin)) {
    return {
      ok: false,
      step: 4,
      error:
        locale === "ar"
          ? "الرمز السري يجب أن يتكون من 4 إلى 8 أرقام."
          : locale === "en"
            ? "The owner PIN must be 4 to 8 digits."
            : "Le code PIN patron doit contenir entre 4 et 8 chiffres.",
    };
  }

  return {
    ok: true,
    data: {
      nomBoutique,
      wilaya: formatWilayaLabel(wilaya, "fr"),
      wilayaCode: wilaya.code,
      telephone,
      adresse,
      regimeFiscal,
      structureMode,
      metiers,
      selectedFamilies,
      stockDepart: Boolean(source.stockDepart),
      pinPatron: rawPin.length > 0 ? rawPin : null,
      instagramHandle,
      facebookPage,
      nomProprietaire,
      locale,
    },
  };
}

const FR_COPY = {
  brandTagline: "Assistant d’ouverture de boutique",
  signOut: "Changer de compte",
  stepOf: (step: number) => `Étape ${step} sur 4`,
  steps: {
    1: "Votre boutique",
    2: "Votre métier",
    3: "Catalogue de départ",
    4: "Sécurité & Lancement",
  },
  step1: {
    title: "Parlons de votre boutique",
    subtitle: "Ces 4 informations suffisent pour ouvrir votre espace de travail.",
    shopNameLabel: "Nom de la boutique",
    shopNamePlaceholder: "Ex. Pâtisserie El Yasmine",
    wilayaLabel: "Wilaya",
    wilayaPlaceholder: "Choisir votre wilaya",
    phoneLabel: "Téléphone",
    phonePlaceholder: "Ex. 0550 12 34 56",
    orgLabel: "Organisation",
    monoTitle: "1 seule boutique",
    monoDesc: "Interface épurée pour un point de vente et son atelier.",
    multiTitle: "Plusieurs boutiques",
    multiDesc: "Suivi des transferts entre atelier et points de vente.",
    moreInfoToggle: "Plus d’infos (facultatif)",
    addressLabel: "Adresse",
    addressPlaceholder: "Rue, quartier ou commune",
    instagramLabel: "@Instagram de la boutique",
    instagramPlaceholder: "@votre.patisserie",
    facebookLabel: "Page Facebook",
    facebookPlaceholder: "Nom ou lien de votre page",
    regimeLabel: "Régime fiscal",
    ifuLabel: "Forfait IFU 0 %",
    reelLabel: "Régime Réel",
  },
  step2: {
    title: "Votre métier au quotidien",
    subtitle: "Sélectionnez une ou plusieurs activités pour préparer votre catalogue.",
    patisserieTitle: "Pâtisserie",
    patisserieDesc: "Mille-feuille, tartes, éclairs, entremets et petits gâteaux.",
    tradLabel: "+ Gâteaux Traditionnels Algériens",
    tradExamples: "Baklawa, Makrout, Kalb El Louz, Tcharek…",
    viennoiserieTitle: "Viennoiserie & Salés",
    viennoiserieDesc: "Croissants, pains au chocolat, brioches et salés de comptoir.",
    boulangerieTitle: "Boulangerie",
    boulangerieDesc: "Baguette, pain complet, matlouh, kesra et pains spéciaux.",
    cakeTitle: "Cake Shop & Cake Design",
    cakeDesc: "Layer cakes, gâteaux d’anniversaire, pièces montées et commandes.",
  },
  step3: {
    title: "Votre catalogue de départ",
    subtitle: "Choisissez les familles et comment démarrer votre stock.",
    countSummary: (materials: number, recipes: number) =>
      `${materials} ingrédients + ${recipes} recettes prêts à utiliser (modifiables et supprimables à tout moment)`,
    filterFamiliesToggle: "Filtrer par familles (facultatif)",
    stockModeLabel: "État du stock au démarrage",
    stockReadyTitle: "Démarrer avec mes produits prêts à vendre (stock estimé Jour 1)",
    stockReadyDesc: "Idéal pour encaisser dès aujourd’hui sans tout ressaisir.",
    stockZeroTitle: "Démarrer à stock 0 (je saisirai mes premières factures)",
    stockZeroDesc: "Vos recettes et prix sont prêts ; vos quantités démarrent à zéro.",
    pricesNote:
      "Prix de gros Algérie 2026 indicatifs en DA — modifiables à tout moment.",
  },
  step4: {
    title: "Tout est prêt pour ouvrir",
    subtitle: "Vérifiez votre résumé et sécurisez vos actions sensibles si vous le souhaitez.",
    summaryShop: "Boutique",
    summaryWilaya: "Wilaya",
    summaryTrades: "Métiers",
    summaryCatalog: "Catalogue prêt",
    summaryCatalogValue: (materials: number, recipes: number) =>
      `${materials} ingrédients · ${recipes} recettes`,
    pinLabel: "Code PIN Patron (facultatif)",
    pinPlaceholder: "4 à 8 chiffres",
    pinHelp: "Protège les remises et dépenses de caisse contre les erreurs d’équipe.",
    pinLaterLink: "Configurer plus tard dans Réglages",
    submitCta: "Ouvrir ma boutique",
    submittingCta: "Ouverture de la boutique…",
  },
  nav: { back: "Retour", next: "Continuer" },
};

export type WizardLocaleText = typeof FR_COPY;

export const WIZARD_COPY: Record<WizardLocale, WizardLocaleText> = {
  fr: FR_COPY,
  ar: {
    brandTagline: "مساعد افتتاح المحل",
    signOut: "تغيير الحساب",
    stepOf: (step) => `المرحلة ${step} من 4`,
    steps: {
      1: "محلك",
      2: "نشاطك",
      3: "قائمة البداية",
      4: "الأمان والانطلاق",
    },
    step1: {
      title: "عرّفنا على محلك",
      subtitle: "هذه المعلومات الأربع تكفي لفتح مساحة عملك.",
      shopNameLabel: "اسم المحل",
      shopNamePlaceholder: "مثال: حلويات الياسمين",
      wilayaLabel: "الولاية",
      wilayaPlaceholder: "اختر ولايتك",
      phoneLabel: "رقم الهاتف",
      phonePlaceholder: "مثال: 0550 12 34 56",
      orgLabel: "التنظيم",
      monoTitle: "محل واحد فقط",
      monoDesc: "واجهة بسيطة ومرتبة لنقطة بيع واحدة وورشتها.",
      multiTitle: "عدة محلات",
      multiDesc: "متابعة التحويلات بين الورشة ونقاط البيع.",
      moreInfoToggle: "معلومات إضافية (اختياري)",
      addressLabel: "العنوان",
      addressPlaceholder: "الشارع، الحي أو البلدية",
      instagramLabel: "حساب @Instagram للمحل",
      instagramPlaceholder: "@votre.patisserie",
      facebookLabel: "صفحة فيسبوك",
      facebookPlaceholder: "اسم الصفحة أو رابطها",
      regimeLabel: "النظام الضريبي",
      ifuLabel: "النظام الجزافي 0٪",
      reelLabel: "النظام الحقيقي",
    },
    step2: {
      title: "تخصص محلك اليومي",
      subtitle: "اختر نشاطاً واحداً أو أكثر لتحضير قائمتك تلقائياً.",
      patisserieTitle: "حلويات عصرية",
      patisserieDesc: "ميلفاي، تارت، إكلير، حلويات الكأس والقطع الصغيرة.",
      tradLabel: "+ الحلويات التقليدية الجزائرية",
      tradExamples: "بقلاوة، مقروط، قلب اللوز، تشاراك…",
      viennoiserieTitle: "معجنات ومملحات",
      viennoiserieDesc: "كرواسون، بان أو شوكولا، بريوش ومملحات الطاولة.",
      boulangerieTitle: "مخبز",
      boulangerieDesc: "باغيت، خبز كامل، مطلوع، كسرة وخبز خاص.",
      cakeTitle: "كيك شوب وكيك ديزاين",
      cakeDesc: "لاير كيك، كيكات المناسبات وطلبيات الكيك.",
    },
    step3: {
      title: "قائمة البداية (المخزون والوصفات)",
      subtitle: "اختر العائلات وطريقة انطلاق مخزونك.",
      countSummary: (materials, recipes) =>
        `${materials} مكوّن + ${recipes} وصفة جاهزة للاستعمال (قابلة للتعديل والحذف في أي وقت)`,
      filterFamiliesToggle: "تصفية حسب العائلات (اختياري)",
      stockModeLabel: "حالة المخزون عند البداية",
      stockReadyTitle: "البدء بمنتجات جاهزة للبيع (مخزون تقديري لليوم الأول)",
      stockReadyDesc: "مناسب للبيع من الكاسة فوراً دون إعادة إدخال كل شيء.",
      stockZeroTitle: "البدء بمخزون 0 (سأُدخل فواتيري الأولى)",
      stockZeroDesc: "وصفاتك وأسعارك جاهزة والكميات تبدأ من الصفر.",
      pricesNote:
        "أسعار الجملة في الجزائر 2026 تقديرية بـ دج — وتتحدث تلقائياً عند تسجيل أول وصل شراء.",
    },
    step4: {
      title: "كل شيء جاهز للافتتاح",
      subtitle: "راجع الملخص وأضف رمز حماية اختياري لحفظ أمان الكاسة.",
      summaryShop: "المحل",
      summaryWilaya: "الولاية",
      summaryTrades: "الأنشطة",
      summaryCatalog: "القائمة الجاهزة",
      summaryCatalogValue: (materials, recipes) =>
        `${materials} مكوّن · ${recipes} وصفة`,
      pinLabel: "الرمز السري لصاحب المحل (اختياري)",
      pinPlaceholder: "من 4 إلى 8 أرقام",
      pinHelp: "يحمي التخفيضات ومصاريف الكاسة من أخطاء الفريق.",
      pinLaterLink: "يمكن ضبطه لاحقاً في الإعدادات",
      submitCta: "افتتاح محلي",
      submittingCta: "جارٍ تجهيز محلك…",
    },
    nav: { back: "رجوع", next: "متابعة" },
  },
  en: {
    brandTagline: "Shop opening assistant",
    signOut: "Switch account",
    stepOf: (step) => `Step ${step} of 4`,
    steps: {
      1: "Your shop",
      2: "Your trade",
      3: "Starter catalog",
      4: "Security & Launch",
    },
    step1: {
      title: "Tell us about your shop",
      subtitle: "These 4 details are enough to open your workspace.",
      shopNameLabel: "Shop name",
      shopNamePlaceholder: "e.g. Pâtisserie El Yasmine",
      wilayaLabel: "Wilaya",
      wilayaPlaceholder: "Choose your wilaya",
      phoneLabel: "Phone",
      phonePlaceholder: "e.g. 0550 12 34 56",
      orgLabel: "Setup",
      monoTitle: "1 single shop",
      monoDesc: "Clean, focused interface for one shop and its kitchen.",
      multiTitle: "Multiple shops",
      multiDesc: "Track transfers between your kitchen and retail counters.",
      moreInfoToggle: "More details (optional)",
      addressLabel: "Address",
      addressPlaceholder: "Street, district or city",
      instagramLabel: "Shop @Instagram",
      instagramPlaceholder: "@your.bakery",
      facebookLabel: "Facebook page",
      facebookPlaceholder: "Page name or link",
      regimeLabel: "Tax regime",
      ifuLabel: "Flat-rate IFU 0%",
      reelLabel: "Standard Regime",
    },
    step2: {
      title: "Your daily craft",
      subtitle: "Select one or more specialties to prepare your catalog.",
      patisserieTitle: "Pastry Shop",
      patisserieDesc: "Mille-feuille, tarts, éclairs, entremets and counter pastries.",
      tradLabel: "+ Traditional Algerian Sweets",
      tradExamples: "Baklawa, Makrout, Kalb El Louz, Tcharek…",
      viennoiserieTitle: "Viennoiserie & Savory",
      viennoiserieDesc: "Croissants, pain au chocolat, brioches and savory snacks.",
      boulangerieTitle: "Bakery",
      boulangerieDesc: "Baguettes, whole-grain bread, matlouh, kesra and loaves.",
      cakeTitle: "Cake Shop & Cake Design",
      cakeDesc: "Layer cakes, birthday cakes, wedding tiers and custom orders.",
    },
    step3: {
      title: "Your starter catalog",
      subtitle: "Choose families and how you want your Day-1 inventory set up.",
      countSummary: (materials, recipes) =>
        `${materials} ingredients + ${recipes} recipes ready to use (editable and removable anytime)`,
      filterFamiliesToggle: "Filter by families (optional)",
      stockModeLabel: "Starting inventory mode",
      stockReadyTitle: "Start with ready-to-sell products (estimated Day-1 stock)",
      stockReadyDesc: "Start ringing up sales right away without manual setup.",
      stockZeroTitle: "Start at 0 stock (I will enter my first supplier invoices)",
      stockZeroDesc: "Your recipes and prices are loaded; quantities start at zero.",
      pricesNote:
        "Estimated Algeria 2026 wholesale prices in DA — editable at any time.",
    },
    step4: {
      title: "Everything is ready to open",
      subtitle: "Review your summary and optionally protect register actions with an owner PIN.",
      summaryShop: "Shop",
      summaryWilaya: "Wilaya",
      summaryTrades: "Trades",
      summaryCatalog: "Ready catalog",
      summaryCatalogValue: (materials, recipes) =>
        `${materials} ingredients · ${recipes} recipes`,
      pinLabel: "Owner PIN code (optional)",
      pinPlaceholder: "4 to 8 digits",
      pinHelp: "Protects register discounts and cash payouts against staff mistakes.",
      pinLaterLink: "Set up later in Settings",
      submitCta: "Open my shop",
      submittingCta: "Opening your shop…",
    },
    nav: { back: "Back", next: "Continue" },
  },
};
