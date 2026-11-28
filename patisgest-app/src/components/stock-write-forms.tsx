"use client";

import { useActionState, useState } from "react";
import { Disclosure } from "./workspace-ui";
import { createArticle, receiveLot } from "@/lib/actions-stock";
import { computeUnitPriceFromTotal, generateQuickLotNumber, generateSimpleArticleCode } from "@/lib/dz-simplify";
import { Tr } from "./locale-provider";

type Option = { id: string; label: string; unite?: string };

const field = "pg-input";
const label = "pg-field";

/**
 * Deux gestes seulement, en clair :
 *   1. « Ça vient d'arriver »  → un article, une quantité, un prix d'achat.
 *   2. « Nouvel article »      → un nom et un prix de vente.
 *
 * Tout le reste (code article, seuil, TVA, allergènes, fournisseur, n° de lot,
 * DLC…) est replié derrière « Plus d'options » : nécessaire parfois, jamais
 * tous les jours. Les champs restent les mêmes noms de formulaire, donc les
 * Server Actions et la RLS ne changent pas.
 */
export default function StockWriteForms({
  articles,
  sites,
  fournisseurs,
  role = "proprietaire",
}: {
  articles: Option[];
  sites: Option[];
  fournisseurs: Option[];
  role?: "proprietaire" | "labo" | "vendeur";
}) {
  const [artState, artAction, artPending] = useActionState(createArticle, {});
  const [recState, recAction, recPending] = useActionState(receiveLot, {});
  const [modale, setModale] = useState<"reception" | "article" | null>(null);
  const [articleChoisi, setArticleChoisi] = useState("");
  const [plusArticle, setPlusArticle] = useState(false);
  const [plusReception, setPlusReception] = useState(false);
  const [code, setCode] = useState("");
  const isLabo = role === "labo";
  const vide = articles.length === 0 || sites.length === 0;
  const uniteChoisie = articles.find((a) => a.id === articleChoisi)?.unite ?? "";
  // Valeurs par défaut stables entre serveur et navigateur (`useId`) : l'utilisateur
  // n'a pas à inventer un code article ni un numéro de bon. Il peut les changer
  // dans « Plus d'options ».
  const jeton = useId().replace(/[^a-z0-9]/gi, "").slice(-5).toUpperCase() || "00001";
  const codeAuto = `ART-${jeton}`;
  const numeroAuto = `BON-${jourLocal().slice(0, 4)}-${jeton}`;

  function ouvrir(quoi: "reception" | "article") {
    setModale(quoi);
    setPlusArticle(false);
    setPlusReception(false);
  }

  const [prodNom, setProdNom] = useState("");
  const [customCode, setCustomCode] = useState("");
  const [recQte, setRecQte] = useState("");
  const [recPriceMode, setRecPriceMode] = useState<"total" | "unit">("total");
  const [recPriceInput, setRecPriceInput] = useState("");
  const [customLot, setCustomLot] = useState("");

  const autoCode = prodNom.trim() ? generateSimpleArticleCode(prodNom) : "ART-01";
  const effectiveCode = customCode.trim() || autoCode;

  const qteNum = Number(recQte);
  const priceNum = Number(recPriceInput);
  const computedPu =
    recPriceMode === "total"
      ? computeUnitPriceFromTotal(Number.isFinite(priceNum) ? priceNum : 0, Number.isFinite(qteNum) ? qteNum : 0)
      : Number.isFinite(priceNum) && priceNum >= 0
        ? Math.round(priceNum * 100) / 100
        : 0;
  const effectiveLot = customLot.trim() || generateQuickLotNumber();

  return (
    <div className="pg-stack">
      <Disclosure title="Achat rapide / Dépense" description="3 champs essentiels : article, quantité et prix en DA." icon="box">
        <form action={recAction} className="grid gap-3 sm:grid-cols-3">
          <label className={label}>
            <Tr fr="Article" ar="المادة" />
            <select name="articleId" required className={field}>
              {articles.length === 0 && <option value="">— créez d&apos;abord un article —</option>}
              {articles.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
            </select>
          </label>
          <label className={label}>
            <Tr fr="Quantité" ar="الكمية" />
            <input
              name="qte"
              type="number"
              min={0.0001}
              step="any"
              required
              value={recQte}
              onChange={(e) => setRecQte(e.target.value)}
              className={field}
            />
          </label>
          {isLabo ? (
            <input type="hidden" name="pu" value="0" />
          ) : (
            <div className={label}>
              <div className="flex items-center justify-between gap-2">
                <span><Tr fr="Prix (DA)" ar="السعر (دج)" /></span>
                <select
                  aria-label="Mode de saisie du prix"
                  value={recPriceMode}
                  onChange={(e) => setRecPriceMode(e.target.value === "unit" ? "unit" : "total")}
                  className="rounded border border-slate-300 px-1.5 py-0.5 text-[11px]"
                >
                  <option value="total">Prix total payé (DA)</option>
                  <option value="unit">Prix unitaire (DA)</option>
                </select>
              </div>
              <input
                type="number"
                min={0}
                step="0.01"
                required
                placeholder={recPriceMode === "total" ? "Ex : 4500 DA" : "Ex : 180 DA"}
                value={recPriceInput}
                onChange={(e) => setRecPriceInput(e.target.value)}
                className={field}
              />
              <input type="hidden" name="pu" value={String(computedPu)} />
              {recPriceMode === "total" && qteNum > 0 && priceNum > 0 && (
                <small className="text-[11px] font-normal text-slate-500">
                  → {computedPu.toLocaleString("fr-FR")} DA / unité
                </small>
              )}
            </div>
          )}

          <input type="hidden" name="numero" value={effectiveLot} />

          <details className="sm:col-span-3 rounded-lg border border-slate-200 p-3">
            <summary className="cursor-pointer text-xs font-semibold text-slate-600">
              <Tr fr="Options avancées (site, n° de lot, DLC, fournisseur, note)" ar="خيارات متقدمة (الموقع، رقم الدفعة، الصلاحية، المورد)" />
            </summary>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <label className={label}>Site
                <select name="siteId" required defaultValue={sites[0]?.id ?? ""} className={field}>
                  {sites.length === 0 && <option value="">Aucun site configuré</option>}
                  {sites.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
                </select>
              </label>
              <label className={label}>Numéro de lot (auto : {effectiveLot})
                <input
                  maxLength={80}
                  placeholder={effectiveLot}
                  value={customLot}
                  onChange={(e) => setCustomLot(e.target.value)}
                  className={field}
                />
              </label>
              <label className={label}>Date limite de consommation (facultative)<input name="dlc" type="date" className={field} /></label>
              <label className={label}>Fournisseur (optionnel)
                <select name="fournisseurId" className={field}>
                  <option value="">—</option>
                  {fournisseurs.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
                </select>
              </label>
              <label className={label}>Note / Référence (optionnel)<input name="ref" maxLength={80} className={field} /></label>
            </div>
          </details>

          <div className="sm:col-span-3">
            {recState.erreur && <p role="alert" className="mb-2 text-sm text-red-700">{recState.erreur}</p>}
            {recState.succes && <p role="status" className="mb-2 text-sm text-emerald-700">{recState.succes}</p>}
            <button disabled={recPending || articles.length === 0 || sites.length === 0} className="rounded-lg bg-violet-700 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">
              {recPending ? "Enregistrement…" : "Enregistrer l'achat"}
            </button>
          </div>
        </form>
      </Disclosure>

      <Disclosure title="Ajouter un produit (prix direct en DA)" description={isLabo ? "Nom et prix suggéré (transmis au propriétaire)." : "2 champs essentiels : nom et prix de vente en DA (régime IFU 0 % par défaut)."} icon="plus">
        <form action={artAction} className="grid gap-3 sm:grid-cols-2">
          <label className={label}>
            <Tr fr="Nom du produit" ar="اسم المنتج" />
            <input
              name="nom"
              required
              maxLength={120}
              placeholder="Mille-feuille"
              value={prodNom}
              onChange={(e) => setProdNom(e.target.value)}
              className={field}
            />
          </label>
          <label className={label}>
            {isLabo ? "Prix suggéré pour validation patron (DA, optionnel)" : "Prix de vente en DA"}
            <input name="prix_ttc" type="number" min={0} step="0.01" defaultValue={0} className={field} />
          </label>

          <input type="hidden" name="code" value={effectiveCode} />

          <details className="sm:col-span-2 rounded-lg border border-slate-200 p-3">
            <summary className="cursor-pointer text-xs font-semibold text-slate-600">
              <Tr fr="Réglages avancés (code, type, unité, TVA, seuil, allergènes)" ar="إعدادات متقدمة (الرمز، النوع، الوحدة، الضريبة)" />
            </summary>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <label className={label}>Code article personnalisé (auto : {autoCode})
                <input
                  maxLength={40}
                  placeholder={autoCode}
                  value={customCode}
                  onChange={(e) => setCustomCode(e.target.value)}
                  className={field}
                />
              </label>
              <label className={label}>Type
                <select name="niveau" defaultValue="produit" className={field}>
                  <option value="produit">Produit fini</option>
                  <option value="matiere">Matière première</option>
                </select>
              </label>
              <label className={label}>Unité<input name="unite" required maxLength={20} defaultValue="pcs" className={field} /></label>
              <label className={label}>Seuil d&apos;alerte<input name="seuil" type="number" min={0} step="any" defaultValue={0} className={field} /></label>
              {isLabo ? (
                <input type="hidden" name="tva" value="0" />
              ) : (
                <label className={label}>Régime TVA (Algérie · LF 2026)
                  <select name="tva" defaultValue="0" className={field}>
                    <option value="0">0 % — Exonéré / Artisan IFU (par défaut)</option>
                    <option value="9">9 % — Taux réduit (farine, lait, œufs, miel, sucre)</option>
                    <option value="19">19 % — Taux normal (pâtisserie, viennoiserie, gâteaux)</option>
                  </select>
                </label>
              )}
              <label className={label}>Allergènes (séparés par des virgules)<input name="allergenes" maxLength={500} placeholder="gluten, œufs" className={field} /></label>
              <label className={label}>Traces (séparées par des virgules)<input name="traces" maxLength={500} placeholder="fruits à coque" className={field} /></label>
            </div>
          </details>

          <div className="sm:col-span-2">
            {isLabo && (
              <p className="mb-2 text-xs text-amber-800">
                Le produit sera créé au catalogue labo et transmis au propriétaire pour validation du prix avant mise en vente en caisse.
              </p>
            )}
            {artState.erreur && <p role="alert" className="mb-2 text-sm text-red-700">{artState.erreur}</p>}
            {artState.succes && <p role="status" className="mb-2 text-sm text-emerald-700">{artState.succes}</p>}
            <button disabled={artPending} className="rounded-lg bg-violet-700 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">
              {artPending ? "Création…" : "Ajouter le produit"}
            </button>
          </div>
        </form>
      )}

      {modale === "article" && (
        <form action={artAction} className="pg-stock-form">
          <p className="pg-stock-form-title">Nouvel article</p>
          <div className="pg-stock-form-row">
            <label className={`${label} pg-stock-form-wide`}>
              Nom
              <input name="nom" required maxLength={120} placeholder="Ex : Mille-feuille, Farine T45…" className={field} />
            </label>
            <label className={label}>
              C’est…
              <select name="niveau" defaultValue="produit" className={field}>
                <option value="produit">Un gâteau à vendre</option>
                <option value="matiere">Un ingrédient</option>
              </select>
            </label>
            <label className={label}>
              Unité
              <select name="unite" defaultValue="pcs" className={field}>
                <option value="pcs">pièces</option>
                <option value="kg">kg</option>
                <option value="g">g</option>
                <option value="L">litres</option>
                <option value="ml">ml</option>
              </select>
            </label>
            <label className={label}>
              {isLabo ? "Prix proposé au patron (DA)" : "Prix de vente (DA)"}
              <input name="prix_ttc" type="number" inputMode="decimal" min={0} step="0.01" defaultValue={0} className={field} />
            </label>
          </div>

          {isLabo && (
            <input type="hidden" name="tva" value="0" />
          )}

          <button
            type="button"
            className="pg-text-link pg-stock-plus"
            aria-expanded={plusArticle}
            onClick={() => setPlusArticle(!plusArticle)}
          >
            Plus d’options (code, seuil d’alerte, TVA, allergènes)
          </button>
          {!plusArticle && <input type="hidden" name="code" value={codeAuto} />}
          {plusArticle && (
            <div className="pg-stock-form-row">
              <label className={label}>
                Code article <span className="pg-hint">pour vos fiches</span>
                <input name="code" maxLength={40} value={code} onChange={(e) => setCode(e.target.value)} placeholder={codeAuto} className={field} />
              </label>
              <label className={label}>
                Alerter sous… <span className="pg-hint">0 = jamais</span>
                <input name="seuil" type="number" min={0} step="any" defaultValue={0} className={field} />
              </label>
              {!isLabo && (
                <label className={label}>
                  TVA
                  <select name="tva" defaultValue="19" className={field}>
                    <option value="19">19 % — pâtisserie, gâteaux</option>
                    <option value="9">9 % — farine, lait, œufs, sucre</option>
                    <option value="0">0 % — exonéré / artisan</option>
                  </select>
                </label>
              )}
              <label className={label}>
                Allergènes <span className="pg-hint">séparés par des virgules</span>
                <input name="allergenes" maxLength={500} placeholder="gluten, œufs" className={field} />
              </label>
              <label className={label}>
                Traces <span className="pg-hint">facultatif</span>
                <input name="traces" maxLength={500} placeholder="fruits à coque" className={field} />
              </label>
            </div>
          )}

          {isLabo && (
            <p className="pg-hint">
              Le produit sera créé au catalogue labo et transmis au propriétaire pour validation du prix.
            </p>
          )}
          {artState.erreur && <p role="alert" className="pg-notice" data-kind="error">{artState.erreur}</p>}
          {artState.succes && <p role="status" className="pg-notice" data-kind="success">{artState.succes}</p>}

          <div className="pg-stock-form-actions">
            <button disabled={artPending} className="pg-button">
              {artPending ? "Création…" : "Créer l’article"}
            </button>
            <button type="button" className="pg-button pg-button-secondary" onClick={() => setModale(null)}>
              Fermer
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
