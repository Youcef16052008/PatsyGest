"use client";

import { useActionState, useState } from "react";
import { Disclosure } from "./workspace-ui";
import { createArticle, receiveLot } from "@/lib/actions-stock";
import { computeUnitPriceFromTotal, generateQuickLotNumber, generateSimpleArticleCode } from "@/lib/dz-simplify";
import { Tr } from "./locale-provider";

type Option = { id: string; label: string };

const field = "mt-1 w-full rounded-lg border border-slate-300 p-2 text-sm";
const label = "block text-xs font-semibold text-slate-600";

/** Formulaires d'écriture réels (Supabase + RLS) — affichés uniquement aux rôles autorisés. */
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
  const isLabo = role === "labo";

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
      </Disclosure>
    </div>
  );
}
