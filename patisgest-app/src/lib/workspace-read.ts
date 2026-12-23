import "server-only";
import type { createClient } from "./supabase/server";
import { plusJours, type CatalogProduct, type ProductionItem, type SaleSummary, type StockArticle, type StockLot, type WorkspaceSite } from "./workspace-data";

export type WorkspaceDB = Awaited<ReturnType<typeof createClient>>;

type Rows<T> = { data: T[] | null; error: unknown };
const PAGE_SIZE = 500;

/**
 * Lit une collection paginée en refusant de dépasser `LIMITE_TOTALE`.
 *
 * NF-01 — correction d'un défaut mesuré : l'ancienne version chargeait jusqu'à
 * 20 000 lignes *puis* renvoyait `null` si la limite était atteinte. Un client
 * avec beaucoup de lots payait donc l'intégralité du coût réseau et mémoire
 * avant d'obtenir une erreur — le pire des deux mondes : lent **et** inutile.
 *
 * Désormais la sonde est faite à la limite, une seule ligne, et l'arrêt est
 * immédiat. Coût en cas de dépassement : une requête d'une ligne, pas 40 pages.
 *
 * Ne jamais présenter un stock partiel : en cas d'échec d'une page, on renvoie
 * `null` et l'appelant affiche une erreur, pas des chiffres faux.
 */
const LIMITE_TOTALE = 20_000;

export async function lirePages<T>(page: (debut: number, fin: number) => PromiseLike<Rows<T>>): Promise<T[] | null> {
  const result: T[] = [];
  while (result.length < LIMITE_TOTALE) {
    const quantite = Math.min(PAGE_SIZE, LIMITE_TOTALE - result.length);
    const { data, error } = await page(result.length, result.length + quantite - 1);
    if (error || !data) return null;
    result.push(...data);
    if (data.length < quantite) return result;
  }
  // La limite est atteinte : une ligne de plus suffit à distinguer « exactement
  // 20 000 » de « tronqué ». Une seule requête, jamais quarante.
  const sonde = await page(LIMITE_TOTALE, LIMITE_TOTALE);
  if (sonde.error || !sonde.data) return null;
  return sonde.data.length > 0 ? null : result;
}

export type ArticleRow = StockArticle & {
  alerte_jours?: number | null;
  pv_ht: number;
  tva: number;
  allergenes: string[];
  traces: string[];
  photo_url?: string | null;
};
export async function lireArticles(db: WorkspaceDB, clientId: string, seulementProduits = false) {
  let withAlerteJours = true;
  const rows = await lirePages<ArticleRow>(async (start, end) => {
    const build = (cols: string) => {
      let select = db.from("articles").select(cols).eq("client_id", clientId);
      if (seulementProduits) select = select.eq("niveau", "produit");
      return select.order("nom").order("id").range(start, end).overrideTypes<ArticleRow[], { merge: false }>();
    };
    const res = await build(
      withAlerteJours
        ? "id, nom, code, niveau, unite, seuil, alerte_jours, pv_ht, tva, allergenes, traces, origine, photo_url"
        : "id, nom, code, niveau, unite, seuil, pv_ht, tva, allergenes, traces, origine, photo_url",
    );
    if (res.error && withAlerteJours && start === 0 && (res.error.code === "42703" || res.error.code === "PGRST204")) {
      withAlerteJours = false;
      return build("id, nom, code, niveau, unite, seuil, pv_ht, tva, allergenes, traces, origine, photo_url");
    }
    return res;
  });
  if (!rows) return null;
  const { data, error } = await db.rpc("catalogue_liaison");
  if (error) return null;
  const active = new Set((data as {article_id: string; recette_active: boolean}[] ?? []).filter(r => r.recette_active).map(r => r.article_id));
  return rows.map(a => ({
    ...a,
    ...(a.alerte_jours != null ? { alerteJours: Number(a.alerte_jours) } : {}),
    recetteActive: active.has(a.id),
  }));
}
/** Lecture sans prix, TVA ni données commerciales pour l'accueil laboratoire. */
export async function lireArticlesQuantites(db: WorkspaceDB, clientId: string, labo = false) {
  type Raw = StockArticle & { alerte_jours?: number | null };
  let withAlerteJours = true;
  const source = labo ? "labo_articles" : "articles";
  const rows = await lirePages<Raw>(async (start, end) => {
    const build = (cols: string) =>
      db.from(source).select(cols).eq("client_id", clientId).order("nom").order("id").range(start, end).overrideTypes<Raw[], { merge: false }>();
    const res = await build(
      withAlerteJours
        ? "id, nom, code, niveau, unite, seuil, alerte_jours, origine"
        : "id, nom, code, niveau, unite, seuil, origine",
    );
    if (res.error && withAlerteJours && start === 0 && (res.error.code === "42703" || res.error.code === "PGRST204")) {
      withAlerteJours = false;
      return build("id, nom, code, niveau, unite, seuil, origine");
    }
    return res;
  });
  return rows?.map(a => ({
    id: a.id,
    nom: a.nom,
    code: a.code,
    niveau: a.niveau,
    unite: a.unite,
    seuil: Number(a.seuil),
    ...(a.alerte_jours != null ? { alerteJours: Number(a.alerte_jours) } : {}),
    origine: a.origine,
  })) ?? null;
}

export const articleAffiche = (a: ArticleRow): StockArticle => ({
  id: a.id,
  nom: a.nom,
  code: a.code,
  niveau: a.niveau,
  unite: a.unite,
  seuil: Number(a.seuil),
  ...(a.alerte_jours != null
    ? { alerteJours: Number(a.alerte_jours) }
    : a.alerteJours !== undefined
      ? { alerteJours: a.alerteJours }
      : {}),
  origine: a.origine,
  recetteActive: a.recetteActive,
});
export const produitCaisse = (a: ArticleRow): CatalogProduct => ({ id: a.id, label: a.nom, code: a.code, unit: a.unite, prixHT: Number(a.pv_ht), tva: Number(a.tva), origine: a.origine, recetteActive: a.recetteActive, photo: a.photo_url ?? undefined });

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Résout automatiquement le site par défaut d'un établissement.
 * Si l'établissement n'a encore aucun site en base, crée « Boutique principale »
 * afin que le propriétaire, le labo et le vendeur ne soient jamais bloqués.
 */
export async function resolveDefaultSiteId(
  db: WorkspaceDB,
  clientId: string,
  requestedSiteId?: string | null,
): Promise<string | null> {
  const candidate = (requestedSiteId ?? "").trim();
  if (UUID_RE.test(candidate)) return candidate;
  const { data: existing } = await db
    .from("sites")
    .select("id, type")
    .eq("client_id", clientId)
    .order("nom")
    .limit(10);
  const list = (existing ?? []) as { id: string; type?: string | null }[];
  if (list.length > 0) {
    const boutique = list.find((s) => s.type === "boutique");
    return (boutique ?? list[0]).id;
  }
  const { data: created } = await db
    .from("sites")
    .insert({ client_id: clientId, nom: "Boutique principale", type: "boutique" })
    .select("id")
    .maybeSingle();
  return (created as { id?: string } | null)?.id ?? null;
}

export async function lireSites(db: WorkspaceDB, clientId: string): Promise<WorkspaceSite[] | null> {
  const rows = await lirePages<{ id: string; nom: string; type: string }>((start, end) => db.from("sites").select("id, nom, type")
    .eq("client_id", clientId).order("nom").order("id").range(start, end));
  if (rows && rows.length === 0) {
    // Auto-provisionne un site par défaut pour éviter tout blocage « Aucun site configuré ».
    const defaultId = await resolveDefaultSiteId(db, clientId);
    if (defaultId) {
      return [{ id: defaultId, label: "Boutique principale", type: "boutique" }];
    }
  }
  return rows?.map(({ id, nom, type }) => ({ id, label: nom, type })) ?? null;
}

export async function lireLots(db: WorkspaceDB, clientId: string, role: "proprietaire" | "labo" | "vendeur" = "proprietaire"): Promise<StockLot[] | null> {
  type LotRow = { id: string; article_id: string; site_id: string; numero: string; qte_rest: number; dlc: string | null; bloque: boolean; congele: boolean; date_reception: string };
  const source = role === "labo" ? "labo_lots" : role === "vendeur" ? "vendeur_lots" : "lots";
  const rows = await lirePages<LotRow>((start, end) => db.from(source).select("id, article_id, site_id, numero, qte_rest, dlc, bloque, congele, date_reception")
    .eq("client_id", clientId).gt("qte_rest", 0).order("id").range(start, end));
  return rows?.map(l => ({ id: l.id, articleId: l.article_id, siteId: l.site_id, numero: l.numero, qte: Number(l.qte_rest), dlc: l.dlc, bloque: l.bloque, congele: l.congele, recu: l.date_reception })) ?? null;
}

export async function lireProduction(db: WorkspaceDB, clientId: string, sites: WorkspaceSite[] | null, apercu?: string, role: "proprietaire" | "labo" | "vendeur" = "proprietaire"): Promise<ProductionItem[] | null> {
  type OrderRow = { id: string; numero: string; statut: string; qte_prevue: number; qte_realisee: number; date_prevue: string; site_id: string; kitchen_stage?: string | null; titre: string | null; devis: string | null; version: number | null };
  const source = role === "labo" ? "labo_ordres_fabrication" : role === "vendeur" ? "vendeur_ordres_fabrication" : "ordres_fabrication";
  let stageAvailable = true;
  const rows = await lirePages<OrderRow>(async (start, end) => {
    // Ne pas charger le snapshot complet (ingrédients/coûts) pour le tableau.
    const build = (cols: string) => {
      let select = db.from(source).select(cols).eq("client_id", clientId);
      if (apercu) select = select.or(`statut.in.(planifie,encours,partiel),date_prevue.gte.${plusJours(apercu, -6)}`);
      return select.order("date_prevue").order("id").range(start, end).overrideTypes<OrderRow[], { merge: false }>();
    };
    const base = "id, numero, statut, qte_prevue, qte_realisee, date_prevue, site_id, titre:snapshot->>recette, devis:snapshot->>devis, version:snapshot->>version";
    const primary = await build(stageAvailable ? base.replace("site_id,", "site_id, kitchen_stage,") : base);
    if (start === 0 && stageAvailable && primary.error && ["42703", "PGRST204"].includes(primary.error.code ?? "") && /kitchen_stage/i.test(primary.error.message ?? "")) { stageAvailable = false; return build(base); }
    return primary;
  });
  const noms = new Map(sites?.map(s => [s.id, s.label]));
  return rows?.map(o => ({ id: o.id, numero: o.numero, title: o.titre || "Fabrication", devis: o.devis, version: o.version == null ? null : Number(o.version), statut: o.statut, kitchenStage: o.kitchen_stage ?? null, planned: Number(o.qte_prevue), done: Number(o.qte_realisee), date: o.date_prevue ?? "", site: noms.get(o.site_id) ?? "" })) ?? null;
}

export async function lireVentesJours(db: WorkspaceDB, clientId: string, today: string) {
  type Row = { date_vente: string; total_ttc: number };
  const rows = await lirePages<Row>((start, end) => db.from("ventes").select("date_vente, total_ttc").eq("client_id", clientId)
    .gte("date_vente", plusJours(today, -13)).lte("date_vente", today).order("id").range(start, end));
  return rows?.map(v => ({ date: v.date_vente, totalTTC: Number(v.total_ttc) })) ?? null;
}

export async function lireHistoriqueCaisse(
  db: WorkspaceDB,
  clientId: string,
  articles: readonly StockArticle[],
  sites: readonly WorkspaceSite[],
  role: "proprietaire" | "labo" | "vendeur" = "proprietaire",
): Promise<SaleSummary[] | null> {
  type VenteHistRow = {
    id: string;
    numero?: string | null;
    source: string;
    mode_paiement?: string | null;
    paiements_detail?: unknown;
    vente_a_credit?: boolean;
    timbre_fiscal_da?: number | null;
    site_id: string;
    date_vente: string | null;
    created_at: string;
    total_ttc: number;
    lignes: unknown;
  };
  let rows: VenteHistRow[] | null = null;
  const primaryTable = role === "vendeur" ? "vendeur_ventes" : "ventes";
  // RT-01 : le vendeur en clôture aveugle ne consulte que les 3 derniers tickets.
  const histLimit = role === "vendeur" ? 3 : 50;
  const selectFrom = (table: string, cols: string) =>
    db.from(table).select(cols).eq("client_id", clientId)
      .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(histLimit)
      .overrideTypes<VenteHistRow[], { merge: false }>();

  const primaryCols =
    primaryTable === "vendeur_ventes"
      ? "id, numero, source, mode_paiement, paiements_detail, vente_a_credit, site_id, date_vente, created_at, total_ttc, lignes"
      : "id, numero, source, mode_paiement, paiements_detail, vente_a_credit, timbre_fiscal_da, site_id, date_vente, created_at, total_ttc, lignes";
  let full = await selectFrom(primaryTable, primaryCols);
  if (full.error && primaryTable === "vendeur_ventes" && ["42P01", "PGRST205"].includes(full.error.code ?? "")) {
    full = await selectFrom("ventes", "id, numero, source, mode_paiement, paiements_detail, vente_a_credit, timbre_fiscal_da, site_id, date_vente, created_at, total_ttc, lignes");
  }
  if (full.error && ["42703", "PGRST204"].includes(full.error.code ?? "")) {
    full = await selectFrom("ventes", "id, numero, source, mode_paiement, site_id, date_vente, created_at, total_ttc, lignes");
  }
  if (!full.error) {
    rows = (full.data ?? []) as VenteHistRow[];
  } else {
    // Repli pré-migration 21 (colonne `mode_paiement` pas encore ajoutée).
    const legacy = await selectFrom("ventes", "id, numero, source, site_id, date_vente, created_at, total_ttc, lignes");
    if (legacy.error) return null;
    rows = (legacy.data ?? []) as VenteHistRow[];
  }
  const produits = new Map(articles.map(a => [a.id, a]));
  const lieux = new Map(sites.map(s => [s.id, s.label]));
  return rows.map(v => ({
    id: String(v.id), numero: v.numero ?? undefined, date: String(v.date_vente ?? v.created_at), site: lieux.get(v.site_id) ?? "",
    totalTTC: Number(v.total_ttc), source: v.source, modePaiement: v.vente_a_credit ? "credit" : v.mode_paiement ?? null,
    items: (Array.isArray(v.lignes) ? v.lignes : []).flatMap(l => {
      if (!l || typeof l !== "object") return [];
      const row = l as { type?: string; articleId?: string; nom?: string; qty?: number; totalTTC?: number };
      if (row.type === "remise" || row.type === "emballage") return [];
      const qte = Number(row.qty);
      if (!Number.isFinite(qte) || qte <= 0) return [];
      const product = row.articleId ? produits.get(row.articleId) : undefined;
      return [{
        ...(row.articleId ? { articleId: row.articleId } : {}),
        name: product?.nom ?? row.nom ?? "Produit non répertorié",
        quantity: qte,
        unit: product?.unite,
        ...(row.totalTTC != null && Number.isFinite(Number(row.totalTTC)) ? { totalTTC: Number(row.totalTTC) } : {}),
      }];
    }),
  }));
}

export type VenteRapprochementRow = {
  ticketCount?: number;
  shift?: "matin" | "soir" | null;
  siteId: string;
  date: string;
  totalTTC: number;
  source: string | null;
  modePaiement: string | null;
  paiementsDetail?: unknown;
  venteACredit?: boolean;
  timbreFiscalDa?: number;
  /**
   * `totalTTC` est le montant réellement encaissé pour la ligne au moment de la
   * vente : sans lui, le CA par produit était recalculé avec le prix catalogue
   * *actuel* dès qu'un tarif changeait, réécrivant l'historique.
   */
  lignes: { articleId: string; qty: number; totalTTC?: number }[];
};

/**
 * Lecture paginée complète des ventes sur une fenêtre de dates (lève le plafond
 * de 500 ventes sur `/cloture` et `/planning`) ; renvoie `truncated: true` si
 * le plafond de sécurité (20 000 tickets) est dépassé afin de le signaler.
 */
export async function lireVentesPeriode(
  db: WorkspaceDB,
  clientId: string,
  depuis: string,
  jusqua?: string,
): Promise<{ rows: VenteRapprochementRow[]; truncated: boolean } | null> {
  type Raw = {
    site_id: string;
    date_vente: string;
    total_ttc: number;
    source?: string | null;
    mode_paiement?: string | null;
    paiements_detail?: unknown;
    vente_a_credit?: boolean;
    timbre_fiscal_da?: number | null;
    lignes: unknown;
  };
  let withMode = true;
  const optional = new Set(["paiements_detail", "vente_a_credit", "timbre_fiscal_da"]);
  const out: VenteRapprochementRow[] = [];
  for (let offset = 0; offset < 20_000; offset += PAGE_SIZE) {
    const cols = ["site_id", "date_vente", "total_ttc", "source", ...(withMode ? ["mode_paiement"] : []), ...optional, "lignes"].join(", ");
    let q = db.from("ventes").select(cols).eq("client_id", clientId).gte("date_vente", depuis);
    if (jusqua) q = q.lte("date_vente", jusqua);
    const res = await q.order("date_vente", { ascending: false }).order("id").range(offset, offset + PAGE_SIZE - 1).overrideTypes<Raw[], { merge: false }>();
    if (res.error) {
      if (offset === 0 && ["42703","PGRST204"].includes(res.error.code)) {
        const message = String(res.error.message ?? "");
        const named = [...optional].filter(name => message.includes(name));
        if (named.length) { for (const name of named) optional.delete(name); offset -= PAGE_SIZE; continue; }
        if (optional.size) { if (message && !/column|does not exist|schema cache/i.test(message)) return null; for (const name of optional) optional.delete(name); offset -= PAGE_SIZE; continue; }
        if (withMode) { withMode = false; offset -= PAGE_SIZE; continue; }
      }
      return null;
    }
    const batch = res.data ?? [];
    for (const v of batch) {
      out.push({
        siteId: v.site_id,
        date: v.date_vente,
        totalTTC: Number(v.total_ttc ?? 0),
        source: v.source ?? null,
        modePaiement: v.vente_a_credit ? "credit" : v.mode_paiement ?? null,
        ...(v.paiements_detail !== undefined ? { paiementsDetail: v.paiements_detail } : {}),
        ...(v.vente_a_credit !== undefined ? { venteACredit: Boolean(v.vente_a_credit) } : {}),
        ...(v.timbre_fiscal_da !== undefined && v.timbre_fiscal_da !== null ? { timbreFiscalDa: Number(v.timbre_fiscal_da) } : {}),
        lignes: Array.isArray(v.lignes)
          ? (v.lignes as { articleId?: string; qty?: number; totalTTC?: number; total_ttc?: number }[]).flatMap((l) => {
              const qty = Number(l?.qty);
              if (!l?.articleId || !Number.isFinite(qty) || qty <= 0) return [];
              // Prix historique de la ligne : la source de vérité reste le montant encaissé.
              const rawLineTtc = l.totalTTC ?? l.total_ttc;
              const parsedTtc = rawLineTtc != null ? Number(rawLineTtc) : undefined;
              return [
                parsedTtc != null && Number.isFinite(parsedTtc)
                  ? { articleId: String(l.articleId), qty, totalTTC: parsedTtc }
                  : { articleId: String(l.articleId), qty },
              ];
            })
          : [],
      });
    }
    if (batch.length < PAGE_SIZE) return { rows: out, truncated: false };
  }
  return { rows: out, truncated: true };
}

/** Le dashboard agrège côté PostgreSQL ; le repli 61 reste explicite et signale sa limite. */
export async function lireVentesDashboard(db: WorkspaceDB, clientId: string, depuis: string, jusqua: string): Promise<{ rows: VenteRapprochementRow[]; truncated: boolean } | null> {
  const { parseDashboardAggregate } = await import("./dashboard-aggregate");
  const { data, error } = await db.rpc("dashboard_multi_boutiques_resume", { p_depuis: depuis, p_jusqua: jusqua });
  if (!error) {
    const parsed = parseDashboardAggregate(data);
    return parsed ? { rows: parsed.rows.map(r => ({ ...r, modePaiement: r.modePaiement ?? null, source: "agregat" })), truncated: false } : null;
  }
  if (["PGRST202", "42883"].includes(error.code)) return lireVentesPeriode(db, clientId, depuis, jusqua);
  return null;
}
