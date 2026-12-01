/** Projection locale déterministe de la file durable. Le cache n'est jamais un accusé serveur. */
import type { SuiteProCloudData } from "./actions-suite-pro";
import type { OfflineOpKind } from "./offline-ops-queue";
import { rollingSigHistory, type CustomerCrmRecord, type SigMonthlySnapshot, type SignedTransferSlip, type StaffAttendanceAdvanceEntry, type SupplierDebtEntry, type VitrineRestockAlert } from "./suite-pro-dz";

const upsert = <T extends { id: string }>(rows: readonly T[], item: T): T[] => rows.some(r => r.id === item.id) ? rows.map(r => r.id === item.id ? item : r) : [item, ...rows];
export function projectSuiteProOperation(state: SuiteProCloudData, kind: OfflineOpKind, data: Record<string, unknown>, at: string, userName: string): SuiteProCloudData {
  const id = String(data.id ?? ""), today = at.slice(0, 10);
  if (!id) return state;
  switch (kind) {
    case "pointage": return { ...state, attendance: upsert(state.attendance, data as unknown as StaffAttendanceAdvanceEntry) };
    case "dette": return { ...state, debts: upsert(state.debts, data as unknown as SupplierDebtEntry) };
    case "sig_snapshot": return { ...state, history: rollingSigHistory(upsert(state.history.filter(h => h.moisIso !== data.moisIso), data as unknown as SigMonthlySnapshot), today) };
    case "sig_config": return { ...state, ...(data.config ? { config: data.config as SuiteProCloudData["config"] } : {}), ...(data.objectifs ? { targets: data.objectifs as Record<string, number> } : {}), ...(data.bankBalanceDa !== undefined ? { bankBalanceDa: Number(data.bankBalanceDa) } : {}) };
    case "alerte_vitrine": return { ...state, alerts: data.action === "statut" ? state.alerts.map(a => a.id === id ? { ...a, statut: data.statut as VitrineRestockAlert["statut"] } : a) : upsert(state.alerts, { ...data, createdAt: at, createdBy: userName, statut: "en_attente" } as VitrineRestockAlert) };
    case "transfert": return { ...state, transfers: upsert(state.transfers, { ...data, date: today, statut: "envoye_labo", signedByBoutique: null, receivedAt: null, createdAt: at } as unknown as SignedTransferSlip) };
    case "reception": return data.type === "achat" || !Array.isArray(data.lines) ? state : { ...state, transfers: state.transfers.map(t => {
      if (t.id !== id) return t;
      const received = data.lines as {articleId:string;qtyReceived:number}[];
      const lines = t.lines.map(l => ({...l,qtyReceived:received.find(r=>r.articleId===l.articleId)?.qtyReceived ?? null}));
      return {...t,signedByBoutique:String(data.signedByBoutique),receivedAt:at,lines,statut:lines.some(l=>l.qtyReceived!==l.qtySent)?"ecart_signale":"recu_conforme"};
    }) };
    case "crm": {
      const previous = state.crm.find(c => c.telephone === data.telephone);
      const item = { visites: 0, totalDepenseDa: 0, points: 0, ...previous, ...data, id: previous?.id ?? id } as CustomerCrmRecord;
      return { ...state, crm: upsert(state.crm, item) };
    }
    default: return state;
  }
}

/** Validation structurelle des caches : un JSON tronqué ou une ligne incomplète ne doit pas planter l'interface. */
export function validSuiteLocalValue(key: string, value: unknown): boolean {
  const object = (v: unknown): v is Record<string,unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);
  const numeric = (v: unknown) => typeof v === "number" && Number.isFinite(v);
  const strings = (r:Record<string,unknown>, fields:string[]) => fields.every(f => typeof r[f] === "string");
  const numbers = (r:Record<string,unknown>, fields:string[]) => fields.every(f => numeric(r[f]));
  let check: ((r:Record<string,unknown>)=>boolean) | null = null;
  if (key.startsWith("patisgest.attendance_advances.v1.")) check = r=>strings(r,["date","siteId","employeNom","role","statut"]) && numbers(r,["salaireJourDa","avanceDa"]) && typeof r.prisAuTiroir === "boolean";
  if (key.startsWith("patisgest.vitrine_alerts.v1.")) check = r=>strings(r,["siteId","siteLabel","articleId","articleNom","statut","createdAt"]) && numbers(r,["qtyRequested","currentStock"]);
  if (key.startsWith("patisgest.crm_clients.v1.")) check = r=>strings(r,["nom","telephone"]) && numbers(r,["visites","totalDepenseDa","points"]);
  if (key.startsWith("patisgest.signed_transfers.v1.")) check = r=>strings(r,["date","fromSiteId","fromSiteLabel","toSiteId","toSiteLabel","statut","signedByLabo","createdAt"]) && Array.isArray(r.lines) && r.lines.every(l=>object(l) && strings(l,["articleId","articleNom","unite"]) && numeric(l.qtySent) && (l.qtyReceived === null || numeric(l.qtyReceived)));
  if (key.startsWith("patisgest.sig_history.v1.")) check = r=>strings(r,["moisIso","label","frozenAt"]) && numbers(r,["caMensuelDa","matieresDa","masseSalarialeDa","ebeDa"]);
  if (key.startsWith("patisgest.supplier_debts.v1.")) check = r=>strings(r,["fournisseurNom","categorie","statut"]) && numbers(r,["montantTotalDa","montantRegleDa"]) && (r.dateEcheance === null || typeof r.dateEcheance === "string");
  if (key.startsWith("patisgest.oven_timers.v1.")) check = r=>strings(r,["label"]) && numeric(r.deadline);
  if (check) return Array.isArray(value) && value.every(r=>object(r) && typeof r.id === "string" && check(r));
  if (key.startsWith("patisgest.bank_balance.v1.")) return numeric(value);
  return true;
}
