import type { CashReconEntry, ReconEntry } from "@/lib/reconciliation";
import { dinars, quantite } from "@/lib/workspace-data";

/**
 * Rapprochement de fin de journée (lecture seule) en deux bilans séparés :
 * 1) Bilan PRODUITS (quantités : vendu déclaré vs sorties de caisse du jour/site).
 * 2) Bilan TIROIR-CAISSE (DA TTC : fond initial + ventes espèces − sorties justifiées
 *    = espèces attendues vs espèces comptées ; chèque/virement et imports Z à part).
 */
export default function ReconPanel({
  entries,
  cashEntries = [],
  siteLabels,
  ventesTronquees = false,
  ventesChargees,
}: {
  entries: ReconEntry[];
  cashEntries?: CashReconEntry[];
  siteLabels: Record<string, string>;
  ventesTronquees?: boolean;
  ventesChargees?: number;
}) {
  const cashByCloture = new Map(cashEntries.map((c) => [c.clotureId, c]));

  return (
    <section className="mb-6 rounded-2xl border border-[var(--pg-line)] bg-[var(--pg-surface)] p-5 text-start">
      <h2 className="mb-1 font-bold text-[var(--pg-ink)]">Rapprochement fin de journée · produits &amp; tiroir-caisse</h2>
      <p className="mb-3 text-xs text-[var(--pg-muted)]">
        Lecture seule (dernière révision par date et site). Les écarts de quantités produits et les écarts
        d&apos;espèces en tiroir sont calculés et présentés séparément. Aucun stock ni vente n&apos;est modifié.
      </p>
      {ventesTronquees && (
        <div
          role="alert"
          className="mb-3 rounded-lg border border-[var(--pg-warn-line)] bg-[var(--pg-warn-bg)] p-3 text-xs text-[var(--pg-warn-ink)]"
        >
          <strong>Attention — période très volumineuse :</strong> le rapprochement porte sur les{" "}
          {ventesChargees != null ? ventesChargees.toLocaleString("fr-DZ") : "premiers"} tickets chargés ; les
          clôtures les plus anciennes peuvent être partielles.
        </div>
      )}
      {entries.length === 0 && <p className="text-sm text-[var(--pg-muted)]">Aucune clôture à rapprocher.</p>}
      <div className="space-y-4">
        {entries.map((e) => {
          const cb = cashByCloture.get(e.clotureId);
          const hasHorsEspeces =
            cb != null &&
            (cb.ventesAutreTTC > 0 ||
              cb.ventesImportZTTC > 0 ||
              cb.ventesModeNonPreciseTTC > 0);
          return (
            <div key={e.clotureId} className="space-y-3 rounded-xl border border-[var(--pg-line)] bg-[var(--pg-surface)] p-4">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <b className="tabular-nums text-[var(--pg-ink)]">{e.date}</b>
                <span className="text-[var(--pg-muted)]">{siteLabels[e.siteId] ?? e.siteId.slice(0, 8)}</span>
                <span className="rounded-md border border-[var(--pg-line)] bg-[var(--pg-subtle)] px-2 py-0.5 text-xs font-bold tabular-nums text-[var(--pg-ink)]">
                  révision {e.revision}
                </span>
                {cb && (
                  <span className="text-xs tabular-nums text-[var(--pg-muted)]">
                    · {cb.nbTicketsCaisse} ticket{cb.nbTicketsCaisse > 1 ? "s" : ""} caisse
                  </span>
                )}
              </div>

              <div>
                <h3 className="mb-1 text-xs font-bold uppercase tracking-wide text-[var(--pg-muted)]">
                  1. Bilan produits (quantités · écart = caisse − déclaré)
                </h3>
                <div className="pg-table-wrap">
                  <table className="w-full text-start text-sm tabular-nums">
                    <thead>
                      <tr className="text-xs text-[var(--pg-muted)]">
                        <th className="border-b border-[var(--pg-line)] p-1.5">Produit</th>
                        <th className="border-b border-[var(--pg-line)] p-1.5 text-end">Vendu déclaré</th>
                        <th className="border-b border-[var(--pg-line)] p-1.5 text-end">Vendu caisse</th>
                        <th className="border-b border-[var(--pg-line)] p-1.5 text-end">Écart qté</th>
                      </tr>
                    </thead>
                    <tbody>
                      {e.lignes.map((l) => (
                        <tr key={l.articleId}>
                          <td className="border-b border-[var(--pg-line)] p-1.5">
                            {l.code}
                            {l.name && l.name !== l.code ? ` — ${l.name}` : ""}
                          </td>
                          <td className="border-b border-[var(--pg-line)] p-1.5 text-end">{quantite(l.declare)}</td>
                          <td className="border-b border-[var(--pg-line)] p-1.5 text-end">{quantite(l.caisse)}</td>
                          <td
                            className={`border-b border-[var(--pg-line)] p-1.5 text-end font-bold ${
                              l.ecart === 0 ? "text-[var(--pg-ok-ink)]" : "text-[var(--pg-warn-ink)]"
                            }`}
                          >
                            {l.ecart > 0 ? `+${quantite(l.ecart)}` : quantite(l.ecart)}
                          </td>
                        </tr>
                      ))}
                      {e.lignes.length === 0 && (
                        <tr>
                          <td colSpan={4} className="p-1.5 text-[var(--pg-muted)]">
                            Aucune ligne produit.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="rounded-lg border border-[var(--pg-line)] bg-[var(--pg-subtle)] p-3">
                <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-[var(--pg-muted)]">
                  2. Bilan tiroir-caisse (en DA · séparé des quantités)
                </h3>
                {!cb ? (
                  <p className="text-xs text-[var(--pg-muted)]">
                    Comptage tiroir non renseigné pour cette clôture (saisissez fond initial et espèces comptées
                    pour calculer l&apos;écart espèces).
                  </p>
                ) : (
                  <>
                    <div className="grid gap-2 text-xs sm:grid-cols-6 tabular-nums">
                      <div className="rounded-lg border border-[var(--pg-line)] bg-[var(--pg-surface)] p-2">
                        <span className="text-[var(--pg-muted)]">Fond initial</span>
                        <div className="font-bold text-[var(--pg-ink)]">{dinars(cb.fondInitial)}</div>
                      </div>
                      <div className="rounded-lg border border-[var(--pg-line)] bg-[var(--pg-surface)] p-2">
                        <span className="text-[var(--pg-muted)]">Ventes espèces</span>
                        <div className="font-bold text-[var(--pg-ink)]">+{dinars(cb.ventesEspecesTTC)}</div>
                        {cb.reglementsCreditsEspecesDa > 0 && (
                          <small className="block text-[var(--pg-ok-ink)]">Crédits espèces : +{dinars(cb.reglementsCreditsEspecesDa)}</small>
                        )}
                        {cb.timbreFiscalDa > 0 && (
                          <small className="block text-[var(--pg-muted)]">Timbre LF 2026 : +{dinars(cb.timbreFiscalDa)}</small>
                        )}
                      </div>
                      <div className="rounded-lg border border-[var(--pg-line)] bg-[var(--pg-surface)] p-2">
                        <span className="text-[var(--pg-muted)]">Sorties tiroir</span>
                        <div className="font-bold text-[var(--pg-ink)]">−{dinars(cb.sortiesEspeces)}</div>
                        {cb.avancesSalarialesDa > 0 && <small className="block text-[var(--pg-muted)]">Avances distinctes : −{dinars(cb.avancesSalarialesDa)}</small>}
                        {cb.remboursementsEspecesDa > 0 && <small className="block text-[var(--pg-muted)]">Avoirs espèces : −{dinars(cb.remboursementsEspecesDa)}</small>}
                      </div>
                      <div className="rounded-lg border border-[var(--pg-line)] bg-[var(--pg-surface)] p-2">
                        <span className="text-[var(--pg-muted)]">Attendu tiroir</span>
                        <div className="font-bold text-[var(--pg-ink)]">{dinars(cb.attenduTiroir)}</div>
                      </div>
                      <div className="rounded-lg border border-[var(--pg-line)] bg-[var(--pg-surface)] p-2">
                        <span className="text-[var(--pg-muted)]">Espèces comptées</span>
                        <div className="font-bold text-[var(--pg-ink)]">{dinars(cb.especesComptees)}</div>
                      </div>
                      <div className="rounded-lg border border-[var(--pg-line)] bg-[var(--pg-surface)] p-2">
                        <span className="text-[var(--pg-muted)]">Écart tiroir</span>
                        <div
                          className={`font-bold ${
                            cb.ecartEspeces === 0
                              ? "text-[var(--pg-ok-ink)]"
                              : cb.ecartEspeces < 0
                                ? "text-[var(--pg-bad-ink)]"
                                : "text-[var(--pg-warn-ink)]"
                          }`}
                        >
                          {cb.ecartEspeces > 0 ? `+${dinars(cb.ecartEspeces)}` : dinars(cb.ecartEspeces)}
                        </div>
                      </div>
                    </div>
                    {cb.ticketsZero > 0 && (
                      <p role="alert" className="mt-2 text-xs text-[var(--pg-warn-ink)]">
                        <strong>{cb.ticketsZero} ticket(s) à 0 DA</strong> sur cette journée : vérifiez qu’il ne s’agit pas d’un article sans prix de vente (F-10).
                      </p>
                    )}
                    {hasHorsEspeces && (
                      <p className="mt-2 text-xs text-[var(--pg-muted)] tabular-nums">
                        <strong className="text-[var(--pg-ink)]">Hors tiroir espèces :</strong>
                        {cb.ventesMobileTTC > 0 && ` BaridiMob ${dinars(cb.ventesMobileTTC)} ·`}
                        {cb.ventesCarteTTC > 0 && ` Carte CIB ${dinars(cb.ventesCarteTTC)} ·`}
                        {cb.ventesChequeVirementTTC > 0 && ` Chèque / virement ${dinars(cb.ventesChequeVirementTTC)} ·`}
                        {cb.ventesCreditTTC > 0 && ` Crédit non encaissé ${dinars(cb.ventesCreditTTC)} ·`}
                        {cb.ventesImportZTTC > 0 && ` Import Z externe ${dinars(cb.ventesImportZTTC)} ·`}
                        {cb.ventesModeNonPreciseTTC > 0 &&
                          ` Tickets sans mode précisé ${dinars(cb.ventesModeNonPreciseTTC)}`}
                      </p>
                    )}
                    {cb.motifSortie && (
                      <p className="mt-1 text-xs text-[var(--pg-muted)]">
                        <strong className="text-[var(--pg-ink)]">Motif / note :</strong> {cb.motifSortie}
                      </p>
                    )}
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
