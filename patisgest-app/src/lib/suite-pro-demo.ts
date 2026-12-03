/** Adaptateurs démo : les mêmes opérations modifient le vrai état local de démonstration. */
import { addDailyClosing, receivePurchase, type ClosingInputLine, type State } from "./patisgest-store.ts";
import { parseCashDrawerDeclaration } from "./reconciliation.ts";
import { computeAdvancesDeductionForSiteDay, type StaffAttendanceAdvanceEntry } from "./suite-pro-dz.ts";
import { plusJours } from "./workspace-data.ts";

/** Réceptions d'origine, même après épuisement/transfert du lot ; pas les miroirs ni les ajustements. */
export function demoActualPurchases30Days(state: State, today: string): Record<string, number> {
  const lots = new Map(state.lots.filter(l => l.origin?.type === "purchase").map(l => [l.id,l]));
  const from = plusJours(today,-29), amounts = new Map<string, number>();
  for (const movement of state.movements) {
    const lot = lots.get(movement.lotId);
    if (!lot || movement.qte <= 0 || !movement.reference.startsWith("Réception ") || movement.date < from || movement.date > today) continue;
    amounts.set(lot.site,(amounts.get(lot.site) ?? 0)+cents(movement.qte*lot.pu));
  }
  return Object.fromEntries([...amounts].map(([site,amount]) => [site,amount/100]));
}

const cents = (n: number) => Math.round((n + Number.EPSILON) * 100);
export function applyDemoSuiteClosing(state: State, payload: Record<string, unknown>, attendance: readonly StaffAttendanceAdvanceEntry[]): State {
  const site = String(payload.siteId ?? ""), date = String(payload.date ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !state.sites?.some(s => s.id === site)) throw new Error("Date ou site de clôture invalide.");
  const previous = state.closings.filter(c => c.site === site && c.date === date).sort((a,b) => b.revision-a.revision)[0];
  const raw = payload.type === "produits" ? payload.caisseBilan : {fondInitial:payload.fondInitial,sortiesEspeces:payload.sortiesEspeces,especesComptees:payload.especesComptees};
  const declaration = raw && typeof raw === "object" ? parseCashDrawerDeclaration(raw) : null;
  const advances = computeAdvancesDeductionForSiteDay(attendance,site,date);
  const sales = state.sales.filter(s => (s.site ?? "Boutique") === site && s.date.slice(0,10) === date && !s.venteACredit && (s.modePaiement === "especes" || s.modePaiement == null));
  const expected = (sales.reduce((sum,s) => sum+cents(s.totalTTC),0)-cents(declaration?.sortiesEspeces ?? 0)-cents(advances))/100;
  const caisseBilan = declaration ? {...declaration,avances_salariales_da:advances,fond_ouverture:declaration.fondInitial,especes_comptees:declaration.especesComptees,especes_attendues:expected,ecart:(cents(declaration.especesComptees)-cents(declaration.fondInitial)-cents(expected))/100} : null;
  if (payload.type === "produits") {
    if (!Array.isArray(payload.lignes)) throw new Error("Lignes de clôture manquantes.");
    return addDailyClosing(state,date,site,payload.lignes as ClosingInputLine[],Boolean(payload.revise),caisseBilan);
  }
  if (!caisseBilan) throw new Error("Comptage du tiroir requis.");
  // Comme la RPC rapide, conserve les flux produits de la dernière révision.
  return {...state,closings:[...state.closings,{id:crypto.randomUUID(),date,site,revision:(previous?.revision ?? 0)+1,lines:previous?.lines ?? [],caisseBilan}]};
}
export function applyDemoSuitePurchaseReceipt(state: State, payload: Record<string, unknown>): State {
  if (!Array.isArray(payload.receptions) || payload.receptions.length !== 1) throw new Error("La démo réceptionne une ligne de commande à la fois.");
  const row = payload.receptions[0] as {qte:number;numero:string;dlc:string};
  return receivePurchase(state,String(payload.commandeId),Number(row.qte),String(row.numero),String(row.dlc),String(payload.siteId));
}
