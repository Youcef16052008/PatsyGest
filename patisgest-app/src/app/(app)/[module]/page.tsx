import { logIgnoredError } from "../../../lib/safe-error.ts";
import { computeConnectedRecipeUnitCosts, type ConnectedCostVersion } from "@/lib/connected-recipe-costs";
import { lireLotsPourArticles, type ClientLots } from "@/lib/lots-batch";
import { PricingHubWorkspace } from '@/components/pricing-hub-workspace';
import InvoicePhotoIntake from '@/components/invoice-photo-intake';
import ChargesFacturesList, { type ChargeFactureRow } from '@/components/charges-factures-list';
import LabWorkspace from "@/components/lab-workspace";
import { lireModulesDesactives } from "@/lib/modules-access";
import { notFound, redirect } from "next/navigation";
import type { ReactNode } from "react";
import { canAccessModule, canReadCosts, canWrite, requireSession } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import DemoModule from "@/components/demo-module";
import ClotureForm from "@/components/cloture-form";
import QualityForms, { type NcRow } from "@/components/quality-forms";
import HaccpOneTapPanel from "@/components/haccp-one-tap-panel";
import CakeZeroPaperTools from "@/components/cake-zero-paper-tools";
import PlanningForms from "@/components/planning-forms";
import CakeForms from "@/components/cake-forms";
import CommandeForms from "@/components/commande-forms";
import TransferForm from "@/components/transfer-form";
import { IngredientImpactConnected, type QuickPriceAlert } from "@/components/ingredient-impact-panel";
import { TomorrowLabConnected } from "@/components/tomorrow-lab-panel";
import FlowPlanningOptimizer from "@/components/flow/flow-planning-optimizer";
import { computePriceAlerts } from "@/lib/price-alerts";
import type { CashDrawerDeclaration, ClosingRecord } from "@/lib/reconciliation";
import { lireLots, lireVentesPeriode } from "@/lib/workspace-read";
import { lireDemainAuLabo } from "@/lib/tomorrow-lab-server";
import { jourLocal, plusJours } from "@/lib/workspace-data";
import ReconPanel from "@/components/recon-panel";

import RecallForm from "@/components/recall-form";
import SimulationForm from "@/components/simulation-form";
import CostSheetForm from "@/components/cost-sheet-form";
import QualityAlertsPanel from "@/components/quality-alerts-panel";
import ExportPanel from "@/components/export-panel";
import { TABLES_EXPORT } from "@/lib/csv";
import { etapePourModule } from "@/lib/onboarding";
import ModuleGuide from "@/components/module-guide";
import FournisseurForm from "@/components/fournisseur-form";
import StockWorkspace from "@/components/stock-workspace";
import CashWorkspace from "@/components/cash-workspace";
import ProductionWorkspace from "@/components/production-workspace";
import { PageIntro } from "@/components/workspace-ui";
import ListeCoursesPanel from "@/components/liste-courses-panel";
import ChargeCapacitePanel from "@/components/charge-capacite-panel";
import { lireListeCourses } from "@/lib/courses-server";
import FreeRecipesWorkspace from "@/components/free-recipes-workspace";
import SellerBlindClosing from "@/components/seller-blind-closing";
import StockAlertManager from "@/components/stock-alert-manager";
import { loadFreeRecipesCloud } from "@/lib/actions-free-recipes";
import { moduleDescriptions, columnLabels, readableValue, buildQualiteAlerts, firstParam, loadSimulationModuleData, loadRecettesModuleData, loadClotureModuleData } from "./module-loaders";

const modules = {
  stocks: { title:'Articles & stocks', tables:[['articles','Articles'],['lots','Lots']] },
  achats: { title:'Achats & fournisseurs', tables:[['fournisseurs','Fournisseurs'],['bons_commande','Bons de commande']] },
  recettes: { title:'Mes recettes', tables:[['recette_familles','Recettes']] },
  production: { title:'Production', tables:[['ordres_fabrication','Ordres de fabrication']] },
  transferts: { title:'Transferts', tables:[['transferts','Transferts']] },
  simulation: { title:'Prix & Bénéfices', tables:[['recette_familles','Recettes'],['recette_versions','Versions'],['lots','Lots']] },
  planning: { title:'Planning de production', tables:[['taches_planning','Tâches'],['ordres_fabrication','Ordres de fabrication']] },
  tracabilite: { title:'Traçabilité des lots', tables:[['lots','Lots'],['mouvements','Mouvements']] },
  'cake-design': { title:'Commandes & Gâteaux', tables:[['cakes','Devis et commandes']] },
  qualite: { title:'HACCP & qualité', tables:[['releve_temperatures','Températures'],['nettoyages','Nettoyages'],['non_conformites','Non-conformités']] },
  cloture: { title:'Fermer la caisse du soir', tables:[['clotures','Clôtures']] },
  caisse: { title:'Caisse', tables:[['ventes','Ventes']] },
} as const;
type Module = keyof typeof modules;

const modulesCout = new Set<Module>(['recettes', 'simulation']);
// Le récapitulatif liste les références, pas les ingrédients ni les coûts fournisseurs.
const tablesCout = {
  recette_familles: 'id, code, nom, produit_id',
  recette_versions: 'id, famille_id, version, active, rendement_qte, rendement_unite',
  parametres_couts: 'id',
  bons_commande: 'id, numero, statut, fournisseur_id, date_commande, notes',
  historique_prix: 'id, article_id, fournisseur_id, date_prix, pu',
} as const;
const colonnesLotsSansCout = 'id, numero, article_id, site_id, qte_init, qte_rest, dlc, date_reception, bloque';

function estTableCout(table: string): table is keyof typeof tablesCout {
  return Object.hasOwn(tablesCout, table);
}

export default async function ModulePage({ params, searchParams }: {
  params: Promise<{ module: string }>;
  searchParams: Promise<{
    guide?: string | string[];
    filtre?: string | string[];
    matiere?: string | string[];
    ancien?: string | string[];
    nouveau?: string | string[];
    demain?: string | string[];
  }>;
}) {
  const {module} = await params;
  if (!Object.hasOwn(modules,module)) notFound();
  const key=module as Module, info=modules[key], ctx=await requireSession();
  const modulesDesactives = await lireModulesDesactives(ctx);
  if (modulesDesactives === null) return <p role="alert">Les autorisations sont indisponibles. Réessayez ou contactez le propriétaire.</p>;
  if (modulesDesactives.has(key)) return <p role="alert">Ce module est désactivé pour votre compte. Contactez le propriétaire.</p>;
  const coutsAutorises = canReadCosts(ctx.role);
  if (modulesCout.has(key) && !coutsAutorises && !(ctx.role === 'labo' && key === 'recettes')) redirect('/tableau-de-bord');
  if (!canAccessModule(ctx.role, key)) redirect('/tableau-de-bord');
  const recherche = await searchParams;
  const filtre = recherche.filtre === 'alerte' ? 'alerte' : undefined;
  let limitationSites: ReactNode = null;
  let tousSitesAutorises = true;
  if (ctx.mode === 'supabase' && ctx.role !== 'proprietaire' && ['achats','qualite','planning','tracabilite'].includes(key)) {
    let resultat: boolean | null = null;
    try {
      const {data,error}=await (await createClient()).rpc('patisgest_tous_sites_autorises');
      if (!error && typeof data === 'boolean') resultat=data;
    } catch (ignoredErr) { /* refuser si la vérification est indisponible */ logIgnoredError("page", ignoredErr); }
    if (resultat === null) return <p role="alert">Vérification des sites indisponible. Contactez le propriétaire.</p>;
    if (!resultat) {
      tousSitesAutorises = false;
      if (key !== 'planning') return <p role="alert">Cette fonction utilise des données non attribuées à un site et reste indisponible sans accès à tous les sites. Contactez le propriétaire.</p>;
      limitationSites=<p role="status">Les tâches sans site sont indisponibles sans accès à tous les sites. Les demandes et ordres de vos sites restent accessibles.</p>;
    }
  }
  if (ctx.mode === 'supabase' && ctx.role === 'labo' && (key === 'recettes' || key === 'cake-design' || key === 'achats' || key === 'transferts' || key === 'tracabilite' || key === 'planning')) return <>{limitationSites}<LabWorkspace module={key} ctx={ctx} disabled={modulesDesactives} requestedDate={firstParam(recherche.demain)} tousSitesAutorises={tousSitesAutorises}/></>;
  if (ctx.mode === 'supabase' && ctx.role === 'labo' && !['stocks','production','qualite'].includes(key)) return <p role="alert">Ce module n’est pas encore disponible en vue laboratoire sans données financières.</p>;
  if (ctx.mode === 'pilote-local') return <DemoModule module={key} role={ctx.role} filtre={filtre} shop={ctx.clientNom} guideStep={etapePourModule(key, recherche.guide)}/>;
  const tables = info.tables.filter(([table]) => coutsAutorises || !estTableCout(table));
  const cleGuide = coutsAutorises && canWrite(ctx.role) ? etapePourModule(key, recherche.guide) : undefined;
  const supabase=await createClient();
  if (cleGuide) return <ModuleGuide key={cleGuide} cle={cleGuide} ctx={ctx} db={supabase} module={key} titre={info.title} />;
  if (key === 'stocks') return <StockWorkspace ctx={ctx} db={supabase} filtre={filtre}/>;
  if (key === 'caisse') return <CashWorkspace ctx={ctx} db={supabase} disabledModules={modulesDesactives}/>;
  if (key === 'production') return <ProductionWorkspace ctx={ctx} db={supabase}/>;
  if (key === 'cloture' && ctx.role === 'vendeur') {
    const { data: sitesData } = await supabase.from('sites').select('id, nom, type').eq('client_id', ctx.clientId).order('nom');
    const boutiqueSites = ((sitesData ?? []) as { id: string; nom: string; type?: string | null }[])
      .filter((s) => !s.type || s.type === 'boutique')
      .map((s) => ({ id: s.id, label: s.nom }));
    return <>
      <PageIntro title="Comptage de caisse" description="Comptez les espèces de votre tiroir en fin de journée." />
      <SellerBlindClosing sites={boutiqueSites} mode="supabase" today={jourLocal()} />
    </>;
  }
  const results=await Promise.all(tables.map(async ([table,label])=> {
    const colonnes = estTableCout(table) ? tablesCout[table] : '*';
    const source=ctx.role==='vendeur' ? (table==='lots' ? 'vendeur_lots' : table==='ordres_fabrication' ? 'vendeur_ordres_fabrication' : table) : table;
    const {data,error}=await supabase.from(source).select(colonnes).eq('client_id',ctx.clientId).limit(100)
      .overrideTypes<Record<string, unknown>[], { merge: false }>();
    return {label,data:table==='lots'&&!coutsAutorises?(data??[]).map(({pu: _pu,...rest})=>rest):data,error};
  }));
  let writeForms: ReactNode = null;
  if (key==='simulation' && coutsAutorises) {
    const sim = await loadSimulationModuleData(supabase, ctx.clientId);
    if (sim.catalogUnavailable) return <p role="alert">Catalogue Calcul &amp; Prix indisponible. Rechargez la page.</p>;
    const pAnc = Number(firstParam(recherche.ancien));
    const pNouv = Number(firstParam(recherche.nouveau));
    writeForms=(
      <PricingHubWorkspace
        mode="supabase"
        scopeKey={ctx.clientId}
        sites={sim.hubSites}
        products={sim.hubProducts}
        materials={sim.hubMaterials}
        priceHikes={sim.hubPriceHikes}
        liveMonthlyRevenueDa={sim.liveMonthlyRevenueDa}
        stockSuggestions={sim.stockSuggestions}
        chargesScannerSlot={
          <InvoicePhotoIntake
            mode="supabase"
            defaultMode="facture_charge"
            catalog={sim.allArts}
            sites={sim.siteOptions}
          />
        }
        chargesHistorySlot={
          <ChargesFacturesList
            bills={sim.chargeBills}
            sites={sim.siteOptions}
            migrationMissing={sim.chargesMigrationMissing}
          />
        }
        fefoCostSheetSlot={
          <>
            <CostSheetForm produits={sim.sProduits}/>
            <SimulationForm produits={sim.sProduits} />
          </>
        }
        ingredientImpactSlot={
          <IngredientImpactConnected
            ingredients={sim.ingredients}
            alerts={sim.quickAlerts}
            initialArticleId={firstParam(recherche.matiere)}
            initialAncien={Number.isFinite(pAnc) && pAnc >= 0 ? pAnc : undefined}
            initialNouveau={Number.isFinite(pNouv) && pNouv >= 0 ? pNouv : undefined}
          />
        }
      />
    );
    return (
      <>
        <PageIntro title={info.title} description={moduleDescriptions[key]} />
        {limitationSites}
        <div className="pg-stack">{writeForms}</div>
      </>
    );
  } else if (key==='transferts' && canWrite(ctx.role)) {
    const [tArtRes, tSitesRes] = await Promise.all([
      supabase.from('articles').select('id, code, nom, unite').eq('client_id', ctx.clientId).order('nom').limit(300),
      supabase.from('sites').select('id, nom').eq('client_id', ctx.clientId).order('nom'),
    ]);
    writeForms=<TransferForm
      articles={((tArtRes.data??[]) as {id:string;code:string;nom:string;unite:string}[]).map(a=>({id:a.id,label:`${a.code} · ${a.nom} (${a.unite})`}))}
      sites={((tSitesRes.data??[]) as {id:string;nom:string}[]).map(s=>({id:s.id,label:s.nom}))}
    />;
  } else if (key==='tracabilite') {
    // Rapport de rappel + blocage en cascade (lecture pour tous les rôles).
    const [lotRes,artRes]=await Promise.all([
      supabase.from(ctx.role==='vendeur'?'vendeur_lots':'lots').select('id,numero,article_id').eq('client_id',ctx.clientId).order('numero'),
      supabase.from('articles').select('id,nom,code').eq('client_id',ctx.clientId).limit(1000),
    ]);
    const arts=new Map((artRes.data??[]).map(a=>[a.id,a]));
    const lotRows=(lotRes.data??[]).flatMap(l=>{const a=arts.get(l.article_id); return a?[{id:l.id,label:`${l.numero} · ${a.code} ${a.nom}`}]:[];});
    writeForms=lotRes.error||artRes.error ? <p role="alert">Les lots de traçabilité sont indisponibles.</p> : <RecallForm lots={lotRows} />;
  } else if (key==='recettes' && coutsAutorises && canWrite(ctx.role)) {
    const { stockSuggestions, cloudRes, initialSigOverheadPct } = await loadRecettesModuleData(supabase, ctx.clientId);
    writeForms = (
      <FreeRecipesWorkspace
        scopeKey={ctx.clientId}
        stockSuggestions={stockSuggestions}
        canEdit={canWrite(ctx.role)}
        sessionMode="supabase"
        canReadCosts={false}
        hidePricingUi
        userRole={ctx.role}
        userName={ctx.nom.split(" (")[0]}
        initialCloudRecipes={cloudRes.recipes}
        cloudTableAvailable={cloudRes.tableAvailable}
        initialSigOverheadPct={initialSigOverheadPct}
      />
    );
  } else if (key==='recettes') {
    const cloudRes = await loadFreeRecipesCloud();
    writeForms = (
      <FreeRecipesWorkspace
        scopeKey={ctx.clientId}
        canEdit={false}
        sessionMode="supabase"
        canReadCosts={false}
        hidePricingUi
        userRole={ctx.role}
        userName={ctx.nom.split(" (")[0]}
        initialCloudRecipes={cloudRes.recipes}
        cloudTableAvailable={cloudRes.tableAvailable}
      />
    );
  } else if (key==='cloture' && canWrite(ctx.role)) {
    const clot = await loadClotureModuleData(supabase, ctx.clientId);
    writeForms=<>
      <ClotureForm
        sites={clot.sites}
        articles={clot.articles}
        dailySyntheseBySite={clot.dailySyntheseBySite}
        syntheseDate={clot.syntheseDate}
        dailySales={clot.sales.map(s=>({
          siteId:s.siteId,
          date:s.date,
          totalTTC:s.totalTTC??0,
          modePaiement:s.modePaiement??null,
          paiementsDetail:s.paiementsDetail,
          venteACredit:s.venteACredit,
          timbreFiscalDa:s.timbreFiscalDa,
        }))}
      />
      <ReconPanel entries={clot.recon} cashEntries={clot.cashRecon} siteLabels={clot.siteLabels} ventesTronquees={clot.ventesTronquees} ventesChargees={clot.ventesChargees} />
      <ExportPanel tables={TABLES_EXPORT.filter(t=>!t.cout||canReadCosts(ctx.role)).map(t=>({cle:t.cle,titre:t.titre,cout:t.cout}))} />
    </>;
  } else if (key==='qualite' && canWrite(ctx.role)) {
    // HACCP : relevés/nettoyages/NC en RLS + clôture NC tracée (RPC maj_non_conformite)
    // + rappels qualité calculés côté serveur.
    const ncRows=((results.find(r=>r.label==='Non-conformités')?.data??[]) as {id:string;statut:string;type:string;description:string;action:string}[])
      .map(n=>({id:n.id,statut:n.statut,type:n.type,description:n.description,action:n.action}));
    const alertes=await buildQualiteAlerts(supabase, ctx.clientId, ctx.role);
    writeForms=<>{alertes ? <QualityAlertsPanel alerts={alertes}/> : <p role="alert">Alertes qualité indisponibles : vérifiez la connexion et les autorisations.</p>}<QualityForms ncs={ncRows}/><HaccpOneTapPanel scopeKey={ctx.clientId} canEdit today={jourLocal()}/></>;
  } else if (key==='qualite') {
    // Rappels qualité visibles même en lecture (vendeur).
    const alertes=await buildQualiteAlerts(supabase, ctx.clientId, ctx.role);
    writeForms=alertes ? <QualityAlertsPanel alerts={alertes}/> : <p role="alert">Alertes qualité indisponibles : vérifiez la connexion et les autorisations.</p>;
  } else if (key==='planning') {
    // « Demain au labo » (propriétaire/labo) + demandes de réassort boutique (tous rôles, y compris vendeur).
    const rawDate = firstParam(recherche.demain);
    const targetDate = rawDate && /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : plusJours(jourLocal(), 1);
    const demainData = await lireDemainAuLabo(supabase, ctx.clientId, ctx.role, targetDate);
    const planningSourcesDesactivees = ["stocks", "recettes", "production", "caisse", "cake-design"].some(m=>modulesDesactives.has(m));
    const tomorrowProps = {
      targetDate: demainData.targetDate,
      boutiqueSites: demainData.boutiqueSites,
      labSite: demainData.labSite,
      products: demainData.products,
      restockRequests: demainData.restockRequests,
      plan: planningSourcesDesactivees ? null : demainData.plan,
    };
    if (canWrite(ctx.role)) {
      const [tasksRes,ofsRes,artPricesRes]=await Promise.all([
        supabase.from('taches_planning').select('id, date_tache, tache, of_numero, fait, duree_min, responsable').eq('client_id',ctx.clientId).order('date_tache').limit(100),
        supabase.from('ordres_fabrication').select('numero').eq('client_id',ctx.clientId).order('numero',{ascending:false}).limit(50),
        canReadCosts(ctx.role)
          ? supabase.from('articles').select('id, pv_ht, tva').eq('client_id',ctx.clientId).eq('niveau','produit').limit(300)
          : Promise.resolve({data: [] as {id:string;pv_ht:number|null;tva:number|null}[]}),
      ]);
      const pricesByArticleId:Record<string,number>={};
      if(canReadCosts(ctx.role)) for(const a of (artPricesRes.data??[]) as {id:string;pv_ht:number|null;tva:number|null}[]){const ht=Number(a.pv_ht??0),tva=Number(a.tva??0);if(ht>0)pricesByArticleId[a.id]=Math.round(ht*(1+tva/100)*100)/100;}
      writeForms=<>
        {(demainData.erreur || planningSourcesDesactivees) && <p role="alert">{demainData.erreur ?? "Plan indisponible : un module source est désactivé."}</p>}
        <TomorrowLabConnected {...tomorrowProps} canValidate={canReadCosts(ctx.role)} canCreateOf={!modulesDesactives.has("production")} canTransfer={!modulesDesactives.has("transferts")} />
        {tomorrowProps.plan && <FlowPlanningOptimizer mode="supabase" scopeKey={ctx.clientId} tomorrowPlan={tomorrowProps.plan} pricesByArticleId={canReadCosts(ctx.role)?pricesByArticleId:undefined} canViewMoney={canReadCosts(ctx.role)} canEdit={canWrite(ctx.role)} />}
        <ChargeCapacitePanel
          jour={jourLocal()}
          taches={((tasksRes.data ?? []) as {id:string;date_tache:string;tache:string;fait:boolean;duree_min:number|null;responsable:string|null}[])
            .filter(t => t.date_tache === jourLocal())
            .map(t => ({ id: t.id, libelle: t.tache, dureeMin: Number(t.duree_min ?? 60), fait: t.fait, responsable: t.responsable }))}
        />
        {tousSitesAutorises && <PlanningForms
          tasks={((tasksRes.data??[]) as {id:string;date_tache:string;tache:string;of_numero:string;fait:boolean}[]).map(t=>({id:t.id,date:t.date_tache,tache:t.tache,ofNumero:t.of_numero,fait:t.fait}))}
          ofNumeros={((ofsRes.data??[]) as {numero:string}[]).map(o=>o.numero)}
        />}
      </>;
    } else {
      writeForms=<TomorrowLabConnected {...tomorrowProps} canValidate={false} />;
    }
  } else if (key==='cake-design') {
    const [recipeRes, siteRes, linkRes] = await Promise.all([
      supabase.rpc('cake_options_production'),
      supabase.from('sites').select('id, nom').eq('client_id',ctx.clientId).order('nom'),
      supabase.rpc('cake_liens_production'),
    ]);
    const links = (linkRes.data ?? []) as {cake_id:string;of_numero:string;lots:{numero:string}[]}[];
    const cakeRows=((results.find(r=>r.label==='Devis et commandes')?.data??[]) as {id:string;numero:string;statut:string;client_nom:string;telephone:string|null;date_event:string;nb_parts:number;prix_ht:number;tva_pct:number;acompte:number;notes:string|null;cgv:boolean;cgv_version:string|null;version_id:string|null;of_id:string|null;origine?:string|null;frais_livraison_da?:number;caution_presentoir_da?:number;caution_statut?:string;site_id?:string|null}[])
      .map(c=>{const lien=links.find(l=>l.cake_id===c.id);return {id:c.id,numero:c.numero,statut:c.statut,ofId:c.of_id??null,origineVitrine:c.origine==='vitrine',clientNom:c.client_nom,telephone:c.telephone,dateEvent:c.date_event,nbParts:c.nb_parts,prixHt:c.prix_ht,tvaPct:Number(c.tva_pct??0),acompte:c.acompte,notes:c.notes,cgv:c.cgv,cgvVersion:c.cgv_version,versionId:c.version_id,ofNumero:lien?.of_numero??null,lots:lien?.lots??[],fraisLivraisonDa:Number(c.frais_livraison_da??0),cautionPresentoirDa:Number(c.caution_presentoir_da??0),cautionStatut:c.caution_statut,siteId:c.site_id??null};});
    writeForms=<><CakeForms cakes={cakeRows} recipes={(recipeRes.data??[]) as {version_id:string;nom:string;version:number;rendement_qte:number;rendement_unite:string}[]} sites={(siteRes.data??[]) as {id:string;nom:string}[]} optionsError={Boolean(recipeRes.error || siteRes.error || linkRes.error)} role={ctx.role}/><CakeZeroPaperTools canViewMoney={ctx.role!=='labo'} scopeKey={ctx.clientId} today={jourLocal()}/></>;
  } else if (key==='achats' && canWrite(ctx.role)) {
    // BC multi-lignes + réceptions partielles/totales (RPC creer/recevoir_commande).
    const [artRes,sitesRes,histRes,lotsAchats]=await Promise.all([
      (async () => {
        let r = await supabase.from('articles').select('id, code, nom, niveau, unite, seuil, alerte_jours, pv_ht').eq('client_id',ctx.clientId).order('nom').limit(300);
        if (r.error && (r.error.code === '42703' || r.error.code === 'PGRST204')) {
          r = await supabase.from('articles').select('id, code, nom, niveau, unite, seuil, pv_ht').eq('client_id',ctx.clientId).order('nom').limit(300) as typeof r;
        }
        return r;
      })(),
      supabase.from('sites').select('id, nom').eq('client_id',ctx.clientId).order('nom'),
      supabase.from('historique_prix').select('article_id, fournisseur_id, date_prix, pu').eq('client_id',ctx.clientId).order('date_prix',{ascending:false}).limit(300),
      lireLots(supabase, ctx.clientId, ctx.role),
    ]);
    const priceAlerts=computePriceAlerts(((histRes.data??[]) as {article_id:string;fournisseur_id:string;date_prix:string;pu:number}[])
      .map(h=>({articleId:h.article_id,fournisseurId:h.fournisseur_id,datePrix:h.date_prix,pu:Number(h.pu)})));
    const fourRows=((results.find(r=>r.label==='Fournisseurs')?.data??[]) as {id:string;nom:string}[]);
    const fourById=new Map(fourRows.map(f=>[f.id,f.nom]));
    const [bcRes, courses] = await Promise.all([
      supabase.from('bons_commande').select('id, numero, statut, lignes, fournisseur_id').eq('client_id',ctx.clientId).order('numero',{ascending:false}).limit(100),
      lireListeCourses(ctx.clientId),
    ]);
    const cmdRows=((bcRes.data??[]) as {id:string;numero:string;statut:string;lignes:{articleId:string;qte:number;pu:number;recu:number}[]|null;fournisseur_id:string}[]);
    const artList=(artRes.data??[]) as {id:string;code:string;nom:string;niveau:string;unite:string;seuil:number|null;alerte_jours?:number|null;pv_ht:number|null}[];
    writeForms=<>
      <StockAlertManager
        articles={artList.map(a=>({
          id:a.id,
          code:a.code,
          nom:a.nom,
          niveau:a.niveau,
          unite:a.unite,
          seuil:Number(a.seuil??0),
          ...(a.alerte_jours != null ? { alerteJours: Number(a.alerte_jours) } : {}),
        }))}
        lots={lotsAchats??[]}
        today={jourLocal()}
        mode="supabase"
        scopeKey={ctx.clientId}
      />
      <ListeCoursesPanel donnees={courses} peutVoir={canReadCosts(ctx.role)} />
      <FournisseurForm />
      <CommandeForms
        voirPrix={false}
        alerts={[]}
        fournisseurs={fourRows.map(f=>({id:f.id,label:f.nom}))}
        articles={artList.map(a=>({id:a.id,label:a.pv_ht&&Number(a.pv_ht)>0?`${a.code} — ${a.nom} (${Number(a.pv_ht).toLocaleString('fr-FR')} DA)`:`${a.code} — ${a.nom}`}))}
        sites={((sitesRes.data??[]) as {id:string;nom:string}[]).map(s=>({id:s.id,label:s.nom}))}
        commandes={cmdRows.map(c=>({id:c.id,numero:c.numero,statut:c.statut,fournisseur:fourById.get(c.fournisseur_id)??"",lignes:c.lignes??[]}))}
      />
    </>;
  }
  return <>
    <PageIntro title={info.title} description={moduleDescriptions[key]}/>
    {limitationSites}
    <div className="pg-stack">{writeForms}{results.map(({label,data,error}) => {
      const cols = Object.keys(data?.[0] ?? {}).filter(k => !['id','created_at','updated_at','client_ref'].includes(k) && !k.endsWith('_id')
        && data?.some(r => r[k] != null && (typeof r[k] !== 'object' || Array.isArray(r[k]) && (r[k] as unknown[]).every(v => typeof v === 'string'))));
      return <section key={label} className="pg-card pg-card-pad"><div className="pg-card-head"><h2>{label}</h2></div>
        {error ? <p role="alert" className="text-sm text-red-700">Impossible de charger les données. Rechargez la page.</p> : data?.length && cols.length ?
          <div className="overflow-auto"><table className="w-full text-start text-sm"><thead><tr>{cols.map(k => <th className="border-b p-2 text-xs text-slate-600" scope="col" key={k}>{columnLabels[k] ?? k.replaceAll('_',' ')}</th>)}</tr></thead>
          <tbody>{data.map((row,i) => <tr key={i}>{cols.map(k => <td key={k} className="max-w-xs wrap-anywhere border-b p-2 align-top">{readableValue(row[k])}</td>)}</tr>)}</tbody></table></div> : <p className="text-sm text-slate-500">{data?.length ? 'Aucun détail à afficher.' : 'Aucun enregistrement.'}</p>}
      </section>;
    })}</div>
  </>;
}