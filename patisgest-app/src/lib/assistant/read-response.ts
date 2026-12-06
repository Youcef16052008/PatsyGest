import { dinars } from "../workspace-data";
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
      const otherPeriod = /(?:semaine|mois|annee|demain|hebdomadaire|mensuel|اسبوع|شهر|سنه|غدا|غدوه|(?:^| )\d)/.test(text);
      if (otherPeriod || today === yesterday) return "Précisez « aujourd’hui » ou « hier » ; les autres périodes ne sont pas encore disponibles.";
      return yesterday ? `CA d’hier : ${money(summary.yesterdayRevenueDa)}.` : `CA du jour : ${money(summary.todayRevenueDa)}.`;
    }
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
