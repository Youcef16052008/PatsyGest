import { dinars } from "../workspace-data";
import { answerMarginAnalysis, answerPriceImpact } from "./analysis";
import { uniqueCatalogMatch } from "./catalog-match";
import type { CockpitSummary } from "./engine";
import { classifyReadIntent, normalizeText } from "./nlu-deterministic";

/** Réponses identiques en Cloud et démo, fondées uniquement sur la synthèse autorisée. */
export function answerReadQuestion(input: string, summary: CockpitSummary | null, locale: "fr" | "ar" = "fr"): string {
  if (locale === "ar") return answerArabic(input, summary);
  const intent = classifyReadIntent(input);
  if (intent === "action_interdite") return "Action non autorisée ici : je ne peux pas la faire depuis le chat. Ouvrez le module concerné.";
  if (intent === "inconnu") return "Je n’ai pas compris. Demandez par exemple : « qu’est-ce que j’ai vendu aujourd’hui ? », « il reste du beurre ? » ou « qui me doit de l’argent ? ».";
  if (!summary) return "Vos chiffres ne sont pas encore chargés : données indisponibles. Ouvrez le tableau de bord, puis reposez la question.";
  const money = (n: number) => dinars(n, false);
  switch (intent) {
    case "brief_matin":
      return `Ventes d’aujourd’hui : ${money(summary.todayRevenueDa)} · Argent chez les clients (كريدي) : ${money(summary.openCreditsDa)} · Produits à surveiller : ${summary.alerts.length}.`;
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
      if (otherPeriod || [today, yesterday, week, month].filter(Boolean).length !== 1) return "Précisez la période : aujourd’hui, hier, les 7 derniers jours ou les 30 derniers jours. Un seul choix à la fois.";
      if (week) return `Ventes des 7 derniers jours : ${money(summary.weekRevenueDa)}.`;
      if (month) return `Ventes des 30 derniers jours : ${money(summary.monthRevenueDa)}.`;
      return yesterday ? `Ventes d’hier : ${money(summary.yesterdayRevenueDa)}.` : `Ventes d’aujourd’hui : ${money(summary.todayRevenueDa)}.`;
    }
    case "etat_stock": {
      const item = uniqueCatalogMatch(input, summary.stock);
      return item ? `Il vous reste ${item.quantity} ${item.unit} de ${item.name} (sans les lots bloqués ou périmés).` : "Précisez un seul produit : plusieurs noms correspondent (il faut un produit unique) ou aucun ne correspond, je ne peux donc pas répondre.";
    }
    case "commandes_gateaux":
      if (/(?:semaine|mois|hier|اسبوع|شهر|البارح|امس)/.test(normalizeText(input))) return "Je ne vois ici que les commandes d’aujourd’hui et de demain. Ouvrez Commandes (Cake Design) pour une autre période.";
      return summary.cakes.length ? `Commandes d’aujourd’hui et de demain (4 au plus) : ${summary.cakes.map(c => `${c.name} · ${c.date} · reste ${money(c.balanceDa)}`).join(" · ")}` : "Aucune commande à préparer aujourd’hui ou demain.";
    case "action_relance_client": {
      const debtor = uniqueCatalogMatch(input, summary.allDebtors);
      return debtor ? `Message prêt pour ${debtor.name} : il doit ${money(debtor.balanceDa)}. Vous pouvez l’envoyer par WhatsApp ci-dessous ; rien ne part tout seul.` : "Précisez le nom unique du client : deux clients portent peut-être le même prénom, et je n’envoie aucun message tout seul.";
    }
    case "rentabilite_marges": return answerMarginAnalysis(summary.analysis);
    case "impact_prix": return answerPriceImpact(input, summary.analysis);
    case "action_production_plan": case "action_production_faite": case "action_entree_stock": case "action_declarer_pertes": case "action_encaisser_credit":
      return "Je ne sais pas encore enregistrer ce type d’opération tout seul. Faites-le dans le module concerné (production, stock ou caisse) : c’est plus sûr.";
    case "credits_impayes":
      return `Argent chez les clients : ${money(summary.openCreditsDa)}. ${summary.debtors.length ? `Ceux qui doivent le plus (4 au plus) : ${summary.debtors.map(d => `${d.name} : ${money(d.balanceDa)}`).join(" · ")}` : "Personne ne doit d’argent pour l’instant."}`;
    case "alertes_urgentes":
      return summary.alerts.length ? summary.alerts.map(a => `${a.name} : ${a.text}`).join(" · ") : "Rien à surveiller dans le stock.";
    case "controle_ecarts":
      return summary.cashVarianceDa === null ? "Aucune caisse fermée pour l’instant." : `Au dernier comptage de caisse, la différence était de ${money(summary.cashVarianceDa)}.`;
    case "commande_fournisseur":
      return summary.supplierItems.length ? summary.supplierItems.map(i => `${i.name} : ${i.label}`).join(" · ") : "Rien à racheter pour l’instant avec vos seuils actuels.";
  }
}

/** Réponses en arabe basées sur les mêmes données et décisions que le moteur français. */
function answerArabic(input: string, summary: CockpitSummary | null): string {
  const intent = classifyReadIntent(input);
  if (intent === "action_interdite") return "هذا الإجراء غير مسموح من هنا: افتح القسم المخصص.";
  if (intent === "inconnu") return "لم أفهم الطلب. جرّب مثلاً: «شحال بعت اليوم؟» أو «شحال باقي من الزبدة؟» أو «شكون عليه الكريدي؟».";
  if (!summary) return "الأرقام ما زالت غير محمّلة. افتح لوحة المتابعة ثم أعد السؤال.";
  const money = (n: number) => dinars(n, false);
  switch (intent) {
    case "brief_matin": return `مبيعات اليوم: ${money(summary.todayRevenueDa)} · الكريدي عند الزبائن: ${money(summary.openCreditsDa)} · منتجات يجب مراقبتها: ${summary.alerts.length}.`;
    case "bilan_periode": {
      // La version française décide de la période : ne jamais deviner un calendrier.
      const response = answerReadQuestion(input, summary);
      if (response.startsWith("Ventes d’hier")) return `مبيعات البارح: ${money(summary.yesterdayRevenueDa)}.`;
      if (response.startsWith("Ventes d’aujourd’hui")) return `مبيعات اليوم: ${money(summary.todayRevenueDa)}.`;
      if (response.startsWith("Ventes des 7")) return `مبيعات آخر 7 أيام: ${money(summary.weekRevenueDa)}.`;
      if (response.startsWith("Ventes des 30")) return `مبيعات آخر 30 يوما: ${money(summary.monthRevenueDa)}.`;
      return "حدد الفترة: اليوم، البارح، آخر 7 أيام أو آخر 30 يوما. اختيار واحد فقط.";
    }
    case "etat_stock": {
      const item = uniqueCatalogMatch(input, summary.stock);
      return item ? `المخزون المتاح من ${item.name}: ${item.quantity} ${item.unit}، دون الدفعات المحظورة أو المنتهية.` : "حدد مادة واحدة من القائمة؛ الاسم غير موجود أو يحتمل أكثر من نتيجة.";
    }
    case "credits_impayes": return `الكريدي عند الزبائن: ${money(summary.openCreditsDa)}. ${summary.debtors.length ? `الأكثر عليهم كريدي (4 كحد أقصى): ${summary.debtors.map(d => `${d.name}: ${money(d.balanceDa)}`).join(" · ")}` : "ما كاين حتى كريدي."}`;
    case "action_relance_client": {
      const debtor = uniqueCatalogMatch(input, summary.allDebtors);
      return debtor ? `الرسالة جاهزة لـ ${debtor.name}: عليه ${money(debtor.balanceDa)}. تقدر ترسلها بواتساب من تحت؛ ما شي يتبعت وحدو.` : "حدد اسم زبون واحد فقط: يمكن يكون نفس الاسم عند زبونين، وأنا ما نبعث حتى رسالة وحدي.";
    }
    case "commandes_gateaux":
      if (/(?:semaine|mois|hier|اسبوع|شهر|البارح|امس)/.test(normalizeText(input))) return "المتاح هنا هو طلبات اليوم وغدا فقط. راجع قسم الطلبات للفترة الأخرى.";
      return summary.cakes.length ? `طلبيات اليوم وغدا (4 كحد أقصى): ${summary.cakes.map(c => `${c.name} · ${c.date} · الباقي ${money(c.balanceDa)}`).join(" · ")}` : "ما كاين حتى طلبية لليوم أو غدا.";
    case "alertes_urgentes": {
      const labels: Record<string, string> = { "Date limite dépassée": "انتهت الصلاحية", "Date limite proche (48 h)": "الصلاحية قريبة (48 ساعة)", "Rupture": "نفاد", "Stock bas": "مخزون منخفض" };
      return summary.alerts.length ? summary.alerts.map(a => `${a.name}: ${labels[a.text] ?? a.text}`).join(" · ") : "ما كاين ما يستاهل المراقبة في المخزون.";
    }
    case "controle_ecarts": return summary.cashVarianceDa === null ? "ما زال ما تسدّت حتى كاسة." : `في آخر عدّ للكاسة كان الفارق ${money(summary.cashVarianceDa)}.`;
    case "commande_fournisseur": return summary.supplierItems.length ? `اقتراح التموين حسب الحدود المضبوطة: ${summary.supplierItems.map(i => `${i.name}: ${i.label}`).join(" · ")}. تحقق من التغليف.` : "ما كاين حتى شي حاجة لازم تشريها حسب الحدود الحالية.";
    case "action_production_plan": case "action_production_faite": case "action_entree_stock": case "action_declarer_pertes": case "action_encaisser_credit": return "هذا النوع من العمليات ما نقدرش نسجّلو من هنا. ديرو في القسم المخصص (التحضير، المخزون أو الكاسة): أضمن.";
    case "rentabilite_marges": case "impact_prix": return answerReadQuestion(input, summary); // Résultat détaillé partagé, sans traduction automatique des données métier.
  }
}
