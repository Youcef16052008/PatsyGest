import { dinars } from "../workspace-data";
import { answerMarginAnalysis, answerPriceImpact } from "./analysis";
import { uniqueCatalogMatch } from "./catalog-match";
import type { CockpitSummary } from "./engine";
import { classifyReadIntent, normalizeText } from "./nlu-deterministic";

/** Réponses identiques en Cloud et démo, fondées uniquement sur la synthèse autorisée. */
export function answerReadQuestion(input: string, summary: CockpitSummary | null): string {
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
