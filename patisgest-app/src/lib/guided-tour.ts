import type { Locale } from "./i18n.ts";
import type { CleOnboarding, CompteursOnboarding } from "./onboarding.ts";
import type { Role } from "./permissions.ts";

export type LocalizedCopy = {
  fr: string;
  ar: string;
  en: string;
};

export type TourStep = {
  id: string;
  target: string;
  title: LocalizedCopy;
  /** Strictly under 2 sentences (1 concise instruction). */
  description: LocalizedCopy;
  actionHint?: "click" | "look";
};

export type RoleGuideCardStep = {
  id: string;
  title: LocalizedCopy;
  /** Strictly under 2 sentences. */
  subtitle: LocalizedCopy;
  href: string;
  flow: readonly [LocalizedCopy, LocalizedCopy, LocalizedCopy];
};

export function pickCopy(copy: LocalizedCopy, locale: Locale): string {
  if (locale === "ar") return copy.ar;
  if (locale === "en") return copy.en;
  return copy.fr;
}

/**
 * Counts sentences in a text (splitting on `.`, `!`, `?`, `؟`).
 * Used by automated tests to guarantee every tour instruction is strictly < 2 phrases.
 */
export function countSentences(text: string): number {
  const cleaned = text.trim();
  if (!cleaned) return 0;
  const parts = cleaned
    .split(/[.!?؟]+/u)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  return parts.length;
}

/**
 * Computes onboarding counters from completed demo guide step keys.
 * Only explicit user completions count (0/6 -> 6/6).
 */
export function computeDemoOnboardingCounts(
  completedSteps: readonly CleOnboarding[] | ReadonlySet<CleOnboarding>,
): CompteursOnboarding {
  const set = completedSteps instanceof Set ? completedSteps : new Set(completedSteps);
  return {
    matieres: set.has("matieres") ? 1 : 0,
    produits: set.has("produits") ? 1 : 0,
    fournisseurs: set.has("fournisseurs") ? 1 : 0,
    versionsActives: set.has("recettes") ? 1 : 0,
    ordresFabrication: set.has("premier-of") ? 1 : 0,
    ventes: set.has("premiere-vente") ? 1 : 0,
  };
}

export const ROLE_QUICK_STEPS: Record<"labo" | "vendeur", readonly RoleGuideCardStep[]> = {
  labo: [
    {
      id: "labo-production",
      title: {
        fr: "Préparez les fournées du jour",
        ar: "حضّر دفعات اليوم",
        en: "Prepare today’s batches",
      },
      subtitle: {
        fr: "Suivez l’avancement de chaque gâteau sur votre écran atelier.",
        ar: "تابع تقدم كل حلوى مباشرة من شاشة المخبر.",
        en: "Track every cake’s progress right from your workshop screen.",
      },
      href: "/production",
      flow: [
        { fr: "À préparer", ar: "للتحضير", en: "To do" },
        { fr: "Cuisson", ar: "الخبز", en: "Baking" },
        { fr: "Prêt", ar: "جاهز", en: "Ready" },
      ],
    },
    {
      id: "labo-stocks",
      title: {
        fr: "Vérifiez les matières en stock",
        ar: "تحقق من المواد في المخزون",
        en: "Check ingredients in stock",
      },
      subtitle: {
        fr: "Repérez vite les seuils bas avant de lancer une fournée.",
        ar: "اكتشف النقص بسرعة قبل بدء أي دفعة إنتاج.",
        en: "Spot low stock quickly before starting a batch.",
      },
      href: "/stocks",
      flow: [
        { fr: "Stock", ar: "المخزون", en: "Stock" },
        { fr: "Seuil", ar: "الحد الأدنى", en: "Threshold" },
        { fr: "Alerte", ar: "تنبيه", en: "Alert" },
      ],
    },
    {
      id: "labo-recettes",
      title: {
        fr: "Consultez vos fiches recettes",
        ar: "راجع بطاقات الوصفات",
        en: "Check your recipe sheets",
      },
      subtitle: {
        fr: "Retrouvez les grammages exacts sans afficher les prix.",
        ar: "اطّلع على المقادير الدقيقة دون إظهار الأسعار.",
        en: "View exact measurements without displaying prices.",
      },
      href: "/recettes",
      flow: [
        { fr: "Recette", ar: "وصفة", en: "Recipe" },
        { fr: "Grammage", ar: "المقادير", en: "Weights" },
        { fr: "Atelier", ar: "الورشة", en: "Lab" },
      ],
    },
  ],
  vendeur: [
    {
      id: "vendeur-caisse",
      title: {
        fr: "Encaissez votre première vente",
        ar: "سجّل أول عملية بيع",
        en: "Ring up your first sale",
      },
      subtitle: {
        fr: "Touchez un produit pour l’ajouter au ticket et encaisser.",
        ar: "اضغط على منتج لإضافته إلى التذكرة وإتمام البيع.",
        en: "Tap a product to add it to the receipt and charge.",
      },
      href: "/caisse",
      flow: [
        { fr: "Produit", ar: "منتج", en: "Product" },
        { fr: "Ticket", ar: "تذكرة", en: "Receipt" },
        { fr: "Encaisser", ar: "قبض", en: "Charge" },
      ],
    },
    {
      id: "vendeur-commandes",
      title: {
        fr: "Suivez les commandes gâteaux",
        ar: "تابع طلبات الحلويات",
        en: "Track cake orders",
      },
      subtitle: {
        fr: "Vérifiez les retraits prévus et les acomptes restants.",
        ar: "تحقق من مواعيد الاستلام والمبالغ المتبقية.",
        en: "Check scheduled pickups and remaining deposits.",
      },
      href: "/cake-design",
      flow: [
        { fr: "Commande", ar: "طلب", en: "Order" },
        { fr: "Acompte", ar: "عربون", en: "Deposit" },
        { fr: "Retrait", ar: "استلام", en: "Pickup" },
      ],
    },
    {
      id: "vendeur-cloture",
      title: {
        fr: "Comptez la caisse le soir",
        ar: "أجرِ جرد الصندوق مساءً",
        en: "Count the register at closing",
      },
      subtitle: {
        fr: "Saisissez le montant du tiroir en fin de journée.",
        ar: "أدخل مبلغ درج الصندوق في نهاية اليوم.",
        en: "Enter your cash drawer total at the end of the day.",
      },
      href: "/cloture",
      flow: [
        { fr: "Tiroir", ar: "الدرج", en: "Drawer" },
        { fr: "Comptage", ar: "الجرد", en: "Count" },
        { fr: "Clôture", ar: "إغلاق", en: "Close" },
      ],
    },
  ],
};

const NAV_STEP: TourStep = {
  id: "nav",
  target: "workspace-nav",
  title: {
    fr: "Navigation rapide",
    ar: "التنقل السريع",
    en: "Quick navigation",
  },
  description: {
    fr: "Passez d’un module à l’autre depuis ce menu principal.",
    ar: "انتقل بين الوحدات بسهولة من هذه القائمة الرئيسية.",
    en: "Switch between modules anytime from this main menu.",
  },
  actionHint: "look",
};

export function getTourStepsForRoute(pathname: string, role: Role): TourStep[] {
  if (pathname === "/parametres") {
    return [
      {
        id: "settings-language",
        target: "settings-language",
        title: {
          fr: "Langue de l’interface",
          ar: "لغة الواجهة",
          en: "Interface language",
        },
        description: {
          fr: "Choisissez Français, العربية ou English en un clic ici.",
          ar: "اختر الفرنسية أو العربية أو الإنجليزية بنقرة واحدة هنا.",
          en: "Switch between Français, العربية, or English in one click here.",
        },
        actionHint: "click",
      },
      NAV_STEP,
    ];
  }

  if (pathname === "/stocks") {
    return [
      {
        id: "stock-actions",
        target: "stock-actions",
        title: {
          fr: "Ajouter ou réceptionner",
          ar: "إضافة أو استلام",
          en: "Add or receive stock",
        },
        description: {
          fr: "Créez vos ingrédients et produits ou saisissez une livraison ici.",
          ar: "أنشئ المكونات والمنتجات أو سجّل استلاماً جديداً من هنا.",
          en: "Create ingredients and products or log a delivery here.",
        },
        actionHint: "click",
      },
      {
        id: "stock-list",
        target: "stock-list",
        title: {
          fr: "État de votre stock",
          ar: "حالة المخزون",
          en: "Your stock overview",
        },
        description: {
          fr: "Surveillez les quantités disponibles et les alertes de seuil.",
          ar: "راقب الكميات المتوفرة وتنبيهات الحد الأدنى.",
          en: "Monitor available quantities and low-stock alerts.",
        },
        actionHint: "look",
      },
      NAV_STEP,
    ];
  }

  if (pathname === "/caisse") {
    return [
      {
        id: "pos-products",
        target: "pos-products",
        title: {
          fr: "Catalogue boutique",
          ar: "قائمة المنتجات",
          en: "Shop catalog",
        },
        description: {
          fr: "Touchez un produit pour l’ajouter instantanément au ticket.",
          ar: "اضغط على أي منتج لإضافته فوراً إلى التذكرة.",
          en: "Tap any product to add it to the receipt immediately.",
        },
        actionHint: "click",
      },
      {
        id: "pos-cart",
        target: "pos-cart",
        title: {
          fr: "Ticket en cours",
          ar: "التذكرة الحالية",
          en: "Active ticket",
        },
        description: {
          fr: "Vérifiez le total puis cliquez sur Encaisser pour valider.",
          ar: "تحقق من المجموع ثم اضغط على قبض المبلغ للتأكيد.",
          en: "Review the total and click Charge to complete the sale.",
        },
        actionHint: "click",
      },
      NAV_STEP,
    ];
  }

  // Default: /tableau-de-bord (role-aware)
  if (role === "labo") {
    return [
      {
        id: "guided-card",
        target: "guided-card",
        title: {
          fr: "Vos étapes atelier",
          ar: "خطوات المخبر",
          en: "Your workshop steps",
        },
        description: {
          fr: "Suivez ce guide rapide pour démarrer votre journée au labo.",
          ar: "اتبع هذا الدليل السريع لبدء يومك في المخبر.",
          en: "Follow this quick guide to start your day in the lab.",
        },
        actionHint: "click",
      },
      {
        id: "kitchen-screen",
        target: "kitchen-screen",
        title: {
          fr: "Écran atelier",
          ar: "شاشة المخبر",
          en: "Workshop screen",
        },
        description: {
          fr: "Faites avancer chaque gâteau de la préparation jusqu’à Prêt.",
          ar: "انقل كل حلوى من التحضير حتى تصبح جاهزة للمحل.",
          en: "Move each cake from prep all the way to Ready.",
        },
        actionHint: "look",
      },
      NAV_STEP,
    ];
  }

  if (role === "vendeur") {
    return [
      {
        id: "guided-card",
        target: "guided-card",
        title: {
          fr: "Démarrage vendeur",
          ar: "انطلاقة البائع",
          en: "Cashier quick start",
        },
        description: {
          fr: "Retrouvez vos trois réflexes essentiels en boutique ici.",
          ar: "تجد هنا خطواتك الثلاث الأساسية في المحل.",
          en: "Find your three essential shop routines right here.",
        },
        actionHint: "click",
      },
      {
        id: "pos-products",
        target: "pos-products",
        title: {
          fr: "Encaissement rapide",
          ar: "البيع السريع",
          en: "Quick checkout",
        },
        description: {
          fr: "Touchez un produit pour préparer le ticket du client.",
          ar: "اضغط على منتج لتجهيز تذكرة العميل.",
          en: "Tap a product to build the customer’s receipt.",
        },
        actionHint: "click",
      },
      NAV_STEP,
    ];
  }

  // Owner dashboard
  return [
    {
      id: "guided-card",
      target: "guided-card",
      title: {
        fr: "Mode guidé 6 étapes",
        ar: "الدليل التفاعلي من 6 خطوات",
        en: "6-step guided setup",
      },
      description: {
        fr: "Cliquez sur Me guider pour configurer votre atelier pas à pas.",
        ar: "اضغط على أرشدني لإعداد ورشتك خطوة بخطوة.",
        en: "Click Guide me to set up your shop step by step.",
      },
      actionHint: "click",
    },
    {
      id: "hero-primary-cta",
      target: "hero-primary-cta",
      title: {
        fr: "Accès direct caisse",
        ar: "وصول مباشر للصندوق",
        en: "Direct POS access",
      },
      description: {
        fr: "Ouvrez la caisse en un clic pour encaisser vos clients.",
        ar: "افتح الصندوق بنقرة واحدة لتسجيل مبيعاتك.",
        en: "Open the register in one click to serve customers.",
      },
      actionHint: "click",
    },
    {
      id: "owner-priorities",
      target: "owner-priorities",
      title: {
        fr: "Priorités du jour",
        ar: "أولويات اليوم",
        en: "Today’s priorities",
      },
      description: {
        fr: "Repérez immédiatement les alertes stock et les commandes urgentes.",
        ar: "تعرّف فوراً على تنبيهات المخزون والطلبات العاجلة.",
        en: "Spot stock alerts and urgent orders right away.",
      },
      actionHint: "look",
    },
    NAV_STEP,
  ];
}
