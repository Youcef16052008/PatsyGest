import 'server-only';
import { createClient } from '@/lib/supabase/server';
import type { SessionContext } from '@/lib/auth';
import VersionForm, {type VersionRow} from './version-form';
import LabCakeForm from './lab-cake-form';
import TransferForm from './transfer-form';
import RecallForm from './recall-form';
import PlanningForms from './planning-forms';
import CommandeForms, {type CommandeRow} from './commande-forms';
import FournisseurForm from './fournisseur-form';
import {PageIntro, Notice} from './workspace-ui';
import { lirePlanLaboPrive } from '@/lib/tomorrow-lab-private-server';
import { TomorrowLabConnected } from './tomorrow-lab-panel';
import FreeRecipesWorkspace from './free-recipes-workspace';
import { loadFreeRecipesCloud } from '@/lib/actions-free-recipes';
import StockAlertManager from './stock-alert-manager';
import { lireLots } from '@/lib/workspace-read';
import { jourLocal } from '@/lib/workspace-data';

export default async function LabWorkspace({module,ctx,disabled,requestedDate,tousSitesAutorises}:{disabled:Set<string>;requestedDate?:string;tousSitesAutorises:boolean;module:'recettes'|'cake-design'|'achats'|'transferts'|'tracabilite'|'planning';ctx:SessionContext}) {
 const db=await createClient();
 if(module==='cake-design') {
  const cakes=await db.from('labo_cakes').select('id,numero,client_nom,date_event,nb_parts,statut').eq('client_id',ctx.clientId).order('date_event',{ascending:false}).limit(100);
  return <><PageIntro title="Gâteaux sur commande" description="Dossiers et quantités du laboratoire."/><LabCakeForm cakes={(cakes.data??[]) as {id:string;numero:string;client_nom:string;date_event:string;nb_parts:number;statut:string}[]} unavailable={!!cakes.error}/></>;
 }
 if(module==='planning') {
  const sourcesDesactivees=["stocks","recettes","production","caisse","cake-design"].some(m=>disabled.has(m));
  const [tasks,ofs,demain]=await Promise.all([db.from('taches_planning').select('id,date_tache,tache,of_numero,fait').eq('client_id',ctx.clientId).order('date_tache').limit(100),db.from('labo_ordres_fabrication').select('numero').eq('client_id',ctx.clientId).order('numero',{ascending:false}).limit(50),sourcesDesactivees ? Promise.resolve({error:"Plan indisponible : un module source est désactivé."} as const) : lirePlanLaboPrive(db,ctx.clientId,requestedDate)]);
  if(tasks.error||ofs.error) return <Notice kind="warning">Le planning n&apos;est pas disponible. Vérifiez la connexion, puis signalez-le au propriétaire.</Notice>;
  return <><PageIntro title="Planning de production" description="Tâches et ordres de fabrication."/>{sourcesDesactivees ? <Notice kind="warning">Plan indisponible : un module source est désactivé.</Notice> : "error" in demain ? <Notice kind="warning">{demain.error}</Notice> : <TomorrowLabConnected {...demain} canValidate canCreateOf={!disabled.has("production")} canTransfer={!disabled.has("transferts")}/>}{tousSitesAutorises&&<PlanningForms tasks={(tasks.data??[]).map(t=>({id:t.id,date:t.date_tache,tache:t.tache,ofNumero:t.of_numero,fait:t.fait}))} ofNumeros={(ofs.data??[]).map(o=>o.numero)}/>}</>;
 }
 if(module==='transferts'||module==='tracabilite'||module==='achats') {
  const [articles,sites]=await Promise.all([
    (async () => {
      let r = await db.from('labo_articles').select('id,code,nom,niveau,unite,seuil,alerte_jours').eq('client_id',ctx.clientId).order('nom').limit(500);
      if (r.error && (r.error.code === '42703' || r.error.code === 'PGRST204')) {
        r = await db.from('labo_articles').select('id,code,nom,niveau,unite,seuil').eq('client_id',ctx.clientId).order('nom').limit(500) as typeof r;
      }
      return r;
    })(),
    db.from('sites').select('id,nom').eq('client_id',ctx.clientId).order('nom'),
  ]);
  if(articles.error||sites.error) return <Notice kind="warning">Les articles et les sites ne sont pas disponibles sur cette installation. Vérifiez la connexion, puis signalez-le au propriétaire.</Notice>;
  const articlesOptions=(articles.data??[]).map(a=>({id:a.id,label:`${a.code} · ${a.nom} (${a.unite})`}));
  const sitesOptions=(sites.data??[]).map(x=>({id:x.id,label:x.nom}));
  if(module==='transferts') return <><PageIntro title="Transferts" description="Déplacer des lots entre les sites."/><TransferForm articles={articlesOptions} sites={sitesOptions}/></>;
  if(module==='tracabilite') {
   const lots=await db.from('labo_lots').select('id,numero,article_id').eq('client_id',ctx.clientId).order('numero').limit(500);
   if(lots.error) return <Notice kind="warning">Les lots ne sont pas disponibles sur cette installation. Vérifiez la connexion, puis signalez-le au propriétaire.</Notice>;
   return <><PageIntro title="Traçabilité" description="Rappel et blocage des lots."/><RecallForm lots={(lots.data??[]).map(l=>({id:l.id,label:`${l.numero} · ${articlesOptions.find(a=>a.id===l.article_id)?.label??'Article'}`}))}/></>;
  }
  const [fournisseurs,commandes,lotsLabo]=await Promise.all([db.from('fournisseurs').select('id,nom').eq('client_id',ctx.clientId).order('nom'),db.from('labo_bons_commande').select('id,numero,statut,fournisseur_id,lignes').eq('client_id',ctx.clientId).order('date_bc',{ascending:false}).limit(100),lireLots(db,ctx.clientId,'labo')]);
  if(fournisseurs.error||commandes.error) return <Notice kind="warning">Les achats ne sont pas disponibles sur cette installation. Vérifiez la connexion, puis signalez-le au propriétaire.</Notice>;
  const opts=(fournisseurs.data??[]).map(f=>({id:f.id,label:f.nom}));
  const orders:CommandeRow[]=(commandes.data??[]).map(c=>({id:c.id,numero:c.numero,statut:c.statut,fournisseur:opts.find(f=>f.id===c.fournisseur_id)?.label??'Fournisseur',lignes:c.lignes as CommandeRow['lignes']}));
  const stockArticles=(articles.data??[]).map(a=>({
    id:a.id,
    code:a.code,
    nom:a.nom,
    niveau:a.niveau,
    unite:a.unite,
    seuil:Number(a.seuil??0),
    ...('alerte_jours' in a && a.alerte_jours != null ? { alerteJours: Number(a.alerte_jours) } : {}),
  }));
  return <><PageIntro title="Achats" description="Seuils d’alerte, commandes et réceptions sans consultation des prix enregistrés."/><div className="pg-stack"><StockAlertManager articles={stockArticles} lots={lotsLabo??[]} today={jourLocal()} mode="supabase" scopeKey={ctx.clientId}/><FournisseurForm/><CommandeForms fournisseurs={opts} articles={articlesOptions} sites={sitesOptions} commandes={orders} voirPrix={false}/></div></>;
 }
 const [articles,familles,versions,cloudRes]=await Promise.all([db.from('labo_articles').select('id,code,nom,niveau,unite').eq('client_id',ctx.clientId).order('nom').limit(300),db.from('recette_familles').select('id,code,nom,produit_id').eq('client_id',ctx.clientId).order('nom').limit(300),db.from('labo_recette_versions').select('id,famille_id,version,active,rendement_qte,rendement_unite').eq('client_id',ctx.clientId).limit(300),loadFreeRecipesCloud()]);
 if(articles.error||familles.error||versions.error) return <Notice kind="warning">Les recettes ne sont pas disponibles sur cette installation. Vérifiez la connexion, puis signalez-le au propriétaire.</Notice>;
 const family=familles.data??[], rows=versions.data??[], arts=articles.data??[];
 const options=family.map(f=>({id:f.id,label:`${f.code} — ${f.nom}`}));
 const versionRows:VersionRow[]=rows.flatMap(v=>{const f=family.find(x=>x.id===v.famille_id);return f?[{id:v.id,familleId:v.famille_id,version:v.version,active:v.active,label:`${f.nom} · v${v.version} (${v.rendement_qte} ${v.rendement_unite})`}]:[];});
 const stockSuggestions = arts.filter(a=>a.niveau==='matiere').map(a=>({id:a.id,nom:a.nom,unite:a.unite,prixUnitaireDa:null}));
 return <>
   <PageIntro title="Mes recettes" description="Les ingrédients, les quantités et les prix proposés — sans les coûts." />
   <FreeRecipesWorkspace
     scopeKey={ctx.clientId}
     stockSuggestions={stockSuggestions}
     canEdit={true}
     sessionMode="supabase"
     canReadCosts={false}
     userRole="labo"
     userName={ctx.nom.split(" (")[0]}
     initialCloudRecipes={cloudRes.recipes}
     cloudTableAvailable={cloudRes.tableAvailable}
     stockLinkedNode={<VersionForm familles={options} articles={arts.map(a=>({id:a.id,label:`${a.code} · ${a.nom} (${a.unite})`}))} produits={arts.map(a=>({id:a.id,label:`${a.code} · ${a.nom}`}))} versions={versionRows} subVersions={versionRows.map(v=>({id:v.id,label:v.label}))}/>}
   />
 </>;
}