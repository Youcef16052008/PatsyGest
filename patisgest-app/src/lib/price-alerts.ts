/**
 * Alertes de variation de prix fournisseur (> 10 %) calculées à partir de
 * l'historique des prix alimenté à chaque réception (migration 10).
 * Pur et testable : compare le dernier prix connu au précédent pour chaque
 * couple (article, fournisseur).
 */

export type PricePoint = {
  articleId: string;
  fournisseurId?: string | null;
  datePrix: string;
  pu: number;
};

export type PriceAlert = {
  articleId: string;
  fournisseurId: string;
  latest: number;
  previous: number;
  deltaPct: number; // variation en % arrondie à 1 décimale
  dateLatest: string;
};

export const PRICE_ALERT_THRESHOLD = 10;

function evaluatePriceSeries(
  articleId: string,
  fournisseurId: string,
  list: PricePoint[],
): PriceAlert | null {
  const sorted = [...list].sort((a, b) =>
    a.datePrix === b.datePrix ? 0 : a.datePrix < b.datePrix ? 1 : -1,
  );
  if (sorted.length < 2) return null;
  const latest = sorted[0];
  const previous = sorted[1];
  if (!(previous.pu > 0)) return null;
  const deltaPct = Math.round(((latest.pu - previous.pu) / previous.pu) * 1000) / 10;
  if (Math.abs(deltaPct) <= PRICE_ALERT_THRESHOLD) return null;
  return {
    articleId,
    fournisseurId,
    latest: latest.pu,
    previous: previous.pu,
    deltaPct,
    dateLatest: latest.datePrix,
  };
}

/**
 * Dernier prix vs précédent par couple (article, fournisseur) — seuil > 10 %.
 * ML-04 : repli global par `articleId` dès qu'un point n'a pas de fournisseur
 * ou qu'aucun couple fournisseur de l'article n'a encore 2 points comparables.
 */
export function computePriceAlerts(points: PricePoint[]): PriceAlert[] {
  const byPair = new Map<string, PricePoint[]>();
  const byArticle = new Map<string, PricePoint[]>();
  const articlesWithUnassigned = new Set<string>();
  const articlesWithPairComparison = new Set<string>();

  for (const p of points) {
    const fId = (p.fournisseurId ?? "").trim();
    const artList = byArticle.get(p.articleId) ?? [];
    artList.push(p);
    byArticle.set(p.articleId, artList);

    if (fId) {
      const key = `${p.articleId}|${fId}`;
      const list = byPair.get(key) ?? [];
      list.push(p);
      byPair.set(key, list);
    } else {
      articlesWithUnassigned.add(p.articleId);
    }
  }

  const alerts: PriceAlert[] = [];
  const alertedArticles = new Set<string>();

  for (const [key, list] of byPair) {
    if (list.length >= 2) {
      const [articleId, fournisseurId] = key.split("|");
      articlesWithPairComparison.add(articleId);
      const alert = evaluatePriceSeries(articleId, fournisseurId, list);
      if (alert) {
        alerts.push(alert);
        alertedArticles.add(articleId);
      }
    }
  }

  // Repli global par articleId (ML-04) : garantit qu'une hausse sans fournisseur_id
  // ou sur changement de fournisseur ne passe jamais sous silence.
  for (const [articleId, list] of byArticle) {
    if (list.length < 2) continue;
    const needsGlobalFallback =
      articlesWithUnassigned.has(articleId) || !articlesWithPairComparison.has(articleId);
    if (!needsGlobalFallback || alertedArticles.has(articleId)) continue;
    const sorted = [...list].sort((a, b) =>
      a.datePrix === b.datePrix ? 0 : a.datePrix < b.datePrix ? 1 : -1,
    );
    const latestFournisseur = (sorted[0]?.fournisseurId ?? "").trim();
    const alert = evaluatePriceSeries(articleId, latestFournisseur, sorted);
    if (alert) {
      alerts.push(alert);
    }
  }

  return alerts.sort((a, b) => Math.abs(b.deltaPct) - Math.abs(a.deltaPct));
}
