import { dinars } from "../workspace-data";
import { answerMarginAnalysis, answerPriceImpact } from "./analysis";
import { uniqueCatalogMatch } from "./catalog-match";
import type { CockpitSummary } from "./engine";
import { classifyReadIntent, normalizeText } from "./nlu-deterministic";

/** Réponses identiques en Cloud et démo, fondées uniquement sur la synthèse autorisée. */
export function answerReadQuestion(input: string, summary: CockpitSummary | null, locale: "fr" | "ar" = "fr"): string {
  if (locale === "ar") return answerArabic(input, summary);
  const intent = classifyReadIntent(input);
  if (intent === "action_interdite") return "Action non autorisée depuis l’assistant.";
  if (intent === "inconnu") return "Cette demande n’est pas encore disponible ou est ambiguë. Consultez le module correspondant.";
  if (!summary) return "Données indisponibles. Actualisez le cockpit avant de poser votre question.";
  const money = (n: number) => dinars(n, false);
  switch (intent) {
    case "brief_matin":
      return `CA du jour : ${money(summary.todayRevenueDa)} · Crédits ouverts : ${money(summary.openCreditsDa)} · Alertes stock : ${summary.alerts.length}.`;
    case "bilan_periode": {
      const text = normalizeText(input);
      const today = /(?:aujourd hui|aujourdhui|ce jour|du jour|lyoum|lyom|اليوم)/.test(text);
      const yesterday = /(?:hier|barah|bareh|البارح|امس)/.test(text);
      // « Cette semaine » et « ce mois » ne signifient pas sept ou trente jours glissants.
      const weekPattern = /(?:les? )?(?:7|sept) derniers? jours?|(?:اخر|آخر) 7 ايام/;
      const monthPattern = /(?:les? )?(?:30|trente) derniers? jours?|(?:اخر|آخر) 30 يوما/;
      const week = weekPattern.test(text);
      const month = monthPattern.test(text);
      const remaining = text.replace(weekPattern, " ").replace(monthPattern, " ");
      const otherPeriod = /(?:annee|demain|semaine|mois|سنه|غدا|غدوه|اسبوع|شهر|(?:^| )\d)/.test(remaining);
      if (otherPeriod || [today, yesterday, week, month].filter(Boolean).length !== 1) return "Précisez aujourd’hui, hier, les 7 derniers jours ou les 30 derniers jours.";
      if (week) return `CA des 7 derniers jours : ${money(summary.weekRevenueDa)}.`;
      if (month) return `CA des 30 derniers jours : ${money(summary.monthRevenueDa)}.`;
      return yesterday ? `CA d’hier : ${money(summary.yesterdayRevenueDa)}.` : `CA du jour : ${money(summary.todayRevenueDa)}.`;
    }
    case "etat_stock": {
      const item = uniqueCatalogMatch(input, summary.stock);
      return item ? `Stock disponible de ${item.name} : ${item.quantity} ${item.unit} (lots bloqués et périmés exclus).` : "Précisez un article unique du catalogue ; plusieurs correspondances ou aucune ne permettent pas de répondre.";
    }
    case "commandes_gateaux":
      if (/(?:semaine|mois|hier|اسبوع|شهر|البارح|امس)/.test(normalizeText(input))) return "Seules les commandes d’aujourd’hui et de demain sont disponibles dans le cockpit. Consultez Cake Design pour cette période.";
      return summary.cakes.length ? `Gâteaux aujourd’hui et demain (4 maximum) : ${summary.cakes.map(c => `${c.name} · ${c.date} · reste ${money(c.balanceDa)}`).join(" · ")}` : "Aucune commande active aujourd’hui ou demain.";
    case "action_relance_client": {
      const debtor = uniqueCatalogMatch(input, summary.allDebtors);
      return debtor ? `Relance préparée pour ${debtor.name} : solde ${money(debtor.balanceDa)}. Utilisez le lien WhatsApp ci-dessous si disponible ; aucun envoi automatique.` : "Précisez le nom unique du client à relancer ; aucune relance n’est envoyée automatiquement.";
    }
    case "rentabilite_marges": return answerMarginAnalysis(summary.analysis);
    case "impact_prix": return answerPriceImpact(input, summary.analysis);
    case "action_production_plan": case "action_production_faite": case "action_entree_stock": case "action_declarer_pertes": case "action_encaisser_credit":
      return "Cette écriture n’est pas activée : une exécution atomique et idempotente doit d’abord être garantie. Consultez le module dédié.";
    case "credits_impayes":
      return `Crédits ouverts : ${money(summary.openCreditsDa)}. ${summary.debtors.length ? `Principaux débiteurs (4 maximum) : ${summary.debtors.map(d => `${d.name} : ${money(d.balanceDa)}`).join(" · ")}` : "Aucun débiteur ouvert."}`;
    case "alertes_urgentes":
      return summary.alerts.length ? summary.alerts.map(a => `${a.name} : ${a.text}`).join(" · ") : "Aucune alerte stock.";
    case "controle_ecarts":
      return summary.cashVarianceDa === null ? "Aucune clôture disponible." : `Écart de la dernière clôture : ${money(summary.cashVarianceDa)}.`;
    case "commande_fournisseur":
      return summary.supplierItems.length ? summary.supplierItems.map(i => `${i.name} : ${i.label}`).join(" · ") : "Aucun réapprovisionnement suggéré selon les seuils configurés.";
  }
}

/** Réponses en arabe basées sur les mêmes données et décisions que le moteur français. */
function answerArabic(input: string, summary: CockpitSummary | null): string {
  const intent = classifyReadIntent(input);
  if (intent === "action_interdite") return "هذا الإجراء غير مسموح من المساعد.";
  if (intent === "inconnu") return "الطلب غير واضح أو غير متاح بعد. يرجى التوضيح أو استعمال القسم المناسب.";
  if (!summary) return "البيانات غير متاحة. يرجى تحديث لوحة المتابعة.";
  const money = (n: number) => dinars(n, false);
  switch (intent) {
    case "brief_matin": return `مبيعات اليوم: ${money(summary.todayRevenueDa)} · الديون المفتوحة: ${money(summary.openCreditsDa)} · تنبيهات المخزون: ${summary.alerts.length}.`;
    case "bilan_periode": {
      // La version française décide de la période : ne jamais deviner un calendrier.
      const response = answerReadQuestion(input, summary);
      if (response.startsWith("CA d’hier")) return `مبيعات البارح: ${money(summary.yesterdayRevenueDa)}.`;
      if (response.startsWith("CA du jour")) return `مبيعات اليوم: ${money(summary.todayRevenueDa)}.`;
      if (response.startsWith("CA des 7")) return `مبيعات آخر 7 أيام: ${money(summary.weekRevenueDa)}.`;
      if (response.startsWith("CA des 30")) return `مبيعات آخر 30 يوما: ${money(summary.monthRevenueDa)}.`;
      return "حدد اليوم أو البارح أو آخر 7 أيام أو آخر 30 يوما.";
    }
    case "etat_stock": {
      const item = uniqueCatalogMatch(input, summary.stock);
      return item ? `المخزون المتاح من ${item.name}: ${item.quantity} ${item.unit}، دون الدفعات المحظورة أو المنتهية.` : "حدد مادة واحدة من القائمة؛ الاسم غير موجود أو يحتمل أكثر من نتيجة.";
    }
    case "credits_impayes": return `الديون المفتوحة: ${money(summary.openCreditsDa)}. ${summary.debtors.length ? `أهم المدينين (4 كحد أقصى): ${summary.debtors.map(d => `${d.name}: ${money(d.balanceDa)}`).join(" · ")}` : "لا توجد ديون مفتوحة."}`;
    case "action_relance_client": {
      const debtor = uniqueCatalogMatch(input, summary.allDebtors);
      return debtor ? `تم إعداد تذكير لـ ${debtor.name}: الباقي ${money(debtor.balanceDa)}. افتح مسودة واتساب إن توفرت؛ لا يتم إرسال أي رسالة تلقائيا.` : "حدد اسم زبون واحد للتذكير؛ لا يتم إرسال الرسائل تلقائيا.";
    }
    case "commandes_gateaux":
      if (/(?:semaine|mois|hier|اسبوع|شهر|البارح|امس)/.test(normalizeText(input))) return "المتاح هنا هو طلبات اليوم وغدا فقط. راجع قسم الطلبات للفترة الأخرى.";
      return summary.cakes.length ? `طلبات اليوم وغدا (4 كحد أقصى): ${summary.cakes.map(c => `${c.name} · ${c.date} · الباقي ${money(c.balanceDa)}`).join(" · ")}` : "لا توجد طلبات نشطة لليوم أو غدا.";
    case "alertes_urgentes": {
      const labels: Record<string, string> = { "DLC dépassée": "انتهت الصلاحية", "DLC proche (48 h)": "الصلاحية قريبة (48 ساعة)", "Rupture": "نفاد", "Stock bas": "مخزون منخفض" };
      return summary.alerts.length ? summary.alerts.map(a => `${a.name}: ${labels[a.text] ?? a.text}`).join(" · ") : "لا توجد تنبيهات مخزون.";
    }
    case "controle_ecarts": return summary.cashVarianceDa === null ? "لا توجد إغلاقات متاحة." : `فرق آخر إغلاق: ${money(summary.cashVarianceDa)}.`;
    case "commande_fournisseur": return summary.supplierItems.length ? `اقتراح التموين حسب الحدود المضبوطة: ${summary.supplierItems.map(i => `${i.name}: ${i.label}`).join(" · ")}. تحقق من التغليف.` : "لا يوجد تموين مقترح حسب الحدود المضبوطة.";
    case "action_production_plan": case "action_production_faite": case "action_entree_stock": case "action_declarer_pertes": case "action_encaisser_credit": return "هذه العملية غير مفعلة في المساعد. يرجى استخدام القسم المخصص.";
    case "rentabilite_marges": case "impact_prix": return answerReadQuestion(input, summary); // Résultat détaillé partagé, sans traduction automatique des données métier.
  }
}
