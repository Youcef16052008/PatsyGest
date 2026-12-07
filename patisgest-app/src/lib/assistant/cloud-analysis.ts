import "server-only";
import type { ImpactRecipeLine, ImpactRecipeVersion } from "../ingredient-impact";
import type { WorkspaceSite } from "../workspace-data";
import { lirePages, type ArticleRow, type WorkspaceDB } from "../workspace-read";
import type { CostAnalysisData } from "./analysis";

type Family = { id: string; code: string; nom: string; produit_id: string | null };
type Version = { id: string; famille_id: string; version: number; active: boolean; rendement_qte: number; rendement_unite: string | null; cuisson_perte_pct: number; mo_min: number; energie: number; emballage: number; frais_generaux: number; ingredients: unknown };
type Lot = { id: string; article_id: string; site_id: string; qte_rest: number; pu: number; dlc: string | null; date_reception: string | null; congele: boolean; bloque: boolean };
type Conversion = { unite_from: string; unite_to: string; facteur: number };

/** Si une source manque ou est tronquée, l'analyse est indisponible, pas partielle. */
export async function loadCloudCostAnalysis(db: WorkspaceDB, clientId: string, today: string, articles: ArticleRow[], sites: WorkspaceSite[]): Promise<CostAnalysisData | undefined> {
  try {
    const labo = new Set(sites.filter(s => s.type === "laboratoire").map(s => s.id));
    if (!labo.size) return undefined;
    const [families, versions, lots, conversions, params] = await Promise.all([
      lirePages<Family>((a, b) => db.from("recette_familles").select("id,code,nom,produit_id").eq("client_id", clientId).order("id").range(a, b).overrideTypes<Family[], { merge: false }>()),
      lirePages<Version>((a, b) => db.from("recette_versions").select("id,famille_id,version,active,rendement_qte,rendement_unite,cuisson_perte_pct,mo_min,energie,emballage,frais_generaux,ingredients").eq("client_id", clientId).order("id").range(a, b).overrideTypes<Version[], { merge: false }>()),
      lirePages<Lot>((a, b) => db.from("lots").select("id,article_id,site_id,qte_rest,pu,dlc,date_reception,congele,bloque").eq("client_id", clientId).order("id").range(a, b).overrideTypes<Lot[], { merge: false }>()),
      lirePages<Conversion>((a, b) => db.from("conversions").select("unite_from,unite_to,facteur").eq("client_id", clientId).order("id").range(a, b).overrideTypes<Conversion[], { merge: false }>()),
      db.from("parametres_couts").select("taux_horaire,charges_pct").eq("client_id", clientId).maybeSingle(),
    ]);
    if (!families || !versions || !lots || !conversions || params.error) return undefined;
    const byFamily = new Map(families.map(f => [f.id, f]));
    const byArticle = new Map(articles.map(a => [a.id, a]));
    const rate = params.data?.taux_horaire == null ? null : Number(params.data.taux_horaire);
    const charges = params.data?.charges_pct == null ? 0 : Number(params.data.charges_pct);
    if ((rate !== null && (!Number.isFinite(rate) || rate < 0)) || !Number.isFinite(charges) || charges < 0) return undefined;
    const output: ImpactRecipeVersion[] = [];
    for (const v of versions) {
      const family = byFamily.get(v.famille_id);
      if (!family || !Array.isArray(v.ingredients)) return undefined;
      const product = family.produit_id ? byArticle.get(family.produit_id) : undefined;
      if (family.produit_id && !product) return undefined;
      const values = [v.version, v.rendement_qte, v.cuisson_perte_pct, v.mo_min, v.energie, v.emballage, v.frais_generaux].map(Number);
      if (values.some(n => !Number.isFinite(n) || n < 0) || values[1] <= 0 || values[2] >= 100) return undefined;
      const ingredients: ImpactRecipeLine[] = [];
      for (const raw of v.ingredients) {
        if (!raw || typeof raw !== "object") return undefined;
        const row = raw as Record<string, unknown>;
        const q = Number(row.q ?? row.qte), parage = Number(row.parage ?? row.parage_pct ?? 0);
        const articleId = row.articleId ?? row.article_id, subVersionId = row.subVersionId ?? row.sub_version_id;
        if (!Number.isFinite(q) || q <= 0 || !Number.isFinite(parage) || parage < 0 || (typeof articleId !== "string" && typeof subVersionId !== "string" && typeof row.code !== "string")) return undefined;
        ingredients.push({ q, parage, ...(typeof articleId === "string" ? { articleId } : {}), ...(typeof subVersionId === "string" ? { subVersionId } : {}), ...(typeof row.code === "string" ? { code: row.code } : {}), ...(typeof row.u === "string" ? { u: row.u } : typeof row.unite === "string" ? { u: row.unite } : {}) });
      }
      output.push({ id: v.id, familleId: family.id, familleCode: family.code, familleNom: family.nom, produitId: family.produit_id, produitNom: product?.nom, produitCode: product?.code, pvHt: Number(product?.pv_ht ?? 0), version: values[0], active: Boolean(v.active), rendementQte: values[1], rendementUnite: v.rendement_unite ?? product?.unite ?? "pcs", cuissonPct: values[2], moMin: values[3], tauxHoraire: rate ?? 0, chargesPct: charges, energie: values[4], emballage: values[5], fraisGeneraux: values[6], ingredients });
    }
    if (lots.some(l => !Number.isFinite(Number(l.pu)) || !Number.isFinite(Number(l.qte_rest))) || conversions.some(c => !Number.isFinite(Number(c.facteur)) || Number(c.facteur) <= 0)) return undefined;
    return { today, articles: articles.map(a => ({ id: a.id, nom: a.nom, code: a.code, unite: a.unite, niveau: a.niveau })), versions: output, hourlyRate: rate, chargesPct: charges,
      lots: lots.filter(l => labo.has(l.site_id)).map(l => ({ articleId: l.article_id, lot: { id: l.id, qte_rest: Number(l.qte_rest), pu: Number(l.pu), dlc: l.dlc, date_reception: l.date_reception, congele: l.congele, bloque: l.bloque } })),
      conversions: conversions.map(c => ({ uniteFrom: c.unite_from, uniteTo: c.unite_to, facteur: Number(c.facteur) })) };
  } catch { return undefined; }
}
