"use client";

import Image from "next/image";
import { useId, useMemo, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from "react";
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
import {
  ALGERIAN_BILLS_DA,
  classifyPastryCategory,
  computeCashChange,
  PASTRY_CATEGORIES,
  type PastryCategoryId,
} from "@/lib/dz-simplify";
import { correspond, dinars, quantite, siteCaisse, type CatalogProduct, type SiteStock, type WorkspaceSite } from "@/lib/workspace-data";
import { EmptyState } from "./workspace-ui";
import { Icon } from "./workspace-icons";
import { Tr, useLocale } from "./locale-provider";
import NetworkStatusPill from "./network-status-pill";
import SaleCreditFields, { type RegularCreditCustomer } from "./sale-credit-fields";

const PAGE_SIZE = 12;

export default function SaleComposer({
  articles,
  sites,
  stock,
  expiredStock = null,
  onSubmit,
  busy = false,
  demo = false,
  scopeKey = "demo",
  status,
  creditCustomers = [],
}: {
  articles: CatalogProduct[];
  sites: WorkspaceSite[];
  stock: SiteStock | null;
  expiredStock?: SiteStock | null;
  busy?: boolean;
  demo?: boolean;
  scopeKey?: string;
  status?: ReactNode;
  creditCustomers?: readonly RegularCreditCustomer[];
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  const id = useId();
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
  const [activeCategory, setActiveCategory] = useState<"all" | PastryCategoryId>("all");
  const [cashReceivedDraft, setCashReceivedDraft] = useState("");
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

  const presentCategories = useMemo(() => {
    const counts = new Map<PastryCategoryId, number>();
    for (const a of articles) {
      const cat = classifyPastryCategory(a.label);
      counts.set(cat, (counts.get(cat) ?? 0) + 1);
    }
    return PASTRY_CATEGORIES.filter((c) => (counts.get(c.id) ?? 0) > 0);
  }, [articles]);

  const rows = articles.filter((p) => {
    if (activeCategory !== "all" && classifyPastryCategory(p.label) !== activeCategory) return false;
    return correspond(`${p.label} ${p.code ?? ""}`, search);
  });
  const canSell = Boolean(site && totals.valide) && !busy && (!isCredit || creditNom.trim().length > 0);
  const receivedNum = cashReceivedDraft.trim() === "" ? Number.NaN : Number(cashReceivedDraft);
  const cashChange = useMemo(
    () =>
      !isCredit && modePaiement === "especes" && totals.totalTTC !== null && Number.isFinite(receivedNum)
        ? computeCashChange(totals.totalTTC, receivedNum)
        : null,
    [isCredit, modePaiement, totals.totalTTC, receivedNum],
  );

  const serializedLines = useMemo(
    () =>
      JSON.stringify(
        totals.lignes
          .filter((l) => l.qteValide)
          .map((l) => ({ articleId: l.articleId, qte: l.qte })),
      ),
    [totals.lignes],
  );

  function ajouterProduit(product: CatalogProduct) {
    const unitPrice = prixUnitaire(product);
    if (unitPrice === null || unitPrice <= 0) {
      setCartError(`« ${product.label} » attend la validation de son prix par le propriétaire.`);
      return;
    }
    try {
      setCartError(null);
      setCart((prev) => {
        const next = addToCart(prev, product, 1);
        const updated = next.find((x) => x.articleId === product.id);
        if (updated) {
          setQtyDrafts((d) => ({ ...d, [product.id]: String(updated.qte) }));
        }
        return next;
      });
    } catch (e) {
      setCartError(e instanceof Error ? e.message : "Panier complet.");
    }
  }

  function modifierQte(articleId: string, raw: string) {
    setQtyDrafts((d) => ({ ...d, [articleId]: raw }));
    const n = raw.trim() === "" ? Number.NaN : Number(raw);
    setCart((prev) => setCartLineQty(prev, articleId, n));
  }

  function ajusterLigne(articleId: string, delta: number) {
    setCart((prev) => {
      const next = stepCartLine(prev, articleId, delta);
      const updated = next.find((x) => x.articleId === articleId);
      setQtyDrafts((d) => {
        const copy = { ...d };
        if (updated) copy[articleId] = String(updated.qte);
        else delete copy[articleId];
        return copy;
      });
      return next;
    });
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
    setCashReceivedDraft("");
    setIsCredit(false);
    setCreditNom("");
    setCreditTelephone("");
  }

  return (
    <div className="pg-pos">
      <section className="pg-card pg-card-pad pg-catalog" aria-labelledby={`${id}-catalog`}>
        <div className="pg-card-head">
          <div>
            <h2 id={`${id}-catalog`}>{t.posProducts}</h2>
            <p>Touchez un produit pour l’ajouter au panier. Les quantités vendables tiennent compte des dates limites.</p>
          </div>
          {status}
        </div>
        <div className="pg-pos-toolbar">
          <div className="pg-search">
            <Icon name="search" size={18} />
            <input
              type="search"
              className="pg-input"
              placeholder="Rechercher un produit…"
              aria-label="Rechercher un produit"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setLimit(PAGE_SIZE);
              }}
            />
          </div>
          {sites.length > 1 ? (
            <label className="pg-field pg-pos-site">
              <span>Site de vente</span>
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
          ) : (
            site && (
              <span className="pg-pos-only-site">
                <Icon name="store" size={17} /> {site.label}
              </span>
            )
          )}
        </div>
        {presentCategories.length > 1 && (
          <div className="mb-3 flex flex-wrap gap-1.5" role="tablist" aria-label="Familles de produits">
            <button
              type="button"
              role="tab"
              aria-selected={activeCategory === "all"}
              className="pg-pay-chip"
              data-active={activeCategory === "all" || undefined}
              onClick={() => {
                setActiveCategory("all");
                setLimit(PAGE_SIZE);
              }}
            >
              <Tr fr="Tous" ar="الكل" /> ({articles.length})
            </button>
            {presentCategories.map((cat) => (
              <button
                key={cat.id}
                type="button"
                role="tab"
                aria-selected={activeCategory === cat.id}
                className="pg-pay-chip"
                data-active={activeCategory === cat.id || undefined}
                onClick={() => {
                  setActiveCategory(cat.id);
                  setLimit(PAGE_SIZE);
                }}
              >
                {locale === "ar" ? cat.labelAr : cat.labelFr}
              </button>
            ))}
          </div>
        )}
        {!!articles.length && (
          <div className="pg-pos-subbar">
            <p className="pg-list-count" role="status">
              {rows.length} {rows.length === 1 ? "produit" : "produits"}
            </p>
            {cart.length > 0 && (
              <button
                type="button"
                className="pg-button pg-button-secondary pg-pos-jump"
                onClick={() => ticket.current?.focus()}
              >
                Voir le panier ({cart.length})
              </button>
            )}
          </div>
        )}
        {cartError && (
          <p role="alert" className="pg-quantity-warning">
            <Icon name="alert" size={16} /> {cartError}
          </p>
        )}
        {rows.length ? (
          <div className="pg-product-grid" role="group" aria-label="Produits">
            {rows.slice(0, limit).map((a, index) => {
              const dispo = currentStock(a);
              const perime = currentExpired(a);
              const price = prixUnitaire(a);
              const unpriced = price === null || price <= 0;
              const inCart = qtyInCart.get(a.id) ?? 0;
              return (
                <button
                  type="button"
                  key={a.id}
                  className="pg-product"
                  aria-pressed={inCart > 0}
                  disabled={busy || unpriced}
                  title={unpriced ? "Prix à valider par le patron avant mise en vente" : undefined}
                  onClick={() => ajouterProduit(a)}
                >
                  <span className="pg-product-body">
                    <span className="pg-product-icon pg-emblem">
                      <Icon name="cake" size={20} />
                    </span>
                    <span className="pg-product-copy">
                      <strong>{a.label}</strong>
                      <span className="pg-product-stock" data-empty={dispo === 0}>
                        {dispo === null
                          ? "Stock indisponible"
                          : `${quantite(dispo, a.unit)} utilisable${dispo > 1 ? "s" : ""}`}
                        {perime > 0 ? ` · ${quantite(perime)} DLC dépassée` : ""}
                      </span>
                      {unpriced ? (
                        <small className="text-amber-700 font-semibold">Prix à valider par le patron</small>
                      ) : (
                        <small>{dinars(price)}</small>
                      )}
                      {(noms.get(a.label) ?? 0) > 1 && a.code && <small>{a.code}</small>}
                    </span>
                    <span className="pg-product-select" data-count={inCart > 0 || undefined}>
                      {inCart > 0 ? (
                        <strong className="pg-product-qty">{quantite(inCart)}</strong>
                      ) : (
                        <Icon name="plus" size={18} />
                      )}
                    </span>
                  </span>
                  <Image
                    className="pg-product-photo"
                    src={customPhotoMap[a.id] ?? sanitizePhotoSource(a.photo) ?? defaultPastryVisual(a.label)}
                    alt=""
                    width={480}
                    height={336}
                    loading={index < 2 ? "eager" : "lazy"}
                    unoptimized
                  />
                </button>
              );
            })}
          </div>
        ) : (
          <EmptyState
            icon="cake"
            title={articles.length ? "Aucun produit trouvé" : "Aucun produit à vendre"}
            text={
              articles.length
                ? "Essayez un autre nom ou effacez la recherche."
                : "Créez un produit fini dans Stocks pour l’afficher ici."
            }
          />
        )}
        {rows.length > limit && (
          <button
            type="button"
            className="pg-button pg-button-secondary mt-3"
            onClick={() => setLimit(limit + PAGE_SIZE)}
          >
            Afficher plus de produits
          </button>
        )}
      </section>

      <section
        ref={ticket}
        tabIndex={-1}
        className="pg-card pg-card-pad pg-sale-draft"
        aria-labelledby={`${id}-draft`}
      >
        <div className="pg-sale-draft-head">
          <span className="pg-emblem">
            <Icon name="receipt" size={22} />
          </span>
          <div style={{ flex: 1 }}>
            <p className="pg-kicker">{demo ? "Simulation panier" : "Panier client"}</p>
            <h2 id={`${id}-draft`}>
              {t.posCartTitle}{cart.length > 0 ? ` (${cart.length})` : ""}
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <NetworkStatusPill inline />
            {cart.length > 0 && (
              <button
                type="button"
                className="pg-btn pg-btn-sec pg-btn-xs"
                disabled={busy}
                onClick={viderPanier}
              >
                Vider
              </button>
            )}
          </div>
        </div>

        {!sites.length ? (
          <p className="pg-muted">Aucun site de vente configuré.</p>
        ) : cart.length === 0 ? (
          <EmptyState
            title="Panier vide"
            text="Touchez un ou plusieurs produits : chaque clic ajoute au même ticket client sans effacer le précédent."
            icon="receipt"
          />
        ) : (
          <form onSubmit={onSubmit} onReset={viderPanier} className="pg-sale-draft-form">
            <input type="hidden" name="siteId" value={site?.id ?? ""} />
            <input type="hidden" name="lignesJson" value={serializedLines} />
            <input type="hidden" name="modePaiement" value={isCredit ? "cheque_virement" : modePaiement} />
            {/* Compatibilité premier article */}
            <input type="hidden" name="articleId" value={cart[0].articleId} />

            <ul className="pg-cart-list" aria-label="Articles du panier">
              {totals.lignes.map((line) => {
                const draftVal = qtyDrafts[line.articleId] ?? (Number.isFinite(line.qte) ? String(line.qte) : "");
                return (
                  <li key={line.articleId} className="pg-cart-item">
                    <div className="pg-cart-item-top">
                      <div>
                        <strong>{line.label}</strong>
                        <small className="pg-cart-unit">
                          {line.unitTTC !== null
                            ? `${dinars(line.unitTTC)}${line.unit ? ` / ${line.unit}` : ""}`
                            : "Tarif à vérifier"}
                        </small>
                      </div>
                      <button
                        type="button"
                        className="pg-icon-button pg-cart-remove"
                        disabled={busy}
                        aria-label={`Retirer ${line.label} du panier`}
                        onClick={() => retirerLigne(line.articleId)}
                      >
                        <Icon name="close" size={15} />
                      </button>
                    </div>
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
                <Icon name="alert" size={16} />{" "}
                <span>
                  <strong>{al.label}</strong> :{" "}
                  {al.manquant > 0
                    ? `${quantite(al.disponible, al.unit)} utilisable(s) pour ${quantite(al.demande, al.unit)} demandé(s)`
                    : `${quantite(al.disponible, al.unit)} utilisable(s)`}
                  {al.perimeExclu > 0 && ` (${quantite(al.perimeExclu, al.unit)} exclu(s) : DLC dépassée)`}.
                </span>
              </p>
            ))}

            <fieldset className="pg-pay-modes" disabled={busy}>
              <legend className="pg-label">Mode de règlement</legend>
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
                  {isCredit ? t.posCreditToggle : "À crédit (Carnet)"}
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
                  regularCustomers={creditCustomers}
                />
              )}
              {!isCredit && modePaiement === "especes" && totals.totalTTC !== null && totals.totalTTC > 0 && (
                <div className="mt-2 space-y-2 rounded-xl border p-3" style={{ background: "var(--pg-subtle)" }}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold">
                      <Tr fr="Billet reçu (DA)" ar="المبلغ المستلم (دج)" />
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {ALGERIAN_BILLS_DA.map((bill) => (
                        <button
                          key={bill}
                          type="button"
                          className="rounded-lg border px-2.5 py-1 text-xs font-bold hover:bg-white/70"
                          onClick={() => setCashReceivedDraft(String(bill))}
                        >
                          {bill.toLocaleString("fr-FR")} DA
                        </button>
                      ))}
                      {cashReceivedDraft && (
                        <button
                          type="button"
                          className="rounded-lg border px-2 py-1 text-xs pg-muted"
                          onClick={() => setCashReceivedDraft("")}
                        >
                          ×
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    <input
                      type="number"
                      min={0}
                      step="1"
                      inputMode="numeric"
                      aria-label={locale === "ar" ? "المبلغ المستلم (دج)" : "Montant reçu en DA"}
                      placeholder={locale === "ar" ? "مبلغ آخر..." : "Autre montant…"}
                      value={cashReceivedDraft}
                      onChange={(e) => setCashReceivedDraft(e.target.value)}
                      className="pg-input max-w-44"
                    />
                    {cashChange && cashChange.status === "change" && (
                      <strong className="text-sm text-emerald-700">
                        {locale === "ar" ? "الباقي للزبون :" : "Monnaie à rendre :"}{" "}
                        {dinars(cashChange.changeDa, false)}
                      </strong>
                    )}
                    {cashChange && cashChange.status === "short" && (
                      <strong className="text-sm text-amber-700">
                        <Tr fr="Manque encore :" ar="ينقص :" /> {dinars(cashChange.missingDa, false)}
                      </strong>
                    )}
                    {cashChange && cashChange.status === "exact" && (
                      <strong className="text-sm text-emerald-700">
                        <Tr fr="Compte juste ✓" ar="الحساب مضبوط ✓" />
                      </strong>
                    )}
                  </div>
                </div>
              )}
            </fieldset>

            <div className="pg-sale-totals">
              <div>
                <span>
                  {isCredit ? "Total à noter au carnet" : "Total à payer"}{" "}
                  <small>
                    {site?.label} · {cart.length} {cart.length > 1 ? "produits" : "produit"}
                  </small>
                </span>
                {totals.totalTVA !== null && totals.totalTVA > 0.01 && (
                  <small className="pg-num">
                    Dont TVA incluse : {dinars(totals.totalTVA)}
                  </small>
                )}
              </div>
              <strong className="pg-num">
                {totals.totalTTC !== null ? dinars(totals.totalTTC) : "—"}
              </strong>
            </div>

            {totals.prixIncomplet && (
              <p className="pg-sale-note" role="alert">
                Un produit du ticket n&apos;a pas de prix de vente positif : retirez-le ou corrigez sa fiche avant d&apos;encaisser.
              </p>
            )}

            <button className="pg-button pg-sale-submit" type="submit" disabled={!canSell}>
              {busy ? "Enregistrement…" : demo ? t.posSimPay : locale === "ar" ? t.posPay : "Encaisser"}
              <Icon name="arrow" size={17} />
            </button>
            <p className="pg-sale-note">
              {demo
                ? "Démonstration locale — aucun paiement réel."
                : "Enregistre un règlement déjà encaissé (suivi tiroir, sans terminal en ligne). Lots bloqués et périmés exclus."}
            </p>
          </form>
        )}
      </section>
    </div>
  );
}
