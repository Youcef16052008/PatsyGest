import type { createClient } from "@/lib/supabase/server";
import { computeQualityAlerts, type AlerteQualite } from "@/lib/quality-alerts";
import { jourLocal } from "@/lib/workspace-data";

export const moduleDescriptions: Partial<Record<string, string>> = {
  achats: "Préparez les commandes et retrouvez vos fournisseurs.",
  recettes: "Écrivez une recette, voyez son coût et choisissez votre prix.",
  simulation: "Comparez vos prix de vente et vos marges par produit.",
  transferts: "Retrouvez les mouvements de stock entre vos sites.",
  planning: "Préparez la journée et suivez les tâches du laboratoire.",
  tracabilite: "Retrouvez l’origine et les mouvements de chaque lot.",
  'cake-design': "Mariages, anniversaires, acomptes payés, reste à encaisser et suivi client.",
  qualite: "Contrôlez vos températures, nettoyages et alertes.",
  cloture: "Faites le bilan des ventes et des pertes par site.",
};
export const columnLabels: Record<string, string> = {
  numero: "Référence", nom: "Nom", statut: "État", code: "Code", qte: "Quantité", qte_rest: "Reste en stock", qte_init: "Quantité reçue",
  dlc: "DLC", date_reception: "Réception", pv_ht: "Prix de vente", prix_ht: "Montant", pu: "Prix unitaire", fait: "Terminé", bloque: "Bloqué",
  date_event: "Date de l’événement", client_nom: "Client", nb_parts: "Parts", rendement_qte: "Rendement", rendement_unite: "Unité",
  responsable: "Responsable", motif: "Motif", mode_paiement: "Règlement",
};
export const readableValue = (value: unknown) => value == null ? '—' : typeof value === 'boolean' ? value ? 'Oui' : 'Non'
  : Array.isArray(value) ? value.every(v => typeof v === 'string') ? value.join(', ') || '—' : '—' : typeof value === 'object' ? '—' : String(value);

export async function buildQualiteAlerts(supabase: Awaited<ReturnType<typeof createClient>>, clientId: string, role: 'proprietaire' | 'labo' | 'vendeur'): Promise<AlerteQualite[] | null> {
  const [tRes,nRes,ncRes,lotRes,articleRes,tkRes]=await Promise.all([
    supabase.from('releve_temperatures').select('frigo_nom,date_releve,temperature,seuil_max').eq('client_id',clientId).order('date_releve',{ascending:false}).limit(300),
    supabase.from('nettoyages').select('zone,date_nettoyage,fait').eq('client_id',clientId).order('date_nettoyage',{ascending:false}).limit(200),
    supabase.from('non_conformites').select('type,lot_numero,statut,date_nc').eq('client_id',clientId).order('date_nc',{ascending:false}).limit(200),
    supabase.from(role==='labo'?'labo_lots':role==='vendeur'?'vendeur_lots':'lots').select('numero,dlc,qte_rest,bloque,article_id').eq('client_id',clientId).gt('qte_rest',0).order('dlc').limit(500),
    supabase.from(role==='labo'?'labo_articles':'articles').select('id,code,nom').eq('client_id',clientId).limit(1000),
    supabase.from('taches_planning').select('tache,date_tache,fait').eq('client_id',clientId).order('date_tache',{ascending:false}).limit(200),
  ]);
  if(tRes.error||nRes.error||ncRes.error||lotRes.error||articleRes.error||tkRes.error) return null;
  const articles=new Map((articleRes.data??[]).map(a=>[a.id,a]));
  const lots=(lotRes.data??[]).flatMap(l=>{const a=articles.get(l.article_id);return a?[{numero:l.numero,code:a.code,nom:a.nom,dlc:l.dlc,qteRest:l.qte_rest,bloque:l.bloque}]:[];});
  return computeQualityAlerts({
    today: jourLocal(),
    temperatures: (tRes.data??[]).map(t=>({frigoNom:t.frigo_nom,dateReleve:t.date_releve,temperature:t.temperature,seuilMax:t.seuil_max})),
    nettoyages: (nRes.data??[]).map(n=>({zone:n.zone,dateNettoyage:n.date_nettoyage,fait:n.fait})),
    nonConformites: (ncRes.data??[]).map(n=>({type:n.type,lotNumero:n.lot_numero,statut:n.statut,dateNc:n.date_nc})),
    lots,
    taches: (tkRes.data??[]).map(t=>({tache:t.tache,dateTache:t.date_tache,fait:t.fait})),
  });
}

export function firstParam(v?: string | string[]): string | undefined {
  return typeof v === 'string' ? v : Array.isArray(v) ? v[0] : undefined;
}
