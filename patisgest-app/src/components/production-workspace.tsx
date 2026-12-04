import "server-only";
import Link from "next/link";
import { canWrite, type SessionContext } from "@/lib/auth";
import { lireArticles, lireLots, lireProduction, lireSites, lireVentesPeriode, type WorkspaceDB } from "@/lib/workspace-read";
import { jourLocal, plusJours } from "@/lib/workspace-data";
import { entriesFromProdLots, type ProdLotRow } from "@/lib/daily-production";
import OfForms from "./of-forms";
import KitchenLabScreen from "./kitchen-lab-screen";
import DailyProductionPanel from "./daily-production-panel";
import BakeryViennoiserieHub from "./bakery-viennoiserie-hub";
import { OvenTimerPanel } from "./recipe-weighing-modal";
import { Disclosure, PageIntro } from "./workspace-ui";

export default async function ProductionWorkspace({ ctx, db }: { ctx: SessionContext; db: WorkspaceDB }) {
  const { clientId } = ctx;
  const canEdit = canWrite(ctx.role);
  const isOwner = ctx.role === "proprietaire";
  const labo = ctx.role === "labo";
  const today = jourLocal();
  const [sites, versionsRes, articlesRaw, lots, ventesPeriode, linkageRes] = await Promise.all([
    lireSites(db, clientId),
    canEdit && !labo ? db.from("recette_versions").select("id, version, recette_familles!inner(nom, produit_id)")
      .eq("client_id", clientId).eq("active",true).order("version", { ascending: false }) : null,
    labo
      ? db.from("labo_articles").select("id, nom, code, niveau, unite, seuil, origine").eq("client_id", clientId).eq("niveau", "produit").order("nom").limit(500).then((r) => (r.error ? [] : (r.data ?? []).map((a) => ({ ...a, pv_ht: 0, tva: 0, recetteActive: undefined as boolean | undefined }))))
      : lireArticles(db, clientId).then((list) => (list ?? []).filter((a) => a.niveau === "produit")),
    lireLots(db, clientId, ctx.role),
    isOwner ? lireVentesPeriode(db, clientId, plusJours(today, -7), today) : Promise.resolve(null),
    db.rpc("catalogue_liaison"),
  ]);
  const [orders, labVersions, familles, cakesRes, prodLotsRes] = await Promise.all([
    lireProduction(db, clientId, sites, undefined, ctx.role),
    labo ? db.from("labo_recette_versions").select("id, version, famille_id").eq("client_id", clientId).eq("active",true) : null,
    db.from("recette_familles").select("id, nom, produit_id").eq("client_id", clientId),
    db.from(labo ? "labo_cakes" : "cakes").select("id, numero, client_nom, date_event, nb_parts, statut").eq("client_id", clientId).gte("date_event", today).order("date_event").limit(20),
    db.from(labo ? "labo_lots" : "lots")
      .select("id, article_id, numero, qte_init, date_reception, created_at")
      .eq("client_id", clientId)
      .like("numero", "PROD-%")
      .gte("date_reception", plusJours(today, -30))
      .order("created_at", { ascending: false })
      .limit(500),
  ]);
  const versions = (versionsRes?.data ?? []).flatMap(v => {
    const famille = Array.isArray(v.recette_familles) ? v.recette_familles[0] : v.recette_familles;
    return famille?.nom && famille.produit_id ? [{ id: v.id, label: `${famille.nom} · v${v.version}` }] : [];
  }).concat((labVersions?.data ?? []).flatMap(v => { const fam = (familles?.data ?? []).find(f => f.id === v.famille_id); return fam?.produit_id ? [{ id: v.id, label: `${fam.nom} · v${v.version}` }] : []; })).sort((a, b) => a.label.localeCompare(b.label, "fr"));
  const cakes = ((cakesRes.data ?? []) as { id: string; numero: string; client_nom: string; date_event: string; nb_parts: number; statut: string }[]).map((c) => ({
    id: c.id,
    numero: c.numero,
    client: c.client_nom,
    eventDate: c.date_event,
    portions: c.nb_parts,
    statut: c.statut,
  }));
  const boutiqueSites = (sites ?? []).filter((s) => s.type === "boutique").map((s) => ({ id: s.id, label: s.label }));
  const fallbackSites = boutiqueSites.length > 0 ? boutiqueSites : (sites ?? []).map((s) => ({ id: s.id, label: s.label }));
  const recipeProductIds = new Set(
    ((familles?.data ?? []) as { produit_id?: string | null }[])
      .map((f) => f.produit_id)
      .filter((id): id is string => Boolean(id)),
  );
  const activeProductIds = new Set(((linkageRes.data ?? []) as {article_id:string;recette_active:boolean}[]).filter(r => r.recette_active).map(r=>r.article_id));
  const products = (articlesRaw ?? [])
    .filter((a) => a.origine !== "revente" && recipeProductIds.has(a.id) && activeProductIds.has(a.id))
    .map((a) => ({
      id: a.id,
      nom: a.nom,
      code: a.code,
      unite: a.unite,
      seuil: Number(a.seuil ?? 0),
      prixTTC: isOwner ? Math.round(Number(a.pv_ht ?? 0) * (1 + Number(a.tva ?? 0) / 100) * 100) / 100 : 0,
    }));
  const dailySales = isOwner && ventesPeriode?.rows
    ? ventesPeriode.rows.map((v) => ({
        date: v.date,
        totalTTC: v.totalTTC,
        lignes: v.lignes,
      }))
    : [];
  const dailyEntries = entriesFromProdLots((prodLotsRes.data ?? []) as ProdLotRow[]);
  return <>
    <PageIntro
      title="Production du jour"
      label="Laboratoire"
      description="Gâteaux, tartes et viennoiseries du jour — renouvelé chaque matin et envoyé directement en caisse."
      actions={<Link href="/planning" className="pg-button pg-button-secondary">Demain au labo →</Link>}
    />
    <div className="pg-stack">
      <OvenTimerPanel scopeKey={clientId} title="Minuteries de four (Production du jour)"/>
      <DailyProductionPanel
        mode="supabase"
        scopeKey={clientId}
        today={today}
        canViewMoney={isOwner}
        authorName={ctx.nom.split(" (")[0]}
        products={products}
        lots={lots ?? []}
        boutiqueSites={fallbackSites}
        sales={dailySales}
        entries={dailyEntries}
        bakeryContent={
          <BakeryViennoiserieHub
            scopeKey={clientId}
            canViewMoney={isOwner}
            today={today}
            products={products}
          />
        }
      />
      <Disclosure title="Écran labo & commandes spéciales" description="Fournées en cours et gâteaux sur commande à préparer." icon="layers">
        <KitchenLabScreen
          mode="supabase"
          scopeKey={clientId}
          today={today}
          auteurNom={ctx.nom.split(" (")[0]}
          auteurRole={ctx.role}
          orders={orders}
          cakes={cakesRes.error || (cakesRes.data?.length ?? 0) >= 20 ? null : cakes}
        />
      </Disclosure>
      <Disclosure title="Ordres de fabrication détaillés (avancé)" description="Créer un OF relié à une version de recette." icon="list">
        <OfForms sites={sites ?? []} orders={orders} canEdit={canEdit} versions={versions} optionsIndisponibles={Boolean(versionsRes?.error || labVersions?.error || familles?.error || !sites)} />
      </Disclosure>
    </div>
  </>;
}