"use client";

import { useState, useSyncExternalStore, type FormEvent } from "react";
import { DEMO_CREDITS_KEY_PREFIX, starterDemoCredits, type CreditAccountType, type CreditEntry } from "@/lib/credits";
import { DEMO_SITES, demoLots, demoProducts, demoSales } from "@/lib/demo-workspace";
import { isSellableInCashier } from "@/lib/recipe-linkage";
import { addAvoir, deleteAvoir, sellCart, updateAvoir } from "@/lib/patisgest-store";
import { commitLocalBatch } from "@/lib/local-batch";
import { applyLoyaltyPurchase, CRM_KEY_PREFIX, CRM_EVENT, normalizeDzPhone, type CustomerCrmRecord } from "@/lib/suite-pro-dz";
import { isPaymentMode, PAYMENT_MODE_LABELS, summarizeSplitPayment, type PaymentMode } from "@/lib/pos-cart";
import { jourLocal, quantite, stockParSite, stockPerimeParSite } from "@/lib/workspace-data";
import { useDemoWorkspace } from "./demo-workspace";
import AvoirForm from "./avoir-form";
import CreditsWorkspace from "./credits-workspace";
import SaleComposer from "./sale-composer";
import SaleHistory from "./sale-history";
import DrawerCashOutsBar from "./drawer-cashouts-bar";
import { B2bQuickDeliveryComposer } from "./b2b-wholesaler-ledger";
import SignedTransferSlipsPanel from "./signed-transfer-slips-panel";
import SaleTicket, { type SaleTicketData } from "./sale-ticket";
import { ZImportOperations } from "./z-import-operations";
import { Disclosure, Notice } from "./workspace-ui";
import type { Etablissement } from "@/lib/etablissement";

const DEMO_ETABLISSEMENT_KEY = "patisgest.demo_etablissement.v1";

const boutique = DEMO_SITES.filter((s) => s.id === "Boutique");

export default function DemoCaisse({
  dashboard = false,
  canEdit = false,
  canManageCreditsAdmin = true,
  shop = "Maison Amande",
}: {
  dashboard?: boolean;
  canEdit?: boolean;
  canManageCreditsAdmin?: boolean;
  shop?: string;
}) {
  const { data, save } = useDemoWorkspace();
  const [feedback, setFeedback] = useState<{ message: string; kind: "error" | "success" | "warning" } | null>(null);
  const [ticket, setTicket] = useState<SaleTicketData | null>(null);
  const [cartResetKey, setCartResetKey] = useState(0);
  const etabRaw = useSyncExternalStore(
    (cb) => {
      window.addEventListener("storage", cb);
      window.addEventListener("patisgest-demo-etablissement", cb);
      return () => {
        window.removeEventListener("storage", cb);
        window.removeEventListener("patisgest-demo-etablissement", cb);
      };
    },
    () => {
      try {
        return window.localStorage.getItem(DEMO_ETABLISSEMENT_KEY) ?? "";
      } catch {
        return "";
      }
    },
    () => "",
  );
  const demoEtab: Etablissement = (() => {
    const fallback: Etablissement = { nom: shop, adresse: null, telephone: null, nif: null, nis: null, rc: null };
    if (!etabRaw) return fallback;
    try {
      const parsed = JSON.parse(etabRaw) as Partial<Etablissement>;
      return {
        nom: parsed.nom?.trim() || shop,
        adresse: parsed.adresse ?? null,
        telephone: parsed.telephone ?? null,
        nif: parsed.nif ?? null,
        nis: parsed.nis ?? null,
        rc: parsed.rc ?? null,
      };
    } catch {
      return fallback;
    }
  })();
  if (!data) return <p role="status" className="pg-muted">Chargement des produits…</p>;

  const lots = demoLots(data);
  const today = jourLocal();
  const stockBySite = stockParSite(lots, today);
  const boutiqueStock = stockBySite["Boutique"] ?? {};
  const recipeProductIds = new Set(data.recipes.map((r) => r.productId));
  // Caisse : produits maison issus des recettes + achats-revente (ex : Baklawa en boîte de 20 kg),
  // dès qu'ils sont en stock boutique. Les produits maison sans recette restent masqués.
  const articles = demoProducts(data).filter(
    (a) =>
      isSellableInCashier({ ...a, niveau: "produit" }, recipeProductIds, boutiqueStock[a.id] ?? 0) &&
      (boutiqueStock[a.id] ?? 0) > 0,
  );

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!data) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const modeRaw = String(fields.get("modePaiement") ?? "especes");
    const modePaiement: PaymentMode = isPaymentMode(modeRaw) ? modeRaw : "especes";
    const creditMode = String(fields.get("creditMode") ?? "0") === "1";
    const splitDetail = String(fields.get("paiementMixteDetail") ?? "").trim();
    const splitRaw = String(fields.get("paiementsDetailJson") ?? fields.get("splitPaymentJson") ?? "").trim();
    const splitParts = splitRaw ? JSON.parse(splitRaw) as { mode: string; amountDa: number }[] : undefined;
    if (splitParts && (!Array.isArray(splitParts) || splitParts.some(p => !p || typeof p.mode !== "string" || typeof p.amountDa !== "number"))) throw new Error("Paiement mixte illisible.");
    const discountRaw = Number(String(fields.get("remiseAntiGaspiDa") ?? fields.get("discountDa") ?? "0"));
    const discountDa = Number.isFinite(discountRaw) && discountRaw > 0 ? Math.round(discountRaw * 100) / 100 : 0;
    const packagingRaw = Number(String(fields.get("packagingDa") ?? fields.get("emballageDa") ?? "0"));
    const packagingDa = Number.isFinite(packagingRaw) && packagingRaw > 0 ? Math.round(packagingRaw * 100) / 100 : 0;
    const packagingLabel = String(fields.get("packagingLabel") ?? fields.get("emballageLibelle") ?? "").trim();
    const creditNom = String(fields.get("creditNom") ?? "").trim();
    const creditTelephone = String(fields.get("creditTelephone") ?? "").trim();
    const creditType = (String(fields.get("creditType") ?? "particulier") === "cafe_entreprise"
      ? "cafe_entreprise"
      : "particulier") as CreditAccountType;
    if (creditMode && !creditNom) {
      setFeedback({ kind: "error", message: "Entrez le nom du client ou du café pour noter au carnet." });
      return;
    }
    try {
      const rawJson = String(fields.get("lignesJson") ?? "").trim();
      const parsed = rawJson
        ? (JSON.parse(rawJson) as { articleId: string; qte: number }[])
        : [{ articleId: String(fields.get("articleId") ?? ""), qte: Number(fields.get("qte")) }];
      const items = parsed.map((p) => ({ articleId: p.articleId, qty: Number(p.qte) }));
      const next = sellCart(data, items, { modePaiement, discountDa, packagingDa, packagingLabel, ...(splitParts && !creditMode ? { paiementsDetail: splitParts } : {}), venteACredit: creditMode });
      const sale = next.sales[0];
      const splitLabel = splitParts && !creditMode ? summarizeSplitPayment(splitParts) : splitDetail;
      const byId = new Map(articles.map((a) => [a.id, a]));
      const lines = (sale.lines ?? []).map((l) => {
        const art = byId.get(l.articleId);
        return {
          label: art?.label ?? l.articleId,
          qty: l.qty,
          unit: art?.unit,
          unitTTC: Math.round(l.unitPriceHT * (1 + l.vatPercent / 100) * 100) / 100,
          totalTTC: l.totalTTC,
        };
      });
      const loyaltyRaw = String(fields.get("loyaltyTelephone") ?? "").trim();
      const loyaltyPhone = loyaltyRaw ? normalizeDzPhone(loyaltyRaw) : null;
      if (loyaltyRaw && !loyaltyPhone) throw new Error("Téléphone fidélité invalide.");
      const writes: {key:string;value:unknown}[] = [];
      if (creditMode) {
        const key = `${DEMO_CREDITS_KEY_PREFIX}demo`, raw = localStorage.getItem(key);
        const list: CreditEntry[] = raw ? JSON.parse(raw) : starterDemoCredits(today);
        if (!Array.isArray(list)) throw new Error("Carnet local illisible : aucune vente ni dette créée.");
        const entry: CreditEntry = { id: sale.id, nomDebiteur:creditNom, telephone:creditTelephone, typeCompte:creditType, montantTotalDa:sale.totalTTC, montantRegleDa:0, dateEcheance:null, note:`Caisse ${sale.numero ?? ""}`, statut:"ouvert", reglements:[],createdAt:new Date().toISOString() };
        writes.push({key,value:[entry,...list]});
      }
      if (loyaltyPhone) {
        const key = `${CRM_KEY_PREFIX}demo`, raw = localStorage.getItem(key);
        const clients: CustomerCrmRecord[] = raw ? JSON.parse(raw) : [];
        if (!Array.isArray(clients)) throw new Error("CRM local illisible : vente non enregistrée.");
        const previous = clients.find(c => normalizeDzPhone(c.telephone) === loyaltyPhone) ?? { id:crypto.randomUUID(),nom:creditNom || "Client boutique",telephone:loyaltyPhone,visites:0,totalDepenseDa:0,points:0 };
        const updated = applyLoyaltyPurchase(previous,sale.totalTTC,today);
        writes.push({key,value:[updated,...clients.filter(c=>c.id!==previous.id)]});
      }
      commitLocalBatch(localStorage,writes,() => save(next));
      if (creditMode) window.dispatchEvent(new Event("patisgest-credits-updated"));
      if (loyaltyPhone) window.dispatchEvent(new Event(CRM_EVENT));
      setTicket({
        numero: sale.numero,
        articleLabel: lines[0]?.label ?? "Ticket",
        siteLabel: "Boutique",
        qte: sale.qty,
        lines,
        modePaiement: creditMode
          ? "À crédit (Carnet)"
          : splitLabel
            ? `Paiement mixte · ${splitLabel}`
            : modePaiement,
        totalHT: sale.totalHT,
        totalTTC: sale.totalTTC,
        timbreFiscalDa: sale.timbreFiscalDa,
        discountDa: sale.discountDa,
        packagingDa: sale.packagingDa,
        packagingLabel: sale.packagingLabel,
        splitDetails: splitLabel || undefined,
        lots: sale.lots,
        at: new Date().toISOString(),
        demo: true,
        etablissement: demoEtab,
      });
      setFeedback(
        creditMode
          ? {
              kind: "success",
              message: `Ticket noté au carnet de ${creditNom} (${Math.round(sale.totalTTC)} DA à encaisser).`,
            }
          : sale.missing > 0
            ? {
                kind: "warning",
                message: `Ticket d’essai enregistré (${lines.length} produit${lines.length > 1 ? "s" : ""}, ${splitLabel ? `paiement mixte · ${splitLabel}` : PAYMENT_MODE_LABELS[modePaiement]}) · ${quantite(sale.missing)} manquant(s) sur stock éligible.`,
              }
            : {
                kind: "success",
                message: `Ticket d’essai enregistré (${lines.length} produit${lines.length > 1 ? "s" : ""}, ${splitLabel ? `paiement mixte · ${splitLabel}` : PAYMENT_MODE_LABELS[modePaiement]}${discountDa > 0 ? ` · remise anti-gaspi ${Math.round(discountDa)} DA` : ""}).`,
              },
      );
      form.reset();
      setCartResetKey((k) => k + 1);
    } catch (err) {
      setFeedback({ kind: "error", message: err instanceof Error ? err.message : "Vente non enregistrée." });
    }
  }

  return (
    <div className="pg-stack">
      <SaleComposer
        key={cartResetKey}
        articles={articles}
        sites={boutique}
        stock={stockParSite(lots, today)}
        expiredStock={stockPerimeParSite(lots, today)}
        onSubmit={submit}
        canProduce={canEdit}
        demo
      />
      {feedback && <Notice kind={feedback.kind}>{feedback.message}</Notice>}
      {ticket && <SaleTicket data={ticket} />}
      {!dashboard && <DrawerCashOutsBar scopeKey="demo" date={today} mode="demo" />}
      {!dashboard && <B2bQuickDeliveryComposer mode="demo" scopeKey="demo" shop={shop} today={today} compact />}
      {!dashboard && <SignedTransferSlipsPanel receptionOnly />}
      {!dashboard && <SaleHistory sales={demoSales(data)} demo />}
      {!dashboard && (
        <Disclosure
          title="Retour ou avoir client"
          description="Remise en stock, destruction ou échange client avec suivi complet."
          icon="receipt"
          open
        >
          <AvoirForm
            ventes={demoSales(data)}
            sessionMode="demo"
            demoState={data}
            onDemoSave={save}
          />
        </Disclosure>
      )}
      {!dashboard && (
        <Disclosure title="Carnet des crédits" description="Qui doit encore payer, et combien." icon="receipt">
          <CreditsWorkspace mode="demo" scopeKey="demo" shop={shop} today={today} canManageAdmin={canManageCreditsAdmin} />
        </Disclosure>
      )}
      {!dashboard && canEdit && (
        <Disclosure title="Importer un Z de caisse" icon="list">
          <ZImportOperations
            data={data}
            save={save}
            notify={(message) => setFeedback({ message, kind: "success" })}
          />
        </Disclosure>
      )}
    </div>
  );
}
