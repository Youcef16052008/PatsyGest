import { creditBalanceDa } from "../credits";
import type { AssistantLocale, AssistantResponse, AssistantSnapshot, CockpitSummary as RichCockpitSummary, ParsedCommand } from "./types";
import { parseAssistantCommand } from "./nlu-deterministic";
import { handleActionIntent } from "./handlers-actions";
import { answerReadQuestion } from "./read-response";
import { buildCockpitSummary as buildRichCockpit } from "./cockpit.ts";
import { buildCockpitSummary, legacySnapshot } from "./read-summary.ts";

// Compatibilité : le résumé de lecture et ses types restent importables depuis
// `engine.ts` (consommateurs historiques). Le moteur ci-dessous ne fait que
// orchestrer : résumé riche → `cockpit.ts`, résumé de lecture → `read-summary.ts`.
export { buildCockpitSummary } from "./read-summary.ts";
export type { CockpitSnapshot, CockpitSummary } from "./read-summary.ts";

export function buildRichCockpitSummary(snapshot: AssistantSnapshot, locale: AssistantLocale = "fr"): RichCockpitSummary {
  return buildRichCockpit(snapshot, locale);
}

export function runAssistantEngine(input: string | ParsedCommand, snapshot: AssistantSnapshot, locale: AssistantLocale = "fr"): AssistantResponse {
  const catalog = { articles: snapshot.articles, recipes: snapshot.recipes, clients: snapshot.credits.map(c => ({ id: c.id, nom: c.nomDebiteur, telephone: c.telephone, balanceDa: creditBalanceDa(c) })) };
  const parsed: ParsedCommand = typeof input === "string" ? parseAssistantCommand(input, catalog, snapshot.today) : input;
  const isAr = locale === "ar";
  const src = snapshot.mode === "demo" ? "Démonstration" : "Données Cloud";
  const baseId = crypto.randomUUID();
  const periodLabel = parsed.targetDate;
  const action = handleActionIntent({ parsed, snapshot, isAr, src, periodLabel, baseId });
  if (action) return action;
  const summary = answerReadQuestion(parsed.rawText, buildCockpitSummary(legacySnapshot(snapshot)), locale);
  return { id: baseId, intent: parsed.intent, confidence: parsed.confidence, title: isAr ? "المساعد" : "PâtiAssistant", summary, sourceLabel: src, periodLabel, kpis: [], rows: [], links: [{ label: isAr ? "لوحة التحكم" : "Tableau de bord", href: "/tableau-de-bord", kind: "nav" }], quickSuggestions: ["Brief du matin", "Bilan d’hier", "Liste de courses grossiste", "Contrôle écarts caisse", "Alertes stock & dates", "Produits à perte"], pendingAction: null, isUnknown: parsed.intent === "inconnu" };
}
