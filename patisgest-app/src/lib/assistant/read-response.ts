import { dinars } from "../workspace-data";
import { answerMarginAnalysis, answerPriceImpact } from "./analysis";
import { uniqueCatalogMatch } from "./catalog-match";
import type { CockpitSummary } from "./engine";
import { classifyReadIntent, normalizeText } from "./nlu-deterministic";

/** Langues réellement servies par les réponses de lecture (le reste de l’app suit). */
export type AnswerLocale = "fr" | "ar" | "en";

/**
 * Une seule décision de calendrier, partagée par les trois langues : jamais de
 * « 7 derniers jours » interprété comme une semaine calendaire, jamais deux
 * périodes acceptées à la fois.
 */
type Periode = "aujourdhui" | "hier" | "7j" | "30j" | "ambigu";

function periodeDe(input: string): Periode {
  const text = normalizeText(input);
  const today = /(?:aujourd hui|aujourdhui|ce jour|du jour|lyoum|lyom|today|اليوم)/.test(text);
  const yesterday = /(?:hier|barah|bareh|yesterday|البارح|امس)/.test(text);
  // « Cette semaine » et « ce mois » ne signifient pas sept ou trente jours glissants.
  const weekPattern = /(?:les? )?(?:7|sept) derniers? jours?|last (?:7|seven) days|past (?:7|seven) days|(?:اخر|آخر) 7 ايام/;
  const monthPattern = /(?:les? )?(?:30|trente) derniers? jours?|last 30 days|past 30 days|(?:اخر|آخر) 30 يوما/;
  const week = weekPattern.test(text);
  const month = monthPattern.test(text);
  const remaining = text.replace(weekPattern, " ").replace(monthPattern, " ");
  const otherPeriod = /(?:annee|demain|semaine|mois|year|tomorrow|week|month|سنه|غدا|غدوه|اسبوع|شهر|(?:^| )\d)/.test(remaining);
  const choisis = [today, yesterday, week, month].filter(Boolean).length;
  if (otherPeriod || choisis !== 1) return "ambigu";
  if (week) return "7j";
  if (month) return "30j";
  return yesterday ? "hier" : "aujourdhui";
}

/** Réponses identiques en Cloud et démo, fondées uniquement sur la synthèse autorisée. */
export function answerReadQuestion(
  input: string,
  summary: CockpitSummary | null,
  locale: AnswerLocale = "fr",
): string {
  if (locale === "ar") return answerArabic(input, summary);
  if (locale === "en") return answerEnglish(input, summary);
  const intent = classifyReadIntent(input);
  if (intent === "action_interdite") return "Action non autorisée ici : je ne peux pas la faire depuis le chat. Ouvrez le module concerné.";
  if (intent === "inconnu") return "Je n’ai pas compris. Demandez par exemple : « qu’est-ce que j’ai vendu aujourd’hui ? », « il reste du beurre ? » ou « qui me doit de l’argent ? ».";
  if (!summary) return "Vos chiffres ne sont pas encore chargés : données indisponibles. Ouvrez le tableau de bord, puis reposez la question.";
  const money = (n: number) => dinars(n, false);
  switch (intent) {
    case "brief_matin":
      return `Ventes d’aujourd’hui : ${money(summary.todayRevenueDa)} · Argent chez les clients (كريدي) : ${money(summary.openCreditsDa)} · Produits à surveiller : ${summary.alerts.length}.`;
    case "bilan_periode": {
      const periode = periodeDe(input);
      if (periode === "ambigu") return "Précisez la période : aujourd’hui, hier, les 7 derniers jours ou les 30 derniers jours. Un seul choix à la fois.";
      if (periode === "7j") return `Ventes des 7 derniers jours : ${money(summary.weekRevenueDa)}.`;
      if (periode === "30j") return `Ventes des 30 derniers jours : ${money(summary.monthRevenueDa)}.`;
      return periode === "hier" ? `Ventes d’hier : ${money(summary.yesterdayRevenueDa)}.` : `Ventes d’aujourd’hui : ${money(summary.todayRevenueDa)}.`;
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
      // Même décision de période que le français, jamais de calendrier deviné.
      switch (periodeDe(input)) {
        case "hier": return `مبيعات البارح: ${money(summary.yesterdayRevenueDa)}.`;
        case "7j": return `مبيعات آخر 7 أيام: ${money(summary.weekRevenueDa)}.`;
        case "30j": return `مبيعات آخر 30 يوما: ${money(summary.monthRevenueDa)}.`;
        case "aujourdhui": return `مبيعات اليوم: ${money(summary.todayRevenueDa)}.`;
        default: return "حدد الفترة: اليوم، البارح، آخر 7 أيام أو آخر 30 يوما. اختيار واحد فقط.";
      }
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

/** Réponses en anglais simple : mêmes chiffres, mêmes refus, aucun jargon. */
function answerEnglish(input: string, summary: CockpitSummary | null): string {
  const intent = classifyReadIntent(input);
  if (intent === "action_interdite") return "Not allowed from here: I can’t do that from the chat. Open the right module.";
  if (intent === "inconnu") return "I didn’t get that. Try: “what did I sell today?”, “do I still have butter?” or “who owes me money?”.";
  if (!summary) return "Your figures aren’t loaded yet. Open the dashboard, then ask me again.";
  const money = (n: number) => dinars(n, false);
  switch (intent) {
    case "brief_matin":
      return `Today’s sales: ${money(summary.todayRevenueDa)} · Money owed by customers (credit): ${money(summary.openCreditsDa)} · Products to watch: ${summary.alerts.length}.`;
    case "bilan_periode":
      switch (periodeDe(input)) {
        case "hier": return `Yesterday’s sales: ${money(summary.yesterdayRevenueDa)}.`;
        case "7j": return `Sales for the last 7 days: ${money(summary.weekRevenueDa)}.`;
        case "30j": return `Sales for the last 30 days: ${money(summary.monthRevenueDa)}.`;
        case "aujourdhui": return `Today’s sales: ${money(summary.todayRevenueDa)}.`;
        default: return "Pick one period: today, yesterday, the last 7 days or the last 30 days. One at a time.";
      }
    case "etat_stock": {
      const item = uniqueCatalogMatch(input, summary.stock);
      return item ? `You still have ${item.quantity} ${item.unit} of ${item.name} (blocked or expired batches excluded).` : "Name one product only: several names match, or none does, so I can’t answer.";
    }
    case "commandes_gateaux":
      if (/(?:semaine|mois|hier|week|month|yesterday|اسبوع|شهر|البارح|امس)/.test(normalizeText(input))) return "Here I only see today’s and tomorrow’s orders. Open Orders (Cake Design) for another period.";
      return summary.cakes.length ? `Orders for today and tomorrow (4 at most): ${summary.cakes.map(c => `${c.name} · ${c.date} · left ${money(c.balanceDa)}`).join(" · ")}` : "No order to prepare today or tomorrow.";
    case "action_relance_client": {
      const debtor = uniqueCatalogMatch(input, summary.allDebtors);
      return debtor ? `Message ready for ${debtor.name}: they owe ${money(debtor.balanceDa)}. You can send it on WhatsApp below; nothing goes out by itself.` : "Give me one customer name: two customers may share a first name, and I never send a message by myself.";
    }
    case "rentabilite_marges": return answerMarginAnalysis(summary.analysis, "en");
    case "impact_prix": return answerPriceImpact(input, summary.analysis, "en");
    case "action_production_plan": case "action_production_faite": case "action_entree_stock": case "action_declarer_pertes": case "action_encaisser_credit":
      return "I can’t record that kind of operation by myself yet. Do it in the right module (production, stock or till): it’s safer.";
    case "credits_impayes":
      return `Money owed by customers: ${money(summary.openCreditsDa)}. ${summary.debtors.length ? `Biggest debts (4 at most): ${summary.debtors.map(d => `${d.name}: ${money(d.balanceDa)}`).join(" · ")}` : "Nobody owes money right now."}`;
    case "alertes_urgentes": {
      const labels: Record<string, string> = { "Date limite dépassée": "Use-by date passed", "Date limite proche (48 h)": "Use-by date close (48 h)", "Rupture": "Out of stock", "Stock bas": "Low stock" };
      return summary.alerts.length ? summary.alerts.map(a => `${a.name}: ${labels[a.text] ?? a.text}`).join(" · ") : "Nothing to watch in stock.";
    }
    case "controle_ecarts":
      return summary.cashVarianceDa === null ? "No till closed yet." : `At the last till count, the difference was ${money(summary.cashVarianceDa)}.`;
    case "commande_fournisseur":
      return summary.supplierItems.length ? summary.supplierItems.map(i => `${i.name}: ${i.label}`).join(" · ") : "Nothing to buy right now with your current thresholds.";
  }
}
