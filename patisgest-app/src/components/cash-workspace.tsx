import "server-only";
import Link from "next/link";
import { canSellAtPos, type SessionContext } from "@/lib/auth";
import { articleAffiche, lireArticles, lireHistoriqueCaisse, lireLots, lireSites, produitCaisse, type ArticleRow, type WorkspaceDB } from "@/lib/workspace-read";
import { jourLocal, stockParSite, stockPerimeParSite, type StockLot, type WorkspaceSite } from "@/lib/workspace-data";
import type { Etablissement } from "@/lib/etablissement";
import SaleForm from "./sale-form";
import SignedTransferSlipsPanel from "./signed-transfer-slips-panel";
import { OfflineOperationsPanel } from "./network-ops-suite-panel";
import type { CatalogueHorsLigne } from "@/lib/catalogue-cache";
import SaleHistory from "./sale-history";
import DrawerCashOutsBar from "./drawer-cashouts-bar";
import { B2bQuickDeliveryComposer } from "./b2b-wholesaler-ledger";
import ZImportForm from "./z-import-form";
import AvoirForm from "./avoir-form";
import CreditsWorkspace from "./credits-workspace";
import { loadCreditsCloud } from "@/lib/actions-credits";
import { Icon } from "./workspace-icons";
import { Disclosure, Notice, PageIntro } from "./workspace-ui";

export async function lireIdentiteCaisse(db: WorkspaceDB, ctx: SessionContext): Promise<Etablissement> {
  const { data } = await db.from("clients").select("nom, adresse, telephone, nif, nis, rc").eq("id", ctx.clientId).maybeSingle();
  return { nom: data?.nom ?? ctx.clientNom, adresse: data?.adresse ?? null, telephone: data?.telephone ?? null,
    nif: data?.nif ?? null, nis: data?.nis ?? null, rc: data?.rc ?? null };
}

export function CashPanel({ articles, sites, lots, identite, queueIdentity, clientId, canProduce = false, role, maxVendorDiscountPct = 0, regularCustomers = [] }: {
  articles: ArticleRow[] | null; sites: WorkspaceSite[] | null; lots: StockLot[] | null; identite: Etablissement; queueIdentity: { clientId: string; authUserId: string }; clientId: string; canProduce?: boolean;
  /** Rôle de la session : seul le propriétaire retire une sortie de tiroir déjà saisie. */
  role: SessionContext["role"];
  maxVendorDiscountPct?: number;
  regularCustomers?: { nom: string; telephone?: string | null; type?: "particulier" | "cafe_entreprise" }[];
}) {
  if (articles === null || sites === null) return <Notice kind="error">Impossible de charger les produits ou les sites. Rechargez la page avant d’encaisser.</Notice>;
  const today = jourLocal();
  const stockMap = lots ? stockParSite(lots, today) : null;
  // Seuls les gâteaux produits (ou restants non retirés) apparaissent dans la caisse rapide.
  const produits = articles
    .filter((a) => {
      if (a.niveau !== "produit" || (a.origine === "recette" && !a.recetteActive)) return false;
      if (!stockMap) return false;
      const totalDispo = Object.values(stockMap).reduce((sum, byArt) => sum + (byArt[a.id] ?? 0), 0);
      return totalDispo > 0;
    })
    .map(produitCaisse);
  return <SaleForm key={`${queueIdentity.clientId}:${queueIdentity.authUserId}`} queueIdentity={queueIdentity} articles={produits} sites={sites}
    stock={stockMap} expiredStock={lots ? stockPerimeParSite(lots, today) : null} etablissement={identite} canProduce={canProduce} role={role} maxVendorDiscountPct={maxVendorDiscountPct} regularCustomers={regularCustomers}
    catalogueHorsLigne={{ clientId, produits, sites, identite: identite as unknown as CatalogueHorsLigne["identite"] }}/>;
}

export default async function CashWorkspace({ ctx, db, disabledModules }: { ctx: SessionContext; db: WorkspaceDB; disabledModules?: ReadonlySet<string> | null }) {
  if (disabledModules == null) return <Notice kind="error">Les autorisations sont indisponibles. Rechargez la page.</Notice>;
  const transfertsOn = !disabledModules?.has("transferts");
  const { clientId } = ctx;
  const today = jourLocal();
  const [articles, sites, lots, identite, creditsRes, security] = await Promise.all([
    lireArticles(db, clientId, true), lireSites(db, clientId), lireLots(db, clientId, ctx.role), lireIdentiteCaisse(db, ctx), loadCreditsCloud(), db.from("clients").select("plafond_remise_vendeur_pct").eq("id", clientId).maybeSingle(),
  ]);
  const maxVendorDiscountPct = Number((security.data as { plafond_remise_vendeur_pct?: number } | null)?.plafond_remise_vendeur_pct ?? 0);
  const regularCustomers = creditsRes.credits.filter(c => c.statut !== "annule" && c.telephone.trim()).map(c => ({ nom: c.nomDebiteur, telephone: c.telephone, type: c.typeCompte }));
  const sales = await lireHistoriqueCaisse(db, clientId, (articles ?? []).map(articleAffiche), sites ?? [], ctx.role);
  return <>
    <PageIntro title="Caisse rapide" label="Boutique" description="Touchez les produits, pesez en grammes, encaissez : le ticket s’imprime."
      actions={<><Link href="/cake-design" className="pg-button pg-button-secondary"><Icon name="cake" size={18}/> Commandes</Link><Link href="/stocks" className="pg-button pg-button-secondary"><Icon name="box" size={18}/> Stocks</Link></>}/>
    <div className="pg-stack">
      <CashPanel queueIdentity={{clientId:ctx.clientId,authUserId:ctx.authUserId}} articles={articles} sites={sites} lots={lots} identite={identite} clientId={ctx.clientId} canProduce={ctx.role === "proprietaire"} role={ctx.role} maxVendorDiscountPct={maxVendorDiscountPct} regularCustomers={regularCustomers}/>

      {transfertsOn && (<>
        <B2bQuickDeliveryComposer mode="supabase" scopeKey={ctx.clientId} shop={identite.nom} today={today} compact />
        <SignedTransferSlipsPanel receptionOnly />
      </>)}
      <OfflineOperationsPanel />
      <SaleHistory sales={sales}/>
      {creditsRes.tableAvailable && (
        <Disclosure title="Carnet des crédits" description="Qui doit encore payer, et combien." icon="receipt">
          <CreditsWorkspace mode="supabase" scopeKey={ctx.clientId} shop={identite.nom} today={today} initialCredits={creditsRes.credits} canManageAdmin={ctx.role === "proprietaire"} sites={(sites ?? []).map((s) => ({ id: s.id, label: s.label }))} />
        </Disclosure>
      )}
      {ctx.role === "proprietaire" && (
        <Disclosure title="Retour ou avoir" description="Reprendre un produit vendu : remise en stock ou destruction tracée." icon="receipt">
          <AvoirForm ventes={sales ?? []} />
        </Disclosure>
      )}
      {ctx.role === "proprietaire" && <Disclosure title="Importer un Z de caisse" description="Ajouter les ventes d’une caisse externe." icon="list"><ZImportForm sites={sites ?? []}/></Disclosure>}
    </div>
  </>;
}
