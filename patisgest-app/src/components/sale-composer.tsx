"use client";

import {QUICK_WEIGHT_GRAMS,convertGramsToArticleQty} from "@/lib/dz-terrain-engine";
import DrawerCashoutsBar from "./drawer-cashouts-bar";
import {jourLocal} from "@/lib/workspace-data";
import Image from "next/image";
import Link from "next/link";
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from "react";
import {
  addToCart,
  checkCartStock,
  computeCartTotals,
  MAX_CART_QTE,
  PAYMENT_MODE_LABELS,
  PAYMENT_MODES_SAISIE,
  removeFromCart,
  setCartLineQty,
  stepCartLine,
  type CartItem,
  type PaymentMode,
} from "@/lib/pos-cart";
import { defaultPastryVisual, PRODUCT_PHOTOS_KEY_PREFIX, sanitizeProductPhotosSnapshot } from "@/lib/pastry-visuals";
import { sanitizePhotoSource } from "@/lib/recipe-photo";
import { correspond, dinars, quantite, siteCaisse, type CatalogProduct, type SiteStock, type WorkspaceSite } from "@/lib/workspace-data";
import { isSellableInCashier } from "@/lib/recipe-linkage";
import { EmptyState } from "./workspace-ui";
import { Icon } from "./workspace-icons";
import { useLocale } from "./locale-provider";
import NetworkStatusPill from "./network-status-pill";
import SaleCreditFields from "./sale-credit-fields";
import { normalizeDzPhone, parseScaleBarcode } from "@/lib/suite-pro-dz";
import { useOptionalSuitePro, useSuiteLocal, writeSuiteLocal } from "./suite-pro-provider";

const PAGE_SIZE = 24;

/**
 * Caisse de comptoir, version courte :
 *  1. on touche les produits ;
 *  2. le ticket se remplit à droite ;
 *  3. on encaisse, le ticket s'imprime.
 * Aucun texte technique à l'écran : ni TVA, ni lot, ni site de production.
 */
export default function SaleComposer({
  articles,
  sites,
  stock,
  expiredStock = null,
  onSubmit,
  busy = false,
  demo = false,
  scopeKey = "demo",
  canProduce = false,
  status,
}: {
  articles: CatalogProduct[];
  sites: WorkspaceSite[];
  stock: SiteStock | null;
  expiredStock?: SiteStock | null;
  busy?: boolean;
  demo?: boolean;
  scopeKey?: string;
  canProduce?: boolean;
  status?: ReactNode;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  const id = useId();
  const suite = useOptionalSuitePro();
  const rushKey = `patisgest.pos.rush.v1.${scopeKey}`;
  const rush = useSuiteLocal(rushKey, "patisgest-pos-rush", false);
  const [loyaltyPhone, setLoyaltyPhone] = useState("");
  const [cashTendered, setCashTendered] = useState("");
  const [alertBusy, setAlertBusy] = useState("");
  const [alertNote, setAlertNote] = useState("");
  const searchInput = useRef<HTMLInputElement>(null);
  const saleForm = useRef<HTMLFormElement>(null);
  const { locale, t } = useLocale();
  const photosSnapshot = useSyncExternalStore(
    (cb) => {
      window.addEventListener("storage", cb);
      window.addEventListener("patisgest-product-photos", cb);
      return () => {
        window.removeEventListener("storage", cb);
        window.removeEventListener("patisgest-product-photos", cb);
      };
    },
    () => {
      try {
        return window.localStorage.getItem(`${PRODUCT_PHOTOS_KEY_PREFIX}${scopeKey}`) ?? "{}";
      } catch {
        return "{}";
      }
    },
    () => "{}",
  );
  const customPhotoMap = sanitizeProductPhotosSnapshot(photosSnapshot);
  const [cart, setCart] = useState<CartItem[]>([]);
  const [qtyDrafts, setQtyDrafts] = useState<Record<string, string>>({});
  const [modePaiement, setModePaiement] = useState<PaymentMode>("especes");
  const [isCredit, setIsCredit] = useState(false);
  const [creditNom, setCreditNom] = useState("");
  const [creditTelephone, setCreditTelephone] = useState("");
  const [creditType, setCreditType] = useState<"particulier" | "cafe_entreprise">("particulier");
  const [chosenSite, chooseSite] = useState(() => siteCaisse(sites));
  const [search, setSearch] = useState("");
  const [catalogFilter, setCatalogFilter] = useState<"tous" | "maison" | "revente" | "dispo">("tous");
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [cartError, setCartError] = useState<string | null>(null);
  const ticket = useRef<HTMLElement>(null);

  const site = sites.find((s) => s.id === chosenSite) ?? sites.find((s) => s.id === siteCaisse(sites));
  const currentStock = (p: CatalogProduct) => (stock && site ? (stock[site.id]?.[p.id] ?? 0) : null);
  const currentExpired = (p: CatalogProduct) => (expiredStock && site ? (expiredStock[site.id]?.[p.id] ?? 0) : 0);
  const prixUnitaire = (p: CatalogProduct) =>
    p.prixHT != null && p.tva != null && Number.isFinite(p.prixHT) && Number.isFinite(p.tva)
      ? Math.round(p.prixHT * (1 + p.tva / 100) * 100) / 100
      : null;

  const noms = useMemo(() => {
    const map = new Map<string, number>();
    for (const a of articles) map.set(a.label, (map.get(a.label) ?? 0) + 1);
    return map;
  }, [articles]);

  const qtyInCart = useMemo(() => new Map(cart.map((c) => [c.articleId, c.qte])), [cart]);
  const totals = useMemo(() => computeCartTotals(cart), [cart]);
  const stockAlerts = useMemo(
    () => (site ? checkCartStock(cart, site.id, stock, expiredStock) : []),
    [cart, site, stock, expiredStock],
  );

  const sellableRows = articles.filter(
    (p) =>
      p.recetteActive !== false || p.origine === "revente"
        ? isSellableInCashier(
            { ...p, niveau: "produit" },
            new Set(articles.filter((a) => a.origine !== "revente").map((a) => a.id)),
            currentStock(p) ?? 0,
          )
        : false,
  );
  const rows = sellableRows.filter((p) => {
    if (!correspond(`${p.label} ${p.code ?? ""}`, search)) return false;
    if (catalogFilter === "maison") return p.origine !== "revente";
    if (catalogFilter === "revente") return p.origine === "revente";
    if (catalogFilter === "dispo") return currentStock(p) === null || (currentStock(p) ?? 0) > 0;
    return true;
  });
  const catalogStats = {
    total: sellableRows.length,
    dispo: sellableRows.filter((p) => currentStock(p) === null || (currentStock(p) ?? 0) > 0).length,
    rupture: sellableRows.filter((p) => (currentStock(p) ?? 0) <= 0 && currentStock(p) !== null).length,
  };
  const tendered = cashTendered.trim() ? Number(cashTendered) : null;
  const change = tendered === null || totals.totalTTC === null ? null : Math.round((tendered - totals.totalTTC) * 100) / 100;
  const canSell = Boolean(site && totals.valide) && !busy && (!isCredit || creditNom.trim().length > 0) && (!loyaltyPhone.trim() || Boolean(normalizeDzPhone(loyaltyPhone))) && (isCredit || modePaiement !== "especes" || change === null || change >= 0);
  useEffect(() => {
    const keys = (event: KeyboardEvent) => {
      if (event.key === "F2") { event.preventDefault(); searchInput.current?.focus(); searchInput.current?.select(); }
      if (event.key === "F9") { event.preventDefault(); if (canSell) saleForm.current?.requestSubmit(); }
    };
    document.addEventListener("keydown", keys); return () => document.removeEventListener("keydown", keys);
  }, [canSell]);

  const serializedLines = useMemo(
    () =>
      JSON.stringify(
        totals.lignes
          .filter((l) => l.qteValide)
          .map((l) => ({ articleId: l.articleId, qte: l.qte })),
      ),
    [totals.lignes],
  );

  function ajouterProduit(product: CatalogProduct, qty = 1) {
    const unitPrice = prixUnitaire(product);
    if (unitPrice === null || unitPrice <= 0) { setCartError(`« ${product.label} » : prix à valider par le patron.`); return; }
    try {
      const next = addToCart(cart, product, qty), updated = next.find(x => x.articleId === product.id);
      setCartError(null); setCart(next);
      if (updated) setQtyDrafts(d => ({ ...d, [product.id]: String(updated.qte) }));
    } catch (e) { setCartError(e instanceof Error ? e.message : "Panier complet."); }
  }
  function scan(raw: string) {
    const parsed = parseScaleBarcode(raw);
    if (!parsed.valid) { setCartError(parsed.reason); return; }
    const product = articles.find(a => parsed.kind === "standard" ? a.code === parsed.raw : /^\d{1,5}$/.test(a.code ?? "") && a.code!.padStart(5,"0") === parsed.productCode);
    if (!product) { setCartError(`Code ${parsed.productCode} non associé : renseignez exactement ce code article dans les stocks. Aucun produit ajouté.`); return; }
    const unit = product.unit?.toLowerCase(), price = prixUnitaire(product);
    if (parsed.kind !== "standard" && unit !== "kg" && unit !== "g") { setCartError("Étiquette balance : l’article doit être vendu en kg ou g. Vérifiez son unité avant la vente."); return; }
    const qty = parsed.kind === "weight" ? parsed.weightKg! * (unit === "g" ? 1000 : 1) : parsed.kind === "price" && price ? parsed.priceDa! / price : 1;
    ajouterProduit(product, qty); setSearch("");
  }
  async function requestRestock(product: CatalogProduct) {
    if (!suite || !site) { setAlertNote("Ouvrez la caisse depuis votre espace connecté pour conserver l’alerte."); return; }
    setAlertBusy(product.id);
    const res = await suite.save("alerte_vitrine", { id: crypto.randomUUID(), siteId: site.id, siteLabel: site.label, articleId: product.id, articleNom: product.label, qtyRequested: 20, currentStock: currentStock(product) ?? 0 }, `Réassort ${product.label} +20`);
    setAlertNote(res.ok ? res.queued ? "Alerte +20 conservée, à transmettre au retour du réseau." : "Demande +20 transmise au laboratoire ✓" : res.erreur ?? "Alerte non enregistrée."); setAlertBusy("");
  }

  function modifierQte(articleId: string, raw: string) {
    setQtyDrafts((d) => ({ ...d, [articleId]: raw }));
    const n = raw.trim() === "" ? Number.NaN : Number(raw);
    setCart((prev) => setCartLineQty(prev, articleId, n));
  }

  function ajusterLigne(articleId: string, delta: number) {
    const next = stepCartLine(cart, articleId, delta), updated = next.find(x => x.articleId === articleId);
    setCart(next);
    const copy = { ...qtyDrafts }; if (updated) copy[articleId] = String(updated.qte); else delete copy[articleId]; setQtyDrafts(copy);
  }

  function retirerLigne(articleId: string) {
    setCart((prev) => removeFromCart(prev, articleId));
    setQtyDrafts((d) => {
      const copy = { ...d };
      delete copy[articleId];
      return copy;
    });
  }

  function viderPanier() {
    setCart([]);
    setQtyDrafts({});
    setCartError(null);
    setIsCredit(false);
    setCreditNom("");
    setCreditTelephone(""); setLoyaltyPhone(""); setCashTendered("");
  }

  return (
    <div className={`pg-pos${rush ? " pg-pos-rush" : ""}`}>
      <div style={{gridColumn:"1 / -1"}}><DrawerCashoutsBar key={`${scopeKey}:${site?.id}`} scopeKey={scopeKey} date={jourLocal()} siteId={site?.id??""} sites={sites}/></div>
      {/* 1 — les produits */}
      <section className="pg-card pg-card-pad pg-catalog" aria-labelledby={`${id}-catalog`} data-tour="pos-products">
        <div className="pg-card-head">
          <h2 id={`${id}-catalog`}>{t.posProducts}</h2>
          <div className="flex flex-wrap items-center gap-2">{status}<button type="button" className="pg-button pg-button-secondary text-xs" aria-pressed={rush} onClick={() => { try { writeSuiteLocal(rushKey, "patisgest-pos-rush", !rush); } catch { setCartError("Préférence non enregistrée."); } }}>⚡ Rush {rush ? "activé" : "tactile"}</button></div>
        </div>

        <div className="pg-kpis" aria-label="Indicateurs caisse" data-testid="caisse-kpis">
          <div className="pg-kpi">
            <span className="pg-kpi-label">Produits au catalogue</span>
            <strong className="pg-kpi-value">{catalogStats.total}</strong>
            <span className="pg-kpi-sub">vendables en caisse</span>
          </div>
          <div className="pg-kpi">
            <span className="pg-kpi-label">Disponibles</span>
            <strong className="pg-kpi-value">{catalogStats.dispo}</strong>
            <span className="pg-kpi-sub">à toucher pour vendre</span>
          </div>
          <div className="pg-kpi">
            <span className="pg-kpi-label">Ruptures</span>
            <strong className="pg-kpi-value">{catalogStats.rupture}</strong>
            <span className="pg-kpi-sub">à produire ou réassortir</span>
          </div>
          <div className="pg-kpi">
            <span className="pg-kpi-label">Panier en cours</span>
            <strong className="pg-kpi-value">{totals.nbArticles}</strong>
            <span className="pg-kpi-sub">
              {totals.totalTTC !== null ? dinars(totals.totalTTC, false) : "aucun article"}
            </span>
          </div>
        </div>

        <p className="pg-help mb-2">F2 : recherche / scan EAN-13 · F9 : encaisser</p>
        <div className="pg-pos-toolbar">
          <div className="pg-search">
            <Icon name="search" size={18} />
            <input
              ref={searchInput}
              type="search"
              onKeyDown={e => { if (e.key === "Enter" && /^\d{13}$/.test(search.trim())) { e.preventDefault(); scan(search); } }}
              className="pg-input"
              placeholder="Chercher ou scanner EAN-13 + Entrée…"
              aria-label="Chercher un produit"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setLimit(PAGE_SIZE);
              }}
            />
          </div>
          {sites.length > 1 && (
            <label className="pg-field pg-pos-site">
              <span>Point de vente</span>
              <select
                value={site?.id ?? ""}
                className="pg-input"
                onChange={(e) => chooseSite(e.target.value)}
                disabled={busy}
              >
                {sites.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>

        <div className="pg-filter-row" role="group" aria-label="Filtrer les produits">
          {[
            { id: "tous", label: "Tous" },
            { id: "maison", label: "Faits maison" },
            { id: "revente", label: "Achat-revente" },
            { id: "dispo", label: "Disponibles" },
          ].map((f) => (
            <button
              key={f.id}
              type="button"
              className="pg-filter"
              aria-pressed={catalogFilter === f.id}
              onClick={() => {
                setCatalogFilter(f.id as typeof catalogFilter);
                setLimit(PAGE_SIZE);
              }}
            >
              {f.label}
            </button>
          ))}
        </div>

        {cartError && (
          <p role="alert" className="pg-quantity-warning">
            <Icon name="alert" size={16} /> {cartError}
          </p>
        )}

        {stock && rows.some((a) => (currentStock(a) ?? 0) <= 0) && (
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs" style={{ background: "var(--pg-subtle)" }}>
            <span>
              Des produits sont à <b>0 en caisse</b> ? {canProduce ? "Ajoutez la fournée dans Production du jour." : "Demandez au laboratoire de saisir la production du jour."}
            </span>
            <Link href={canProduce ? "/production" : "/stocks"} className="pg-text-link font-bold">
              {canProduce ? "Production du jour →" : "Voir les stocks →"}
            </Link>
          </div>
        )}

        {rows.length ? (
          <div className={`pg-product-grid${rush ? " grid-cols-1 sm:grid-cols-2" : ""}`} role="group" aria-label={t.posProducts}>
            {rows.slice(0, limit).map((a, index) => {
              const dispo = currentStock(a);
              const perime = currentExpired(a);
              const price = prixUnitaire(a);
              const unpriced = price === null || price <= 0;
              const inCart = qtyInCart.get(a.id) ?? 0;
              const rupture = dispo !== null && dispo <= 0;
              const lowStock = dispo !== null && dispo > 0 && dispo <= 5;
              return (
                <div key={a.id} className="flex min-w-0 flex-col gap-1.5">
                <button
                  type="button"
                  className="pg-product"
                  aria-pressed={inCart > 0}
                  disabled={busy || unpriced}
                  onClick={() => ajouterProduit(a)}
                >
                  <Image
                    className="pg-product-photo"
                    src={customPhotoMap[a.id] ?? sanitizePhotoSource(a.photo) ?? defaultPastryVisual(a.label)}
                    alt=""
                    width={480}
                    height={336}
                    loading={index < 4 ? "eager" : "lazy"}
                    unoptimized
                  />
                  <span className="pg-product-body">
                    <span className="pg-product-copy">
                      <strong>{a.label}</strong>
                      <small className="pg-product-price">
                        {unpriced ? "Prix manquant" : dinars(price)}
                      </small>
                      {dispo !== null && (
                        rupture ? (
                          <small className="pg-product-out">0 · Rupture</small>
                        ) : lowStock ? (
                          <small className="text-amber-700 font-semibold">{quantite(dispo, a.unit)} · stock bas</small>
                        ) : (
                          <small className="text-emerald-700 font-semibold">{quantite(dispo, a.unit)} dispo</small>
                        )
                      )}
                      {perime > 0 && <small className="pg-product-out">Périmé</small>}
                      {(noms.get(a.label) ?? 0) > 1 && a.code && <small>{a.code}</small>}
                    </span>
                    <span className="pg-product-select" style={inCart > 0 ? {width:"auto",minWidth:"2.25rem",paddingInline:".45rem"} : undefined} data-count={inCart > 0 || undefined}>
                      {inCart > 0 ? <strong className="pg-product-qty">{quantite(inCart)}</strong> : <Icon name="plus" size={18} />}
                    </span>
                  </span>
                </button>
                {(lowStock || rupture) && <button type="button" className="pg-button pg-button-secondary text-xs min-h-12" disabled={Boolean(alertBusy) || busy || Boolean(suite?.alerts.some(v => v.siteId === site?.id && v.articleId === a.id && v.statut !== "envoye"))} onClick={() => void requestRestock(a)}>{alertBusy === a.id ? "Conservation…" : suite?.alerts.some(v => v.siteId === site?.id && v.articleId === a.id && v.statut !== "envoye") ? "Réassort demandé ✓" : "+20 au labo"}</button>}
                </div>
              );
            })}
          </div>
        ) : (
          <EmptyState
            icon="cake"
            title={articles.length ? "Aucun produit trouvé" : "Aucun produit à vendre"}
            text={
              articles.length
                ? "Essayez un autre nom."
                : "Créez une recette dans « Mes recettes & mes prix » (produits maison) ou ajoutez un produit d’achat-revente dans « Mes stocks »."
            }
            action={
              articles.length === 0 ? (
                <Link href="/recettes" className="pg-button">
                  Créer une recette <Icon name="arrow" size={16} />
                </Link>
              ) : undefined
            }
          />
        )}
        {alertNote && <p role="status" className="pg-notice mt-2">{alertNote}</p>}
        {rows.length > limit && (
          <button type="button" className="pg-button pg-button-secondary mt-3" onClick={() => setLimit(limit + PAGE_SIZE)}>
            Afficher plus de produits
          </button>
        )}
      </section>

      {/* 2 — le ticket en cours */}
      <section ref={ticket} tabIndex={-1} className="pg-card pg-card-pad pg-sale-draft" aria-labelledby={`${id}-draft`} data-tour="pos-cart">
        <div className="pg-sale-draft-head">
          <span className="pg-emblem">
            <Icon name="receipt" size={22} />
          </span>
          <div style={{ flex: 1 }}>
            <h2 id={`${id}-draft`}>{t.posCartTitle}</h2>
          </div>
          <NetworkStatusPill inline />
        </div>

        {!sites.length ? (
          <p className="pg-muted">Aucun site de vente configuré.</p>
        ) : cart.length === 0 ? (
          <EmptyState title={t.posEmpty} text="Touchez un produit pour commencer." icon="receipt" />
        ) : (
          <form ref={saleForm} onSubmit={event => { if (!canSell) { event.preventDefault(); return; } onSubmit(event); }} onReset={viderPanier} className="pg-sale-draft-form">
            <input type="hidden" name="siteId" value={site?.id ?? ""} />
            <input type="hidden" name="lignesJson" value={serializedLines} />
            <input type="hidden" name="modePaiement" value={isCredit ? "cheque_virement" : modePaiement} />
            <input type="hidden" name="articleId" value={cart[0].articleId} />

            <ul className="pg-cart-list" aria-label="Produits du ticket">
              {totals.lignes.map((line) => {
                const weightUnit = articles.find(a=>a.id===line.articleId)?.unit?.toLowerCase();
                const draftVal = qtyDrafts[line.articleId] ?? (Number.isFinite(line.qte) ? String(line.qte) : "");
                return (
                  <li key={line.articleId} className="pg-cart-item">
                    <div className="pg-cart-item-top">
                      <div>
                        <strong>{line.label}</strong>
                        <small className="pg-cart-unit">
                          {line.unitTTC !== null ? dinars(line.unitTTC) : "Prix manquant"}
                        </small>
                      </div>
                      <button
                        type="button"
                        className="pg-icon-button pg-cart-remove"
                        disabled={busy}
                        aria-label={`Retirer ${line.label}`}
                        onClick={() => retirerLigne(line.articleId)}
                      >
                        <Icon name="close" size={15} />
                      </button>
                    </div>
                    {["kg","g","gr"].includes(weightUnit??"") && <div className="flex flex-wrap gap-2">{QUICK_WEIGHT_GRAMS.map(g=><button key={g} type="button" className="pg-button pg-button-secondary" disabled={busy} onClick={()=>modifierQte(line.articleId,String(convertGramsToArticleQty(g,weightUnit)))}>{g} g</button>)}<label>Poids personnalisé (g)<input className="pg-input" type="number" min="1" max="100000" step="1" disabled={busy} aria-label={`Poids en grammes ${line.label}`} value={line.qteValide ? Math.round(line.qte*(weightUnit==='kg'?1000:1)) : ''} onChange={e=>{const n=Number(e.target.value);if(n>0&&n<=100000)modifierQte(line.articleId,String(convertGramsToArticleQty(n,weightUnit)));}}/></label></div>}
                    <div className="pg-cart-item-controls">
                      <div className="pg-stepper">
                        <button
                          type="button"
                          disabled={busy}
                          className="pg-icon-button"
                          aria-label={`Diminuer ${line.label}`}
                          onClick={() => ajusterLigne(line.articleId, -1)}
                        >
                          <Icon name="minus" size={16} />
                        </button>
                        <input
                          type="number"
                          min="0.0001"
                          max={MAX_CART_QTE}
                          step="any"
                          inputMode="decimal"
                          aria-label={`Quantité ${line.label}`}
                          className="pg-input"
                          value={draftVal}
                          onChange={(e) => modifierQte(line.articleId, e.target.value)}
                          required
                          readOnly={busy}
                        />
                        <button
                          type="button"
                          disabled={busy || (line.qteValide && line.qte >= MAX_CART_QTE)}
                          className="pg-icon-button"
                          aria-label={`Augmenter ${line.label}`}
                          onClick={() => ajusterLigne(line.articleId, 1)}
                        >
                          <Icon name="plus" size={16} />
                        </button>
                      </div>
                      <strong className="pg-cart-line-total pg-num">
                        {line.totalTTC !== null ? dinars(line.totalTTC) : "—"}
                      </strong>
                    </div>
                  </li>
                );
              })}
            </ul>

            {stockAlerts.map((al) => (
              <p key={al.articleId} className="pg-quantity-warning" role="status">
                <Icon name="alert" size={16} /> {al.label} · {quantite(al.disponible, al.unit)}
              </p>
            ))}

            <fieldset className="pg-pay-modes" disabled={busy}>
              <legend className="pg-label">Mode de paiement</legend>
              <div className="pg-pay-grid">
                {PAYMENT_MODES_SAISIE.map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    className="pg-pay-chip"
                    data-active={(!isCredit && modePaiement === mode) || undefined}
                    aria-pressed={!isCredit && modePaiement === mode}
                    onClick={() => {
                      setIsCredit(false);
                      setModePaiement(mode);
                    }}
                  >
                    {PAYMENT_MODE_LABELS[mode]}
                  </button>
                ))}
                <button
                  type="button"
                  className="pg-pay-chip"
                  data-active={isCredit || undefined}
                  aria-pressed={isCredit}
                  onClick={() => setIsCredit((v) => !v)}
                >
                  {t.posCreditToggle}
                </button>
              </div>
              {isCredit && (
                <SaleCreditFields
                  creditNom={creditNom}
                  creditTelephone={creditTelephone}
                  creditType={creditType}
                  onChangeNom={setCreditNom}
                  onChangeTelephone={setCreditTelephone}
                  onChangeType={setCreditType}
                />
              )}
            </fieldset>

            <label className="pg-field">Fidélité · téléphone (facultatif)<input name="loyaltyTelephone" className="pg-input" type="tel" maxLength={24} value={loyaltyPhone} onChange={e => setLoyaltyPhone(e.target.value)} placeholder="0550 00 00 00" autoComplete="tel" /><small className="pg-help">Points après confirmation de la vente, même après reprise hors ligne.</small></label>
            {!isCredit && modePaiement === "especes" && <div className="rounded-xl border p-3 space-y-2"><label className="pg-field">Espèces reçues (aide au rendu)<input className="pg-input" type="number" step=".01" min={0} value={cashTendered} onChange={e => setCashTendered(e.target.value)} placeholder="Optionnel" /></label><div className="flex flex-wrap gap-2">{[200,500,1000,2000].map(note => <button type="button" key={note} className="pg-button pg-button-secondary min-h-12" onClick={() => setCashTendered(String((Number(cashTendered) || 0) + note))}>+{note} DA</button>)}<button type="button" className="pg-text-link text-xs" onClick={() => setCashTendered(String(totals.totalTTC ?? 0))}>Appoint</button></div>{change !== null && <p role="status" className="text-lg font-bold">{change < 0 ? `Manque ${dinars(-change)}` : `À rendre : ${dinars(change)}`}</p>}</div>}
            <div className="pg-sale-totals">
              <span>{t.posTotal}</span>
              <strong className="pg-num">{totals.totalTTC !== null ? dinars(totals.totalTTC) : "—"}</strong>
            </div>

            {totals.prixIncomplet && (
              <p className="pg-sale-note" role="alert">
                Un produit n’a pas de prix : retirez-le du ticket.
              </p>
            )}

            <button className="pg-button pg-sale-submit" type="submit" disabled={!canSell}>
              {busy ? "…" : demo ? t.posSimPay : "Encaisser"}
              <Icon name="arrow" size={18} />
            </button>
            <button type="button" className="pg-text-link pg-sale-clear" onClick={viderPanier} disabled={busy}>
              Vider le panier
            </button>
            <p className="pg-sale-note">
              {demo ? "Démonstration : aucun paiement réel." : "Le ticket s’imprime dès l’encaissement."}
            </p>
          </form>
        )}
      </section>
    </div>
  );
}
