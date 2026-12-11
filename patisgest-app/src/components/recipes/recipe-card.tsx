"use client";

import { computeRecipeNetAnalysis } from "@/lib/monthly-finance";
import { lineCostDa, type FreeRecipe, type FreeRecipeSummary } from "@/lib/free-recipes";
import { Icon } from "../workspace-icons";
import { money, photoDe, unitsLabel } from "./recipe-helpers";

type Props = {
  recipe: FreeRecipe;
  recipes: FreeRecipe[];
  summary: FreeRecipeSummary;
  canReadCosts: boolean;
  canEdit: boolean;
  hidePricingUi: boolean;
  userRole: string;
  sessionMode: "supabase" | "demo" | null;
  effectiveOverheadPct: number;
  confirmDeleteId: string | null;
  onWeigh: (recipe: FreeRecipe) => void;
  onEdit: (recipe: FreeRecipe) => void;
  onDuplicate: (recipe: FreeRecipe) => void;
  onDelete: (id: string) => void;
  onSetConfirmDeleteId: (id: string | null) => void;
};

export function RecipeCard({
  recipe: r,
  recipes,
  summary: s,
  canReadCosts,
  canEdit,
  hidePricingUi,
  userRole,
  sessionMode,
  effectiveOverheadPct,
  confirmDeleteId,
  onWeigh,
  onEdit,
  onDuplicate,
  onDelete,
  onSetConfirmDeleteId,
}: Props) {
  return (
                      <article key={r.id} className="pg-card pg-card-pad pg-stack pg-recipe-card">
                        {photoDe(r) && (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            className="pg-recipe-photo"
                            src={photoDe(r) as string}
                            alt={`${r.nom} — photo`}
                            width={900}
                            height={672}
                            loading="lazy"
                            decoding="async"
                          />
                        )}
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div>
                            <h3 className="text-lg font-extrabold">{r.nom}</h3>
                            <p className="text-xs pg-muted">
                              {r.portions} {unitsLabel(r.unitePortion)} · {r.ingredients.length} ingrédient{r.ingredients.length > 1 ? "s" : ""}
                            </p>
                          </div>
                          <div className="text-right">
                            {canReadCosts ? (
                              <span className="pg-badge" data-tone="success">
                                {money(s.coutParPart)} / {unitsLabel(r.unitePortion)}
                              </span>
                            ) : !hidePricingUi && r.prixVenteDa > 0 ? (
                              <span className="pg-badge" data-tone="planned">
                                {r.statutPrix === "valide" ? "Prix validé" : "Prix proposé"} : {money(r.prixVenteDa)}
                              </span>
                            ) : null}
                          </div>
                        </div>

                        {canReadCosts && (() => {
                          const cardNet =
                            effectiveOverheadPct > 0
                              ? computeRecipeNetAnalysis({
                                  directCostPerPortionDa: s.coutParPart,
                                  sellingPriceDa: s.prixVente,
                                  overheadRatePct: effectiveOverheadPct,
                                })
                              : null;
                          const displayedMarginDa = cardNet ? cardNet.netMarginDa : s.beneficeParPart;
                          const displayedMarginPct = cardNet ? cardNet.netMarginPct : s.margePct;
                          return (
                            <div className="space-y-1.5">
                              <div className="pg-recipe-figs">
                                <div>
                                  <span>{cardNet ? "Coût complet / part" : `Coût / ${unitsLabel(r.unitePortion)}`}</span>
                                  <b className="tabular-nums">
                                    {money(cardNet ? cardNet.fullCostPerPortionDa : s.coutParPart)}
                                  </b>
                                </div>
                                <div>
                                  <span>{cardNet ? "Palier conseillé" : "Votre prix"}</span>
                                  <b className="tabular-nums">
                                    {cardNet
                                      ? `${cardNet.tiers[1].priceDa.toLocaleString("fr-FR")} DA`
                                      : s.prixVente > 0
                                        ? money(s.prixVente)
                                        : "—"}
                                  </b>
                                </div>
                                <div>
                                  <span>{cardNet ? "Marge nette réelle" : "Marge"}</span>
                                  <b
                                    className="tabular-nums"
                                    style={{
                                      color:
                                        displayedMarginPct == null
                                          ? "var(--pg-muted)"
                                          : displayedMarginPct >= 55
                                            ? "#16a34a"
                                            : displayedMarginPct >= 40
                                              ? "#d97706"
                                              : "#dc2626",
                                    }}
                                  >
                                    {s.prixVente <= 0
                                      ? "—"
                                      : cardNet
                                        ? `${money(displayedMarginDa)} (${displayedMarginPct ?? 0} %)`
                                        : displayedMarginPct !== null
                                          ? `${displayedMarginPct.toFixed(1)} %`
                                          : "—"}
                                  </b>
                                </div>
                              </div>
                              {cardNet && r.cuissonMoDa <= 0 && (
                                <p className="text-[11px] font-semibold" style={{ color: "var(--pg-warn-ink)" }}>
                                  Cuisson / main-d’œuvre à 0 DA · charges SIG (
                                  {cardNet.overheadRatePct.toFixed(1).replace(".", ",")} %) incluses
                                </p>
                              )}
                            </div>
                          );
                        })()}

                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--pg-muted)]">
                          <span>{sessionMode === "demo" ? "Reliée : Production · Caisse · Commandes" : "Fiche recette enregistrée"}</span>
                          {canReadCosts && s.margePct !== null && s.margePct < 55 && (
                            <span className="font-semibold text-[#d97706]">
                              Prix conseillé : {money(s.conseils[1].prix)}
                            </span>
                          )}
                        </div>

                        <details className="pg-recipe-details">
                          <summary>
                            Voir les ingrédients
                            <Icon name="down" size={15} />
                          </summary>
                          <ul>
                            {r.ingredients.map((l) => (
                              <li key={l.id} className="flex justify-between gap-2 py-1.5">
                                <span>{l.nom} · <span className="pg-muted">{l.qty} {l.unite}</span></span>
                                {canReadCosts && <b>{money(s.lineCosts[l.id] ?? lineCostDa(l))}</b>}
                              </li>
                            ))}
                            {canReadCosts && s.fraisFixes > 0 && (
                              <li className="flex justify-between gap-2 py-1.5 pg-muted">
                                <span>Emballage + cuisson</span>
                                <b>{money(s.fraisFixes)}</b>
                              </li>
                            )}
                          </ul>
                          {r.notes && <p className="text-xs pg-muted italic">{r.notes}</p>}
                        </details>

                        <button type="button" className="pg-button min-h-14" onClick={() => onWeigh(r)}>⚖ Peser · mains farinées</button>
                        {s.subRecipeCount > 0 && <p className="pg-help">{s.subRecipeCount} base(s) réutilisée(s) · coûts en cascade</p>}
                        {canEdit && (
                          <div className="pg-recipe-card-actions">
                            <button type="button" className="pg-button pg-button-secondary" onClick={() => onEdit(r)}>
                              Modifier
                            </button>
                            <button type="button" className="pg-button pg-button-secondary" onClick={() => onDuplicate(r)}>
                              Copier
                            </button>
                            {userRole === "proprietaire" && (
                              confirmDeleteId === r.id ? (
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    className="pg-button bg-red-600 text-white hover:bg-red-700"
                                    onClick={() => onDelete(r.id)}
                                  >
                                    Confirmer
                                  </button>
                                  <button
                                    type="button"
                                    className="pg-button pg-button-secondary"
                                    onClick={() => onSetConfirmDeleteId(null)}
                                  >
                                    Annuler
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  className="pg-button pg-button-secondary text-red-700"
                                  onClick={() => onSetConfirmDeleteId(r.id)}
                                >
                                  Supprimer
                                </button>
                              )
                            )}
                          </div>
                        )}
                      </article>
  );
}
