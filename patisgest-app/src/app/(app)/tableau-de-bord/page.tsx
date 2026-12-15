import { cashVarianceFromDeclaration } from "@/lib/reconciliation";
import {computeConnectedRecipeUnitCosts, type ConnectedCostVersion} from "@/lib/connected-recipe-costs";
import {lireLotsPourArticles, type ClientLots} from "@/lib/lots-batch";
import { canReadCosts, canWrite, requireSession } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { compterGuide } from "@/lib/onboarding-server";
import { articleAffiche, lireArticles, lireArticlesQuantites, lireLots, lireProduction, lireSites, lireVentesDashboard } from "@/lib/workspace-read";
import { plusJours, serieVentes } from "@/lib/workspace-data";
import DashboardWorkspace from "@/components/dashboard-workspace";
import DemoDashboard from "@/components/demo-dashboard";
import OnboardingPanel from "@/components/onboarding-panel";
import { CashPanel, lireIdentiteCaisse } from "@/components/cash-workspace";
import { lireModulesDesactives } from "@/lib/modules-access";
import PilotDashboard, { type DashboardUpcomingCake } from "@/components/pilot-dashboard";
import { cakeConnectedTotals } from "@/lib/cake-money";
import { loadCreditsCloud } from "@/lib/actions-credits";
import { loadOwnerPriceAlertsCloud } from "@/lib/actions-price-alerts";
import { loadFreeRecipesCloud } from "@/lib/actions-free-recipes";
import { loadActualPurchases30Days } from "@/lib/actions-suite-pro";
import { computeFreeRecipeSummary } from "@/lib/free-recipes";
import { Notice } from "@/components/workspace-ui";
import type {
  MultiShopClosing,
  MultiShopClosingLine,
  MultiShopSale,
  MultiShopTransfer,
} from "@/lib/multi-boutique-analytics";

/** Conversion Dinars → centimes entiers : supprime toute dérive IEEE-754. */
const cents = (n: number) => Math.round((Number(n) + Number.EPSILON) * 100);

export const dynamic = "force-dynamic";
export const metadata = { title: "Vue d’ensemble — PâtisGest" };

export default async function Dashboard() {
  const ctx = await requireSession();
  const coutsAutorises = canReadCosts(ctx.role);
  const nom = ctx.nom.split(" (")[0];
  const seller = ctx.role === "vendeur";
  if (ctx.mode === "pilote-local") {
    return <DemoDashboard nom={nom} shop={ctx.clientNom} role={ctx.role} />;
  }

  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Algiers", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const db = await createClient();
  const { clientId } = ctx;
  // Même ancre d'ancienneté que le layout : la carte des premiers pas suit
  // exactement la règle des 30 jours (repli local si lecture impossible).
  let accountCreatedAtIso: string | null = null;
  try {
    const { data } = await db
      .from("utilisateurs")
      .select("created_at")
      .eq("auth_user_id", ctx.authUserId)
      .maybeSingle();
    const raw = (data as { created_at?: string | null } | null)?.created_at;
    accountCreatedAtIso = typeof raw === "string" && raw.trim() ? raw : null;
  } catch {
    accountCreatedAtIso = null;
  }
  if (ctx.role === "proprietaire" || ctx.role === "labo") {
    const owner=ctx.role === "proprietaire";
    const disabled = await lireModulesDesactives(ctx);
    if (disabled === null) return <Notice kind="warning">Les autorisations ne sont pas disponibles. Contactez le propriétaire.</Notice>;
    const stocksOn=!disabled.has('stocks'), productionOn=!disabled.has('production');
    const salesOn=owner&&!disabled.has('caisse'), closingOn=owner&&!disabled.has('cloture'), cakesOn=owner&&!disabled.has('cake-design');
    const sitesPromise=lireSites(db,clientId);
    const [articles,lots,sites,orders,ventes,close,cakesRes,fullArticles,creditsRes,clientRes,alertsRes,ownerProgression,recipesRes,freeRecipesRes,resaleCostsRes,transfersRes] = await Promise.all([
      stocksOn ? lireArticlesQuantites(db,clientId,ctx.role === "labo") : null, stocksOn ? lireLots(db,clientId,ctx.role) : null, sitesPromise,
      productionOn ? sitesPromise.then(s=>lireProduction(db,clientId,s,today,ctx.role)) : null,
      salesOn ? lireVentesDashboard(db,clientId,plusJours(today,-59),today) : null,
      closingOn
        ? db
            .from("clotures")
            .select("site_id, caisse_bilan, revision, date_cloture, lignes")
            .eq("client_id", clientId)
            .gte("date_cloture", plusJours(today, -29))
            .lte("date_cloture", today)
            .limit(1000)
        : null,
      cakesOn
        ? db.from("cakes").select("id, numero, client_nom, telephone, date_event, nb_parts, prix_ht, tva_pct, acompte, statut, notes, frais_livraison_da, kitchen_stage").eq("client_id",clientId).not("statut", "in", "(livre,annule)").order("date_event").limit(20)
        : !owner
          ? db.from("labo_cakes").select("id, numero, client_nom, date_event, nb_parts, statut, kitchen_stage").eq("client_id",clientId).gte("date_event",today).order("date_event").limit(20)
          : null,
      owner && stocksOn ? lireArticles(db, clientId) : null,
      salesOn ? loadCreditsCloud() : Promise.resolve({ ok: false, tableAvailable: false, credits: [] }),
      owner ? db.from("clients").select("telephone").eq("id", clientId).maybeSingle() : Promise.resolve({ data: null }),
      owner ? loadOwnerPriceAlertsCloud() : Promise.resolve({ ok: false, tableAvailable: false, alerts: [] }),
      owner && coutsAutorises && canWrite(ctx.role) ? compterGuide(ctx, db) : Promise.resolve(null),
      owner ? db.from("recette_familles").select("id, produit_id").eq("client_id", clientId).not("produit_id","is",null).limit(500) : Promise.resolve({ data: null, error: null }),
      owner ? loadFreeRecipesCloud() : Promise.resolve({ recipes: [] }),
      owner ? db.from("lots").select("article_id,pu,date_reception").eq("client_id",clientId).gt("pu",0).order("date_reception", {ascending:false}).limit(1000) : Promise.resolve({data:[]}),
      owner && !disabled.has("transferts")
        ? db
            .from("transferts")
            .select("id, date_transfert, from_site_id, to_site_id, lignes")
            .eq("client_id", clientId)
            .gte("date_transfert", plusJours(today, -29))
            .lte("date_transfert", today)
            .limit(500)
        : Promise.resolve({ data: null, error: null }),
    ]);
    const [costVersions, costParams, costConversions] = await Promise.all([
      owner && stocksOn ? db.from("recette_versions").select("id,famille_id,version,active,rendement_qte,cuisson_perte_pct,mo_min,energie,emballage,frais_generaux,ingredients").eq("client_id",clientId).limit(1000) : null,
      owner ? db.from("parametres_couts").select("taux_horaire,charges_pct").eq("client_id",clientId).maybeSingle() : null,
      owner ? db.from("conversions").select("unite_from,unite_to,facteur").eq("client_id",clientId).limit(1000) : null,
    ]);
    const costLots = owner && fullArticles ? await lireLotsPourArticles(db as unknown as ClientLots,clientId,fullArticles.map(a=>a.id)) : null;
    const costInput = fullArticles && costVersions && !costVersions.error && !costLots?.erreur ? {
      today, articles:fullArticles, families:recipesRes.data??[],versions:(costVersions.data??[]) as ConnectedCostVersion[],lotsByArticle:costLots?.lots??new Map(),
      hourlyRate:costParams?.data ? Number(costParams.data.taux_horaire):null,chargesPct:Number(costParams?.data?.charges_pct??0),
      conversions:(costConversions?.data??[]).map(c=>({from:c.unite_from,to:c.unite_to,factor:Number(c.facteur)})),
    } : null;
    const unitCostsByArticleId = costInput ? computeConnectedRecipeUnitCosts(costInput) : {};
    const materialUnitCostsByArticleId = costInput ? computeConnectedRecipeUnitCosts({...costInput,costScope:"materials"}) : {};
    for (const lot of resaleCostsRes.data ?? []) {
      if (fullArticles?.some(a => a.id === lot.article_id && a.origine === "revente") && unitCostsByArticleId[lot.article_id] == null) {
        unitCostsByArticleId[lot.article_id] = Number(lot.pu); materialUnitCostsByArticleId[lot.article_id] = Number(lot.pu);
      }
    }
    for (const r of freeRecipesRes.recipes ?? []) {
      if (!r.linkedArticleId) continue;
      const summary = computeFreeRecipeSummary(r, freeRecipesRes.recipes ?? []);
      unitCostsByArticleId[r.linkedArticleId] = summary.costsComplete ? summary.coutParPart : null;
      materialUnitCostsByArticleId[r.linkedArticleId] = summary.costsComplete ? Math.round(summary.coutMatieres/r.portions*100)/100 : null;
    }
    const boutiques=sites?.filter(s=>s.type==='boutique');
    type CloseRow = { site_id: string; date_cloture: string; caisse_bilan: Record<string, unknown> | null; revision: number | null; lignes: unknown };
    const closeUsable = Boolean(close && !close.error && (close.data?.length ?? 0) < 1000);
    const closeRows = (close && closeUsable ? (close.data ?? []) : []) as CloseRow[];
    const closing=owner && boutiques && closeUsable ? boutiques.map(s=>{
      const entries=closeRows.filter(c=>c.site_id===s.id && String(c.date_cloture).slice(0,10)===today).sort((a,b)=>Number(b.revision??0)-Number(a.revision??0));
      return {id:s.id,site:s.label,closed:entries.length>0,cashDeclared:entries[0]?.caisse_bilan!=null};
    }) : null;

    const recipeProductIds = new Set(((recipesRes?.data ?? []) as { produit_id?: string | null }[]).map((r) => r.produit_id).filter((x): x is string => Boolean(x)));
    const priceById = new Map((fullArticles ?? []).map((a) => [a.id, Math.round(Number(a.pv_ht ?? 0) * (1 + Number(a.tva ?? 0) / 100) * 100) / 100]));
    const enrichedArticles = articles
      ? articles.map((a) => ({
          ...a,
          prixTTC: priceById.get(a.id) ?? 0,
          ...(a.niveau === "produit"
            ? { origine: a.origine ?? (recipeProductIds.has(a.id) ? "recette" : "revente") as "recette" | "revente" }
            : {}),
        }))
      : null;
    const upcomingCakes: DashboardUpcomingCake[] = ((cakesRes?.data ?? []) as { id: string; numero: string; client_nom: string; telephone: string | null; date_event: string; nb_parts: number; prix_ht: number; tva_pct: number; acompte: number; statut: string; notes: string | null; frais_livraison_da?: number; kitchen_stage?: string | null }[]).map((c) => {
      const totals = cakeConnectedTotals(Number(c.prix_ht), Number(c.tva_pct ?? 0), Number(c.acompte), Number(c.frais_livraison_da ?? 0));
      return {
        id: c.id,
        numero: c.numero,
        client: c.client_nom,
        telephone: c.telephone,
        eventDate: c.date_event,
        portions: c.nb_parts,
        prixTotalDa: totals.ttc,
        acompteDa: Number(c.acompte),
        resteDa: totals.balance,
        statut: c.statut,
        notes: c.notes,
        kitchenStage: c.kitchen_stage ?? null,
      };
    });
    // --- Pilotage multi-boutiques : ventes, clôtures, transferts (propriétaire uniquement) ---
    const multiShopSales: MultiShopSale[] = ventes && !ventes.truncated
      ? ventes.rows.map((r) => ({
          siteId: r.siteId,
          date: r.date,
          totalTTC: r.totalTTC, ticketCount: r.ticketCount, shift: r.shift,
          modePaiement: r.modePaiement,
          lignes: r.lignes,
        }))
      : [];

    // Espèces réellement encaissées en tiroir, en centimes entiers :
    // les paiements par carte et les chèques/virements n'entrent jamais dans le tiroir.
    const cashCentsBySiteDay = new Map<string, number>();
    for (const s of multiShopSales) {
      if (s.modePaiement !== "especes" && s.modePaiement != null) continue;
      const key = `${s.siteId}::${s.date.slice(0, 10)}`;
      const value = cents(s.totalTTC || 0);
      if (Number.isFinite(value) && value >= 0) {
        cashCentsBySiteDay.set(key, (cashCentsBySiteDay.get(key) ?? 0) + value);
      }
    }

    // Une clôture peut être révisée plusieurs fois (colonne `clotures.revision`,
    // index unique client/date/site/révision). Pour la lecture de pilotage on ne
    // garde que la dernière révision de chaque journée et de chaque site :
    // additionner les révisions compterait deux fois le même stock écoulé.
    const lastRevisionBySiteDay = new Map<string, CloseRow>();
    for (const row of closeRows) {
      const key = `${row.site_id}::${String(row.date_cloture).slice(0, 10)}`;
      const known = lastRevisionBySiteDay.get(key);
      if (!known || Number(row.revision ?? 0) > Number(known.revision ?? 0)) lastRevisionBySiteDay.set(key, row);
    }

    const multiShopClosings: MultiShopClosing[] = owner
      ? [...lastRevisionBySiteDay.values()].map((row) => {
          const cb = row.caisse_bilan;
          const salesCashCents = cashCentsBySiteDay.get(`${row.site_id}::${String(row.date_cloture).slice(0, 10)}`) ?? 0;
          const ecart = cashVarianceFromDeclaration(cb, salesCashCents / 100);
          const rawLignes = Array.isArray(row.lignes) ? row.lignes : [];
          const lignes: MultiShopClosingLine[] = rawLignes
            .filter((l): l is Record<string, unknown> => Boolean(l && typeof l === "object"))
            .map((l) => ({
              articleId: typeof l.articleId === "string" ? l.articleId : typeof l.article_id === "string" ? l.article_id : undefined,
              produit: Number(l.produit ?? 0),
              vendu: Number(l.vendu ?? 0),
              reporte: Number(l.reporte ?? 0),
              jete: Number(l.jete ?? 0),
              casse: Number(l.casse ?? 0),
              offert: Number(l.offert ?? 0),
              priceHT: l.priceHT != null ? Number(l.priceHT) : l.prix_ht != null ? Number(l.prix_ht) : undefined,
            }));
          return {
            siteId: row.site_id,
            date: String(row.date_cloture),
            revision: Number(row.revision ?? 1),
            caisseBilan: cb ? { ecart, especes_comptees: cb.especesComptees !== undefined || cb.especes_comptees !== undefined ? Number(cb.especesComptees ?? cb.especes_comptees) : undefined } : null,
            lignes,
          };
        })
      : [];

    const multiShopTransfers: MultiShopTransfer[] =
      owner && transfersRes && !transfersRes.error && Array.isArray(transfersRes.data)
        ? (transfersRes.data as { id: string; date_transfert: string; from_site_id: string; to_site_id: string; lignes: unknown }[]).flatMap((t) => {
            const rawLines = Array.isArray(t.lignes) ? t.lignes : [];
            return rawLines
              .filter((l): l is Record<string, unknown> => Boolean(l && typeof l === "object"))
              .map((l, idx) => ({
                id: `${t.id}-${idx}`,
                date: String(t.date_transfert),
                fromSiteId: t.from_site_id,
                toSiteId: t.to_site_id,
                articleId: String(l.articleId ?? l.article_id ?? ""),
                qty: Number(l.qty ?? l.qte ?? 0),
              }))
              .filter((x) => x.articleId && x.qty > 0);
          })
        : [];

    const actualPurchases = owner && !disabled.has("achats") ? await loadActualPurchases30Days(today) : null;
    const ownerPhoneDefault = String((clientRes.data as { telephone?: string | null } | null)?.telephone ?? "");
    const recipeCount = recipesRes && !recipesRes.error && Array.isArray(recipesRes.data) ? recipesRes.data.filter(r => articles?.some(a => a.id === r.produit_id && a.niveau === "produit")).length : undefined;
    return <PilotDashboard transfertsEnabled={!disabled.has("transferts")} caisseEnabled={!disabled.has("caisse")} nom={nom} shop={ctx.clientNom} today={today} owner={owner} articles={enrichedArticles} lots={lots} orders={orders} series={ventes && !ventes.truncated ? serieVentes(ventes.rows,today,30):null} sales={ventes && !ventes.truncated ? ventes.rows.map(r=>({date:r.date,ticketCount:r.ticketCount,totalTTC:r.totalTTC,modePaiement:r.modePaiement,paiementsDetail:r.paiementsDetail,venteACredit:r.venteACredit,lignes:r.lignes})) : null} shopIds={boutiques?.map(s=>s.id)??null} sites={sites} multiShopSales={multiShopSales} multiShopClosings={multiShopClosings} multiShopTransfers={multiShopTransfers} closing={closing} unitCostsByArticleId={unitCostsByArticleId} materialUnitCostsByArticleId={materialUnitCostsByArticleId} recipeCount={recipeCount} upcomingCakes={upcomingCakes} cakesAvailable={Boolean(cakesRes && !cakesRes.error && (cakesRes.data?.length ?? 0) < 20)} mode="supabase" scopeKey={clientId} ownerPhoneDefault={ownerPhoneDefault} initialCredits={creditsRes.credits} creditsTableAvailable={creditsRes.ok && creditsRes.tableAvailable} initialOwnerAlerts={alertsRes.alerts} progression={ownerProgression} actualPurchasesBySite={actualPurchases?.ok ? actualPurchases.bySite : null} salesTruncated={ventes?.truncated ?? false} accountCreatedAtIso={accountCreatedAtIso}/>;
  }
  const afficheOnboarding = ctx.mode === 'supabase' && coutsAutorises && canWrite(ctx.role);
  const guide = afficheOnboarding ? compterGuide(ctx, db) : null;
  const sitesPromise = lireSites(db, clientId);
  const [articles, lots, sites, progression, identite, security, creditsRes] = await Promise.all([
    lireArticles(db, clientId, seller),
    lireLots(db, clientId, ctx.role),
    sitesPromise,
    guide,
    lireIdentiteCaisse(db, ctx),
    seller ? db.from("clients").select("plafond_remise_vendeur_pct").eq("id", clientId).maybeSingle() : Promise.resolve({ data: null }),
    seller ? loadCreditsCloud() : Promise.resolve({ credits: [] }),
  ]);
  const maxVendorDiscountPct = Number((security.data as { plafond_remise_vendeur_pct?: number } | null)?.plafond_remise_vendeur_pct ?? 0);
  const regularCustomers = creditsRes.credits.filter(c => c.statut !== "annule" && c.telephone.trim()).map(c => ({ nom: c.nomDebiteur, telephone: c.telephone, type: c.typeCompte }));
  return <DashboardWorkspace nom={nom} shop={ctx.clientNom} today={today} canReadRecipes={coutsAutorises} seller={seller} mode="supabase" accountCreatedAtIso={accountCreatedAtIso}
    articles={articles?.map(articleAffiche) ?? null} lots={lots} orders={null} series={null}
    guide={progression ? <OnboardingPanel progression={progression}/> : afficheOnboarding ? <Notice kind="warning">Guide indisponible. Vérifiez votre connexion et rechargez la page.</Notice> : null}
    caisse={<CashPanel queueIdentity={{clientId:ctx.clientId,authUserId:ctx.authUserId}} articles={articles} sites={sites} lots={lots} identite={identite} clientId={ctx.clientId} role={ctx.role} maxVendorDiscountPct={maxVendorDiscountPct} regularCustomers={regularCustomers}/>}/>;
}
