import { creditBalanceDa, type CreditEntry } from "../credits";
import { whatsappCreditReminderUrl, whatsappUrl } from "../whatsapp";
import { dateLisible, dinars, estLotEligible, quantite } from "../workspace-data";
import {
  buildRecipeShortages,
  getOpenCreditsSummary,
  makeId,
  round2,
  safeWhatsappUrl,
  type AssistantHandlerContext,
} from "./analytics";
import type { AssistantActionPreview, AssistantResponse } from "./types";
import { isGenericClientReminder } from "./nlu-deterministic";

/**
 * Traite les intentions d'action (prévisualisation avec confirmation obligatoire ou garde sécurité).
 */
export function handleActionIntent(ctx: AssistantHandlerContext): AssistantResponse | null {
  const { parsed, snapshot, isAr, src, periodLabel, baseId } = ctx;

  // 0. Action strictement interdite
  if (parsed.intent === "action_interdite") {
    return {
      id: baseId,
      intent: "action_interdite",
      confidence: 1,
      title: isAr ? "عملية غير مسموح بها" : "Action bloquée par sécurité",
      summary:
        parsed.forbiddenReason ??
        (isAr
          ? "هذه العملية غير مسموح بها من داخل المساعد. استعمل الشاشة المخصصة."
          : "Cette action n’est pas autorisée depuis PâtiAssistant. Utilisez l’écran dédié."),
      sourceLabel: src,
      periodLabel,
      kpis: [],
      rows: [],
      links: [
        { label: isAr ? "الوصفات والأسعار" : "Recettes & prix", href: "/recettes", kind: "nav" },
        { label: isAr ? "الإعدادات" : "Paramètres", href: "/parametres", kind: "nav" },
      ],
      quickSuggestions: ["Brief du matin", "Alertes & DLC", "Produits à perte"],
      pendingAction: null,
      isForbidden: true,
    };
  }

  // 11. Relance client WhatsApp (brouillon cliquable sûr — jamais d'envoi auto)
  if (parsed.intent === "action_relance_client") {
    const credits = getOpenCreditsSummary(snapshot);
    let targetCredit: CreditEntry | null = null;
    const matched = parsed.matchedClient ? snapshot.credits.find(c => c.id === parsed.matchedClient?.id) : null;
    if (matched) targetCredit = credits.open.find(c => c.id === matched.id) ?? null;
    else if (parsed.amountDa != null) {
      const byAmount = credits.open.filter(c => Math.abs(creditBalanceDa(c) - parsed.amountDa!) <= 1);
      if (byAmount.length === 1) targetCredit = byAmount[0];
    } else if (isGenericClientReminder(parsed.rawText) && credits.open.length > 0) {
      targetCredit = credits.open[0];
    }

    if (!targetCredit) {
      return {
        id: baseId,
        intent: "action_relance_client",
        confidence: parsed.confidence,
        title: isAr ? "لا يوجد زبون للمراسلة" : "Aucun client à relancer",
        summary: !credits.open.length
          ? (isAr ? "لا توجد أي ديون مفتوحة في الدفتر." : "Aucun crédit client ouvert n’a été trouvé dans le carnet.")
          : matched
            ? (isAr ? `لا يوجد دين مفتوح لـ ${matched.nomDebiteur}.` : `Aucun crédit ouvert pour ${matched.nomDebiteur}. Aucun autre client n’a été sélectionné.`)
            : (isAr ? "حدد اسم زبون واحد أو مبلغا يخص زبونا واحدا؛ لن يتم اختيار زبون آخر تلقائيا." : "Précisez le nom unique du client ou un montant correspondant à un seul crédit ; aucun autre client n’a été sélectionné."),
        sourceLabel: src,
        periodLabel,
        kpis: [],
        rows: [],
        links: [{ label: isAr ? "دفتر الكريدي" : "Carnet crédits", href: "/tableau-de-bord#carnet-credits", kind: "nav" }],
        quickSuggestions: ["Brief du matin"],
        pendingAction: null,
      };
    }

    const bal = creditBalanceDa(targetCredit);
    const waUrl =
      safeWhatsappUrl(
        whatsappCreditReminderUrl({
          phone: targetCredit.telephone,
          debiteur: targetCredit.nomDebiteur,
          resteDa: bal,
          shop: snapshot.shopName,
          note: targetCredit.note,
        }),
      ) ??
      safeWhatsappUrl(
        whatsappUrl(
          null,
          `Salam ${targetCredit.nomDebiteur}, rappel amical de ${snapshot.shopName} concernant le solde de ${dinars(bal, false)}. Merci !`,
        ),
      );

    return {
      id: baseId,
      intent: "action_relance_client",
      confidence: parsed.confidence,
      title: isAr ? `مسودة تذكير واتساب · ${targetCredit.nomDebiteur}` : `Brouillon de relance · ${targetCredit.nomDebiteur}`,
      summary: isAr
        ? `الرسالة جاهزة لـ ${targetCredit.nomDebiteur} (الباقي ${dinars(bal, false)}). لن يُرسل أي شيء تلقائياً قبل ضغطك على واتساب.`
        : `Brouillon prêt pour ${targetCredit.nomDebiteur} (solde : ${dinars(bal, false)}). Aucun message n’est envoyé sans votre clic sur WhatsApp.`,
      sourceLabel: src,
      periodLabel,
      kpis: [
        { label: isAr ? "الزبون" : "Client", value: targetCredit.nomDebiteur },
        { label: isAr ? "الرصيد المستحق" : "Solde dû", value: dinars(bal, false), tone: "warning", isCurrency: true },
      ],
      rows: [
        {
          title: targetCredit.nomDebiteur,
          subtitle: targetCredit.telephone || (isAr ? "بدون رقم هاتف" : "Numéro non renseigné — sélection manuelle dans WhatsApp"),
          value: dinars(bal, false),
          tone: "warning",
          isCurrency: true,
          whatsappHref: waUrl ?? undefined,
          whatsappLabel: isAr ? "فتح واتساب" : "Ouvrir WhatsApp",
        },
      ],
      links: waUrl
        ? [{ label: isAr ? "فتح مسودة واتساب" : "Ouvrir WhatsApp", href: waUrl, external: true, kind: "whatsapp" }]
        : [],
      quickSuggestions: [`${targetCredit.nomDebiteur.split("(")[0].trim()} a payé ${Math.round(bal)} DA`, "Crédits en retard"],
      pendingAction: null,
    };
  }

  // 12. Planifier un OF (demain / date future — NE déduit PAS le stock aujourd'hui !)
  if (parsed.intent === "action_production_plan") {
    const product = parsed.matchedArticle
      ? snapshot.articles.find((a) => a.id === parsed.matchedArticle?.id && a.niveau === "produit") ?? null
      : null;
    const recipe =
      (parsed.matchedRecipe ? snapshot.recipes.find((r) => r.id === parsed.matchedRecipe?.id) : null) ??
      (product ? snapshot.recipes.find((r) => r.productId === product.id) : null) ??
      null;
    const qty = parsed.quantity?.normalizedQty ?? null;

    if (!recipe || !qty || qty <= 0) {
      return {
        id: baseId,
        intent: "action_production_plan",
        confidence: parsed.confidence,
        title: isAr ? "معلومات التخطيط ناقصة" : "Précisez la recette et la quantité à planifier",
        summary: isAr
          ? "حدّد الوصفة والكمية المطلوبة لغد. مثال: « غداً 24 كرواسون »."
          : "Indiquez une recette maison existante et une quantité. Exemple : « Demain 24 croissants » ou « Planifier 20 éclairs ».",
        sourceLabel: src,
        periodLabel,
        kpis: [],
        rows: snapshot.recipes.slice(0, 4).map((r) => ({
          title: r.nom,
          subtitle: `Rendement de base : ${r.baseYield}`,
          prefillCommand: `Demain ${r.baseYield} ${r.nom}`,
          prefillLabel: isAr ? "تخطيط" : "Planifier",
        })),
        links: [{ label: isAr ? "الإنتاج" : "Ouvrir Production", href: "/production", kind: "nav" }],
        quickSuggestions: snapshot.recipes[0] ? [`Demain 20 ${snapshot.recipes[0].nom}`] : ["Brief du matin"],
        pendingAction: null,
      };
    }

    const targetProductId = recipe.productId ?? product?.id ?? "";
    const targetArticle = snapshot.articles.find((a) => a.id === targetProductId);
    const laboSite = snapshot.sites.find((s) => s.type === "laboratoire") ?? snapshot.sites[0];
    const check = buildRecipeShortages(snapshot, recipe.id, targetProductId, qty);
    const warnings: string[] = [];
    if (check.shortages.length > 0) {
      warnings.push(
        isAr
          ? `نقص محتمل في المخزون لـ ${check.shortages.length} مادة أولية.`
          : `Ingrédient(s) insuffisant(s) au labo pour couvrir cet OF (${check.shortages.map((s) => `${s.nom} : manque ${quantite(s.missing, s.unite)}`).join(", ")}).`,
      );
    }

    const preview: AssistantActionPreview = {
      kind: "production_plan",
      idempotencyKey: makeId(),
      title: isAr ? `تخطيط أمر إنتاج · ${recipe.nom}` : `Planifier un OF · ${recipe.nom}`,
      summary: isAr
        ? `إنشاء أمر إنتاج مخطط لـ ${quantite(qty, targetArticle?.unite ?? "pcs")} ليوم ${dateLisible(parsed.targetDate, "short")} دون خصم المخزون حالياً.`
        : `Crée un Ordre de Fabrication planifié de ${quantite(qty, targetArticle?.unite ?? "pcs")} pour le ${dateLisible(parsed.targetDate, "short")} (aucune déduction immédiate de stock).`,
      ...(targetProductId ? { articleId: targetProductId } : {}),
      articleNom: targetArticle?.nom ?? recipe.nom,
      recipeId: recipe.id,
      recipeVersionId: recipe.versionId,
      siteId: laboSite?.id,
      siteLabel: laboSite?.label ?? "Labo",
      qty,
      unite: targetArticle?.unite ?? "pcs",
      estimatedCostDa: check.estimatedCostDa,
      date: parsed.targetDate,
      shortages: check.shortages,
      warnings,
      details: [
        { label: isAr ? "الوصفة" : "Recette", value: recipe.nom },
        { label: isAr ? "الكمية المخططة" : "Quantité prévue", value: quantite(qty, targetArticle?.unite ?? "pcs") },
        { label: isAr ? "التاريخ" : "Date prévue", value: dateLisible(parsed.targetDate, "short") },
        { label: isAr ? "المواد المطلوبة" : "Besoins matières", value: check.ingredientsSummary },
        ...(check.estimatedCostDa != null
          ? [{ label: isAr ? "التكلفة المقدرة" : "Coût estimé", value: dinars(check.estimatedCostDa, false), isCurrency: true }]
          : []),
      ],
    };

    return {
      id: baseId,
      intent: "action_production_plan",
      confidence: parsed.confidence,
      title: preview.title,
      summary: preview.summary,
      sourceLabel: src,
      periodLabel,
      kpis: [],
      rows: [],
      links: [{ label: isAr ? "الإنتاج" : "Production", href: "/production", kind: "nav" }],
      quickSuggestions: [],
      pendingAction: preview,
    };
  }

  // 13. Déclarer une fournée produite aujourd'hui (déduction matières FEFO + crédit boutique)
  if (parsed.intent === "action_production_faite") {
    const product = parsed.matchedArticle
      ? snapshot.articles.find((a) => a.id === parsed.matchedArticle?.id && a.niveau === "produit") ?? null
      : null;
    const recipe =
      (parsed.matchedRecipe ? snapshot.recipes.find((r) => r.id === parsed.matchedRecipe?.id) : null) ??
      (product ? snapshot.recipes.find((r) => r.productId === product.id) : null) ??
      null;
    const resolvedProduct = product ?? (recipe?.productId ? snapshot.articles.find((a) => a.id === recipe.productId) ?? null : null);
    const qty = parsed.quantity?.normalizedQty ?? null;

    if (!resolvedProduct || !qty || qty <= 0) {
      return {
        id: baseId,
        intent: "action_production_faite",
        confidence: parsed.confidence,
        title: isAr ? "حدّد المنتج والكمية المنتجة" : "Précisez le produit et la quantité produite",
        summary: isAr
          ? "مثال: « إنتاج 12 كرواسون » أو « تحضير 20 إكلير »."
          : "Indiquez un produit fini de votre catalogue et sa quantité. Exemple : « Produire 12 croissants ».",
        sourceLabel: src,
        periodLabel,
        kpis: [],
        rows: [],
        links: [{ label: isAr ? "الإنتاج" : "Ouvrir Production", href: "/production", kind: "nav" }],
        quickSuggestions: snapshot.recipes[0] ? [`Produire 12 ${snapshot.recipes[0].nom}`] : ["Brief du matin"],
        pendingAction: null,
      };
    }

    if (resolvedProduct.origine === "revente") {
      return {
        id: baseId,
        intent: "action_production_faite",
        confidence: parsed.confidence,
        title: isAr ? "منتج إعادة بيع" : "Produit d’achat-revente",
        summary: isAr
          ? `« ${resolvedProduct.nom} » منتج إعادة بيع؛ استعمل إدخال المخزون بدلاً من الإنتاج.`
          : `« ${resolvedProduct.nom} » est un produit d’achat-revente (sans fabrication maison). Utilisez « Ajouter ... » pour une réception de stock.`,
        sourceLabel: src,
        periodLabel,
        kpis: [],
        rows: [],
        links: [{ label: isAr ? "المخزون" : "Ouvrir Stocks", href: "/stocks", kind: "nav" }],
        quickSuggestions: [`Ajouter 10 ${resolvedProduct.unite} ${resolvedProduct.nom}`],
        pendingAction: null,
      };
    }

    const boutiqueSite = snapshot.sites.find((s) => s.type === "boutique") ?? snapshot.sites[0];
    const check = buildRecipeShortages(snapshot, recipe?.id ?? null, resolvedProduct.id, qty);
    const warnings: string[] = [];
    if (check.shortages.length > 0) {
      warnings.push(
        isAr
          ? `نقص في المخزون: ${check.shortages.map((s) => `${s.nom} (${s.missing} ${s.unite})`).join("، ")}`
          : `Ingrédient(s) manquant(s) au labo : ${check.shortages.map((s) => `${s.nom} (-${quantite(s.missing, s.unite)})`).join(", ")}.`,
      );
    }

    const preview: AssistantActionPreview = {
      kind: "production_faite",
      idempotencyKey: makeId(),
      title: isAr ? `تأكيد دفعة إنتاج · ${resolvedProduct.nom}` : `Déclarer fournée · ${resolvedProduct.nom}`,
      summary: isAr
        ? `إضافة ${quantite(qty, resolvedProduct.unite)} إلى واجهة ${boutiqueSite?.label ?? "المحل"} مع خصم المواد الأولية.`
        : `Ajoute ${quantite(qty, resolvedProduct.unite)} en boutique (${boutiqueSite?.label ?? "Boutique"}) et déduit les matières premières du labo (FEFO).`,
      articleId: resolvedProduct.id,
      articleNom: resolvedProduct.nom,
      recipeId: recipe?.id,
      recipeVersionId: recipe?.versionId,
      siteId: boutiqueSite?.id,
      siteLabel: boutiqueSite?.label ?? "Boutique",
      qty,
      unite: resolvedProduct.unite,
      estimatedCostDa: check.estimatedCostDa,
      date: snapshot.today,
      shortages: check.shortages,
      warnings,
      details: [
        { label: isAr ? "المنتج" : "Produit", value: resolvedProduct.nom },
        { label: isAr ? "الكمية المنتجة" : "Quantité", value: quantite(qty, resolvedProduct.unite) },
        { label: isAr ? "الوجهة" : "Boutique cible", value: boutiqueSite?.label ?? "Boutique" },
        { label: isAr ? "خصم المواد" : "Consommation labo", value: check.ingredientsSummary },
        ...(check.estimatedCostDa != null
          ? [{ label: isAr ? "التكلفة المقدرة" : "Coût matières estimé", value: dinars(check.estimatedCostDa, false), isCurrency: true }]
          : []),
      ],
    };

    return {
      id: baseId,
      intent: "action_production_faite",
      confidence: parsed.confidence,
      title: preview.title,
      summary: preview.summary,
      sourceLabel: src,
      periodLabel,
      kpis: [],
      rows: [],
      links: [{ label: isAr ? "الإنتاج" : "Production", href: "/production", kind: "nav" }],
      quickSuggestions: [],
      pendingAction: preview,
    };
  }

  // 14. Entrée de stock / réception (avec colisage algérien + prix d'achat optionnel)
  if (parsed.intent === "action_entree_stock") {
    const art = parsed.matchedArticle
      ? snapshot.articles.find((a) => a.id === parsed.matchedArticle?.id) ?? null
      : null;
    const qtyObj = parsed.quantity;

    if (!art || !qtyObj || qtyObj.normalizedQty <= 0) {
      return {
        id: baseId,
        intent: "action_entree_stock",
        confidence: parsed.confidence,
        title: isAr ? "حدّد المادة والكمية للاستلام" : "Précisez l’article et la quantité à réceptionner",
        summary: isAr
          ? "مثال: « إضافة 25 كغ فرينة » أو « استلام 2 شكارة فرينة بـ 2200 دج »."
          : "Exemple : « Ajouter 25 kg farine » ou « Réception 2 sacs farine à 2 200 DA ».",
        sourceLabel: src,
        periodLabel,
        kpis: [],
        rows: [],
        links: [{ label: isAr ? "المخزون" : "Ouvrir Stocks", href: "/stocks", kind: "nav" }],
        quickSuggestions: ["Ajouter 25 kg farine", "Ajouter 2 sacs farine à 2200 DA"],
        pendingAction: null,
      };
    }

    const MAX_QTY = 10_000;
    const MAX_UNIT_PRICE_DA = 500_000;
    if (qtyObj.normalizedQty > MAX_QTY) {
      return {
        id: baseId,
        intent: "action_entree_stock",
        confidence: parsed.confidence,
        title: isAr ? "الكمية تتجاوز الحد المسموح" : "Quantité hors borne de sécurité",
        summary: isAr
          ? `الكمية (${qtyObj.normalizedQty}) تتجاوز الحد الأقصى (${MAX_QTY}). استعمل شاشة المخزون للكميات الضخمة.`
          : `La quantité calculée (${quantite(qtyObj.normalizedQty, art.unite)}) dépasse le plafond de sécurité PâtiAssistant (${MAX_QTY.toLocaleString("fr-FR")}). Utilisez l’écran Stocks.`,
        sourceLabel: src,
        periodLabel,
        kpis: [],
        rows: [],
        links: [{ label: isAr ? "المخزون" : "Ouvrir Stocks", href: "/stocks", kind: "nav" }],
        quickSuggestions: [],
        pendingAction: null,
      };
    }

    const targetSite =
      art.niveau === "produit"
        ? snapshot.sites.find((s) => s.type === "boutique") ?? snapshot.sites[0]
        : snapshot.sites.find((s) => s.type === "laboratoire") ?? snapshot.sites[0];

    const warnings: string[] = [];
    let unitPriceDa: number | null = null;
    let priceNote = "";
    let calcConfirmation = "";
    const basis = parsed.priceBasis ?? "total";
    const isConvertedUnitOrPack = Boolean(qtyObj.packagingNote);

    if (parsed.amountDa != null && parsed.amountDa > 0) {
      if (basis === "per_storage_unit") {
        unitPriceDa = round2(parsed.amountDa);
        priceNote = `${dinars(unitPriceDa, false)} / ${art.unite} (prix unitaire explicite)`;
        calcConfirmation = `${quantite(qtyObj.normalizedQty, art.unite)} × ${dinars(unitPriceDa, false)}/${art.unite} = ${dinars(round2(unitPriceDa * qtyObj.normalizedQty), false)} total`;
      } else if (basis === "per_pack" && qtyObj.explicitPackSize && qtyObj.explicitPackSize > 0) {
        unitPriceDa = round2(parsed.amountDa / qtyObj.explicitPackSize);
        priceNote = `${dinars(parsed.amountDa, false)} / ${qtyObj.unit} ÷ ${qtyObj.explicitPackSize} ${art.unite} → ${dinars(unitPriceDa, false)} / ${art.unite}`;
        calcConfirmation = `${qtyObj.rawValue} ${qtyObj.unit}(s) × ${dinars(parsed.amountDa, false)} = ${dinars(round2(parsed.amountDa * qtyObj.rawValue), false)} total → ${dinars(unitPriceDa, false)}/${art.unite}`;
      } else if (isConvertedUnitOrPack || /(?:^|\s)(?:pour|total|au total|le tout)(?=$|\s)/.test(parsed.normalizedText)) {
        // RT-10 : "500 g beurre à 1200 DA" -> 1200 / 0.5 = 2400 DA/kg ; "2 sacs 25 kg farine à 4400 DA" -> 4400 / 50 = 88 DA/kg
        unitPriceDa = round2(parsed.amountDa / qtyObj.normalizedQty);
        priceNote = `${dinars(parsed.amountDa, false)} total ÷ ${quantite(qtyObj.normalizedQty, art.unite)} → ${dinars(unitPriceDa, false)} / ${art.unite}`;
        calcConfirmation = `${qtyObj.packagingNote ? `${qtyObj.packagingNote} · ` : ""}${dinars(parsed.amountDa, false)} total → ${dinars(unitPriceDa, false)}/${art.unite}`;
        warnings.push(
          isAr
            ? `تحقّق من الحساب: ${calcConfirmation}.`
            : `Vérifiez le calcul prix total → prix unitaire : ${calcConfirmation} (précisez « le ${art.unite} » ou « le ${qtyObj.unit ?? "colis"} » si le montant est unitaire).`,
        );
      } else {
        unitPriceDa = round2(parsed.amountDa);
        priceNote = `${dinars(unitPriceDa, false)} / ${art.unite}`;
        calcConfirmation = `${quantite(qtyObj.normalizedQty, art.unite)} × ${dinars(unitPriceDa, false)}/${art.unite} = ${dinars(round2(unitPriceDa * qtyObj.normalizedQty), false)} total`;
      }

      if (unitPriceDa > MAX_UNIT_PRICE_DA) {
        return {
          id: baseId,
          intent: "action_entree_stock",
          confidence: parsed.confidence,
          title: isAr ? "السعر يتجاوز الحد المسموح" : "Prix unitaire hors borne de sécurité",
          summary: isAr
            ? `السعر المحسوب (${dinars(unitPriceDa, false)} / ${art.unite}) يتجاوز الحد الأقصى (${dinars(MAX_UNIT_PRICE_DA, false)}).`
            : `Le prix unitaire calculé (${dinars(unitPriceDa, false)} / ${art.unite}) dépasse le plafond de sécurité (${dinars(MAX_UNIT_PRICE_DA, false)}). Vérifiez l’unité ou passez par l’écran Stocks.`,
          sourceLabel: src,
          periodLabel,
          kpis: [],
          rows: [],
          links: [{ label: isAr ? "المخزون" : "Ouvrir Stocks", href: "/stocks", kind: "nav" }],
          quickSuggestions: [],
          pendingAction: null,
        };
      }
    } else {
      const lastLot = snapshot.lots.find((l) => l.articleId === art.id && (l.pu ?? 0) > 0);
      if (lastLot?.pu) {
        unitPriceDa = lastLot.pu;
        priceNote = `${dinars(unitPriceDa, false)} / ${art.unite} (dernier tarif connu)`;
      }
      warnings.push(
        isAr
          ? "لم يُحدّد سعر الشراء — سيتم اعتماد آخر سعر معروف للحفاظ على دقة الهوامش."
          : "Aucun prix d’achat saisi : le dernier coût unitaire connu sera conservé. Vous pouvez préciser « à XXX DA ».",
      );
    }

    const preview: AssistantActionPreview = {
      kind: "entree_stock",
      idempotencyKey: makeId(),
      title: isAr ? `استلام مخزون · ${art.nom}` : `Réception stock · ${art.nom}`,
      summary: isAr
        ? `إضافة ${quantite(qtyObj.normalizedQty, art.unite)} إلى ${targetSite?.label ?? "المخزن"}${calcConfirmation ? ` (${calcConfirmation})` : ""}.`
        : `Réception de ${quantite(qtyObj.normalizedQty, art.unite)} sur ${targetSite?.label ?? "Labo"}${calcConfirmation ? ` · ${calcConfirmation}` : ""}.`,
      articleId: art.id,
      articleNom: art.nom,
      siteId: targetSite?.id,
      siteLabel: targetSite?.label ?? "Labo",
      qty: qtyObj.normalizedQty,
      unite: art.unite,
      unitPriceDa,
      estimatedCostDa: unitPriceDa != null ? round2(unitPriceDa * qtyObj.normalizedQty) : null,
      date: snapshot.today,
      shortages: [],
      warnings,
      details: [
        { label: isAr ? "المادة" : "Article", value: art.nom },
        { label: isAr ? "الكمية" : "Quantité stock", value: quantite(qtyObj.normalizedQty, art.unite) },
        ...(qtyObj.packagingNote ? [{ label: isAr ? "التحويل" : "Conversion / Colisage", value: qtyObj.packagingNote }] : []),
        { label: isAr ? "الموقع" : "Site", value: targetSite?.label ?? "Labo" },
        ...(priceNote ? [{ label: isAr ? "سعر الشراء" : "Coût unitaire", value: priceNote, isCurrency: true }] : []),
        ...(calcConfirmation ? [{ label: isAr ? "تأكيد الحساب" : "Calcul confirmé", value: calcConfirmation }] : []),
      ],
    };

    return {
      id: baseId,
      intent: "action_entree_stock",
      confidence: parsed.confidence,
      title: preview.title,
      summary: preview.summary,
      sourceLabel: src,
      periodLabel,
      kpis: [],
      rows: [],
      links: [{ label: isAr ? "المخزون" : "Stocks", href: "/stocks", kind: "nav" }],
      quickSuggestions: [],
      pendingAction: preview,
    };
  }

  // 15. Déclarer des invendus / pertes
  if (parsed.intent === "action_declarer_pertes") {
    const art = parsed.matchedArticle
      ? snapshot.articles.find((a) => a.id === parsed.matchedArticle?.id) ?? null
      : null;
    const qty = parsed.quantity?.normalizedQty ?? null;

    if (!art || !qty || qty <= 0) {
      return {
        id: baseId,
        intent: "action_declarer_pertes",
        confidence: parsed.confidence,
        title: isAr ? "تسجيل التالف أو المتبقي" : "Précisez le produit et la quantité perdue",
        summary: isAr
          ? "مثال: « تالف 10 كرواسون » أو « خسارة 5 إكلير »."
          : "Indiquez le produit et le nombre d’invendus/pertes. Exemple : « Invendus 10 croissants ».",
        sourceLabel: src,
        periodLabel,
        kpis: [],
        rows: [],
        links: [{ label: isAr ? "الإغلاق" : "Ouvrir Clôture", href: "/cloture", kind: "nav" }],
        quickSuggestions: ["Invendus 8 croissants", "Contrôle écarts caisse"],
        pendingAction: null,
      };
    }

    const boutiqueSite = snapshot.sites.find((s) => s.type === "boutique") ?? snapshot.sites[0];
    const currentStock = round2(
      snapshot.lots
        .filter((l) => l.articleId === art.id && estLotEligible(l, snapshot.today))
        .reduce((s, l) => s + l.qte, 0),
    );
    const unitValue = snapshot.unitCostsByArticleId[art.id] ?? art.prixTTC ?? 0;
    const lossDa = round2(qty * unitValue);

    const warnings: string[] = [];
    if (qty > currentStock) {
      warnings.push(
        isAr
          ? `الكمية المصرح بها (${qty}) تتجاوز المخزون المسجل (${currentStock}).`
          : `Quantité supérieure au stock disponible (${quantite(currentStock, art.unite)}) : la sortie sera plafonnée au stock existant.`,
      );
    }

    const preview: AssistantActionPreview = {
      kind: "declarer_pertes",
      idempotencyKey: makeId(),
      title: isAr ? `تسجيل متبقي/تالف · ${art.nom}` : `Déclarer perte / invendus · ${art.nom}`,
      summary: isAr
        ? `سحب ${quantite(qty, art.unite)} من مخزون ${art.nom} (خسارة مقدرة ${dinars(lossDa, false)}).`
        : `Enregistre ${quantite(qty, art.unite)} en invendus/perte sur ${art.nom} (valeur estimée : ${dinars(lossDa, false)}).`,
      articleId: art.id,
      articleNom: art.nom,
      siteId: boutiqueSite?.id,
      siteLabel: boutiqueSite?.label ?? "Boutique",
      qty,
      unite: art.unite,
      estimatedCostDa: lossDa,
      date: snapshot.today,
      shortages: [],
      warnings,
      details: [
        { label: isAr ? "المنتج" : "Produit", value: art.nom },
        { label: isAr ? "الكمية التالفة" : "Quantité retirée", value: quantite(qty, art.unite) },
        { label: isAr ? "المخزون الحالي" : "Stock actuel", value: quantite(currentStock, art.unite) },
        { label: isAr ? "قيمة الخسارة" : "Perte estimée", value: dinars(lossDa, false), isCurrency: true },
      ],
    };

    return {
      id: baseId,
      intent: "action_declarer_pertes",
      confidence: parsed.confidence,
      title: preview.title,
      summary: preview.summary,
      sourceLabel: src,
      periodLabel,
      kpis: [],
      rows: [],
      links: [{ label: isAr ? "الإغلاق" : "Clôture", href: "/cloture", kind: "nav" }],
      quickSuggestions: [],
      pendingAction: preview,
    };
  }

  // 16. Encaisser un crédit client
  if (parsed.intent === "action_encaisser_credit") {
    const credits = getOpenCreditsSummary(snapshot);
    const targetCredit = parsed.matchedClient
      ? credits.open.find((c) => c.id === parsed.matchedClient?.id) ?? null
      : null;

    if (!targetCredit || parsed.amountDa == null || parsed.amountDa <= 0) {
      return {
        id: baseId,
        intent: "action_encaisser_credit",
        confidence: parsed.confidence,
        title: isAr ? "حدّد الزبون والمبلغ المدفوع" : "Précisez le client et le montant encaissé",
        summary: isAr
          ? "مثال: « كريم دفع 3000 دج »."
          : "Indiquez un client du carnet et le montant réglé. Exemple : « Karim a payé 3 000 DA ».",
        sourceLabel: src,
        periodLabel,
        kpis: [],
        rows: credits.open.slice(0, 3).map((c) => {
          const bal = creditBalanceDa(c);
          return {
            title: c.nomDebiteur,
            subtitle: `Reste : ${dinars(bal, false)}`,
            prefillCommand: `${c.nomDebiteur.split("(")[0].trim()} a payé ${Math.round(bal)} DA`,
            prefillLabel: isAr ? "تسديد" : "Encaisser",
          };
        }),
        links: [{ label: isAr ? "دفتر الكريدي" : "Carnet crédits", href: "/tableau-de-bord#carnet-credits", kind: "nav" }],
        quickSuggestions: ["Crédits en retard"],
        pendingAction: null,
      };
    }

    const currentBalance = creditBalanceDa(targetCredit);
    if (parsed.amountDa > currentBalance + 0.01) {
      return {
        id: baseId,
        intent: "action_encaisser_credit",
        confidence: parsed.confidence,
        title: isAr ? "المبلغ يتجاوز الباقي" : "Montant supérieur au solde dû",
        summary: isAr
          ? `المبلغ المدخل (${dinars(parsed.amountDa, false)}) أكبر من باقي دين ${targetCredit.nomDebiteur} (${dinars(currentBalance, false)}).`
          : `Le montant saisi (${dinars(parsed.amountDa, false)}) dépasse le solde restant de ${targetCredit.nomDebiteur} (${dinars(currentBalance, false)}).`,
        sourceLabel: src,
        periodLabel,
        kpis: [],
        rows: [],
        links: [{ label: isAr ? "دفتر الكريدي" : "Carnet crédits", href: "/tableau-de-bord#carnet-credits", kind: "nav" }],
        quickSuggestions: [`${targetCredit.nomDebiteur.split("(")[0].trim()} a payé ${Math.round(currentBalance)} DA`],
        pendingAction: null,
      };
    }

    const remainingAfter = round2(Math.max(0, currentBalance - parsed.amountDa));
    const preview: AssistantActionPreview = {
      kind: "encaisser_credit",
      idempotencyKey: makeId(),
      title: isAr ? `تسجيل دفعة كريدي · ${targetCredit.nomDebiteur}` : `Encaisser crédit · ${targetCredit.nomDebiteur}`,
      summary: isAr
        ? `تسجيل دفعة بقيمة ${dinars(parsed.amountDa, false)} — الباقي بعد الدفع: ${dinars(remainingAfter, false)}.`
        : `Enregistre un règlement de ${dinars(parsed.amountDa, false)} pour ${targetCredit.nomDebiteur}. Nouveau solde : ${dinars(remainingAfter, false)}.`,
      creditId: targetCredit.id,
      debiteur: targetCredit.nomDebiteur,
      telephone: targetCredit.telephone,
      amountDa: parsed.amountDa,
      remainingAfterDa: remainingAfter,
      date: snapshot.today,
      shortages: [],
      warnings: [],
      details: [
        { label: isAr ? "الزبون" : "Client", value: targetCredit.nomDebiteur },
        { label: isAr ? "الرصيد قبل الدفع" : "Solde actuel", value: dinars(currentBalance, false), isCurrency: true },
        { label: isAr ? "المبلغ المدفوع" : "Versement", value: dinars(parsed.amountDa, false), isCurrency: true },
        { label: isAr ? "الرصيد بعد الدفع" : "Nouveau solde", value: remainingAfter <= 0.01 ? (isAr ? "مسدّد بالكامل" : "Soldé (0 DA)") : dinars(remainingAfter, false), isCurrency: remainingAfter > 0.01 },
      ],
    };

    return {
      id: baseId,
      intent: "action_encaisser_credit",
      confidence: parsed.confidence,
      title: preview.title,
      summary: preview.summary,
      sourceLabel: src,
      periodLabel,
      kpis: [],
      rows: [],
      links: [{ label: isAr ? "دفتر الكريدي" : "Carnet crédits", href: "/tableau-de-bord#carnet-credits", kind: "nav" }],
      quickSuggestions: [],
      pendingAction: preview,
    };
  }

  return null;
}
