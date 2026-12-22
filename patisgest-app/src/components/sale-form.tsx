"use client";

import { useCallback, useMemo, useRef, useState, useSyncExternalStore, useTransition } from "react";
import Link from "next/link";
import ConfirmDialog from "./confirm-dialog";
import { sellCart, type SaleState } from "@/lib/actions-caisse";
import { normalizeDzPhone } from "@/lib/suite-pro-dz";
import type { CreditAccountType } from "@/lib/credits";
import type { Etablissement } from "@/lib/etablissement";
import { isPaymentMode, isValidCartQty, libelleModePaiement, PAYMENT_MODE_LABELS, summarizeSplitPayment, type PaymentMode } from "@/lib/pos-cart";
import {
  countPendingSalesForClient,
  dateAlgiersIso,
  createQueuedCartSale,
  enqueueSale,
  createSaleQueueStore,
  emptyQueueSnapshot,
  queuedSaleLines,
  queuedSaleSummary,
  removeSale,
  type QueueIdentity,
  type QueuedSale,
  type QueuedSaleLine,
} from "@/lib/sale-queue";
import SaleTicket, { type SaleTicketLine } from "./sale-ticket";
import FormulaireGuide, { champGuide } from "./guide-form";
import SaleComposer from "./sale-composer";
import type { RegularCreditCustomer } from "./sale-credit-fields";
import { Notice } from "./workspace-ui";
import { useEffect } from "react";
import { enregistrerCatalogue, enregistrerIdentite, type CatalogueHorsLigne } from "@/lib/catalogue-cache";
import { quantite, siteCaisse, type CatalogProduct, type SiteStock, type WorkspaceSite } from "@/lib/workspace-data";

const label = "block text-xs font-semibold text-slate-600";

type Msg = { kind: "err" | "ok" | "info"; text: string };

type VenteAffichee = Omit<SaleState, "modePaiement"> & {
  articleLabel: string;
  siteLabel: string;
  qte: number;
  lines: SaleTicketLine[];
  modePaiement: PaymentMode | string;
  at: string;
  etablissement: Etablissement | null;
  creditNom?: string;
};

/**
 * Caisse multiproduit avec file hors-ligne : le panier entier est écrit dans
 * la file locale avec un UUID stable de ticket, puis synchronisé via `sellCart`
 * (idempotence stricte : rejouer après coupure ou rechargement ne crée jamais
 * de double vente ni de double sortie de stock).
 */
export default function SaleForm({
  articles,
  sites,
  queueIdentity,
  stock = null,
  expiredStock = null,
  etablissement,
  guide = false,
  guideTermine = false,
  canProduce = false,
  role,
  maxVendorDiscountPct = 0,
  regularCustomers = [],
  catalogueHorsLigne,
}: {
  articles: CatalogProduct[];
  sites: WorkspaceSite[];
  queueIdentity: QueueIdentity;
  stock?: SiteStock | null;
  expiredStock?: SiteStock | null;
  etablissement?: Etablissement | null;
  guide?: boolean;
  guideTermine?: boolean;
  canProduce?: boolean;
  /** Rôle de la session : conditionne le retrait d'une sortie de tiroir. */
  role?: "proprietaire" | "labo" | "vendeur";
  maxVendorDiscountPct?: number;
  regularCustomers?: readonly RegularCreditCustomer[];
  /** NF-02/D5 : de quoi alimenter l'ouverture hors-ligne, étiqueté par compte. */
  catalogueHorsLigne?: {
    clientId: string;
    produits: CatalogProduct[];
    sites: WorkspaceSite[];
    identite: CatalogueHorsLigne["identite"];
  };
}) {
  const [msg, setMsg] = useState<Msg | null>(null);
  const [lastSale, setLastSale] = useState<VenteAffichee | null>(null);
  const [cartResetKey, setCartResetKey] = useState(0);
  const [ticketARetirer, setTicketARetirer] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [authExpired, setAuthExpired] = useState(false);
  const lock = useRef(false);
  const pinTicket = useRef<{ fingerprint: string; id: string } | null>(null);
  const autoSync = useRef<() => void>(() => {});
  const autoAttempted = useRef(false);

  const online = useSyncExternalStore(
    (cb) => {
      window.addEventListener("online", cb);
      window.addEventListener("offline", cb);
      return () => {
        window.removeEventListener("online", cb);
        window.removeEventListener("offline", cb);
      };
    },
    () => navigator.onLine,
    () => true,
  );

  // NF-02/D5 — réserve l'identité et le catalogue pour /hors-ligne. Placé ici
  // et non dans un écran séparé : c'est au moment où la caisse est réellement
  // utilisée que les prix affichés sont les bons. Une réserve alimentée depuis
  // un autre écran figerait un catalogue que personne n'a validé.
  useEffect(() => {
    if (!catalogueHorsLigne) return;
    enregistrerIdentite({
      clientId: catalogueHorsLigne.clientId,
      authUserId: queueIdentity.authUserId,
    });
    enregistrerCatalogue({
      clientId: catalogueHorsLigne.clientId,
      clientNom: etablissement?.nom ?? "",
      articles: catalogueHorsLigne.produits.map((p) => ({
        id: p.id,
        label: p.label,
        code: p.code,
        unit: p.unit,
        prixHT: p.prixHT,
        tva: p.tva,
      })),
      sites: catalogueHorsLigne.sites.map((s) => ({ id: s.id, label: s.label, type: s.type })),
      identite: catalogueHorsLigne.identite,
    });
  }, [catalogueHorsLigne, queueIdentity.authUserId, etablissement?.nom]);

  const { clientId, authUserId } = queueIdentity;
  const store = useMemo(() => createSaleQueueStore({ clientId, authUserId }), [clientId, authUserId]);
  const queueState = useSyncExternalStore(store.subscribe, store.getSnapshot, () => emptyQueueSnapshot);
  const queued = queueState.sales;
  const queueCounts = useSyncExternalStore(cb=>{window.addEventListener("storage",cb);window.addEventListener("patisgest-sale-queue",cb);return()=>{window.removeEventListener("storage",cb);window.removeEventListener("patisgest-sale-queue",cb);};},()=>{try {const c=countPendingSalesForClient(window.localStorage,clientId,authUserId);return `${c.total}:${c.otherCashiers}:${c.unreadableQueues}`;}catch{return "0:0:0";}},()=>"0:0:0");
  const [devicePendingTotal, otherCashiersPending, unreadableDeviceQueues] = queueCounts.split(":").map(Number);

  /** Synchronise un ticket panier : 'ok' | 'dup' (déjà enregistré) | 'network' | 'business'. */
  const trySync = useCallback(async (
    sale: QueuedSale,
    ownerPin?: string,
  ): Promise<{ status: "ok" | "dup" | "network" | "business" | "auth"; state: SaleState }> => {
    const lines = queuedSaleLines(sale);
    const fd = new FormData();
    fd.set("expectedClientId", clientId);
    fd.set("expectedAuthUserId", authUserId);
    fd.set("siteId", sale.siteId);
    fd.set("ticket", sale.ticket);
    if (sale.loyaltyTelephone) fd.set("loyaltyTelephone", sale.loyaltyTelephone);
    if (ownerPin) fd.set("ownerPin", ownerPin);
    if (sale.dateVenteOriginale) fd.set("dateVenteOriginale", sale.dateVenteOriginale);
    if (sale.credit) { fd.set("creditMode","1"); fd.set("creditNom",sale.credit.nomDebiteur); fd.set("creditTelephone",sale.credit.telephone); fd.set("creditType",sale.credit.typeCompte); }
    fd.set("modePaiement", sale.modePaiement ?? "especes");
    if (sale.splitDetail) fd.set("paiementMixteDetail", sale.splitDetail);
    if (sale.discountDa && sale.discountDa > 0) fd.set("remiseAntiGaspiDa", String(sale.discountDa));
    if (sale.packagingId) fd.set("packagingId", sale.packagingId);
    if (sale.emballageDa || sale.packagingDa) fd.set("emballageDa", String(sale.emballageDa ?? sale.packagingDa));
    if (sale.emballageLibelle || sale.packagingLabel) fd.set("emballageLibelle", sale.emballageLibelle ?? sale.packagingLabel ?? "");
    if (sale.paiementsDetail && sale.paiementsDetail.length > 0) fd.set("paiementsDetailJson", JSON.stringify(sale.paiementsDetail));
    else if (sale.splitPaymentJson) fd.set("paiementsDetailJson", sale.splitPaymentJson);
    fd.set(
      "lignesJson",
      JSON.stringify(lines.map((l) => ({ articleId: l.articleId, qte: l.qte, ...(l.puFige != null ? { puFige: l.puFige } : {}), ...(l.prixTtcFige != null ? { prixTtcFige: l.prixTtcFige } : {}) }))),
    );
    let state: SaleState;
    try {
      state = await sellCart({}, fd);
    } catch {
      return { status: "network", state: {} };
    }
    if (state.authExpired || /session (requise|expir)/i.test(state.erreur ?? "")) return {status:"auth",state};
    if (state.duplicate) return { status: "dup", state };
    if (state.succes) return { status: "ok", state };
    if (state.reessayer) return { status: "network", state };
    return { status: "business", state };
  }, [clientId, authUserId]);

  const ticketVente = useCallback((state: SaleState, sale: QueuedSale): VenteAffichee | null => {
    if (!state.ticket) return null;
    const qLines = queuedSaleLines(sale);
    const lines: SaleTicketLine[] =
      state.lignesTicket && state.lignesTicket.length > 0
        ? state.lignesTicket.map((l) => ({
            label:
              articles.find((a) => a.id === l.articleId)?.label ??
              qLines.find((q) => q.articleId === l.articleId)?.articleLabel ??
              l.nom,
            qty: l.qty,
            unit: articles.find((a) => a.id === l.articleId)?.unit,
            // Prix de l'unité, tel qu'il doit apparaître sur le ticket.
            unitTTC:
              l.puHT != null && Number.isFinite(Number(l.puHT))
                ? Math.round(Number(l.puHT) * (1 + Number(l.tva ?? 0) / 100) * 100) / 100
                : undefined,
            totalTTC: l.totalTTC,
          }))
        : qLines.map((q) => ({ label: q.articleLabel, qty: q.qte, unit: q.unit }));
    return {
      ...state,
      articleLabel: sale.articleLabel,
      siteLabel: sale.siteLabel,
      qte: sale.qte,
      lines,
      modePaiement: sale.credit
        ? "À crédit (Carnet)"
        : sale.splitDetail
          ? `Paiement mixte · ${sale.splitDetail}`
          : state.modePaiement ?? sale.modePaiement ?? "especes",
      ...(sale.credit ? {creditNom:sale.credit.nomDebiteur} : {}),
      at: state.enregistreeA ?? new Date().toISOString(),
      etablissement: etablissement ?? null,
    };
  }, [articles, etablissement]);

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (lock.current || queueState.error || (guide && (guideTermine || queued.length > 0))) return;
    const formulaire = e.currentTarget;
    const fd = new FormData(formulaire);
    const siteId = String(fd.get("siteId") ?? "");
    const siteLabel = sites.find((s) => s.id === siteId)?.label;
    const modeRaw = String(fd.get("modePaiement") ?? "especes");
    const modePaiement: PaymentMode = isPaymentMode(modeRaw) ? modeRaw : "especes";
    const creditMode = String(fd.get("creditMode") ?? "0") === "1";
    const creditNom = String(fd.get("creditNom") ?? "").trim();
    const creditTelephone = String(fd.get("creditTelephone") ?? "").trim();
    const creditType = (String(fd.get("creditType") ?? "particulier") === "cafe_entreprise"
      ? "cafe_entreprise"
      : "particulier") as CreditAccountType;
    if (!siteLabel) {
      setMsg({ kind: "err", text: "Choisissez un site de vente valide." });
      return;
    }
    if (creditMode && !creditNom) {
      setMsg({ kind: "err", text: "Indiquez le nom du client ou du café pour le carnet." });
      return;
    }

    if (creditMode && role === "vendeur" && creditTelephone.replace(/\D/g, "").length < 9) { setMsg({ kind: "err", text: "Un téléphone valide est obligatoire pour le crédit vendeur." }); return; }

    let lignes: QueuedSaleLine[] = [];
    const rawJson = String(fd.get("lignesJson") ?? "").trim();
    if (rawJson) {
      try {
        const parsed = JSON.parse(rawJson) as { articleId?: string; qte?: number }[];
        if (!Array.isArray(parsed) || parsed.length < 1) throw new Error("Panier vide.");
        lignes = parsed.map((item) => {
          const art = articles.find((a) => a.id === item.articleId);
          const qte = Number(item.qte);
          if (!art || !isValidCartQty(qte)) {
            throw new Error("Vérifiez les quantités du panier.");
          }
          const puFige = (role !== "vendeur" || !navigator.onLine) && art.prixHT != null && Number.isFinite(art.prixHT) && art.prixHT > 0 ? art.prixHT : undefined;
          const prixTtcFige = puFige != null && art.tva != null && Number.isFinite(art.tva) ? Math.round(puFige * (1 + art.tva / 100) * 100) / 100 : undefined;
          return { articleId: art.id, articleLabel: art.label, unit: art.unit, qte, ...(puFige != null ? { puFige } : {}), ...(prixTtcFige != null ? { prixTtcFige } : {}) };
        });
      } catch (err) {
        setMsg({ kind: "err", text: err instanceof Error ? err.message : "Panier invalide." });
        return;
      }
    } else {
      // Parcours guidé d'accueil (1er encaissement).
      const articleId = String(fd.get("articleId") ?? "");
      const qte = Number(fd.get("qte"));
      const art = articles.find((a) => a.id === articleId);
      if (!art || !isValidCartQty(qte)) {
        setMsg({ kind: "err", text: "Choisissez un produit, un site et une quantité valide." });
        return;
      }
      const puFige = (role !== "vendeur" || !navigator.onLine) && art.prixHT != null && Number.isFinite(art.prixHT) && art.prixHT > 0 ? art.prixHT : undefined;
      const prixTtcFige = puFige != null && art.tva != null && Number.isFinite(art.tva) ? Math.round(puFige * (1 + art.tva / 100) * 100) / 100 : undefined;
      lignes = [{ articleId: art.id, articleLabel: art.label, unit: art.unit, qte, ...(puFige != null ? { puFige } : {}), ...(prixTtcFige != null ? { prixTtcFige } : {}) }];
    }

    const ownerPin = role === "vendeur" ? String(fd.get("ownerPin") ?? "").trim() : "";
    if (ownerPin && !navigator.onLine) { setMsg({ kind: "err", text: "Le code patron ne peut pas être utilisé hors ligne. Reconnectez-vous avant de confirmer." }); return; }
    const loyaltyRaw = String(fd.get("loyaltyTelephone") ?? "").trim(), loyaltyTelephone = loyaltyRaw ? normalizeDzPhone(loyaltyRaw) : undefined;
    if (loyaltyRaw && !loyaltyTelephone) { setMsg({kind:"err",text:"Téléphone fidélité invalide (05/06/07… ou +213…)."}); return; }
    const splitDetail = String(fd.get("paiementMixteDetail") ?? "").trim();
    const discountRaw = Number(String(fd.get("discountDa") ?? fd.get("remiseAntiGaspiDa") ?? "0"));
    const discountDa = Number.isFinite(discountRaw) && discountRaw > 0 ? Math.round(discountRaw * 100) / 100 : undefined;
    const emballageRaw = Number(String(fd.get("packagingDa") ?? fd.get("emballageDa") ?? "0"));
    const emballageDa = Number.isFinite(emballageRaw) && emballageRaw > 0 ? Math.round(emballageRaw * 100) / 100 : undefined;
    const emballageLibelleRaw = String(fd.get("packagingLabel") ?? fd.get("emballageLibelle") ?? "").trim();
    const paiementsDetailRaw = String(fd.get("splitPaymentJson") ?? fd.get("paiementsDetailJson") ?? "").trim();
    let paiementsDetail: { mode: string; amountDa: number }[] | undefined;
    if (paiementsDetailRaw) {
      try {
        const parsed = JSON.parse(paiementsDetailRaw);
        if (Array.isArray(parsed) && parsed.length > 0 && parsed.length <= 4) {
          paiementsDetail = parsed
            .map((p) => ({ mode: String(p?.mode ?? ""), amountDa: Number(p?.amountDa) }))
            .filter((p) => p.mode && Number.isFinite(p.amountDa) && p.amountDa > 0);
          if (paiementsDetail.length === 0) paiementsDetail = undefined;
        }
      } catch { paiementsDetail = undefined; }
    }
    // Le résumé lisible du mixte découle du JSON persisté : un seul champ
    // caché côté composer, un libellé reconstruit ici.
    const splitSummary =
      splitDetail ||
      (paiementsDetail && paiementsDetail.length > 0
        ? summarizeSplitPayment(paiementsDetail as { mode: PaymentMode; amountDa: number }[])
        : "");
    if (role === "vendeur" && creditMode && !navigator.onLine && !regularCustomers.some(c => c.telephone?.replace(/\D/g, "").slice(-9) === creditTelephone.replace(/\D/g, "").slice(-9))) { setMsg({ kind: "err", text: "Client non enregistré : reconnectez-vous et demandez le PIN patron pour le crédit." }); return; }
    const fingerprint = ownerPin ? JSON.stringify([siteId, lignes, modePaiement, creditMode, creditNom, creditTelephone, creditType, discountDa, emballageDa, emballageLibelleRaw, paiementsDetail, loyaltyTelephone]) : "";
    const ticket = ownerPin && pinTicket.current?.fingerprint === fingerprint ? pinTicket.current.id : crypto.randomUUID();
    if (ownerPin) pinTicket.current = { fingerprint, id: ticket };
    const sale = createQueuedCartSale({
      ticket,
      siteId,
      siteLabel,
      lignes,
      dateVenteOriginale: !navigator.onLine ? dateAlgiersIso() : undefined,
      // Un paiement mixte se synchronise sous « especes » (contrainte SQL
      // ventes_mode_paiement_valid) ; le détail reste attaché au ticket.
      modePaiement: splitSummary ? "especes" : modePaiement,
      ...(splitSummary ? { splitDetail: splitSummary } : {}),
      ...(discountDa ? { discountDa } : {}),
      ...(emballageDa ? { emballageDa, packagingDa: emballageDa } : {}),
      ...(String(fd.get("packagingId") ?? "").trim() ? { packagingId: String(fd.get("packagingId")) } : {}),
      ...(emballageLibelleRaw ? { emballageLibelle: emballageLibelleRaw, packagingLabel: emballageLibelleRaw } : {}),
      ...(paiementsDetail ? { paiementsDetail, splitPaymentJson: JSON.stringify(paiementsDetail) } : {}),
      loyaltyTelephone: loyaltyTelephone ?? undefined,
      ...(creditMode ? {credit:{nomDebiteur:creditNom,telephone:creditTelephone,typeCompte:creditType}} : {}),
    });

    lock.current = true;
    startTransition(async () => {
      let stored = false;
      try {
        await store.transact(async (queue) => {
          const current = queue.read();
          if (guide && current.length > 0) throw new Error("Synchronisez d'abord les tickets en attente.");
          if (!ownerPin) { queue.write(enqueueSale(current, sale)); stored = true; }
          setMsg({ kind: "info", text: ownerPin ? "Vérification du code et synchronisation en ligne…" : "Ticket conservé localement — synchronisation…" });
          const { status, state } = await trySync(sale, ownerPin);
          if (status === "ok" || status === "dup") {
            // Chaque retrait est persistant immédiatement, sous le même verrou.
            if (!ownerPin) queue.write(removeSale(queue.read(), sale.ticket));
            if (ownerPin) pinTicket.current = null;
            window.dispatchEvent(new Event("patisgest-suite-refresh"));
            const ticket = ticketVente(state, sale);
            if (ticket) {
              if (creditMode) {
                ticket.modePaiement = "À crédit (Carnet)";
                ticket.creditNom = creditNom;
              }
              setLastSale(ticket);
            }
            setMsg({ kind: "ok", text: status === "dup" ? "Ticket déjà enregistré." :
              creditMode
                ? `Ticket noté au carnet de ${creditNom} (${Math.round(state.totalTTC ?? 0)} DA à encaisser).`
                : (state.manquant ?? 0) > 0
                  ? `Ticket enregistré (${lignes.length} produit(s), ${PAYMENT_MODE_LABELS[modePaiement]}). Stock manquant : ${quantite(state.manquant ?? 0)}.`
                  : `Ticket enregistré (${lignes.length} produit(s), ${PAYMENT_MODE_LABELS[modePaiement]}).` });
          } else if (status === "auth") {
            setAuthExpired(true);
            setMsg({kind:"err",text:"Session expirée : ticket conservé sur cet appareil. Reconnectez-vous pour le synchroniser."});
          } else if (status === "network") {
            setMsg({ kind: "info", text: ownerPin ? "Résultat inconnu : aucun code n’a été stocké. Vérifiez l’historique, puis réessayez avec le même ticket et le code si nécessaire." : "Résultat inconnu : ticket conservé localement. Vérifiez puis synchronisez avec le même compte au retour du réseau." });
          } else {
            setMsg({ kind: "err", text: `${state.erreur ?? "Vente refusée."}${ownerPin ? " Aucun code n’a été conservé. Corrigez le ticket avant de réessayer." : " Ticket conservé en attente de vérification."}` });
          }
        });
      } catch (err) {
        setMsg({ kind: "err", text: stored
          ? "Mise à jour locale impossible après l'envoi. Le résultat peut être enregistré : vérifiez l'historique et la file avant de réessayer."
          : `Vente non envoyée : ${err instanceof Error ? err.message : "stockage local indisponible."}` });
      } finally {
        // Dès qu'un ticket est durable, ne pas conserver le panier prérempli :
        // une nouvelle soumission générerait un autre UUID pour la même vente.
        if (stored || (ownerPin && pinTicket.current === null)) {
          formulaire.reset();
          setCartResetKey((k) => k + 1);
        }
        lock.current = false;
      }
    });
  }

  const syncAll = useCallback(() => {
    if (lock.current || queueState.error) return;
    const currentQueued = store.getSnapshot().sales;
    if (currentQueued.length === 0) return;
    lock.current = true;
    setMsg({ kind: "info", text: `Synchronisation de ${currentQueued.length} ticket(s)…` });
    startTransition(async () => {
      try {
        await store.transact(async (queue) => {
          let ok = 0, dup = 0;
          const errs: string[] = [];
          let stopped = false;
          let sessionExpired = false;
          let firstOk: VenteAffichee | null = null;
          for (const sale of queue.read()) {
            const { status, state } = await trySync(sale);
            if (status === "auth") { sessionExpired = true; break; }
            if (status === "network") { stopped = true; break; }
            if (status === "ok" || status === "dup") {
              queue.write(removeSale(queue.read(), sale.ticket));
              window.dispatchEvent(new Event("patisgest-suite-refresh"));
              if (status === "ok") ok++; else dup++;
              firstOk ??= ticketVente(state, sale);
            } else {
              // Un refus ne prouve pas qu'un ancien envoi ambigu n'a pas abouti.
              errs.push(`${queuedSaleSummary(sale)} : ${state.erreur ?? "refusé"}`);
            }
          }
          if (firstOk) setLastSale(firstOk);
          if (sessionExpired) {setAuthExpired(true);setMsg({kind:"err",text:"Session expirée : vos tickets hors-ligne sont conservés. Reconnectez-vous pour terminer la synchronisation."});return;}
          setAuthExpired(false);
          const parts: string[] = [];
          if (ok) parts.push(`${ok} synchronisé(s)`);
          if (dup) parts.push(`${dup} déjà enregistré(s)`);
          if (errs.length) parts.push(`${errs.length} refusé(s), conservés : ${errs.join(" ; ")}`);
          if (stopped) parts.push("résultat inconnu — le reste demeure en file");
          setMsg({ kind: errs.length ? "err" : stopped ? "info" : "ok", text: parts.join(" · ") || "File vide." });
        });
      } catch {
        setMsg({ kind: "err", text: "Synchronisation interrompue ou stockage indisponible. Vérifiez l'historique et la file avant de reprendre." });
      } finally { lock.current = false; }
    });
  }, [queueState.error, store, trySync, ticketVente]);

  useEffect(() => { autoSync.current = syncAll; });
  useEffect(() => {
    if (guide || !online || queued.length === 0) { autoAttempted.current = false; return; }
    if (!autoAttempted.current) { autoAttempted.current = true; const timer=window.setTimeout(()=>autoSync.current(),150); return()=>window.clearTimeout(timer); }
  }, [online, queued.length, store, guide]);
  useEffect(()=>{if(guide)return;const onOnline=()=>{if(!queueState.error && store.getSnapshot().sales.length>0) syncAll();};window.addEventListener("online",onOnline);return()=>window.removeEventListener("online",onOnline);},[guide,queueState.error,store,syncAll]);

  function retirerTicket(ticket: string) {
    if (lock.current) return;
    // La confirmation est rendue dans le DOM (ConfirmDialog) : `window.confirm`
    // est bloqué en PWA/kiosque et laisserait la file locale sans issue.
    setTicketARetirer(ticket);
  }

  function confirmerRetraitTicket() {
    const ticket = ticketARetirer;
    setTicketARetirer(null);
    if (!ticket || lock.current) return;
    lock.current = true;
    startTransition(async () => {
      try {
        await store.transact(async (queue) => { queue.write(removeSale(queue.read(), ticket)); });
        setMsg({ kind: "info", text: "Ticket retiré de la file locale uniquement. Vérifiez l'historique de caisse." });
      } catch { setMsg({ kind: "err", text: "Retrait impossible : la file n'a pas été modifiée." }); }
      finally { lock.current = false; }
    });
  }

  if (guideTermine && !lastSale && !msg && queued.length === 0 && !queueState.error && !queueState.legacy) return null;

  const produit = (
    <label className={label}>
      Produit
      <select name="articleId" required className={champGuide} disabled={articles.length === 0}>
        <option value="">Choisir un produit</option>
        {articles.map((a) => (
          <option key={a.id} value={a.id}>
            {a.label}
          </option>
        ))}
      </select>
    </label>
  );
  const site = (
    <label className={label}>
      Site
      <select name="siteId" required className={champGuide} defaultValue={siteCaisse(sites)}>
        {sites.map((s) => (
          <option key={s.id} value={s.id}>
            {s.label}
          </option>
        ))}
      </select>
    </label>
  );
  const quantiteGuide = (
    <label className={`${label} max-w-xs`}>
      Quantité
      <input
        name="qte"
        type="number"
        min={0.0001}
        max={100_000_000}
        step="any"
        required
        defaultValue={1}
        className={champGuide}
      />
    </label>
  );

  return (
    <div className="pg-stack">
      {!guideTermine &&
        (guide ? (
          <FormulaireGuide
            onSubmit={onSubmit}
            pending={pending}
            valider="Encaisser"
            indisponible={!articles.length || !sites.length || queued.length > 0 || !!queueState.error}
            groupes={[
              {
                nom: "Produit et site",
                titre: "Que vendez-vous ?",
                contenu: <div className="grid gap-3 sm:grid-cols-2">{produit}{site}</div>,
              },
              {
                nom: "Quantité",
                titre: "Quelle quantité vendez-vous ?",
                aide: "Enregistrez uniquement une vente réellement encaissée.",
                contenu: quantiteGuide,
              },
            ]}
          />
        ) : (
          <SaleComposer
            key={`${queueIdentity.clientId}:${queueIdentity.authUserId}:${cartResetKey}`}
            articles={articles}
            sites={sites}
            stock={stock}
            expiredStock={expiredStock}
            scopeKey={queueIdentity.clientId}
            canProduce={canProduce}
            role={role}
            maxVendorDiscountPct={maxVendorDiscountPct}
            regularCustomers={regularCustomers}
            onSubmit={onSubmit}
            busy={pending || !!queueState.error}
            status={
              !online ? (
                <span className="pg-badge" data-tone="warning">Hors ligne</span>
              ) : queued.length > 0 ? (
                <span className="pg-badge" data-tone="warning">{queued.length} en attente</span>
              ) : undefined
            }
          />
        ))}
      {authExpired && <div role="alert" className="pg-notice flex flex-wrap items-center justify-between gap-3" data-kind="error"><span>Session expirée : vos ventes hors-ligne sont conservées sur cet appareil.</span><Link href="/connexion" className="pg-button text-xs">Se reconnecter pour synchroniser</Link></div>}
      {devicePendingTotal > 0 && <Notice kind="warning"><strong>{devicePendingTotal} vente(s) en attente sur cet appareil.</strong>{otherCashiersPending>0 ? ` ${otherCashiersPending} ticket(s) d’un autre caissier : faites-le se reconnecter avant la clôture.` : " Synchronisation au retour du réseau ou via le bouton ci-dessous."}</Notice>}
      {unreadableDeviceQueues > 0 && <Notice kind="error">{unreadableDeviceQueues} file(s) illisible(s) sur cet appareil. Ne videz pas le navigateur avant vérification.</Notice>}
      {!online && <Notice kind="warning">La vente n’est pas confirmée tant que le serveur ne l’a pas acceptée. Les prix affichés sont conservés pour la reprise ; un écart nécessite la validation du patron.</Notice>}
      {queueState.error && <Notice kind="error">{queueState.error}</Notice>}
      {queueState.legacy && <Notice kind="warning">Une ancienne file non attribuée à un compte existe sur cet appareil. Elle n’est ni effacée ni synchronisée automatiquement. Faites vérifier son contenu avant toute reprise.</Notice>}
      {msg && (
        <Notice kind={msg.kind === "err" ? "error" : msg.kind === "ok" ? "success" : "info"}>
          {msg.text}
        </Notice>
      )}

      {queued.length > 0 && (
        <div className="pg-card pg-card-pad">
          <div className="pg-card-head">
            <div>
              <h3>Tickets hors-ligne à synchroniser · {queued.length}</h3>
              <p className="pg-help">Les tickets refusés restent en attente. Vérifiez l’historique avant de retirer un ticket ; le stockage du navigateur n’est pas une sauvegarde.</p>
            </div>
            <button
              type="button"
              onClick={syncAll}
              disabled={pending}
              className="pg-button"
            >
              Synchroniser maintenant
            </button>
          </div>
          <ul className="pg-simple-list">
            {queued.map((s) => (
              <li key={s.ticket} className="pg-list-between">
                <span>
                  <strong>{queuedSaleSummary(s)}</strong> · {s.siteLabel} · réf. {s.ticket}
                  {s.modePaiement && ` · ${libelleModePaiement(s.modePaiement)}`}
                </span>
                <span className="pg-muted">
                  {new Date(s.queuedAt).toLocaleTimeString("fr-FR", {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                  {" "}<button type="button" className="pg-button pg-button-secondary" disabled={pending} onClick={() => retirerTicket(s.ticket)}>Retirer après vérification</button>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {lastSale && (
        <SaleTicket
          scopeKey={queueIdentity.clientId}
          data={{
            numero: lastSale.numero,
            articleLabel: lastSale.articleLabel,
            siteLabel: lastSale.siteLabel,
            qte: lastSale.qte,
            lines: lastSale.lines,
            modePaiement: lastSale.modePaiement,
            totalHT: lastSale.totalHT ?? 0,
            totalTTC: lastSale.totalTTC ?? 0,
            timbreFiscalDa: lastSale.timbreFiscalDa,
            discountDa: lastSale.discountDa,
            packagingDa: lastSale.packagingDa,
            packagingLabel: lastSale.packagingLabel,
            splitDetails: lastSale.splitDetails,
            lots: lastSale.lots ?? [],
            at: lastSale.at,
            etablissement: lastSale.etablissement,
            scopeKey: queueIdentity.clientId,
          }}
        />
      )}
      <ConfirmDialog
        open={ticketARetirer !== null}
        destructif
        titre="Retirer ce ticket de la file locale ?"
        message="Vérifiez d’abord l’historique de caisse : le ticket peut déjà être enregistré côté serveur. Ce retrait ne touche que la file locale du poste."
        libelleConfirmer="Retirer de la file"
        libelleAnnuler="Garder la file"
        onConfirm={confirmerRetraitTicket}
        onCancel={() => setTicketARetirer(null)}
      />
    </div>
  );
}
