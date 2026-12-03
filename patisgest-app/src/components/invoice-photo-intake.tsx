"use client";

import Image from "next/image";
import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { receiveLot } from "@/lib/actions-stock";
import { createExpenseBillAction } from "@/lib/actions-charges";
import {
  parseNaturalDeliveryText,
  type AnalyzedDocumentResult,
  type AnalyzedDocumentType,
  type AnalyzedStockItem,
} from "@/lib/document-photo-normalizer";
import {
  parseSupplierInvoiceText,
  type CatalogMatchOption,
  type InvoiceDraftLine,
} from "@/lib/invoice-photo-parser";
import { compressImageFileToDataUrl } from "@/lib/pastry-visuals";
import { dinars, jourLocal } from "@/lib/workspace-data";
import { useLocale } from "./locale-provider";

type ReponseOcr = {
  ok?: boolean;
  text?: string;
  code?: string;
  erreur?: string;
};

type CategorieCharge = "gaz" | "electricite" | "eau" | "loyer" | "autre";

export type DemoExpenseBillInput = {
  date: string;
  category: CategorieCharge;
  provider: string;
  reference: string;
  period: string;
  amountDa: number;
  site: string;
  note?: string;
  source: "photo_ia" | "manuel";
};

const CATEGORIES_CHARGE: { value: CategorieCharge; label: string }[] = [
  { value: "electricite", label: "Électricité (Sonelgaz)" },
  { value: "gaz", label: "Gaz" },
  { value: "eau", label: "Eau (SEAAL / ADE)" },
  { value: "loyer", label: "Loyer" },
  { value: "autre", label: "Autre charge" },
];

function categorieDepuisDocument(type: AnalyzedDocumentType): CategorieCharge {
  if (type === "electricite") return "electricite";
  if (type === "gaz") return "gaz";
  if (type === "eau") return "eau";
  if (type === "loyer") return "loyer";
  return "autre";
}

export type DemoCreateArticle = (nom: string, unite: string) => void;
export type DemoRecordExpense = (bill: DemoExpenseBillInput) => void;

export default function InvoicePhotoIntake({
  mode,
  canReadCosts = true,
  articles,
  sites,
  onDemoReceiveLines,
  onDemoAutoStock,
  onDemoCreateArticle,
  onDemoRecordExpense,
}: {
  mode: "demo" | "supabase";
  canReadCosts?: boolean;
  articles: CatalogMatchOption[];
  sites: { id: string; label: string }[];
  onDemoReceiveLines?: (lines: { articleId: string; site: string; numero: string; qte: number; pu: number }[]) => void;
  onDemoAutoStock?: (lines: { articleId: string; site: string; numero: string; qte: number; pu: number }[]) => void;
  onDemoCreateArticle?: DemoCreateArticle;
  onDemoRecordExpense?: DemoRecordExpense;
}) {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [rawText, setRawText] = useState<string>("");
  const [numeroBon, setNumeroBon] = useState<string>(() => `BON-${new Date().toISOString().slice(5, 10).replace("-", "")}`);
  const [siteId, setSiteId] = useState<string>(sites[0]?.id ?? "Labo");
  const [lines, setLines] = useState<InvoiceDraftLine[]>([]);
  const [feedback, setFeedback] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [ocrPending, setOcrPending] = useState(false);
  const [aiPending, setAiPending] = useState(false);
  const [busy, setBusy] = useState(false);
  const [docType, setDocType] = useState<"livraison" | "charges">("livraison");
  const [naturalText, setNaturalText] = useState("");
  const [pendingArticles, setPendingArticles] = useState<{ nom: string; qty: number; unite: string }[]>([]);
  const [pending, startTransition] = useTransition();
  const { t } = useLocale();

  // Résultat de l'analyse IA d'un document (bon fournisseur ou facture de charge)
  const [analyzed, setAnalyzed] = useState<AnalyzedDocumentResult | null>(null);
  const [modeHint, setModeHint] = useState<"auto" | "fournisseur" | "facture_charge">("auto");

  // Formulaire facture de charge (gaz / électricité / eau / loyer / autre)
  const [billCategory, setBillCategory] = useState<CategorieCharge>("electricite");
  const [billProvider, setBillProvider] = useState("");
  const [billAmountDa, setBillAmountDa] = useState("");
  const [docDate, setDocDate] = useState(() => jourLocal());
  const [invoiceRef, setInvoiceRef] = useState("");
  const [billPeriod, setBillPeriod] = useState("");
  const [billNote, setBillNote] = useState("");

  function ligneVide(): InvoiceDraftLine | null {
    if (articles.length === 0) return null;
    return {
      id: `line-${Date.now()}`,
      rawText: "",
      designation: articles[0].nom,
      articleId: articles[0].id,
      qte: 1,
      puDa: 0,
      matched: true,
    };
  }

  function messagesErreurOcr(): Record<string, string> {
    return {
      missing: t.invoiceOcrError,
      "bad-format": t.invoiceOcrBadFormat,
      "too-large": t.invoiceOcrTooLarge,
      unauthorized: t.invoiceOcrError,
      "no-text": t.invoiceOcrEmpty,
      "ocr-error": t.invoiceOcrError,
    };
  }

  function convertirLignesAnalysees(items: AnalyzedStockItem[]): InvoiceDraftLine[] {
    return items.map((item, idx) => {
      const article = articles.find((a) => a.id === item.articleId);
      return {
        id: `ia-${Date.now()}-${idx}`,
        rawText: item.designation,
        designation: item.designation,
        articleId: article?.id ?? item.articleId ?? "",
        qte: item.quantite,
        puDa: canReadCosts ? item.prixUnitaireDa : 0,
        matched: Boolean(article),
      };
    });
  }

  async function lirePhoto(file: File) {
    setFeedback(null);
    setOcrPending(true);
    try {
      const compressed = await compressImageFileToDataUrl(file, 960, 0.82);
      setPhotoPreview(compressed);
      const blob = await (await fetch(compressed)).blob();
      const formData = new FormData();
      formData.set("image", blob, file.name || "bon-fournisseur.jpg");

      const reponse = await fetch("/api/invoice-ocr", {
        method: "POST",
        body: formData,
        cache: "no-store",
      });
      const donnees = (await reponse.json().catch(() => ({}))) as ReponseOcr;
      if (!reponse.ok || donnees.ok !== true) {
        const code = typeof donnees.code === "string" ? donnees.code : "ocr-error";
        setFeedback({
          kind: "error",
          text: messagesErreurOcr()[code] ?? t.invoiceOcrError,
        });
        return;
      }

      const texte = typeof donnees.text === "string" ? donnees.text : "";
      if (!texte.trim()) {
        setFeedback({ kind: "error", text: t.invoiceOcrEmpty });
        return;
      }
      setRawText(texte);
      const parsed = parseSupplierInvoiceText(texte, articles, { ocr: true });
      if (parsed.length > 0) setLines(parsed);
      setFeedback({
        kind: "success",
        text: t.invoiceOcrSuccess.replace(/\{n\}|\{عدد\}/u, String(parsed.length)),
      });
    } catch {
      setFeedback({ kind: "error", text: t.invoiceOcrError });
    } finally {
      setOcrPending(false);
    }
  }

  /** Analyse IA Gemini Vision : bon fournisseur OU facture de charge. */
  async function analyserPhotoIA(file: File) {
    setFeedback(null);
    setAiPending(true);
    try {
      const compressed = await compressImageFileToDataUrl(file, 1280, 0.85);
      setPhotoPreview(compressed);
      const blob = await (await fetch(compressed)).blob();
      const fd = new FormData();
      fd.set("photo", blob, file.name || "document.jpg");
      fd.set("modeHint", modeHint);
      if (modeHint === "fournisseur") fd.set("documentType", "livraison");
      if (modeHint === "facture_charge") fd.set("documentType", billCategory);
      fd.set(
        "catalog",
        JSON.stringify(articles.slice(0, 150).map((a) => ({ id: a.id, nom: a.nom, unite: a.unite }))),
      );
      const reponse = await fetch("/api/analyze-document-photo", {
        method: "POST",
        body: fd,
        cache: "no-store",
      });
      const donnees = (await reponse.json().catch(() => ({}))) as {
        result?: AnalyzedDocumentResult;
        erreur?: string;
      };
      if (!reponse.ok || !donnees.result) {
        setFeedback({
          kind: "error",
          text: donnees.erreur ?? "Analyse IA impossible pour cette photo. Utilisez la saisie rapide.",
        });
        return;
      }
      const resultat = donnees.result;
      setAnalyzed(resultat);
      if (resultat.date) setDocDate(resultat.date);
      if (resultat.reference) setInvoiceRef(resultat.reference);
      if (resultat.period) setBillPeriod(resultat.period);
      if (resultat.summary) {
        setFeedback({ kind: "success", text: resultat.summary });
      }

      if (resultat.documentType === "fournisseur") {
        setDocType("livraison");
        const converties = convertirLignesAnalysees(resultat.items);
        if (converties.length > 0) setLines(converties);
        setPendingArticles(
          resultat.items
            .filter((item) => !item.matched)
            .map((item) => ({ nom: item.designation, qty: item.quantite, unite: item.unite })),
        );
        setFeedback({
          kind: "success",
          text:
            resultat.summary ||
            `${converties.length} produit(s) détecté(s) sur le bon fournisseur. Vérifiez puis validez l'entrée en stock.`,
        });
      } else {
        setDocType("charges");
        setBillCategory(categorieDepuisDocument(resultat.documentType));
        setBillProvider(resultat.supplierOrProvider);
        setBillAmountDa(resultat.totalDa > 0 ? String(resultat.totalDa) : "");
      }
    } catch {
      setFeedback({
        kind: "error",
        text: "Analyse IA momentanément impossible. Réessayez ou utilisez la saisie rapide.",
      });
    } finally {
      setAiPending(false);
    }
  }

  async function onPickPhoto(file: File | undefined) {
    if (!file) return;
    setPhotoFile(file);
    setSelectedFile(file);
    if (lines.length === 0 && articles.length > 0) {
      const vide = ligneVide();
      if (vide) setLines([vide]);
    }
    await lirePhoto(file);
  }

  function relancerLecture() {
    if (photoFile && !ocrPending) void lirePhoto(photoFile);
  }

  function relancerAnalyseIA() {
    const file = selectedFile ?? photoFile;
    if (file && !aiPending) void analyserPhotoIA(file);
  }

  function analyzeText() {
    setFeedback(null);
    if (!rawText.trim()) {
      setFeedback({ kind: "error", text: "Collez ou tapez d’abord les lignes du bon (ex: Farine 25 95)." });
      return;
    }
    const parsed = parseSupplierInvoiceText(rawText, articles);
    if (parsed.length > 0) {
      setLines(parsed);
      return;
    }
    const naturel = parseNaturalDeliveryText(rawText);
    const converties = convertirLignesAnalysees(naturel);
    setLines(converties);
  }

  /** Saisie en langage naturel avec rapprochement du catalogue. */
  function parseNatural() {
    setFeedback(null);
    if (!naturalText.trim()) {
      setFeedback({ kind: "error", text: "Tapez d’abord une saisie comme « 20kg de farine, 50kg de miel »." });
      return;
    }
    const parsed = parseNaturalDeliveryText(
      naturalText,
      articles.map((a) => ({ id: a.id, nom: a.nom, unite: a.unite })),
    );
    if (parsed.length === 0) {
      setFeedback({ kind: "error", text: "Aucune quantité comprise : utilisez le format « 20kg de farine »." });
      return;
    }
    const matched = parsed.filter((item) => item.matchedArticleId);
    const missing = parsed.filter((item) => !item.matchedArticleId);
    setPendingArticles(missing.map((item) => ({ nom: item.nom, qty: item.qty, unite: item.unite })));
    setLines((prev) => {
      const next = [...prev];
      for (const item of matched) {
        next.push({
          id: `line-${Date.now()}-${next.length}`,
          rawText: naturalText,
          designation: item.nom,
          articleId: item.matchedArticleId ?? "",
          qte: item.qty,
          puDa: 0,
          matched: true,
        });
      }
      return next;
    });
    setFeedback({
      kind: "success",
      text: `${matched.length} article(s) reconnu(s)${missing.length ? ` · ${missing.length} à créer au stock` : ""}.`,
    });
  }

  function addEmptyLine() {
    if (articles.length === 0) return;
    setLines((prev) => {
      const vide = ligneVide();
      return vide ? [...prev, { ...vide, id: `line-${Date.now()}-${prev.length}` }] : prev;
    });
  }

  async function enregistrerLignesSupabase(valid: InvoiceDraftLine[]) {
    let okCount = 0;
    for (let i = 0; i < valid.length; i++) {
      const l = valid[i];
      const fd = new FormData();
      fd.set("articleId", l.articleId);
      fd.set("siteId", siteId);
      fd.set("numero", valid.length > 1 ? `${numeroBon.trim() || `BON-${Date.now()}`}-${i + 1}` : numeroBon.trim() || `BON-${Date.now()}`);
      fd.set("qte", String(l.qte));
      fd.set("pu", String(l.puDa));
      const res = await receiveLot({}, fd);
      if (res.erreur) {
        setFeedback({
          kind: "error",
          text: `Erreur sur ligne ${i + 1} (${okCount} enregistrée(s)) : ${res.erreur}`,
        });
        return false;
      }
      okCount++;
    }
    return true;
  }

  function validateAllIntoStock() {
    setFeedback(null);
    const valid = lines.filter((l) => l.articleId && l.qte > 0 && l.puDa >= 0);
    if (valid.length === 0) {
      setFeedback({ kind: "error", text: "Ajoutez au moins une ligne valide avant de confirmer l’entrée en stock." });
      return;
    }
    const cleanRef = numeroBon.trim() || `BON-${Date.now()}`;

    if (mode === "demo") {
      onDemoReceiveLines?.(
        valid.map((l, idx) => ({
          articleId: l.articleId,
          site: siteId,
          numero: valid.length > 1 ? `${cleanRef}-${idx + 1}` : cleanRef,
          qte: l.qte,
          pu: l.puDa,
        })),
      );
      setLines([]);
      setRawText("");
      setFeedback({
        kind: "success",
        text: `${valid.length} ligne(s) validée(s) et entrée(s) en stock !`,
      });
      return;
    }

    startTransition(async () => {
      const ok = await enregistrerLignesSupabase(valid);
      if (!ok) return;
      setLines([]);
      setRawText("");
      setFeedback({
        kind: "success",
        text: `${valid.length} article(s) validé(s) et ajouté(s) au stock Supabase ✓`,
      });
      router.refresh();
    });
  }

  /** Validation explicite des lignes détectées par l'IA (bon fournisseur). */
  async function validateStockEntries() {
    setFeedback(null);
    const valid = lines.filter((l) => l.articleId && l.qte > 0 && l.puDa >= 0);
    if (valid.length === 0) {
      setFeedback({ kind: "error", text: "Aucune ligne produit valide à enregistrer en stock." });
      return;
    }
    const cleanRef = numeroBon.trim() || `BON-${Date.now()}`;
    const payload = valid.map((l, idx) => ({
      articleId: l.articleId,
      site: siteId,
      numero: valid.length > 1 ? `${cleanRef}-${idx + 1}` : cleanRef,
      qte: l.qte,
      pu: l.puDa,
    }));

    if (mode === "demo") {
      (onDemoAutoStock ?? onDemoReceiveLines)?.(payload);
      setLines([]);
      setFeedback({
        kind: "success",
        text: `${payload.length} produit(s) entré(s) en stock local.`,
      });
      return;
    }

    setBusy(true);
    try {
      const ok = await enregistrerLignesSupabase(valid);
      if (!ok) return;
      setLines([]);
      setAnalyzed(null);
      setFeedback({
        kind: "success",
        text: `${payload.length} produit(s) validé(s) et ajouté(s) au stock Supabase ✓`,
      });
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  /** Validation explicite d'une facture de charge détectée par l'IA. */
  async function validateExpenseBill() {
    const amount = Number(billAmountDa);
    if (!billProvider.trim() || !Number.isFinite(amount) || amount <= 0) {
      setFeedback({ kind: "error", text: "Indiquez l’organisme (ex: Sonelgaz) et un montant en DA positif." });
      return;
    }
    if (onDemoRecordExpense) {
      onDemoRecordExpense({
        date: docDate,
        category: billCategory,
        provider: billProvider.trim(),
        reference: invoiceRef.trim(),
        period: billPeriod.trim(),
        amountDa: amount,
        site: siteId,
        note: billNote.trim() || undefined,
        source: selectedFile ? "photo_ia" : "manuel",
      });
      setFeedback({
        kind: "success",
        text: `Facture ${billProvider.trim()} (${dinars(amount, false)}) enregistrée automatiquement dans vos charges !`,
      });
      setBillAmountDa("");
      setInvoiceRef("");
      setBillPeriod("");
      setBillNote("");
      return;
    }

    setBusy(true);
    setFeedback(null);
    try {
      const fd = new FormData();
      fd.set("categorie", billCategory);
      fd.set("organisme", billProvider.trim());
      fd.set("montantDa", String(amount));
      fd.set("dateFacture", docDate);
      fd.set("periode", billPeriod.trim());
      fd.set("reference", invoiceRef.trim());
      fd.set("siteId", siteId);
      fd.set("note", billNote.trim());
      fd.set("source", selectedFile ? "photo_ia" : "manuel");
      const res = await createExpenseBillAction({}, fd);
      if (res.erreur) {
        setFeedback({ kind: "error", text: res.erreur });
      } else {
        setFeedback({
          kind: "success",
          text: res.succes ?? `Facture ${billProvider.trim()} (${dinars(amount, false)}) enregistrée en base !`,
        });
        setBillAmountDa("");
        setInvoiceRef("");
        setBillPeriod("");
        setBillNote("");
        router.refresh();
      }
    } finally {
      setBusy(false);
    }
  }

  const totalBon = lines.reduce((s, l) => s + l.qte * l.puDa, 0);
  const estFactureCharge = analyzed !== null && analyzed.documentType !== "fournisseur";

  return (
    <section className="pg-card pg-card-pad pg-stack">
      <div className="pg-card-head">
        <div>
          <h3>{t.invoiceTitle}</h3>
          <p className="text-xs pg-muted">
            {t.invoiceSubtitle}
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <div className="pg-segment" role="radiogroup" aria-label={t.intakeDocType}>
            <button
              type="button"
              role="radio"
              aria-checked={docType === "livraison"}
              onClick={() => {
                setDocType("livraison");
                setModeHint("fournisseur");
              }}
            >
              {t.intakeDocLivraison}
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={docType === "charges"}
              onClick={() => {
                setDocType("charges");
                setModeHint("facture_charge");
              }}
            >
              {t.intakeDocCharges}
            </button>
          </div>
          {photoFile && photoPreview && (
            <button
              type="button"
              onClick={relancerLecture}
              disabled={ocrPending}
              className="pg-button pg-button-secondary text-xs"
            >
              {t.invoiceOcrRetry}
            </button>
          )}
          <label className="pg-button cursor-pointer text-xs" aria-busy={ocrPending}>
            {t.invoicePhoto}
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              className="sr-only"
              disabled={ocrPending}
              onChange={(e) => void onPickPhoto(e.target.files?.[0])}
            />
          </label>
        </div>
      </div>

      <p className="text-xs pg-muted">{t.invoiceOcrOffline}</p>
      {ocrPending && (
        <div className="pg-notice" data-kind="success" aria-live="polite">
          {t.invoiceOcrReading}
        </div>
      )}
      {aiPending && (
        <div className="pg-notice" data-kind="success" aria-live="polite">
          Analyse IA du document en cours…
        </div>
      )}

      {feedback && (
        <div className="pg-notice" data-kind={feedback.kind} aria-live="polite">
          {feedback.text}
        </div>
      )}

      <div className="grid gap-3 rounded-xl border p-3.5 sm:grid-cols-[1fr_auto] sm:items-end" style={{ background: "var(--pg-subtle)" }}>
        <label className="pg-field">
          Type de document pour l&apos;analyse IA
          <select
            className="pg-input"
            value={modeHint}
            onChange={(e) => {
              const next = e.target.value as "auto" | "fournisseur" | "facture_charge";
              setModeHint(next);
              if (next !== "auto") setDocType(next === "facture_charge" ? "charges" : "livraison");
            }}
          >
            <option value="auto">Détection automatique (bon fournisseur ou facture)</option>
            <option value="fournisseur">Bon de livraison / facture fournisseur</option>
            <option value="facture_charge">Facture de charge (gaz, électricité, eau, loyer)</option>
          </select>
        </label>
        <button
          type="button"
          className="pg-button"
          disabled={aiPending || !(selectedFile ?? photoFile)}
          onClick={relancerAnalyseIA}
        >
          {aiPending ? "Analyse IA…" : "Analyser la photo avec l’IA"}
        </button>
      </div>

      <div className={photoPreview ? "grid gap-4 lg:grid-cols-[320px_1fr]" : "space-y-4"}>
        {photoPreview && (
          <div className="space-y-2">
            <div className="overflow-hidden rounded-xl border bg-white">
              <Image
                src={photoPreview}
                alt="Bon fournisseur photographié"
                width={640}
                height={800}
                className="max-h-96 w-full object-contain"
                unoptimized
              />
            </div>
            <button
              type="button"
              onClick={() => setPhotoPreview(null)}
              className="pg-button pg-button-secondary w-full text-xs"
            >
              {t.invoiceRemovePhoto}
            </button>
          </div>
        )}

        <div className="pg-stack">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="pg-field">
              {t.invoiceBon}
              <input value={numeroBon} onChange={(e) => setNumeroBon(e.target.value)} className="pg-input" />
            </label>
            <label className="pg-field">
              {t.invoiceSite}
              <select value={siteId} onChange={(e) => setSiteId(e.target.value)} className="pg-input">
                {sites.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="space-y-2">
            <label className="pg-field">
              {t.invoiceSaisie}
              <textarea
                rows={3}
                value={rawText}
                onChange={(e) => setRawText(e.target.value)}
                placeholder={t.invoicePlaceholder}
                className="pg-input"
              />
            </label>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={analyzeText} className="pg-button pg-button-secondary text-xs">
                {t.invoicePrefill}
              </button>
              <button type="button" onClick={addEmptyLine} className="pg-button pg-button-secondary text-xs">
                {t.invoiceAddLine}
              </button>
            </div>
          </div>

          <div className="space-y-2">
            <label className="pg-field">
              {t.intakeNatural}
              <textarea
                rows={2}
                value={naturalText}
                onChange={(e) => setNaturalText(e.target.value)}
                placeholder={t.intakeNaturalPlaceholder}
                className="pg-input"
              />
            </label>
            <button type="button" onClick={parseNatural} className="pg-button pg-button-secondary text-xs">
              {t.intakeNaturalButton}
            </button>
          </div>

          {pendingArticles.length > 0 && onDemoCreateArticle && (
            <div className="space-y-2 rounded-xl border p-3" style={{ background: "var(--pg-subtle)" }}>
              <div className="text-xs font-bold pg-muted">{t.intakeCreateMissing}</div>
              {pendingArticles.map((item, idx) => (
                <div key={`${item.nom}-${idx}`} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span>{item.nom} · {item.qty} {item.unite}</span>
                  <button
                    type="button"
                    className="pg-button pg-button-secondary text-xs"
                    onClick={() => {
                      onDemoCreateArticle(item.nom, item.unite);
                      setPendingArticles((prev) => prev.filter((_, j) => j !== idx));
                    }}
                  >
                    {t.intakeNewArticle} +
                  </button>
                </div>
              ))}
            </div>
          )}

          {lines.length > 0 && (
            <div className="space-y-3">
              <div className="text-xs font-bold pg-muted">
                {t.invoiceCheck}{canReadCosts ? ` · ${t.invoiceTotal} : ${dinars(totalBon, false)}` : ""}
              </div>
              {lines.map((line, idx) => (
                <div
                  key={line.id}
                  className={`grid gap-2 rounded-xl border p-3 ${canReadCosts ? "sm:grid-cols-[1.5fr_90px_110px_auto]" : "sm:grid-cols-[1.5fr_110px_auto]"} items-end`}
                  style={{ background: "var(--pg-subtle)" }}
                >
                  <label className="pg-field">
                    {t.invoiceArticle} ({line.matched ? t.invoiceRecognized : t.invoiceToCheck})
                    <select
                      value={line.articleId}
                      onChange={(e) =>
                        setLines((prev) =>
                          prev.map((x, j) => (j === idx ? { ...x, articleId: e.target.value } : x)),
                        )
                      }
                      className="pg-input"
                    >
                      <option value="">— article à choisir —</option>
                      {articles.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.nom} ({a.unite})
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="pg-field">
                    {t.invoiceQte}
                    <input
                      type="number"
                      min={0.001}
                      step="any"
                      value={line.qte}
                      onChange={(e) =>
                        setLines((prev) =>
                          prev.map((x, j) => (j === idx ? { ...x, qte: Number(e.target.value) || 0 } : x)),
                        )
                      }
                      className="pg-input"
                    />
                  </label>
                  {canReadCosts && (
                    <label className="pg-field">
                      {t.invoicePu}
                      <input
                        type="number"
                        min={0}
                        step="any"
                        value={line.puDa}
                        onChange={(e) =>
                          setLines((prev) =>
                            prev.map((x, j) => (j === idx ? { ...x, puDa: Number(e.target.value) || 0 } : x)),
                          )
                        }
                        className="pg-input"
                      />
                    </label>
                  )}
                  <button
                    type="button"
                    onClick={() => setLines((prev) => prev.filter((_, j) => j !== idx))}
                    className="pg-button pg-button-secondary text-xs"
                  >
                    {t.invoiceRemove}
                  </button>
                </div>
              ))}
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={pending}
                  onClick={validateAllIntoStock}
                  className="pg-button"
                >
                  {pending ? t.invoiceSaving : t.invoiceValidate.replace("{n}", String(lines.length))}
                </button>
                {analyzed?.documentType === "fournisseur" && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void validateStockEntries()}
                    className="pg-button pg-button-secondary"
                  >
                    {busy ? "Enregistrement…" : "Valider l’entrée en stock (IA)"}
                  </button>
                )}
              </div>
            </div>
          )}

          {(docType === "charges" || estFactureCharge) && (
            <div className="pg-stack rounded-xl border p-3.5">
              <div>
                <b className="text-sm">Facture de charge détectée (gaz, électricité, eau, loyer)</b>
                <p className="text-xs pg-muted">
                  Vérifiez les champs pré-remplis par l&apos;IA, corrigez si besoin, puis enregistrez la facture.
                </p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="pg-field">
                  Catégorie
                  <select
                    className="pg-input"
                    value={billCategory}
                    onChange={(e) => setBillCategory(e.target.value as CategorieCharge)}
                  >
                    {CATEGORIES_CHARGE.map((c) => (
                      <option key={c.value} value={c.value}>{c.label}</option>
                    ))}
                  </select>
                </label>
                <label className="pg-field">
                  Organisme / fournisseur
                  <input
                    className="pg-input"
                    value={billProvider}
                    onChange={(e) => setBillProvider(e.target.value)}
                    placeholder="Sonelgaz, SEAAL, ADE…"
                  />
                </label>
                <label className="pg-field">
                  Montant TTC (DA)
                  <input
                    className="pg-input tabular-nums"
                    type="number"
                    min={1}
                    step="any"
                    value={billAmountDa}
                    onChange={(e) => setBillAmountDa(e.target.value)}
                    placeholder="18500"
                  />
                </label>
                <label className="pg-field">
                  Date de facture
                  <input
                    className="pg-input"
                    type="date"
                    value={docDate}
                    onChange={(e) => setDocDate(e.target.value)}
                  />
                </label>
                <label className="pg-field">
                  Période facturée
                  <input
                    className="pg-input"
                    value={billPeriod}
                    onChange={(e) => setBillPeriod(e.target.value)}
                    placeholder="Ex : T1 2026, Mars 2026"
                  />
                </label>
                <label className="pg-field">
                  Référence / N° client
                  <input
                    className="pg-input"
                    value={invoiceRef}
                    onChange={(e) => setInvoiceRef(e.target.value)}
                    placeholder="N° facture"
                  />
                </label>
              </div>
              <label className="pg-field">
                Note / détail
                <input
                  className="pg-input"
                  placeholder="Ex : Facture gaz + électricité laboratoire"
                  value={billNote}
                  onChange={(e) => setBillNote(e.target.value)}
                />
              </label>
              <div className="flex justify-end">
                <button type="button" className="pg-button" disabled={busy} onClick={() => void validateExpenseBill()}>
                  {busy
                    ? "Enregistrement en cours…"
                    : `Enregistrer automatiquement dans les charges (${billAmountDa ? dinars(Number(billAmountDa), false) : "DA"})`}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}