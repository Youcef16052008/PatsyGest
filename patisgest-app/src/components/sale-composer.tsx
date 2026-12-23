"use client";

import Image from "next/image";
import Link from "next/link";
import { memo, useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from "react";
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
import SaleCreditFields, { type RegularCreditCustomer } from "./sale-credit-fields";
import { SaleHiddenFields, SaleWeightInput } from "./sale-form-fields";
import VendorPinOverride from "./vendor-pin-override";
import { normalizeDzPhone, parseScaleBarcode } from "@/lib/suite-pro-dz";
import { convertGramsToArticleQty, QUICK_WEIGHT_GRAMS } from "@/lib/dz-terrain-engine";
import {
  computePosMarkdown,
  DEFAULT_POS_COMBOS,
  inferPosCategory,
  POS_CATEGORY_LABELS,
  POS_PACKAGING_OPTIONS,
  validateSplitPayment,
  type PosCategoryId,
  type PosComboPreset,
  type SplitPaymentEntry,
} from "@/lib/four-trades-engine";
import { SecondaryLabel, useShopProfile } from "./shop-profile-provider";
import PosMixedBoxModal from "./pos-mixed-box-modal";
import ConfirmDialog from "./confirm-dialog";
import { useOptionalSuitePro, useSuiteLocal, writeSuiteLocal } from "./suite-pro-provider";
import { Button, buttonClasses, FeedbackBanner, Tabs } from "./ui";
import {
  computeMixedBoxesSummary,
  createMixedBoxEntry,
  type MixedBoxCartEntry,
} from "@/lib/mixed-box-cart";
import { calculerTimbreFiscalDz } from "@/lib/fiscalite-dz";

const PAGE_SIZE = 24;

type ParkedTicket = {
  id: string;
  label: string;
  savedAt: string;
  cart: CartItem[];
  mixedBoxes?: MixedBoxCartEntry[];
  packagingId: string;
  discountPct: number;
  fixedDiscountDa: number;
};

type PosProductTileProps = {
  article: CatalogProduct;
  index: number;
  photoSrc: string;
  dispo: number | null;
  perime: number;
  price: number | null;
  inCart: number;
  duplicateName: boolean;
  busy: boolean;
  isAr: boolean;
  isEn: boolean;
  scopeKey: string;
  weightPickerOpen: boolean;
  customGrams: string;
  restockBusy: boolean;
  restockRequested: boolean;
  restockDisabled: boolean;
  onAdd: (article: CatalogProduct, qty?: number) => void;
  onToggleWeightPicker: (articleId: string) => void;
  onCustomGramsChange: (val: string) => void;
  onRequestRestock: (article: CatalogProduct) => void;
};

/** Tuile produit mémoïsée (Sprint 3 Lot D) : évite le re-rendu de toute la grille tactile à chaque ajout. */
const PosProductTile = memo(function PosProductTile({
  article: a,
  index,
  photoSrc,
  dispo,
  perime,
  price,
  inCart,
  duplicateName,
  busy,
  isAr,
  isEn,
  scopeKey,
  weightPickerOpen,
  customGrams,
  restockBusy,
  restockRequested,
  restockDisabled,
  onAdd,
  onToggleWeightPicker,
  onCustomGramsChange,
  onRequestRestock,
}: PosProductTileProps) {
  const unpriced = price === null || price <= 0;
  const rupture = dispo !== null && dispo <= 0;
  const lowStock = dispo !== null && dispo > 0 && dispo <= 5;
  const unitLower = a.unit?.toLowerCase();
  const isPains = inferPosCategory(a.label, a.unit, a.code) === "pains" && unitLower !== "kg" && unitLower !== "g";
  const isWeighted = unitLower === "kg" || unitLower === "g";
  const cur = isAr ? "دج" : "DA";

  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <button
        type="button"
        className="pg-product text-start"
        aria-pressed={inCart > 0}
        disabled={busy || unpriced}
        onClick={() => onAdd(a)}
      >
        <Image
          className="pg-product-photo"
          src={photoSrc}
          alt=""
          width={480}
          height={336}
          loading={index < 4 ? "eager" : "lazy"}
          unoptimized
        />
        <span className="pg-product-body">
          <span className="pg-product-copy">
            <strong>{a.label}</strong>
            <SecondaryLabel name={a.label} scopeKey={scopeKey} />
            <small className="pg-product-price tabular-nums">
              {unpriced
                ? isAr
                  ? "السعر مفقود"
                  : isEn
                    ? "Missing price"
                    : "Prix manquant"
                : isAr
                  ? `${Math.round(price).toLocaleString("fr-FR")} ${cur}`
                  : dinars(price)}
            </small>
            {dispo !== null &&
              (rupture ? (
                <small className="pg-product-out">{isAr ? "0 · نفاد" : isEn ? "0 · Out of stock" : "0 · Rupture"}</small>
              ) : lowStock ? (
                <small className="text-[var(--ds-warning-ink)] font-semibold tabular-nums">
                  {quantite(dispo, a.unit)} · {isAr ? "منخفض" : isEn ? "low stock" : "stock bas"}
                </small>
              ) : (
                <small className="text-[var(--ds-success-ink)] font-semibold tabular-nums">
                  {quantite(dispo, a.unit)} {isAr ? "متوفر" : isEn ? "avail." : "dispo"}
                </small>
              ))}
            {perime > 0 && <small className="pg-product-out">{isAr ? "منتهي الصلاحية" : isEn ? "Expired" : "Périmé"}</small>}
            {duplicateName && a.code && <small>{a.code}</small>}
          </span>
          <span
            className="pg-product-select"
            style={inCart > 0 ? { width: "auto", minWidth: "2.25rem", paddingInline: ".45rem" } : undefined}
            data-count={inCart > 0 || undefined}
          >
            {inCart > 0 ? <strong className="pg-product-qty">{quantite(inCart)}</strong> : <Icon name="plus" size={18} />}
          </span>
        </span>
      </button>
      {isPains && !unpriced && (
        <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-[var(--pg-line)] bg-[var(--pg-subtle)] p-1.5">
          {[2, 4, 5, 10].map((mult) => (
            <button
              key={mult}
              type="button"
              disabled={busy}
              onClick={() => onAdd(a, mult)}
              className="min-h-12 min-w-12 flex-1 rounded-lg border border-[var(--pg-control)] bg-[var(--pg-surface)] px-2.5 text-sm font-bold tabular-nums text-[var(--pg-ink)] transition-colors hover:border-[var(--pg-accent)] active:scale-[0.98] cursor-pointer"
            >
              +{mult}
            </button>
          ))}
        </div>
      )}
      {isWeighted && !unpriced && (
        <div className="rounded-lg border border-[var(--pg-line)] bg-[var(--pg-subtle)] p-1.5 space-y-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {QUICK_WEIGHT_GRAMS.filter((g) => g >= 250).map((grams) => (
              <button
                key={grams}
                type="button"
                disabled={busy}
                onClick={() => onAdd(a, convertGramsToArticleQty(grams, a.unit))}
                className="min-h-12 min-w-12 flex-1 rounded-lg border border-[var(--pg-control)] bg-[var(--pg-surface)] px-2.5 text-xs font-bold tabular-nums text-[var(--pg-ink)] transition-colors hover:border-[var(--pg-accent)] active:scale-[0.98] cursor-pointer"
              >
                {grams === 1000 ? "1 kg" : `${grams} g`}
              </button>
            ))}
            <button
              type="button"
              disabled={busy}
              onClick={() => onToggleWeightPicker(a.id)}
              className="min-h-12 rounded-lg border border-[var(--pg-control)] bg-[var(--pg-surface)] px-3 text-xs font-bold text-[var(--pg-link)] transition-colors hover:border-[var(--pg-accent)] active:scale-[0.98] cursor-pointer"
            >
              {isAr ? "وزن آخر" : isEn ? "Other g" : "Autre g"}
            </button>
          </div>
          {weightPickerOpen && (
            <div className="flex items-center gap-1.5">
              <SaleWeightInput
                value={customGrams}
                onChange={onCustomGramsChange}
                ariaLabel={isEn ? `Weight in grams for ${a.label}` : `Poids en grammes pour ${a.label}`}
              />
              <span className="text-xs pg-muted">g</span>
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={() => {
                  const g = Number(customGrams);
                  if (Number.isFinite(g) && g >= 10) {
                    onAdd(a, convertGramsToArticleQty(g, a.unit));
                    onToggleWeightPicker(a.id);
                  }
                }}
              >
                {isAr ? "إضافة" : isEn ? "Add" : "Ajouter"}
              </Button>
            </div>
          )}
        </div>
      )}
      {(lowStock || rupture) && (
        <Button
          type="button"
          variant="secondary"
          size="sm"
          className="min-h-10"
          loading={restockBusy}
          loadingLabel={isAr ? "حفظ…" : isEn ? "Saving…" : "Conservation…"}
          disabled={restockDisabled}
          onClick={() => onRequestRestock(a)}
        >
          {restockRequested
            ? isAr
              ? "تم طلب التموين ✓"
              : isEn
                ? "Restock requested ✓"
                : "Réassort demandé ✓"
            : isAr
              ? "+20 للمخبر"
              : isEn
                ? "+20 to lab"
                : "+20 au labo"}
        </Button>
      )}
    </div>
  );
});

/**
 * Caisse de comptoir, version universelle (4 métiers) :
 *  1. onglets catégories, formules/combos et boîte panachée ;
 *  2. mise en attente de ticket, remise anti-gaspi, emballage/tare et paiement mixte ;
 *  3. encaissement rapide avec billets adaptés au métier.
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
  role = "proprietaire",
  maxVendorDiscountPct = 0,
  regularCustomers = [],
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
  role?: "proprietaire" | "labo" | "vendeur";
  maxVendorDiscountPct?: number;
  regularCustomers?: readonly RegularCreditCustomer[];
  status?: ReactNode;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  const id = useId();
  const suite = useOptionalSuitePro();
  const { presets } = useShopProfile(scopeKey);
  const rushKey = `patisgest.pos.rush.v1.${scopeKey}`;
  const rush = useSuiteLocal(rushKey, "patisgest-pos-rush", false);
  const parkedKey = `patisgest-pos-parked-v1-${scopeKey}`;
  const parkedTickets = useSuiteLocal<ParkedTicket[]>(parkedKey, "patisgest-pos-parked", []);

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
  const [confirmationGrandeVente, setConfirmationGrandeVente] = useState(false);
  const confirmerGrandeVenteRef = useRef(false);
  const [modePaiement, setModePaiement] = useState<PaymentMode>("especes");
  const [isCredit, setIsCredit] = useState(false);
  const [creditNom, setCreditNom] = useState("");
  const [creditTelephone, setCreditTelephone] = useState("");
  const [creditType, setCreditType] = useState<"particulier" | "cafe_entreprise">("particulier");
  const [chosenSite, chooseSite] = useState(() => siteCaisse(sites));
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<PosCategoryId>("all");
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [cartError, setCartError] = useState<string | null>(null);
  const [weightPickerId, setWeightPickerId] = useState<string | null>(null);
  const [customGrams, setCustomGrams] = useState("650");
  const [showMixedBox, setShowMixedBox] = useState(false);
  const [mixedBoxes, setMixedBoxes] = useState<MixedBoxCartEntry[]>([]);
  const [packagingId, setPackagingId] = useState<string>("none");
  const [discountPct, setDiscountPct] = useState<number>(0);
  const [fixedDiscountDa, setFixedDiscountDa] = useState<string>("");
  const [ownerPin, setOwnerPin] = useState<string>("");
  const [splitMode, setSplitMode] = useState(false);
  const [splitParts, setSplitParts] = useState<[SplitPaymentEntry, SplitPaymentEntry]>([
    { mode: "especes", amountDa: 0 },
    { mode: "mobile", amountDa: 0 },
  ]);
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

  const sellableArticles = useMemo(() => {
    const recipeIds = new Set(articles.filter((a) => a.origine !== "revente").map((a) => a.id));
    return articles.filter((p) =>
      p.recetteActive !== false || p.origine === "revente"
        ? isSellableInCashier({ ...p, niveau: "produit" }, recipeIds, currentStock(p) ?? 0)
        : false,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [articles, stock, site?.id]);

  const categoryCounts = useMemo(() => {
    const counts: Record<PosCategoryId, number> = {
      all: sellableArticles.length,
      pains: 0,
      viennoiserie: 0,
      patisserie: 0,
      cakes: 0,
      boissons: 0,
    };
    for (const a of sellableArticles) {
      counts[inferPosCategory(a.label, a.unit, a.code)] += 1;
    }
    return counts;
  }, [sellableArticles]);

  const rows = useMemo(
    () =>
      sellableArticles.filter((p) => {
        if (category !== "all" && inferPosCategory(p.label, p.unit, p.code) !== category) return false;
        return correspond(`${p.label} ${p.code ?? ""}`, search);
      }),
    [sellableArticles, category, search],
  );

  const availableCombos = useMemo(() => {
    return DEFAULT_POS_COMBOS.map((combo) => {
      const matched = combo.items
        .map((it) => {
          const found = sellableArticles.find((a) => a.label.toLowerCase().includes(it.keyword));
          return found ? { product: found, qty: it.qty } : null;
        })
        .filter((x): x is { product: CatalogProduct; qty: number } => x !== null);
      return { combo, matched };
    }).filter((entry) => entry.matched.length > 0);
  }, [sellableArticles]);

  const selectedPkg = useMemo(
    () => POS_PACKAGING_OPTIONS.find((p) => p.id === packagingId) ?? POS_PACKAGING_OPTIONS[0],
    [packagingId],
  );

  const rawCartTotal = totals.totalTTC ?? 0;
  const mixedBoxSummary = useMemo(() => computeMixedBoxesSummary(mixedBoxes), [mixedBoxes]);
  const fixedDiscNum = fixedDiscountDa.trim() ? Number(fixedDiscountDa) : 0;
  const markdown = useMemo(
    () => computePosMarkdown(rawCartTotal, discountPct, Number.isFinite(fixedDiscNum) ? fixedDiscNum : 0),
    [rawCartTotal, discountPct, fixedDiscNum],
  );
  // ML-11 : emballages cumulatifs + majoration forfaitaire boîtes mixtes + remise forfaitaire boîtes mixtes
  const effectivePackagingDa =
    Math.round((selectedPkg.surchargeDa + mixedBoxSummary.effectivePackagingSupplementDa) * 100) / 100;
  const effectivePackagingLabel = [
    selectedPkg.id !== "none" ? selectedPkg.labelFr : "",
    mixedBoxSummary.combinedPackagingLabel,
  ]
    .filter(Boolean)
    .join(" + ");
  const totalDiscountDa =
    Math.round(
      Math.min(
        markdown.discountDa + mixedBoxSummary.totalDiscountDa,
        rawCartTotal + effectivePackagingDa,
      ) * 100,
    ) / 100;
  const finalPayableDa =
    Math.round(Math.max(0, rawCartTotal + effectivePackagingDa - totalDiscountDa) * 100) / 100;

  // ML-15 : Timbre fiscal LF 2026 calculé strictement sur la part payée en espèces
  const cashPortionDa = useMemo(() => {
    if (isCredit) return 0;
    if (splitMode) {
      return Math.round(
        splitParts
          .filter((p) => p.mode === "especes")
          .reduce((s, p) => s + Math.max(0, Number(p.amountDa) || 0), 0) * 100,
      ) / 100;
    }
    return modePaiement === "especes" ? finalPayableDa : 0;
  }, [isCredit, splitMode, splitParts, modePaiement, finalPayableDa]);

  const timbreFiscal = useMemo(
    () => calculerTimbreFiscalDz(cashPortionDa, cashPortionDa > 0 ? "especes" : "carte"),
    [cashPortionDa],
  );
  const totalWithTimbreDa = Math.round((finalPayableDa + timbreFiscal.montantDa) * 100) / 100;

  // RT-03 : Plafond remise vendeur (bloqué côté UI + vérifié côté PostgreSQL via PIN patron)
  const effectiveDiscountPct =
    rawCartTotal + effectivePackagingDa > 0
      ? Math.round((totalDiscountDa / (rawCartTotal + effectivePackagingDa)) * 10000) / 100
      : 0;
  const needsOwnerPinForDiscount =
    !demo &&
    role === "vendeur" &&
    totalDiscountDa > 0 &&
    effectiveDiscountPct > maxVendorDiscountPct;

  const splitValidation = useMemo(
    () => (splitMode ? validateSplitPayment(finalPayableDa, splitParts) : { valid: true, allocatedDa: 0, remainingDa: 0, error: null }),
    [splitMode, finalPayableDa, splitParts],
  );

  const tendered = cashTendered.trim() ? Number(cashTendered) : null;
  const change =
    tendered === null || totals.totalTTC === null
      ? null
      : Math.round((tendered - totalWithTimbreDa) * 100) / 100;
  const vendorCreditPhoneOk = !isCredit || demo || role !== "vendeur" || creditTelephone.replace(/\D/g, "").length >= 9;
  const canSell =
    Boolean(site && totals.valide) &&
    !busy &&
    (!isCredit || (creditNom.trim().length > 0 && vendorCreditPhoneOk)) &&
    (!loyaltyPhone.trim() || Boolean(normalizeDzPhone(loyaltyPhone))) &&
    (!splitMode || splitValidation.valid) &&
    (!needsOwnerPinForDiscount || ownerPin.trim().length >= 4) &&
    (isCredit || splitMode || modePaiement !== "especes" || change === null || change >= 0);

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

  const ajouterProduit = useCallback((product: CatalogProduct, qty = 1) => {
    const unitPrice =
      product.prixHT != null && product.tva != null && Number.isFinite(product.prixHT) && Number.isFinite(product.tva)
        ? Math.round(product.prixHT * (1 + product.tva / 100) * 100) / 100
        : null;
    if (unitPrice === null || unitPrice <= 0) {
      setCartError(`« ${product.label} » : prix à valider par le patron.`);
      return;
    }
    setCartError(null);
    setCart((prev) => {
      try {
        const next = addToCart(prev, product, qty);
        const updated = next.find((x) => x.articleId === product.id);
        if (updated) {
          setQtyDrafts((d) => ({ ...d, [product.id]: String(updated.qte) }));
        }
        return next;
      } catch (e) {
        setCartError(e instanceof Error ? e.message : "Panier complet.");
        return prev;
      }
    });
  }, []);

  const handleToggleWeightPicker = useCallback((articleId: string) => {
    setWeightPickerId((prev) => (prev === articleId ? null : articleId));
  }, []);

  function appliquerCombo(entry: { combo: PosComboPreset; matched: { product: CatalogProduct; qty: number }[] }) {
    let next = cart;
    const drafts = { ...qtyDrafts };
    for (const item of entry.matched) {
      const unitPrice = prixUnitaire(item.product);
      if (unitPrice === null || unitPrice <= 0) continue;
      next = addToCart(next, item.product, item.qty);
      const updated = next.find((x) => x.articleId === item.product.id);
      if (updated) drafts[item.product.id] = String(updated.qte);
    }
    setCart(next);
    setQtyDrafts(drafts);
    if (entry.combo.discountPct > 0) setDiscountPct(entry.combo.discountPct);
    setAlertNote(
      locale === "ar"
        ? `تمت إضافة ${entry.combo.nameAr}`
        : locale === "en"
          ? `Added ${entry.combo.nameEn}`
          : `Formule ajoutée : ${entry.combo.nameFr}`,
    );
  }

  function appliquerBoitePanachee(payload: {
    deductions: { articleId: string; qty: number }[];
    packagingId: string;
    packagingDa: number;
    fixedBoxPriceDa?: number | null;
    componentsTotalDa: number;
    summaryLabel: string;
  }) {
    let next = cart;
    const drafts = { ...qtyDrafts };
    const components: { productId: string; productName: string; quantity: number; unitPriceDa: number }[] = [];
    for (const d of payload.deductions) {
      const prod = articles.find((a) => a.id === d.articleId);
      if (!prod) continue;
      next = addToCart(next, prod, d.qty);
      const updated = next.find((x) => x.articleId === prod.id);
      if (updated) drafts[prod.id] = String(updated.qte);
      components.push({
        productId: prod.id,
        productName: prod.label,
        quantity: d.qty,
        unitPriceDa: prixUnitaire(prod) ?? 0,
      });
    }
    // ML-11 : chaque boîte mixte reste autonome (emballage cumulatif + majoration ou remise forfaitaire)
    const boxEntry = createMixedBoxEntry({
      id: crypto.randomUUID(),
      boxLabel: payload.summaryLabel,
      fixedBoxPriceDa: payload.fixedBoxPriceDa ?? 0,
      packagingDa: payload.packagingDa,
      components,
    });
    setCart(next);
    setQtyDrafts(drafts);
    setMixedBoxes((prev) => [...prev, boxEntry]);
    setShowMixedBox(false);
    setAlertNote(`${payload.summaryLabel} ajoutée au ticket.`);
  }

  function retirerBoitePanachee(boxId: string) {
    const target = mixedBoxes.find((b) => b.id === boxId);
    if (!target) return;
    let next = cart;
    const drafts = { ...qtyDrafts };
    for (const comp of target.components) {
      const line = next.find((c) => c.articleId === comp.productId);
      if (!line) continue;
      const remaining = Math.round((line.qte - comp.quantity) * 10000) / 10000;
      if (remaining <= 0) {
        next = removeFromCart(next, comp.productId);
        delete drafts[comp.productId];
      } else {
        next = setCartLineQty(next, comp.productId, remaining);
        drafts[comp.productId] = String(remaining);
      }
    }
    setCart(next);
    setQtyDrafts(drafts);
    setMixedBoxes((prev) => prev.filter((b) => b.id !== boxId));
  }

  function mettreEnAttente() {
    if (cart.length === 0) return;
    const first = cart[0]?.label ?? "Ticket";
    const entry: ParkedTicket = {
      id: crypto.randomUUID(),
      label: `${first}${cart.length > 1 ? ` +${cart.length - 1}` : ""} · ${Math.round(finalPayableDa)} DA`,
      savedAt: new Date().toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }),
      cart,
      mixedBoxes: mixedBoxes.length > 0 ? mixedBoxes : undefined,
      packagingId,
      discountPct,
      fixedDiscountDa: Number.isFinite(fixedDiscNum) ? fixedDiscNum : 0,
    };
    writeSuiteLocal(parkedKey, "patisgest-pos-parked", [entry, ...parkedTickets].slice(0, 8));
    viderPanier();
    setAlertNote(`Ticket mis en attente (${entry.savedAt}).`);
  }

  function reprendreTicket(parked: ParkedTicket) {
    setCart(parked.cart);
    setMixedBoxes(Array.isArray(parked.mixedBoxes) ? parked.mixedBoxes : []);
    setQtyDrafts(Object.fromEntries(parked.cart.map((c) => [c.articleId, String(c.qte)])));
    setPackagingId(parked.packagingId || "none");
    setDiscountPct(parked.discountPct || 0);
    setFixedDiscountDa(parked.fixedDiscountDa > 0 ? String(parked.fixedDiscountDa) : "");
    writeSuiteLocal(
      parkedKey,
      "patisgest-pos-parked",
      parkedTickets.filter((p) => p.id !== parked.id),
    );
  }

  function supprimerTicketEnAttente(ticketId: string) {
    writeSuiteLocal(
      parkedKey,
      "patisgest-pos-parked",
      parkedTickets.filter((p) => p.id !== ticketId),
    );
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
  const requestRestock = useCallback(async (product: CatalogProduct) => {
    if (!suite || !site) { setAlertNote("Ouvrez la caisse depuis votre espace connecté pour conserver l’alerte."); return; }
    setAlertBusy(product.id);
    const qtyNow = stock && site ? (stock[site.id]?.[product.id] ?? 0) : 0;
    const res = await suite.save("alerte_vitrine", { id: crypto.randomUUID(), siteId: site.id, siteLabel: site.label, articleId: product.id, articleNom: product.label, qtyRequested: 20, currentStock: qtyNow }, `Réassort ${product.label} +20`);
    setAlertNote(res.ok ? res.queued ? "Alerte +20 conservée, à transmettre au retour du réseau." : "Demande +20 transmise au laboratoire ✓" : res.erreur ?? "Alerte non enregistrée."); setAlertBusy("");
  }, [suite, site, stock]);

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
    setMixedBoxes([]);
    setQtyDrafts({});
    setCartError(null);
    setIsCredit(false);
    setSplitMode(false);
    setSplitParts([
      { mode: "especes", amountDa: 0 },
      { mode: "mobile", amountDa: 0 },
    ]);
    setPackagingId("none");
    setDiscountPct(0);
    setFixedDiscountDa("");
    setOwnerPin("");
    setCreditNom("");
    setCreditTelephone("");
    setLoyaltyPhone("");
    setCashTendered("");
  }

  const lowStockCount = rows.filter((a) => {
    const d = currentStock(a);
    return d !== null && d > 0 && d <= 5;
  }).length;

  const visibleCategories = (Object.keys(POS_CATEGORY_LABELS) as PosCategoryId[]).filter(
    (c) => c === "all" || categoryCounts[c] > 0,
  );

  return (
    <div className={`pg-pos${rush ? " pg-pos-rush" : ""}`}>
      {/* 1 — les produits */}
      <section className="pg-card pg-card-pad pg-catalog" aria-labelledby={`${id}-catalog`} data-tour="pos-products">
        <div className="pg-card-head">
          <div>
            <h2 id={`${id}-catalog`}>{t.posProducts}</h2>
            <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
              <span className="pg-badge tabular-nums" data-tone="success">
                {locale === "ar"
                  ? `${rows.length} جاهز`
                  : locale === "en"
                    ? `${rows.length} ready`
                    : `${rows.length} prêt${rows.length > 1 ? "s" : ""}`}
              </span>
              {lowStockCount > 0 && (
                <span className="pg-badge tabular-nums" data-tone="warning">
                  {locale === "ar"
                    ? `${lowStockCount} مخزون منخفض`
                    : locale === "en"
                      ? `${lowStockCount} low stock`
                      : `${lowStockCount} stock bas`}
                </span>
              )}
              <span className="hidden sm:inline-flex items-center gap-1 text-[var(--pg-muted)]">
                <kbd className="pg-kbd">F2</kbd> {locale === "ar" ? "مسح" : "scan"} · <kbd className="pg-kbd">F9</kbd>{" "}
                {locale === "ar" ? "تحصيل" : locale === "en" ? "checkout" : "encaisser"}
              </span>
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {status}
            <Button
              type="button"
              variant={showMixedBox ? "primary" : "secondary"}
              size="sm"
              aria-pressed={showMixedBox}
              data-testid="pos-mixed-box-toggle"
              onClick={() => setShowMixedBox((v) => !v)}
            >
              {locale === "ar" ? "علبة مشكّلة" : locale === "en" ? "Mixed Box" : "Boîte panachée"}
            </Button>
            <Button
              type="button"
              variant={rush ? "primary" : "secondary"}
              size="sm"
              aria-pressed={rush}
              onClick={() => {
                try { writeSuiteLocal(rushKey, "patisgest-pos-rush", !rush); } catch { setCartError("Préférence non enregistrée."); }
              }}
            >
              {locale === "ar"
                ? rush
                  ? "⚡ وضع السرعة مفعّل"
                  : "⚡ البيع السريع"
                : locale === "en"
                  ? rush
                    ? "⚡ Rush active"
                    : "⚡ Rush mode"
                  : `⚡ Rush ${rush ? "activé" : "tactile"}`}
            </Button>
          </div>
        </div>

        {/* Category Tabs */}
        <Tabs
          variant="segmented"
          idPrefix={`${id}-pos-cat`}
          panelIdPrefix={`${id}-pos-panel`}
          ariaLabel="Catégories caisse"
          className="mb-3"
          value={category}
          onChange={(catId) => {
            setCategory(catId);
            setLimit(PAGE_SIZE);
          }}
          tabs={visibleCategories.map((catId) => ({
            id: catId,
            label: POS_CATEGORY_LABELS[catId][locale],
            count: categoryCounts[catId],
            testId: `pos-cat-${catId}`,
          }))}
        />

        {/* Quick Combos / Formules */}
        {availableCombos.length > 0 && (
          <div className="mb-3 flex flex-wrap items-center gap-1.5 rounded-lg border border-[var(--pg-line)] bg-[var(--pg-subtle)] px-2.5 py-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--pg-muted)]">
              {locale === "ar" ? "عروض سريعة" : locale === "en" ? "Quick Combos" : "Formules"}
            </span>
            {availableCombos.map((entry) => (
              <button
                key={entry.combo.id}
                type="button"
                disabled={busy}
                data-testid={`pos-combo-${entry.combo.id}`}
                onClick={() => appliquerCombo(entry)}
                className="rounded-md border border-[var(--pg-line)] bg-[var(--pg-surface)] px-2.5 py-1 text-xs font-semibold hover:border-[var(--pg-accent)] cursor-pointer"
              >
                {locale === "ar" ? entry.combo.nameAr : locale === "en" ? entry.combo.nameEn : entry.combo.nameFr}
              </button>
            ))}
          </div>
        )}

        {/* Mixed Box Builder */}
        {showMixedBox && (
          <div className="mb-3">
            <PosMixedBoxModal
              articles={sellableArticles}
              scopeKey={scopeKey}
              onApply={appliquerBoitePanachee}
              onClose={() => setShowMixedBox(false)}
            />
          </div>
        )}

        <div className="pg-pos-toolbar">
          <div className="pg-search">
            <Icon name="search" size={18} />
            <input
              ref={searchInput}
              type="search"
              onKeyDown={e => { if (e.key === "Enter" && /^\d{13}$/.test(search.trim())) { e.preventDefault(); scan(search); } }}
              className="pg-input"
              placeholder={
                locale === "ar"
                  ? "ابحث أو امسح باركود EAN-13 + Enter…"
                  : locale === "en"
                    ? "Search or scan EAN-13 + Enter…"
                    : "Chercher ou scanner EAN-13 + Entrée…"
              }
              aria-label={
                locale === "ar"
                  ? "البحث عن منتج"
                  : locale === "en"
                    ? "Search product"
                    : "Chercher un produit"
              }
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

        {cartError && (
          <FeedbackBanner tone="error" className="mb-3">
            {cartError}
          </FeedbackBanner>
        )}

        {stock && rows.some((a) => (currentStock(a) ?? 0) <= 0) && (
          <FeedbackBanner
            tone="warning"
            className="mb-3"
            action={
              <Link href={canProduce ? "/production" : "/stocks"} className={buttonClasses({ variant: "ghost", size: "sm" })}>
                {canProduce ? "Production du jour →" : "Voir les stocks →"}
              </Link>
            }
          >
            Des produits sont à <b>0 en caisse</b> ? {canProduce ? "Ajoutez la fournée dans Production du jour." : "Demandez au laboratoire de saisir la production du jour."}
          </FeedbackBanner>
        )}

        <div id={`${id}-pos-panel-${category}`} role="tabpanel" aria-labelledby={`${id}-pos-cat-${category}`}>
        {rows.length ? (
          <div className={`pg-product-grid${rush ? " grid-cols-1 sm:grid-cols-2" : ""}`} role="group" aria-label={t.posProducts}>
            {rows.slice(0, limit).map((a, index) => {
              const dispo = currentStock(a);
              const perime = currentExpired(a);
              const price = prixUnitaire(a);
              const inCart = qtyInCart.get(a.id) ?? 0;
              const restockRequested = Boolean(
                suite?.alerts.some((v) => v.siteId === site?.id && v.articleId === a.id && v.statut !== "envoye"),
              );
              return (
                <PosProductTile
                  key={a.id}
                  article={a}
                  index={index}
                  photoSrc={customPhotoMap[a.id] ?? sanitizePhotoSource(a.photo) ?? defaultPastryVisual(a.label)}
                  dispo={dispo}
                  perime={perime}
                  price={price}
                  inCart={inCart}
                  duplicateName={(noms.get(a.label) ?? 0) > 1}
                  busy={busy}
                  isAr={locale === "ar"}
                  isEn={locale === "en"}
                  scopeKey={scopeKey}
                  weightPickerOpen={weightPickerId === a.id}
                  customGrams={customGrams}
                  restockBusy={alertBusy === a.id}
                  restockRequested={restockRequested}
                  restockDisabled={Boolean(alertBusy) || busy || restockRequested}
                  onAdd={ajouterProduit}
                  onToggleWeightPicker={handleToggleWeightPicker}
                  onCustomGramsChange={setCustomGrams}
                  onRequestRestock={requestRestock}
                />
              );
            })}
          </div>
        ) : (
          <EmptyState
            icon="cake"
            title={articles.length ? "Aucun produit trouvé" : "Aucun produit à vendre"}
            text={
              articles.length
                ? "Essayez un autre nom ou une autre catégorie."
                : "Créez une recette dans « Mes recettes & mes prix » (produits maison) ou ajoutez un produit d’achat-revente dans « Mes stocks »."
            }
            action={
              articles.length === 0 ? (
                <Link href="/recettes" className={buttonClasses({ variant: "primary" })}>
                  Créer une recette <Icon name="arrow" size={16} />
                </Link>
              ) : undefined
            }
          />
        )}
        </div>
        {alertNote && <FeedbackBanner tone="info" className="mt-2">{alertNote}</FeedbackBanner>}
        {rows.length > limit && (
          <Button type="button" variant="secondary" className="mt-3" onClick={() => setLimit(limit + PAGE_SIZE)}>
            Afficher plus de produits
          </Button>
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

        {/* Parked / Held tickets */}
        {parkedTickets.length > 0 && (
          <div className="mb-3 rounded-lg border border-[var(--pg-line)] bg-[var(--pg-subtle)] p-2.5 space-y-1.5" data-testid="pos-parked-list">
            <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--pg-muted)]">
              {locale === "ar" ? "وصولات في الانتظار" : locale === "en" ? "Held Tickets" : `En attente (${parkedTickets.length})`}
            </div>
            <div className="flex flex-col gap-1.5">
              {parkedTickets.map((pk) => (
                <div key={pk.id} className="flex items-center justify-between gap-2 rounded border border-[var(--pg-line)] bg-[var(--pg-surface)] px-2 py-1 text-xs">
                  <button
                    type="button"
                    className="min-w-0 flex-1 truncate text-start font-semibold hover:text-[var(--pg-accent)] cursor-pointer"
                    onClick={() => reprendreTicket(pk)}
                  >
                    {pk.savedAt} · {pk.label}
                  </button>
                  <button
                    type="button"
                    aria-label="Supprimer ticket en attente"
                    onClick={() => supprimerTicketEnAttente(pk.id)}
                    className="text-[var(--pg-danger-ink)] font-bold px-1 cursor-pointer"
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {!sites.length ? (
          <p className="pg-muted">Aucun site de vente configuré.</p>
        ) : cart.length === 0 ? (
          <EmptyState title={t.posEmpty} text="Touchez un produit pour commencer." icon="receipt" />
        ) : (
          <form ref={saleForm} onSubmit={event => {
            if (!canSell) { event.preventDefault(); return; }
            if (confirmerGrandeVenteRef.current) confirmerGrandeVenteRef.current = false;
            else if (cart.some(line => line.qte >= 1_000) || rawCartTotal >= 100_000) {
              event.preventDefault();
              setConfirmationGrandeVente(true);
              return;
            }
            onSubmit(event);
          }} onReset={viderPanier} className="pg-sale-draft-form">
            <SaleHiddenFields
              fields={[
                { name: "siteId", value: site?.id ?? "" },
                { name: "lignesJson", value: serializedLines },
                { name: "modePaiement", value: isCredit ? "cheque_virement" : splitMode ? splitParts[0].mode : modePaiement },
                { name: "articleId", value: cart[0].articleId },
                { name: "discountDa", value: String(totalDiscountDa) },
                { name: "packagingId", value: selectedPkg.id },
                { name: "packagingDa", value: String(effectivePackagingDa) },
                { name: "packagingLabel", value: effectivePackagingLabel },
                { name: "splitPaymentJson", value: splitMode ? JSON.stringify(splitParts) : "" },
              ]}
            />
            {mixedBoxes.length > 0 && (
              <div className="mb-2 space-y-1.5 rounded-lg border border-[var(--pg-line)] bg-[var(--pg-subtle)] p-2">
                <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--pg-muted)]">
                  Boîtes panachées ({mixedBoxes.length})
                </div>
                {mixedBoxes.map((box) => (
                  <div
                    key={box.id}
                    className="flex items-center justify-between gap-2 rounded border border-[var(--pg-line)] bg-[var(--pg-surface)] px-2 py-1 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <strong className="block truncate">{box.boxLabel}</strong>
                      <span className="text-[11px] text-[var(--pg-muted)] tabular-nums">
                        Forfait {dinars(box.boxPriceDa, false)}
                        {box.packagingDa > 0 ? ` + emb. ${dinars(box.packagingDa, false)}` : ""}
                        {box.markupDa > 0 ? ` · maj. +${dinars(box.markupDa, false)}` : ""}
                        {box.discountDa > 0 ? ` · rem. -${dinars(box.discountDa, false)}` : ""}
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => retirerBoitePanachee(box.id)}
                      className="text-[var(--pg-danger-ink)] font-bold px-1.5 cursor-pointer"
                      aria-label={`Retirer ${box.boxLabel}`}
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            )}

            <ul className="pg-cart-list" aria-label="Produits du ticket">
              {totals.lignes.map((line) => {
                const draftVal = qtyDrafts[line.articleId] ?? (Number.isFinite(line.qte) ? String(line.qte) : "");
                return (
                  <li key={line.articleId} className="pg-cart-item">
                    <div className="pg-cart-item-top">
                      <div>
                        <strong>{line.label}</strong>
                        <SecondaryLabel name={line.label} scopeKey={scopeKey} />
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
                    <div className="pg-cart-item-controls">
                      <div className="pg-stepper">
                        <button
                          type="button"
                          disabled={busy}
                          className="pg-icon-button min-h-12 min-w-12"
                          aria-label={`Diminuer ${line.label}`}
                          onClick={() => ajusterLigne(line.articleId, -1)}
                        >
                          <Icon name="minus" size={18} />
                        </button>
                        <input
                          type="number"
                          min="0.0001"
                          max={MAX_CART_QTE}
                          step="any"
                          inputMode="decimal"
                          aria-label={`Quantité ${line.label}`}
                          className="pg-input min-h-12 tabular-nums"
                          value={draftVal}
                          onChange={(e) => modifierQte(line.articleId, e.target.value)}
                          required
                          readOnly={busy}
                        />
                        <button
                          type="button"
                          disabled={busy || (line.qteValide && line.qte >= MAX_CART_QTE)}
                          className="pg-icon-button min-h-12 min-w-12"
                          aria-label={`Augmenter ${line.label}`}
                          onClick={() => ajusterLigne(line.articleId, 1)}
                        >
                          <Icon name="plus" size={18} />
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
              <FeedbackBanner key={al.articleId} tone="warning">
                {al.label} · {quantite(al.disponible, al.unit)}
              </FeedbackBanner>
            ))}

            {/* Options secondaires repliées : la caisse reste simple, tout est là. */}
            <details className="rounded-lg border border-[var(--pg-line)] bg-[var(--pg-surface)] px-3 py-2.5">
              <summary className="cursor-pointer text-sm font-semibold text-[var(--pg-ink)]">
                + Options (boîte, remise, fidélité)
              </summary>
              <div className="mt-3 space-y-3">
            <label className="pg-field text-xs">
              <span>{locale === "ar" ? "العلبة / التغليف" : locale === "en" ? "Box / Packaging" : "Boîte / Emballage (tare & supplément)"}</span>
              <select
                className="pg-input py-1.5 text-xs"
                value={packagingId}
                onChange={(e) => setPackagingId(e.target.value)}
                disabled={busy}
              >
                {POS_PACKAGING_OPTIONS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {locale === "ar" ? p.labelAr : locale === "en" ? p.labelEn : p.labelFr}
                  </option>
                ))}
              </select>
            </label>

            {/* Quick Anti-Gaspi Markdown */}
            <div className="rounded-lg border border-[var(--pg-line)] bg-[var(--pg-subtle)] p-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold">
                  {locale === "ar" ? "تخفيض / نهاية اليوم" : locale === "en" ? "End-of-day Markdown" : "Remise / Anti-gaspi"}
                </span>
                {markdown.discountDa > 0 && (
                  <strong className="text-[var(--pg-ok-ink)] tabular-nums">-{dinars(markdown.discountDa, false)}</strong>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {[0, 20, 30, 50].map((pct) => (
                  <button
                    key={pct}
                    type="button"
                    data-testid={`pos-md-${pct}`}
                    onClick={() => setDiscountPct(pct)}
                    className={`min-h-12 min-w-12 rounded-lg border px-3 text-sm font-bold tabular-nums transition-colors active:scale-[0.98] cursor-pointer ${
                      discountPct === pct
                        ? "border-[var(--pg-accent)] bg-[var(--pg-accent)] text-white"
                        : "border-[var(--pg-control)] bg-[var(--pg-surface)] text-[var(--pg-ink)] hover:border-[var(--pg-accent)]"
                    }`}
                  >
                    {pct === 0 ? "0%" : `-${pct}%`}
                  </button>
                ))}
                <input
                  type="number"
                  min={0}
                  step={10}
                  value={fixedDiscountDa}
                  onChange={(e) => setFixedDiscountDa(e.target.value)}
                  placeholder="Montant en DA"
                  aria-label="Remise en DA"
                  className="pg-input min-h-12 text-sm w-28 tabular-nums"
                />
                <Button
                  type="button"
                  variant="secondary"
                  size="pos"
                  className="min-h-12 px-3 text-sm font-semibold"
                  onClick={() => setFixedDiscountDa(String(Math.max(0, Math.round((Number(fixedDiscountDa) || 0) * 100) / 100)))}
                >
                  Remise DA
                </Button>
              </div>
              {needsOwnerPinForDiscount && (
                <VendorPinOverride
                  effectiveDiscountPct={effectiveDiscountPct}
                  maxVendorDiscountPct={maxVendorDiscountPct}
                  ownerPin={ownerPin}
                  onChangePin={setOwnerPin}
                />
              )}
              </div>
              <label className="pg-field mt-3">Fidélité · téléphone (facultatif)<input name="loyaltyTelephone" className="pg-input" type="tel" maxLength={24} value={loyaltyPhone} onChange={e => setLoyaltyPhone(e.target.value)} placeholder="0550 00 00 00" autoComplete="tel" /><small className="pg-help">Points ajoutés après confirmation de la vente, même après reprise hors ligne.</small></label>
              </div>
            </details>

            <fieldset className="pg-pay-modes" disabled={busy}>
              <legend className="pg-label">Mode de paiement</legend>
              <div className="pg-pay-grid">
                {PAYMENT_MODES_SAISIE.map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    className="pg-pay-chip"
                    data-active={(!isCredit && !splitMode && modePaiement === mode) || undefined}
                    aria-pressed={!isCredit && !splitMode && modePaiement === mode}
                    onClick={() => {
                      setIsCredit(false);
                      setSplitMode(false);
                      setModePaiement(mode);
                    }}
                  >
                    {PAYMENT_MODE_LABELS[mode]}
                  </button>
                ))}
                <button
                  type="button"
                  className="pg-pay-chip"
                  data-active={splitMode || undefined}
                  aria-pressed={splitMode}
                  data-testid="pos-split-payment-toggle"
                  onClick={() => {
                    setIsCredit(false);
                    setSplitMode((v) => {
                      const next = !v;
                      if (next && finalPayableDa > 0) {
                        const half = Math.round(finalPayableDa / 2);
                        setSplitParts([
                          { mode: "especes", amountDa: half },
                          { mode: "mobile", amountDa: Math.max(0, Math.round((finalPayableDa - half) * 100) / 100) },
                        ]);
                      }
                      return next;
                    });
                  }}
                >
                  {locale === "ar" ? "دفع مختلط" : locale === "en" ? "Split Pay" : "Paiement mixte"}
                </button>
                <button
                  type="button"
                  className="pg-pay-chip"
                  data-active={isCredit || undefined}
                  aria-pressed={isCredit}
                  onClick={() => {
                    setSplitMode(false);
                    setIsCredit((v) => !v);
                  }}
                >
                  {t.posCreditToggle}
                </button>
              </div>
              {splitMode && (
                <div className="mt-2 rounded-lg border border-[var(--pg-line)] bg-[var(--pg-subtle)] p-2.5 space-y-2" data-testid="pos-split-payment-panel">
                  {splitParts.map((part, idx) => (
                    <div key={idx} className="flex items-center gap-2">
                      <select
                        className="pg-input py-1.5 text-xs flex-1"
                        value={part.mode}
                        aria-label={`Mode paiement part ${idx + 1}`}
                        onChange={(e) => {
                          const mode = e.target.value as SplitPaymentEntry["mode"];
                          setSplitParts((prev) =>
                            idx === 0 ? [{ ...prev[0], mode }, prev[1]] : [prev[0], { ...prev[1], mode }],
                          );
                        }}
                      >
                        {PAYMENT_MODES_SAISIE.map((m) => (
                          <option key={m} value={m}>{PAYMENT_MODE_LABELS[m]}</option>
                        ))}
                      </select>
                      <input
                        type="number"
                        min={0}
                        step="any"
                        aria-label={idx === 0 ? "Partie espèces (DA)" : "Partie mobile / chèque (DA)"}
                        className="pg-input py-1.5 text-xs w-28 tabular-nums"
                        value={part.amountDa || ""}
                        onChange={(e) => {
                          const val = Number(e.target.value) || 0;
                          setSplitParts((prev) =>
                            idx === 0
                              ? [{ ...prev[0], amountDa: val }, { ...prev[1], amountDa: Math.max(0, Math.round((finalPayableDa - val) * 100) / 100) }]
                              : [prev[0], { ...prev[1], amountDa: val }],
                          );
                        }}
                      />
                      <span className="text-xs font-semibold">DA</span>
                    </div>
                  ))}
                  {splitValidation.error ? (
                    <p className="text-xs font-semibold text-[var(--pg-warn-ink)]" role="alert">{splitValidation.error}</p>
                  ) : (
                    <p className="text-xs font-semibold text-[var(--pg-ok-ink)]" role="status">Ventilation enregistrée</p>
                  )}
                  {timbreFiscal.montantDa > 0 && cashPortionDa > 0 && (
                    <p className="text-[11px] font-semibold text-[var(--pg-muted)] tabular-nums">
                      Timbre fiscal LF 2026 sur la part espèces : +{dinars(timbreFiscal.montantDa, false)} · Espèces physiques à encaisser : {dinars(cashPortionDa + timbreFiscal.montantDa, false)}
                    </p>
                  )}
                </div>
              )}
              {isCredit && (
                <SaleCreditFields
                  creditNom={creditNom}
                  creditTelephone={creditTelephone}
                  creditType={creditType}
                  onChangeNom={setCreditNom}
                  onChangeTelephone={setCreditTelephone}
                  onChangeType={setCreditType}
                  showVendorPin={!demo && role === "vendeur"}
                  ownerPin={ownerPin}
                  onChangeOwnerPin={setOwnerPin}
                  regularCustomers={regularCustomers}
                />
              )}
            </fieldset>

            {!isCredit && !splitMode && modePaiement === "especes" && (
              <div className="rounded-xl border border-[var(--pg-line)] bg-[var(--pg-subtle)] p-3 space-y-2">
                <label className="pg-field">
                  Espèces reçues (aide au rendu)
                  <input className="pg-input tabular-nums" type="number" step=".01" min={0} value={cashTendered} onChange={e => setCashTendered(e.target.value)} placeholder="Optionnel" />
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {presets.cashBills.map((note) => (
                    <Button
                      type="button"
                      key={note}
                      variant="secondary"
                      size="pos"
                      className="flex-1 min-w-[78px] px-3 text-sm tabular-nums"
                      onClick={() => setCashTendered(String((Number(cashTendered) || 0) + note))}
                    >
                      +{note} DA
                    </Button>
                  ))}
                  <Button
                    type="button"
                    variant="ghost"
                    size="pos"
                    className="px-3 text-sm"
                    onClick={() => setCashTendered(String(totalWithTimbreDa))}
                  >
                    Montant exact
                  </Button>
                </div>
                {change !== null && (
                  <div
                    role="status"
                    className={`flex items-center justify-between rounded-lg border px-3.5 py-2.5 text-base font-extrabold tabular-nums ${
                      change < 0
                        ? "border-[var(--pg-bad-line)] bg-[var(--pg-bad-bg)] text-[var(--pg-bad-ink)]"
                        : "border-[var(--pg-ok-line)] bg-[var(--pg-ok-bg)] text-[var(--pg-ok-ink)]"
                    }`}
                  >
                    <span>
                      {change < 0 ? "Manque" : "À rendre :"} {dinars(Math.abs(change))}
                    </span>
                  </div>
                )}
              </div>
            )}

            <div className="space-y-1.5 border-t border-[var(--pg-line)] pt-2.5">
              {effectivePackagingDa > 0 && (
                <div className="flex justify-between text-xs text-[var(--pg-muted)] tabular-nums">
                  <span>{effectivePackagingLabel || "Emballage / Boîtes"}</span>
                  <span>+{dinars(effectivePackagingDa, false)}</span>
                </div>
              )}
              {totalDiscountDa > 0 && (
                <div data-testid="pos-discount-line" className="flex justify-between text-xs text-[var(--pg-ok-ink)] font-semibold tabular-nums">
                  <span>Remise (-{effectiveDiscountPct}%)</span>
                  <span>-{dinars(totalDiscountDa, false)}</span>
                </div>
              )}
              <div className="pg-sale-totals">
                <span>{t.posTotal}</span>
                <strong className="pg-num tabular-nums">{totals.totalTTC !== null ? dinars(finalPayableDa) : "—"}</strong>
              </div>
              {timbreFiscal.applicable && (
                <div data-testid="pos-fiscal-stamp" className="rounded-lg border border-[var(--pg-tint-border)] bg-[var(--pg-tint)] px-3 py-2 space-y-1">
                  <div className="flex justify-between text-xs text-[var(--pg-muted)] tabular-nums">
                    <span>Timbre fiscal LF 2026 ({timbreFiscal.tauxPct}% espèces)</span>
                    <span className="font-semibold text-[var(--pg-ink)]">+{dinars(timbreFiscal.montantDa, false)}</span>
                  </div>
                  <div data-testid="pos-total-with-stamp" className="flex justify-between text-base font-extrabold text-[var(--pg-link)] tabular-nums">
                    <span>Net à encaisser (incl. timbre)</span>
                    <span>{dinars(totalWithTimbreDa)}</span>
                  </div>
                </div>
              )}
            </div>

            {totals.prixIncomplet && (
              <FeedbackBanner tone="error">
                Un produit n’a pas de prix : retirez-le du ticket.
              </FeedbackBanner>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-2">
              <Button
                type="submit"
                variant="primary"
                size="lg"
                loading={busy}
                disabled={!canSell}
                className="pg-sale-submit"
                trailingIcon={<Icon name="arrow" size={18} />}
              >
                {demo ? t.posSimPay : locale === "ar" ? "تحصيل" : locale === "en" ? "Charge" : "Encaisser"}
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="lg"
                disabled={busy}
                data-testid="pos-park-button"
                onClick={mettreEnAttente}
              >
                {locale === "ar" ? "تعليق" : locale === "en" ? "Hold" : "En attente"}
              </Button>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="pg-sale-clear ds-btn-ghost-danger"
              onClick={viderPanier}
              disabled={busy}
            >
              {locale === "ar" ? "إفراغ السلة" : locale === "en" ? "Clear cart" : "Vider le panier"}
            </Button>
            <p className="pg-sale-note">
              {demo
                ? locale === "ar"
                  ? "تجربة محلية: لا يوجد دفع حقيقي."
                  : locale === "en"
                    ? "Local demo: no real payment is processed."
                    : "Démonstration : aucun paiement réel."
                : locale === "ar"
                  ? "يُطبع الوصل فور التحصيل."
                  : locale === "en"
                    ? "Receipt prints immediately after checkout."
                    : "Le ticket s’imprime dès l’encaissement."}
            </p>
          </form>
        )}
        <ConfirmDialog
          open={confirmationGrandeVente}
          titre={locale === "ar" ? "تأكيد عملية بيع كبيرة" : locale === "en" ? "Confirm unusually large sale" : "Confirmer cette vente exceptionnelle"}
          message={locale === "ar" ? "تحقق من الكميات والمبلغ الإجمالي قبل تأكيد البيع." : locale === "en" ? "Please verify the quantities and total before confirming this sale." : "Vérifiez les quantités et le montant avant de confirmer."}
          libelleConfirmer={locale === "ar" ? "تأكيد البيع" : locale === "en" ? "Confirm sale" : "Confirmer la vente"}
          libelleAnnuler={locale === "ar" ? "مراجعة السلة" : locale === "en" ? "Review cart" : "Revoir le panier"}
          onConfirm={() => {
            setConfirmationGrandeVente(false);
            confirmerGrandeVenteRef.current = true;
            saleForm.current?.requestSubmit();
          }}
          onCancel={() => setConfirmationGrandeVente(false)}
        />
      </section>

      {/* Barre sticky mobile / tablette portrait (<= 860px) : Total + Encaisser accessibles sans scroller */}
      {cart.length > 0 && (
        <div
          className="pg-pos-sticky-bar no-print"
          data-testid="pos-sticky-bar"
          role="region"
          aria-label={locale === "ar" ? "شريط التحصيل السريع" : locale === "en" ? "Quick checkout bar" : "Barre d’encaissement rapide"}
        >
          <div className="min-w-0 text-start">
            <span className="block text-[11px] font-semibold text-[var(--pg-muted)]">
              {cart.length} {locale === "ar" ? "صنف" : locale === "en" ? (cart.length > 1 ? "items" : "item") : cart.length > 1 ? "articles" : "article"}
            </span>
            <strong className="block text-base font-extrabold tabular-nums text-[var(--pg-ink)]">
              {locale === "ar"
                ? `${Math.round(totalWithTimbreDa).toLocaleString("fr-FR")} دج`
                : dinars(totalWithTimbreDa, false)}
            </strong>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Button
              type="button"
              variant="secondary"
              size="pos"
              className="px-3.5 text-sm"
              onClick={() => ticket.current?.scrollIntoView({ behavior: "smooth", block: "start" })}
            >
              {locale === "ar" ? "الوصل" : locale === "en" ? "Receipt" : "Reçu"}
            </Button>
            <Button
              type="button"
              variant="primary"
              size="pos"
              className="px-4 text-sm"
              disabled={!canSell || busy}
              trailingIcon={<Icon name="arrow" size={16} />}
              onClick={() => {
                if (canSell) saleForm.current?.requestSubmit();
                else ticket.current?.scrollIntoView({ behavior: "smooth", block: "start" });
              }}
            >
              {demo
                ? locale === "ar"
                  ? "تجربة التحصيل"
                  : t.posSimPay
                : locale === "ar"
                  ? "تحصيل"
                  : locale === "en"
                    ? "Charge"
                    : "Encaisser"}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
