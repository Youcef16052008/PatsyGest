"use client";

import {QUICK_WEIGHT_GRAMS,convertGramsToArticleQty} from "@/lib/dz-terrain-engine";
import { calculerTimbreFiscalDz } from "@/lib/fiscalite-dz";
import DrawerCashoutsBar from "./drawer-cashouts-bar";
import {jourLocal} from "@/lib/workspace-data";
import Image from "next/image";
import Link from "next/link";
import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from "react";
import {
  addToCart,
  checkCartStock,
  computeCartTotals,
  isPaymentMode,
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
import { computePosMarkdown, DEFAULT_POS_COMBOS, inferPosCategory, POS_CATEGORY_LABELS, resolveTradePresets, validateSplitPayment, type PosComboPreset, type PosCategoryId, type SplitPaymentEntry } from "@/lib/four-trades-engine";
import { logIgnoredError } from "@/lib/safe-error";
import { correspond, dinars, quantite, siteCaisse, type CatalogProduct, type SiteStock, type WorkspaceSite } from "@/lib/workspace-data";
import { isSellableInCashier } from "@/lib/recipe-linkage";
import { EmptyState } from "./workspace-ui";
import { Icon } from "./workspace-icons";
import { useLocale } from "./locale-provider";
import { useShopProfile, SecondaryLabel } from "./shop-profile-provider";
import NetworkStatusPill from "./network-status-pill";
import SaleCreditFields, { type RegularCreditCustomer } from "./sale-credit-fields";
import SaleOwnerPin from "./sale-owner-pin";
import { PosCashSplitPanel } from "./pos-cash-split-panel";
import PosSaleHiddenFields from "./pos-sale-hidden-fields";
import PosMixedBoxModal from "./pos-mixed-box-modal";
import { computeMixedBoxesSummary, createMixedBoxEntry, type MixedBoxCartEntry } from "@/lib/mixed-box-cart";
import { normalizeDzPhone, parseScaleBarcode } from "@/lib/suite-pro-dz";
import { useOptionalSuitePro, useSuiteLocal, writeSuiteLocal } from "./suite-pro-provider";

const PAGE_SIZE = 24;
const PARKED_TICKETS_KEY = "patisgest-pos-parked-v1";
const PARKED_TICKETS_EVENT = "patisgest-pos-parked";
const TICKET_MARKS_KEY = "patisgest-pos-ticket-marks-v1";
const TICKET_MARKS_EVENT = "patisgest-pos-ticket-marks";

type ParkedTicket = {
  id: string;
  lines: { articleId: string; qte: number }[];
  mixedBoxes?: MixedBoxCartEntry[];
  siteId: string;
  parkedAt: string;
};

type TicketMark = {
  ticketKey: string;
  label: string;
  discountDa: number;
  discountLabel: string;
  expiredAt: number;
};

/** Horodatage d'expiration d'une remise anti-gaspillage (1 h). */
function markExpiry(): number {
  return Date.now() + 60 * 60 * 1000;
}

/** Clé de stockage d'une marque anti-gaspillage par ticket. */
function markStorageKey(ticketKey: string): string {
  return `${TICKET_MARKS_KEY}:${ticketKey}`;
}

function ticketKeyFor(siteId: string, day: string): string {
  return `${siteId}:${day}`;
}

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
  role,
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
  /** Rôle de la session : seul le propriétaire peut retirer une sortie de tiroir. */
  role?: "proprietaire" | "labo" | "vendeur";
  maxVendorDiscountPct?: number;
  regularCustomers?: readonly RegularCreditCustomer[];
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
  const { profile } = useShopProfile(scopeKey);
  const tradePresets = useMemo(() => resolveTradePresets(profile.trades), [profile.trades]);
  const [categoryFilter, setCategoryFilter] = useState<PosCategoryId | "tous">("tous");
  const [mixedBoxOpen, setMixedBoxOpen] = useState(false);
  const [mixedBoxes, setMixedBoxes] = useState<MixedBoxCartEntry[]>([]);
  const mixedBoxSummary = useMemo(() => computeMixedBoxesSummary(mixedBoxes), [mixedBoxes]);
  const [splitCashDa, setSplitCashDa] = useState("");
  const [splitMobileDa, setSplitMobileDa] = useState("");
  const [customDiscountRaw, setCustomDiscountRaw] = useState("");
  const parkedRaw = useSyncExternalStore(
    (cb) => {
      window.addEventListener("storage", cb);
      window.addEventListener(PARKED_TICKETS_EVENT, cb);
      return () => {
        window.removeEventListener("storage", cb);
        window.removeEventListener(PARKED_TICKETS_EVENT, cb);
      };
    },
    () => {
      try {
        return window.localStorage.getItem(`${PARKED_TICKETS_KEY}:${scopeKey}`) ?? "[]";
      } catch {
        return "[]";
      }
    },
    () => "[]",
  );
  const parkedTickers: ParkedTicket[] = useMemo(() => {
    try {
      const parsed = JSON.parse(parkedRaw) as unknown;
      return Array.isArray(parsed) ? (parsed as ParkedTicket[]) : [];
    } catch {
      return [];
    }
  }, [parkedRaw]);
  const site = sites.find((s) => s.id === chosenSite) ?? sites.find((s) => s.id === siteCaisse(sites));
  const currentStock = useCallback(
    (p: CatalogProduct) => (stock && site ? (stock[site.id]?.[p.id] ?? 0) : null),
    [stock, site],
  );
  const currentExpired = useCallback(
    (p: CatalogProduct) => (expiredStock && site ? (expiredStock[site.id]?.[p.id] ?? 0) : 0),
    [expiredStock, site],
  );
  const prixUnitaire = useCallback(
    (p: CatalogProduct) =>
      p.prixHT != null && p.tva != null && Number.isFinite(p.prixHT) && Number.isFinite(p.tva)
        ? Math.round(p.prixHT * (1 + p.tva / 100) * 100) / 100
        : null,
    [],
  );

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

  type ResolvedCombo = {
    combo: PosComboPreset;
    entries: { product: CatalogProduct; qty: number }[];
  };

  const activeTicketKey = ticketKeyFor(site?.id ?? "", jourLocal());
  // Marquage anti-gaspi : abo direct au stockage ; la pose (1 h d'expiration)
  // et la purge des marques mortes se font dans les gestionnaires d'événements.
  const activeMarkRaw = useSyncExternalStore(
    (cb) => {
      window.addEventListener("storage", cb);
      window.addEventListener(TICKET_MARKS_EVENT, cb);
      return () => {
        window.removeEventListener("storage", cb);
        window.removeEventListener(TICKET_MARKS_EVENT, cb);
      };
    },
    () => {
      try {
        return window.localStorage.getItem(markStorageKey(activeTicketKey)) ?? "";
      } catch {
        return "";
      }
    },
    () => "",
  );
  const activeMark: TicketMark | null = useMemo(() => {
    if (!activeMarkRaw) return null;
    try {
      const parsed = JSON.parse(activeMarkRaw) as TicketMark;
      return parsed && typeof parsed.expiredAt === "number" ? parsed : null;
    } catch {
      return null;
    }
  }, [activeMarkRaw]);
  const customDiscountDa = useMemo(() => {
    const n = Number(customDiscountRaw);
    if (customDiscountRaw.trim() === "" || !Number.isFinite(n) || n <= 0) return 0;
    return Math.min(Math.round(n * 100) / 100, totals.totalTTC ?? 0);
  }, [customDiscountRaw, totals.totalTTC]);
  // tick est incrémenté par les gestionnaires d'événements ; le marquage expire
  // d'une heure après sa pose (rappel via la pulse de rafraîchissement).
  const activeMarkLive = activeMark;
  const isComboDiscount = Boolean(
    activeMarkLive &&
      activeMarkLive.discountLabel &&
      !activeMarkLive.discountLabel.startsWith("Invendus") &&
      !activeMarkLive.discountLabel.startsWith("Remise "),
  );
  const effectiveMark = activeMarkLive
    ? {
        label: activeMarkLive.label,
        // Un combo stocke son pourcentage dans discountDa ; le montant exact
        // est recalculé sur le brut courant du ticket.
        discountDa: isComboDiscount
          ? computePosMarkdown(totals.totalTTC ?? 0, activeMarkLive.discountDa).discountDa
          : activeMarkLive.discountDa,
        discountLabel: activeMarkLive.discountLabel,
      }
    : null;
  const appliedDiscountDa = Math.round(
    Math.min((totals.totalTTC ?? 0) + mixedBoxSummary.effectivePackagingSupplementDa, (effectiveMark?.discountDa ?? 0) + customDiscountDa + mixedBoxSummary.totalDiscountDa) * 100,
  ) / 100;
  const netTotalTTC =
    totals.totalTTC === null ? null : Math.round((totals.totalTTC + mixedBoxSummary.effectivePackagingSupplementDa - appliedDiscountDa) * 100) / 100;
  const splitCashNum = splitCashDa.trim() ? Number(splitCashDa) : 0;
  const splitMobileNum = splitMobileDa.trim() ? Number(splitMobileDa) : 0;
  const splitEntries: SplitPaymentEntry[] = useMemo(() => {
    const parts: SplitPaymentEntry[] = [];
    if (splitCashNum > 0) parts.push({ mode: "especes", amountDa: Math.round(splitCashNum * 100) / 100 });
    if (splitMobileNum > 0) parts.push({ mode: "mobile", amountDa: Math.round(splitMobileNum * 100) / 100 });
    return parts;
  }, [splitCashNum, splitMobileNum]);
  const cashPortion = !isCredit ? (modePaiement === "especes" ? netTotalTTC ?? 0 : modePaiement === "paiement_mixte" ? splitEntries.filter(p => p.mode === "especes").reduce((n,p) => n+p.amountDa,0) : 0) : 0;
  const timbreFiscal = calculerTimbreFiscalDz(cashPortion, cashPortion > 0 ? "especes" : "carte");
  const totalWithTimbreDa = netTotalTTC === null ? null : Math.round((netTotalTTC + timbreFiscal.montantDa) * 100) / 100;
  const splitValidation = validateSplitPayment(netTotalTTC ?? 0, splitEntries);
  const isSplitMode = modePaiement === "paiement_mixte";
  // Un seul champ caché porte le paiement mixte : le JSON structuré
  // (`paiementsDetailJson`) sert à la persistance SQL, et le résumé lisible
  // (« 80 DA carte + 40 DA espèces ») est reconstruit par `sale-form` à partir
  // de ce JSON — donc aucun champ de saisie supplémentaire au comptoir.
  const splitReady = isSplitMode && splitValidation.valid;

  function applyTicketMark(mark: { label: string; discountDa: number; discountLabel: string } | null) {
    try {
      if (mark) {
        const entry: TicketMark = {
          ticketKey: activeTicketKey,
          label: mark.label,
          discountDa: mark.discountDa,
          discountLabel: mark.discountLabel,
          expiredAt: markExpiry(),
        };
        window.localStorage.setItem(markStorageKey(activeTicketKey), JSON.stringify(entry));
      } else {
        window.localStorage.removeItem(markStorageKey(activeTicketKey));
      }
      window.dispatchEvent(new Event(TICKET_MARKS_EVENT));
      setCustomDiscountRaw("");
      setCartError(null);
    } catch (err) {
      logIgnoredError("sale-composer", err);
    }
  }

  function persistParked(list: ParkedTicket[]) {
    try {
      window.localStorage.setItem(`${PARKED_TICKETS_KEY}:${scopeKey}`, JSON.stringify(list));
      window.dispatchEvent(new Event(PARKED_TICKETS_EVENT));
    } catch (err) {
      logIgnoredError("sale-composer", err);
    }
  }

  function parkTicket() {
    const lines = totals.lignes
      .filter((l) => l.qteValide && l.totalTTC !== null)
      .map((l) => ({ articleId: l.articleId, qte: l.qte }));
    if (!site || lines.length === 0) {
      setCartError("Rien à mettre en attente : le ticket est vide.");
      return;
    }
    const next = [
      { id: crypto.randomUUID(), lines, mixedBoxes: mixedBoxes.length ? mixedBoxes : undefined, siteId: site.id, parkedAt: new Date().toISOString() },
      ...parkedTickers,
    ].slice(0, 12);
    persistParked(next);
    viderPanier();
    setCartError(null);
  }

  function resumeTicket(parked: ParkedTicket) {
    let next: CartItem[] = [];
    for (const line of parked.lines) {
      const product = articles.find((a) => a.id === line.articleId);
      if (!product) continue;
      try {
        next = addToCart(next, product, line.qte);
      } catch (err) {
        logIgnoredError("sale-composer", err);
      }
    }
    if (next.length === 0) {
      persistParked(parkedTickers.filter((p) => p.id !== parked.id));
      setCartError("Ce ticket met en attente ne contient plus de produits disponibles.");
      return;
    }
    setCart(next);
    setMixedBoxes(Array.isArray(parked.mixedBoxes) ? parked.mixedBoxes : []);
    setQtyDrafts(Object.fromEntries(next.map((c) => [c.articleId, String(c.qte)])));
    persistParked(parkedTickers.filter((p) => p.id !== parked.id));
    setCartError(null);
  }

  function removeParked(id: string) {
    persistParked(parkedTickers.filter((p) => p.id !== id));
  }

  function applyPosCombo(resolved: ResolvedCombo) {
    const { combo, entries } = resolved;
    let next: CartItem[] = [];
    for (const { product, qty } of entries) {
      try {
        next = addToCart(next, product, qty > 0 ? qty : 1);
      } catch (err) {
        logIgnoredError("sale-composer", err);
      }
    }
    if (next.length === 0) {
      setCartError(`Le combo « ${combo.nameFr} » ne correspond à aucun produit du catalogue.`);
      return;
    }
    setCart(next);
    setMixedBoxes([]);
    setQtyDrafts({});
    applyTicketMark({
      label: combo.discountPct > 0 ? `${combo.nameFr}` : combo.nameFr,
      discountDa: combo.discountPct,
      discountLabel: `${combo.nameFr} (remise ${combo.discountPct} %)`,
    });
    setCartError(null);
    setMixedBoxOpen(false);
    ticket.current?.focus();
  }

  function applyMixedBox(payload: {
    deductions: { articleId: string; qty: number }[];
    packagingId: string;
    packagingDa: number;
    fixedBoxPriceDa?: number | null;
    componentsTotalDa: number;
    summaryLabel: string;
  }) {
    let next: CartItem[] = cart;
    const components: MixedBoxCartEntry["components"] = [];
    for (const d of payload.deductions) {
      const product = articles.find((a) => a.id === d.articleId);
      if (!product) continue;
      try {
        next = addToCart(next, product, d.qty);
        components.push({ productId: product.id, productName: product.label, quantity: d.qty, unitPriceDa: prixUnitaire(product) ?? 0 });
      } catch (e) {
        setCartError(e instanceof Error ? e.message : "Panier complet.");
        return;
      }
    }
    setCart(next);
    setMixedBoxes(prev => [...prev, createMixedBoxEntry({ id: crypto.randomUUID(), boxLabel: payload.summaryLabel, fixedBoxPriceDa: payload.fixedBoxPriceDa ?? 0, packagingDa: payload.packagingDa, components })]);
    setQtyDrafts({});
    setMixedBoxOpen(false);
    setCartError(null);
  }

  function retirerBoite(boxId: string) {
    const box = mixedBoxes.find(b => b.id === boxId);
    if (!box) return;
    let next = cart;
    for (const component of box.components) {
      const line = next.find(l => l.articleId === component.productId);
      if (!line) continue;
      const remaining = Math.round((line.qte - component.quantity) * 10000) / 10000;
      next = remaining > 0 ? setCartLineQty(next, component.productId, remaining) : removeFromCart(next, component.productId);
    }
    setCart(next); setQtyDrafts({}); setMixedBoxes(prev => prev.filter(b => b.id !== boxId));
  }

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
    if (categoryFilter !== "tous") return inferPosCategory(p.label) === categoryFilter;
    return true;
  });
  const categoryRows = new Map<PosCategoryId, number>();
  for (const p of sellableRows) {
    const cat = inferPosCategory(p.label);
    categoryRows.set(cat, (categoryRows.get(cat) ?? 0) + 1);
  }

  const comboPresets: ResolvedCombo[] = [];
  for (const combo of DEFAULT_POS_COMBOS) {
    const entries: { product: CatalogProduct; qty: number }[] = [];
    const usedIds = new Set<string>();
    for (const item of combo.items) {
      const product = sellableRows.find(
        (a) => !usedIds.has(a.id) && correspond(a.label, item.keyword),
      );
      if (!product) continue;
      usedIds.add(product.id);
      entries.push({ product, qty: item.qty });
    }
    if (entries.length > 0) comboPresets.push({ combo, entries });
  }
  const catalogStats = {
    total: sellableRows.length,
    dispo: sellableRows.filter((p) => currentStock(p) === null || (currentStock(p) ?? 0) > 0).length,
    rupture: sellableRows.filter((p) => (currentStock(p) ?? 0) <= 0 && currentStock(p) !== null).length,
  };
  const tendered = cashTendered.trim() ? Number(cashTendered) : null;
  const change = tendered === null || !Number.isFinite(tendered) || totalWithTimbreDa === null ? null : Math.round((tendered - totalWithTimbreDa) * 100) / 100;
  const canSell =
    Boolean(site && totals.valide) &&
    !busy &&
    (!isCredit || (creditNom.trim().length > 0 && (role !== "vendeur" || creditTelephone.replace(/\D/g, "").length >= 9))) &&
    (!loyaltyPhone.trim() || Boolean(normalizeDzPhone(loyaltyPhone))) &&
    (!isSplitMode ? (isCredit || modePaiement !== "especes" || (tendered === null || (Number.isFinite(tendered) && change !== null && change >= 0))) : splitReady) &&
    netTotalTTC !== null;
  useEffect(() => {
    const keys = (event: KeyboardEvent) => {
      if (event.key === "F2") { event.preventDefault(); searchInput.current?.focus(); searchInput.current?.select(); }
      if (event.key === "F9") { event.preventDefault(); if (canSell) saleForm.current?.requestSubmit(); }
    };
    document.addEventListener("keydown", keys); return () => document.removeEventListener("keydown", keys);
  }, [canSell]);

  const vendorDiscountExceeds = role === "vendeur" && appliedDiscountDa > 0 && (totals.totalTTC ?? 0) > 0 && appliedDiscountDa / (totals.totalTTC ?? 1) * 100 > maxVendorDiscountPct;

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
    if (mixedBoxes.some(b => b.components.some(c => c.productId === articleId))) { setCartError("Retirez d’abord la boîte qui contient ce produit."); return; }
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
    setCreditNom("");
    setCreditTelephone(""); setLoyaltyPhone(""); setCashTendered("");
    setModePaiement("especes");
    setSplitCashDa("");
    setSplitMobileDa("");
    setCustomDiscountRaw("");
    applyTicketMark(null);
  }

  function handleModePaiement(mode: PaymentMode) {
    setIsCredit(false);
    if (mode === "paiement_mixte") {
      setModePaiement("paiement_mixte");
      if (netTotalTTC !== null && splitCashDa.trim() === "" && splitMobileDa.trim() === "") {
        const cash = Math.round((netTotalTTC / 2) * 100) / 100;
        const mobile = Math.round((netTotalTTC - cash) * 100) / 100;
        setSplitCashDa(String(cash));
        setSplitMobileDa(String(mobile));
      }
      return;
    }
    setModePaiement(mode);
    setSplitCashDa("");
    setSplitMobileDa("");
  }

  return (
    <div className={`pg-pos${rush ? " pg-pos-rush" : ""}`}>
      <div style={{gridColumn:"1 / -1"}}><DrawerCashoutsBar key={`${scopeKey}:${site?.id}`} scopeKey={scopeKey} date={jourLocal()} siteId={site?.id??""} sites={sites} role={role}/></div>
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
          <button
            type="button"
            className="pg-button pg-button-secondary text-xs whitespace-nowrap"
            onClick={() => setMixedBoxOpen((v) => !v)}
            aria-pressed={mixedBoxOpen}
            data-testid="pos-mixed-box-toggle"
          >
            <Icon name="box" size={16} /> Boîte mixte
          </button>
        </div>

        {comboPresets.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Combos rapides" data-testid="pos-quick-combos">
            {comboPresets.map(({ combo, entries }) => {
              const maxSets = Math.max(
                1,
                ...entries.map((e) => {
                  const dispo = currentStock(e.product);
                  return dispo === null ? 99 : Math.max(1, Math.floor(dispo / e.qty));
                }),
              );
              return (
                <button
                  key={combo.id}
                  type="button"
                  className="pg-button pg-button-secondary text-xs"
                  disabled={busy}
                  onClick={() => applyPosCombo({ combo, entries })}
                  title={entries.map((e) => `${e.qty} × ${e.product.label}`).join(" + ")}
                >
                  {locale === "ar" ? combo.nameAr : locale === "en" ? combo.nameEn : combo.nameFr}
                  {maxSets < 99 ? ` ×${maxSets}` : ""}
                </button>
              );
            })}
          </div>
        )}

        {parkedTickers.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Tickets en attente" data-testid="pos-parked-tickets">
            {parkedTickers.map((p) => (
              <span key={p.id} className="inline-flex items-center gap-1 rounded-full border border-[var(--pg-line)] bg-[var(--pg-subtle)] px-2.5 py-1 text-xs">
                <span className="font-semibold">
                  En attente · {p.lines.length} art. · {new Date(p.parkedAt).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}
                </span>
                <button type="button" className="pg-text-link text-xs" disabled={busy} onClick={() => resumeTicket(p)}>
                  Reprendre
                </button>
                <button
                  type="button"
                  className="pg-icon-button"
                  aria-label="Supprimer le ticket en attente"
                  onClick={() => removeParked(p.id)}
                >
                  <Icon name="close" size={13} />
                </button>
              </span>
            ))}
          </div>
        )}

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

        <div className="pg-filter-row mt-2" role="group" aria-label="Rayons produits" data-testid="pos-category-tabs">
          <button
            type="button"
            className="pg-filter"
            aria-pressed={categoryFilter === "tous"}
            onClick={() => {
              setCategoryFilter("tous");
              setLimit(PAGE_SIZE);
            }}
          >
            Tous ({catalogStats.total})
          </button>
          {(Object.keys(POS_CATEGORY_LABELS) as Exclude<PosCategoryId, "all">[])
            .filter((cat) => (categoryRows.get(cat) ?? 0) > 0)
            .map((cat) => {
              const labels = POS_CATEGORY_LABELS[cat];
              return (
                <button
                  key={cat}
                  type="button"
                  className="pg-filter"
                  aria-pressed={categoryFilter === cat}
                  onClick={() => {
                    setCategoryFilter(cat);
                    setLimit(PAGE_SIZE);
                  }}
                >
                  {locale === "ar" ? labels.ar : locale === "en" ? labels.en : labels.fr} ({categoryRows.get(cat) ?? 0})
                </button>
              );
            })}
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
                      <SecondaryLabel name={a.label} scopeKey={scopeKey} />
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
            <PosSaleHiddenFields
              siteId={site?.id ?? ""}
              serializedLines={serializedLines}
              modePaiement={isCredit ? "cheque_virement" : isSplitMode ? "especes" : modePaiement}
              articleId={cart[0].articleId}
              discountDa={appliedDiscountDa}
              packagingDa={mixedBoxSummary.effectivePackagingSupplementDa}
              packagingLabel={mixedBoxSummary.combinedPackagingLabel}
              splitPaymentJson={isSplitMode && splitValidation.valid ? JSON.stringify(splitEntries) : ""}
            />
            {mixedBoxes.length > 0 && <div className="pg-stack" aria-label="Boîtes panachées">{mixedBoxes.map(box => <div key={box.id} className="flex items-center justify-between gap-2 text-xs"><span><b>{box.boxLabel}</b> · {dinars(box.boxPriceDa, false)}{box.packagingDa > 0 ? ` + ${dinars(box.packagingDa, false)} emballage` : ""}{box.discountDa > 0 ? ` · remise ${dinars(box.discountDa, false)}` : ""}</span><button type="button" className="pg-icon-button" aria-label={`Retirer ${box.boxLabel}`} onClick={() => retirerBoite(box.id)}><Icon name="close" size={15}/></button></div>)}</div>}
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
                    {["kg","g","gr"].includes(weightUnit??"") && <div className="flex flex-wrap gap-2">{QUICK_WEIGHT_GRAMS.map(g=><button key={g} type="button" className="pg-button pg-button-secondary" disabled={busy} onClick={()=>modifierQte(line.articleId,String(convertGramsToArticleQty(g,weightUnit)))}>{g} g</button>)}</div>}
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
                    onClick={() => handleModePaiement(mode)}
                  >
                    {PAYMENT_MODE_LABELS[mode]}
                  </button>
                ))}
                <button
                  type="button"
                  className="pg-pay-chip"
                  data-active={isSplitMode || undefined}
                  aria-pressed={isSplitMode}
                  disabled={isCredit}
                  onClick={() => handleModePaiement("paiement_mixte")}
                  data-testid="pos-split-payment-toggle"
                >
                  {locale === "ar" ? "دفع مختلط" : locale === "en" ? "Split payment" : "Paiement mixte"}
                </button>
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
                  role={role}
                  regularCustomers={regularCustomers}
                />
              )}
            </fieldset>

            {!isCredit && !isSplitMode && (
              <div className="rounded-xl border p-3 space-y-2" data-testid="pos-anti-gaspi">
                <p className="text-xs font-bold">
                  {locale === "ar"
                    ? "Anti-gaspillage : remise invendus (s’applique à tout le ticket)"
                    : locale === "en"
                      ? "Anti-waste: unsold-stock markdown (applies to the whole ticket)"
                      : "Anti-gaspi : remise invendus (s’applique à tout le ticket)"}
                </p>
                {effectiveMark ? (
                  <p role="status" className="pg-notice">
                    {effectiveMark.label} appliquée (−{dinars(effectiveMark.discountDa, false)}) ·{" "}
                    <button type="button" className="pg-text-link text-xs" onClick={() => applyTicketMark(null)}>
                      Annuler la remise
                    </button>
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-1.5" role="group" aria-label="Remise anti-gaspillage">
                    {[0, 20, 30, 50].map((pct) => (
                      <button
                        key={pct}
                        type="button"
                        className="pg-button pg-button-secondary text-xs"
                        disabled={busy || pct === 0}
                        onClick={() => {
                          const md = computePosMarkdown(totals.totalTTC ?? 0, pct);
                          applyTicketMark({
                            label: pct === 0 ? "Invendus 0 %" : `Invendus −${pct} %`,
                            discountDa: md.discountDa,
                            discountLabel: pct === 0 ? "Invendus 0 %" : `Invendus −${pct} %`,
                          });
                        }}
                      >
                        {pct === 0 ? "0 %" : `−${pct} %`}
                      </button>
                    ))}
                    <span className="inline-flex items-center gap-1">
                      <input aria-label="Remise en DA" className="pg-input w-24" type="number" min="0" step="0.01" max={totals.totalTTC ?? 0} value={customDiscountRaw} onChange={(e) => setCustomDiscountRaw(e.target.value)} placeholder="DA" disabled={busy} />
                      <button
                        type="button"
                        className="pg-button pg-button-secondary text-xs"
                        disabled={busy || customDiscountDa <= 0}
                        onClick={() =>
                          applyTicketMark({
                            label: `Remise ${dinars(customDiscountDa, false)}`,
                            discountDa: customDiscountDa,
                            discountLabel: `Remise ${dinars(customDiscountDa, false)}`,
                          })
                        }
                      >
                        Remise DA
                      </button>
                    </span>
                  </div>
                )}
              </div>
            )}
            <label className="pg-field">Fidélité · téléphone (facultatif)<input name="loyaltyTelephone" className="pg-input" type="tel" maxLength={24} value={loyaltyPhone} onChange={e => setLoyaltyPhone(e.target.value)} placeholder="0550 00 00 00" autoComplete="tel" /><small className="pg-help">Points après confirmation de la vente, même après reprise hors ligne.</small></label>
            <PosCashSplitPanel
              isCredit={isCredit}
              isSplitMode={isSplitMode}
              modePaiement={modePaiement}
              cashTendered={cashTendered}
              setCashTendered={setCashTendered}
              cashBills={tradePresets.cashBills}
              change={change}
              netTotalTTC={netTotalTTC}
              totalWithTimbreDa={totalWithTimbreDa}
              splitCashDa={splitCashDa}
              setSplitCashDa={setSplitCashDa}
              splitMobileDa={splitMobileDa}
              setSplitMobileDa={setSplitMobileDa}
              splitEntries={splitEntries}
              splitValidation={splitValidation}
            />
            {role === "vendeur" && !isCredit && appliedDiscountDa > 0 && vendorDiscountExceeds && <SaleOwnerPin />}
            {appliedDiscountDa > 0 && (
              <p className="pg-sale-note" role="status" data-testid="pos-discount-line">
                Remise anti-gaspi : −{dinars(appliedDiscountDa, false)}
              </p>
            )}
            <div className="pg-sale-totals">
              <span>
                {t.posTotal}
                {appliedDiscountDa > 0 && totals.totalTTC !== null && (
                  <small className="block pg-muted font-normal">
                    brut {dinars(totals.totalTTC, false)}
                  </small>
                )}
              </span>
              <strong className="pg-num">{netTotalTTC !== null ? dinars(netTotalTTC) : "—"}</strong>
            </div>

            {timbreFiscal.applicable && <div className="space-y-1" data-testid="pos-fiscal-stamp"><div className="flex justify-between text-xs pg-muted"><span>Timbre fiscal LF 2026 ({timbreFiscal.tauxPct}% espèces)</span><span>+{dinars(timbreFiscal.montantDa, false)}</span></div><div className="flex justify-between text-sm font-bold"><span>Net à encaisser (incl. timbre)</span><span data-testid="pos-total-with-stamp">{dinars(totalWithTimbreDa ?? 0)}</span></div></div>}

            {totals.prixIncomplet && (
              <p className="pg-sale-note" role="alert">
                Un produit n’a pas de prix : retirez-le du ticket.
              </p>
            )}

            <button className="pg-button pg-sale-submit" type="submit" disabled={!canSell}>
              {busy ? "…" : demo ? t.posSimPay : "Encaisser"}
              <Icon name="arrow" size={18} />
            </button>
            <button
              type="button"
              className="pg-button pg-button-secondary"
              onClick={parkTicket}
              disabled={busy}
              data-testid="pos-park-ticket"
            >
              Mettre en attente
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

      {cart.length > 0 && <div className="pg-pos-sticky-bar no-print" data-testid="pos-sticky-bar" role="region" aria-label={locale === "ar" ? "شريط التحصيل السريع" : "Barre d’encaissement rapide"}><div className="min-w-0 text-start"><span className="block text-xs pg-muted">{cart.length} {locale === "ar" ? "صنف" : cart.length > 1 ? "articles" : "article"}</span><strong className="block text-base font-bold tabular-nums">{totalWithTimbreDa !== null ? dinars(totalWithTimbreDa, false) : "—"}</strong></div><div className="flex items-center gap-2 shrink-0"><button type="button" className="pg-button pg-button-secondary text-xs" onClick={() => ticket.current?.scrollIntoView({ behavior: "smooth", block: "start" })}>{locale === "ar" ? "التذكرة" : "Ticket"}</button><button type="button" className="pg-button text-xs" disabled={!canSell || busy} onClick={() => { if (canSell) saleForm.current?.requestSubmit(); else ticket.current?.scrollIntoView({ behavior: "smooth", block: "start" }); }}>{demo ? t.posSimPay : locale === "ar" ? "تحصيل ←" : "Encaisser →"}</button></div></div>}

      {mixedBoxOpen && (
        <div style={{ gridColumn: "1 / -1" }}>
          <PosMixedBoxModal
            articles={sellableRows}
            scopeKey={scopeKey}
            onApply={applyMixedBox}
            onClose={() => setMixedBoxOpen(false)}
          />
        </div>
      )}
    </div>
  );
}
