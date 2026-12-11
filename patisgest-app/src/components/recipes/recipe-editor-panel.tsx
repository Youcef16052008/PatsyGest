"use client";

import { computeRecipeNetAnalysis } from "@/lib/monthly-finance";
import {
  defaultPriceBasisForUnit,
  lineCostDa,
  wouldCreateSubRecipeCycle,
  type FreeIngredientLine,
  type FreePriceBasis,
  type FreeRecipe,
  type FreeRecipeSummary,
  type FreeUnit,
  type StockSuggestion,
} from "@/lib/free-recipes";
import { checkRecipeStockAvailability, type State } from "@/lib/patisgest-store";
import { RECIPE_PHOTOS } from "@/lib/pastry-visuals";
import { Icon } from "../workspace-icons";
import { UNITS, money, photoDe, unitsLabel } from "./recipe-helpers";

type Props = {
  editing: FreeRecipe;
  recipes: FreeRecipe[];
  activeSummary: FreeRecipeSummary;
  canReadCosts: boolean;
  canEdit: boolean;
  showExtra: boolean;
  photoStatus: string;
  availability: ReturnType<typeof checkRecipeStockAvailability> | null;
  batchCount: number;
  batchBusy: boolean;
  stockSuggestions: StockSuggestion[];
  demoState: State | null;
  effectiveOverheadPct: number;
  syncPending: boolean;
  setEditing: (next: FreeRecipe) => void;
  setShowExtra: (next: boolean) => void;
  setBatchCount: (next: number) => void;
  addIngredientRow: () => void;
  updateLine: (lineId: string, patch: Partial<FreeIngredientLine>) => void;
  saveDraft: () => void;
  chooseRecipePhoto: (src: string | null) => void;
  onRecipePhotoFile: (file: File | undefined) => void;
  linkIngredientToStock: (lineId: string, articleId: string) => void;
  startBatch: () => void;
};

export function RecipeEditorPanel({
  editing,
  recipes,
  activeSummary,
  canReadCosts,
  canEdit,
  showExtra,
  photoStatus,
  availability,
  batchCount,
  batchBusy,
  stockSuggestions,
  demoState,
  effectiveOverheadPct,
  syncPending,
  setEditing,
  setShowExtra,
  setBatchCount,
  addIngredientRow,
  updateLine,
  saveDraft,
  chooseRecipePhoto,
  onRecipePhotoFile,
  linkIngredientToStock,
  startBatch,
}: Props) {
  return (
            <section className="pg-card pg-card-pad pg-stack" aria-label="Fiche de la recette">
              <div className="pg-card-head">
                <div>
                  <span className="pg-kicker">{recipes.some((r) => r.id === editing.id) ? "Modifier" : "Nouvelle recette"}</span>
                  <h2>{editing.nom.trim() || "Ma recette"}</h2>
                </div>
              </div>

              {/* 1 — L'essentiel : un nom, combien de parts, à quel prix. */}
              <div className="pg-recipe-essentiel">
                <label className="pg-field pg-field-wide">
                  Nom de la recette
                  <input
                    className="pg-input"
                    placeholder="Ex : Mille-feuille, Baklawa, Tarte citron…"
                    value={editing.nom}
                    onChange={(e) => setEditing({ ...editing, nom: e.target.value })}
                  />
                </label>
                <label className="pg-field">
                  Combien de parts / pièces ?
                  <input
                    className="pg-input"
                    type="number"
                    inputMode="decimal"
                    min={.0001}
                    step="any"
                    value={editing.portions}
                    onChange={(e) => setEditing({ ...editing, portions: Math.max(1, Number(e.target.value) || 1) })}
                  />
                </label>
                {canReadCosts && (
                  <label className="pg-field">
                    Prix de vente (DA)
                    <input
                      className="pg-input"
                      type="number"
                      inputMode="decimal"
                      min={0}
                      step="any"
                      placeholder="0"
                      value={editing.prixVenteDa || ""}
                      onChange={(e) => setEditing({ ...editing, prixVenteDa: Number(e.target.value) || 0 })}
                    />
                  </label>
                )}
              </div>

              {/* 2 — Les ingrédients : une ligne = un nom, une quantité, un prix. */}
              <div className="pg-stack">
                <div className="pg-card-head" style={{ marginBottom: 0 }}>
                  <div>
                    <h3 className="pg-section-title">Ingrédients</h3>
                    <p>Un ingrédient par ligne. Le total se calcule tout seul.</p>
                    <p className="pg-hint">{recipes.length} recette{recipes.length > 1 ? "s" : ""} enregistrée{recipes.length > 1 ? "s" : ""}</p>
                  </div>
                  <button type="button" className="pg-button pg-button-secondary" onClick={addIngredientRow}>
                    <Icon name="plus" size={16} /> Ajouter un ingrédient
                  </button>
                </div>

                <div className="pg-stack">
                  {editing.ingredients.map((line, index) => (
                    <div key={line.id} className="pg-recipe-line">
                      <div className="pg-recipe-line-fields">
                        <label className="pg-field">Source
                          <select className="pg-input" value={line.subRecipeId ?? ""} onChange={e => { const sub=recipes.find(r=>r.id===e.target.value); updateLine(line.id, sub ? {subRecipeId:sub.id,stockArticleId:null,nom:sub.nom,prix:0,unite:UNITS.includes(sub.unitePortion as FreeUnit) ? sub.unitePortion as FreeUnit : "pcs",basePrix:defaultPriceBasisForUnit(sub.unitePortion)} : {subRecipeId:null}); }}>
                            <option value="">Matière / ingrédient</option>{recipes.filter(r=>r.id!==editing.id).map(r=><option key={r.id} value={r.id} disabled={wouldCreateSubRecipeCycle(editing.id,r.id,recipes)}>Base : {r.nom}</option>)}
                          </select>
                        </label>
                        <label className="pg-field pg-recipe-line-name">
                          Ingrédient {index + 1}
                          <input
                            className="pg-input"
                            placeholder="Ex : Farine, Beurre, Amandes…"
                            value={line.nom}
                            readOnly={Boolean(line.subRecipeId)}
                            onChange={(e) => updateLine(line.id, { nom: e.target.value })}
                          />
                        </label>
                        <label className="pg-field">
                          Quantité
                          <input
                            className="pg-input"
                            type="number"
                            inputMode="decimal"
                            min={0}
                            step="any"
                            value={line.qty}
                            onChange={(e) => updateLine(line.id, { qty: Number(e.target.value) || 0 })}
                          />
                        </label>
                        <label className="pg-field">
                          Unité
                          <select
                            className="pg-input"
                            value={line.unite}
                            onChange={(e) => updateLine(line.id, { unite: e.target.value as FreeUnit })}
                          >
                            {UNITS.map((u) => (
                              <option key={u} value={u}>
                                {u === "pcs" ? "pièces" : u}
                              </option>
                            ))}
                          </select>
                        </label>
                        {canReadCosts && !line.subRecipeId && (
                          <label className="pg-field">
                            Prix au {line.basePrix === "total" ? "total" : line.basePrix === "par_L" ? "litre" : line.basePrix === "par_unite" ? "pièce" : "kilo"} (DA)
                            <input
                              className="pg-input"
                              type="number"
                              inputMode="decimal"
                              min={0}
                              step="any"
                              value={line.prix}
                              onChange={(e) => updateLine(line.id, { prix: Number(e.target.value) || 0 })}
                            />
                          </label>
                        )}
                        <div className="pg-recipe-line-end">
                          {canReadCosts && <span className="pg-badge">{money(activeSummary?.lineCosts[line.id] ?? lineCostDa(line))}</span>}
                          {editing.ingredients.length > 1 && (
                            <button
                              type="button"
                              className="pg-icon-button"
                              aria-label={`Retirer ${line.nom || `l’ingrédient ${index + 1}`}`}
                              onClick={() =>
                                setEditing({ ...editing, ingredients: editing.ingredients.filter((l) => l.id !== line.id) })
                              }
                            >
                              <Icon name="close" size={16} />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* 3 — Le résultat, en clair : coût complet réel, paliers de prix en DA, marge nette. */}
              {canReadCosts && (() => {
                const netAnalysis =
                  effectiveOverheadPct > 0
                    ? computeRecipeNetAnalysis({
                        directCostPerPortionDa: activeSummary.coutParPart,
                        sellingPriceDa: activeSummary.prixVente,
                        overheadRatePct: effectiveOverheadPct,
                      })
                    : null;
                return (
                  <div className="space-y-2">
                    {editing.cuissonMoDa <= 0 && (
                      <p
                        role="status"
                        className="rounded-lg border px-3 py-2 text-xs"
                        style={{
                          borderColor: "var(--pg-warn-line)",
                          background: "var(--pg-warn-bg)",
                          color: "var(--pg-warn-ink)",
                        }}
                      >
                        <strong>Point de vigilance :</strong> « Cuisson / Gaz / Main-d’œuvre » est à 0 DA.
                        {netAnalysis
                          ? ` La quote-part globale SIG (${netAnalysis.overheadRatePct.toFixed(1).replace(".", ",")} %) est appliquée ci-dessous pour estimer le coût complet réel.`
                          : " Pensez à estimer le temps et la cuisson ou à activer vos charges fixes depuis Rentabilité & SIG."}
                      </p>
                    )}
                    {!activeSummary.costsComplete && <p role="status" className="pg-notice" data-kind="warning">Coût incomplet : prix absent, base manquante ou unités incompatibles. Le théorique matières et la marge ne seront pas considérés comme complets.</p>}
                    <div className="pg-recipe-resume">
                      <div>
                        <span>Coût des ingrédients</span>
                        <b>{money(activeSummary.coutTotal)}</b>
                        <small>
                          soit {money(activeSummary.coutParPart)} / {unitsLabel(editing.unitePortion)}
                        </small>
                      </div>
                      <div>
                        <span>{netAnalysis ? "Coût complet réel / part" : "Prix conseillé"}</span>
                        {netAnalysis ? (
                          <>
                            <b>{money(netAnalysis.fullCostPerPortionDa)}</b>
                            <small>
                              dont +{money(netAnalysis.overheadShareDa)} de charges de structure
                            </small>
                          </>
                        ) : (
                          <>
                            <div className="pg-recipe-suggestions">
                              {activeSummary.conseils.map((c) => (
                                <button
                                  key={c.coef}
                                  type="button"
                                  className="pg-filter"
                                  aria-pressed={editing.prixVenteDa === c.prix}
                                  onClick={() => setEditing({ ...editing, prixVenteDa: c.prix })}
                                >
                                  {money(c.prix)}
                                </button>
                              ))}
                            </div>
                            <small>Touchez un prix pour le garder.</small>
                          </>
                        )}
                      </div>
                      <div>
                        <span>{netAnalysis ? "Paliers de prix (DA)" : "Ce que vous gagnez"}</span>
                        {netAnalysis ? (
                          <>
                            <div className="pg-recipe-suggestions">
                              {netAnalysis.tiers.map((t) => (
                                <button
                                  key={t.id}
                                  type="button"
                                  className="pg-filter"
                                  title={`Marge nette réelle : ${money(t.netMarginDa)} (${t.netMarginPct} %)`}
                                  aria-pressed={editing.prixVenteDa === t.priceDa}
                                  onClick={() => setEditing({ ...editing, prixVenteDa: t.priceDa })}
                                >
                                  {t.label} · {t.priceDa.toLocaleString("fr-FR")} DA
                                </button>
                              ))}
                            </div>
                            <small>Touchez un palier pour le garder.</small>
                          </>
                        ) : (
                          <b className={activeSummary.beneficeParPart >= 0 ? "pg-money-ok" : "pg-money-bad"}>
                            {activeSummary.prixVente > 0 ? money(activeSummary.beneficeParPart) : "—"}
                          </b>
                        )}
                      </div>
                      <div>
                        <span>{netAnalysis ? "Marge nette réelle" : "Marge"}</span>
                        <b
                          className={
                            (netAnalysis ? netAnalysis.netMarginDa : activeSummary.beneficeParPart) >= 0
                              ? "pg-money-ok"
                              : "pg-money-bad"
                          }
                        >
                          {activeSummary.prixVente <= 0
                            ? "—"
                            : netAnalysis
                              ? `${money(netAnalysis.netMarginDa)} (${netAnalysis.netMarginPct ?? 0} %)`
                              : money(activeSummary.beneficeParPart)}
                        </b>
                        <small>
                          {activeSummary.prixVente <= 0
                            ? "Entrez le prix de vente"
                            : netAnalysis
                              ? "après charges fixes réelles"
                              : `par ${unitsLabel(editing.unitePortion)} · marge ${activeSummary.margePct ?? 0} %`}
                        </small>
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* 4 — Le reste, replié : utile une fois par mois, pas tous les jours. */}
              <div className="pg-recipe-more">
                <button type="button" className="pg-text-link" aria-expanded={showExtra} onClick={() => setShowExtra(!showExtra)}>
                  <Icon name="settings" size={16} /> Plus d’options (photo, emballage, cuisson, notes)
                  <Icon name="down" size={15} />
                </button>
                {showExtra && (
                  <div className="pg-stack pg-recipe-more-body">
                    <div className="pg-recipe-photo-editor">
                      <div className="pg-recipe-photo-frame">
                        {photoDe(editing) ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={photoDe(editing) as string}
                            alt={`Photo de ${editing.nom.trim() || "la recette"}`}
                            width={520}
                            height={389}
                            decoding="async"
                          />
                        ) : (
                          <span className="pg-recipe-photo-empty"><Icon name="book" size={22} /> Aucune photo</span>
                        )}
                      </div>
                      <div className="pg-stack">
                        <strong className="text-sm">Photo de la recette</strong>
                        <p className="text-xs pg-muted">Facultatif : aide à retrouver la recette d’un coup d’œil.</p>
                        <label className="pg-button pg-button-secondary w-fit cursor-pointer">
                          <Icon name="plus" size={16} /> Choisir une photo
                          <input
                            type="file"
                            accept="image/jpeg,image/png,image/webp"
                            className="sr-only"
                            onChange={(e) => {
                              void onRecipePhotoFile(e.target.files?.[0]);
                              e.currentTarget.value = "";
                            }}
                          />
                        </label>
                        <div className="pg-photo-choices" role="group" aria-label="Photos proposées">
                          {RECIPE_PHOTOS.map((p) => (
                            <button
                              key={p.src}
                              type="button"
                              className="pg-photo-choice"
                              aria-pressed={editing.photo === p.src}
                              title={p.label}
                              aria-label={`Photo ${p.label}`}
                              onClick={() => chooseRecipePhoto(p.src)}
                            >
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img src={p.src} alt="" width={120} height={90} loading="lazy" decoding="async" />
                            </button>
                          ))}
                        </div>
                        {editing.photo && (
                          <button type="button" className="pg-button pg-button-secondary w-fit" onClick={() => chooseRecipePhoto(null)}>
                            <Icon name="close" size={15} /> Retirer la photo
                          </button>
                        )}
                        {photoStatus && <p className="text-xs pg-muted" role="status">{photoStatus}</p>}
                      </div>
                    </div>

                    {canReadCosts && (
                      <div className="grid gap-3 sm:grid-cols-2">
                        <label className="pg-field">
                          Emballage / boîte (DA)
                          <input
                            className="pg-input"
                            type="number"
                            inputMode="decimal"
                            min={0}
                            step="any"
                            value={editing.emballageDa || ""}
                            placeholder="0"
                            onChange={(e) => setEditing({ ...editing, emballageDa: Number(e.target.value) || 0 })}
                          />
                        </label>
                        <label className="pg-field">
                          Gaz, four, main-d’œuvre (DA)
                          <input
                            className="pg-input"
                            type="number"
                            inputMode="decimal"
                            min={0}
                            step="any"
                            value={editing.cuissonMoDa || ""}
                            placeholder="0"
                            onChange={(e) => setEditing({ ...editing, cuissonMoDa: Number(e.target.value) || 0 })}
                          />
                        </label>
                      </div>
                    )}

                    <label className="pg-field">
                      Notes de préparation
                      <input
                        className="pg-input"
                        placeholder="Ex : four 175 °C pendant 35 min"
                        value={editing.notes}
                        onChange={(e) => setEditing({ ...editing, notes: e.target.value })}
                      />
                    </label>

                    {availability && (
                      <div className="pg-stack" data-testid="recette-availability">
                        <strong className="text-sm">Disponibilité stock Labo</strong>
                        <div className="pg-stock-check" data-tone={availability.canProduce ? "ok" : "short"}>
                          <span className="pg-badge" data-tone={availability.canProduce ? "success" : "warning"}>
                            {availability.canProduce
                              ? `Stock suffisant pour ${Math.max(1, Math.round(batchCount) || 1)} fournée${(Math.round(batchCount) || 1) > 1 ? "s" : ""}`
                              : `Manquant pour ${Math.max(1, Math.round(batchCount) || 1)} fournée${(Math.round(batchCount) || 1) > 1 ? "s" : ""}`}
                          </span>
                          <label className="pg-field pg-stock-batch">
                            Nombre de fournées
                            <input
                              className="pg-input"
                              type="number"
                              min={1}
                              step={1}
                              value={batchCount}
                              onChange={(e) => setBatchCount(Math.max(1, Math.round(Number(e.target.value) || 1)))}
                            />
                          </label>
                        </div>
                        {!availability.canProduce && (
                          <>
                            {availability.shortages.map((sh) => (
                              <p key={sh.articleId} className="pg-help" data-tone="short">
                                {sh.nom} : {sh.requis} {sh.unite} requis · {sh.disponible} {sh.unite} en stock Labo (max {availability.maxBatches} fournée{availability.maxBatches > 1 ? "s" : ""}).
                              </p>
                            ))}
                            {availability.maxBatches > 0 && (
                              <button
                                type="button"
                                className="pg-button pg-button-secondary"
                                onClick={() => setBatchCount(availability.maxBatches)}
                              >
                                Préparer {availability.maxBatches} fournée{availability.maxBatches > 1 ? "s" : ""} possible{availability.maxBatches > 1 ? "s" : ""}
                              </button>
                            )}
                          </>
                        )}
                        {canEdit && demoState && (
                          <button
                            type="button"
                            className="pg-button pg-batch-button"
                            disabled={batchBusy || !availability.canProduce}
                            onClick={startBatch}
                            data-testid="batch-produce"
                          >
                            {batchBusy ? "Fournée en cours…" : `Lancer la fournée (${Math.max(1, Math.round(batchCount) || 1)})`}
                          </button>
                        )}
                        <p className="pg-help">
                          La fournée déduit les ingrédients du stock Labo (FEFO : péremption la plus proche d’abord) et crée le lot produit en stock Boutique.
                        </p>
                      </div>
                    )}

                    {stockSuggestions.length > 0 && (
                      <div className="pg-stack">
                        <strong className="text-sm">Lier un ingrédient à votre stock (facultatif)</strong>
                        <p className="text-xs pg-muted">
                          Une fois lié, le prix d’achat et les quantités suivent votre stock automatiquement.
                        </p>
                        {editing.ingredients.map((line, index) => (
                          <label key={`lien-${line.id}`} className="pg-field">
                            {line.nom.trim() || `Ingrédient ${index + 1}`} — article du stock
                            <select
                              className="pg-input"
                              value={line.stockArticleId ?? ""}
                              onChange={(e) => linkIngredientToStock(line.id, e.target.value)}
                            >
                              <option value="">Pas lié (je saisis le prix à la main)</option>
                              {stockSuggestions.map((s) => (
                                <option key={s.id} value={s.id}>
                                  {s.nom} ({s.unite}{s.prixUnitaireDa != null ? ` · ${s.prixUnitaireDa} DA` : ""})
                                </option>
                              ))}
                            </select>
                          </label>
                        ))}
                      </div>
                    )}

                    <label className="pg-field">
                      On compte en… (parts, pièces, gâteaux)
                      <input
                        className="pg-input"
                        value={editing.unitePortion}
                        onChange={(e) => setEditing({ ...editing, unitePortion: e.target.value })}
                      />
                    </label>

                    {canReadCosts && (
                      <div className="grid gap-2 sm:grid-cols-3">
                        {(
                          [
                            { basis: "par_kg", label: "Le prix est au kilo (DA/kg)" },
                            { basis: "par_L", label: "Le prix est au litre (DA/L)" },
                            { basis: "par_unite", label: "Le prix est à la pièce (DA/pièce)" },
                          ] as { basis: FreePriceBasis; label: string }[]
                        ).map((o) => (
                          <button
                            key={o.basis}
                            type="button"
                            className="pg-button pg-button-secondary"
                            onClick={() =>
                              setEditing({
                                ...editing,
                                ingredients: editing.ingredients.map((l) => ({ ...l, basePrix: o.basis })),
                              })
                            }
                          >
                            {o.label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="pg-recipe-actions">
                <button type="button" className="pg-button" onClick={saveDraft} disabled={syncPending}>
                  <Icon name="check" size={17} /> {syncPending ? "Enregistrement…" : "Enregistrer la recette"}
                </button>
              </div>
            </section>
  );
}
