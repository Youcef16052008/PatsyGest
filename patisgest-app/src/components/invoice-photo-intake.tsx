"use client";

import { useRef, useState, type DragEvent } from "react";
import { useRouter } from "next/navigation";
import { autoStockFromDocumentAction } from "@/lib/actions-stock";
import { createExpenseBillAction } from "@/lib/actions-charges";
import {
  parseNaturalDeliveryText,
  parseOcrTextToAnalyzedDocument,
  type AnalyzedDocumentResult,
  type AnalyzedDocumentType,
  type AnalyzedStockItem,
} from "@/lib/document-photo-normalizer";
import type { CatalogMatchOption } from "@/lib/invoice-photo-parser";
import { prepareDocumentForLocalOcr } from "@/lib/ocr-image-enhance";
import type { DocumentImageDiagnostics, OcrEnhancementPreset } from "@/lib/ocr-image-pipeline";
import type { ExpenseBillCategory } from "@/lib/patisgest-store";
import { dinars, jourLocal } from "@/lib/workspace-data";

export type DemoAutoStockItem = {
  designation: string;
  quantity: number;
  unit: "kg" | "g" | "L" | "ml" | "pcs";
  unitPriceDa: number;
  matchedArticleId: string | null;
  shouldCreateArticle: boolean;
  siteId: string;
  numero: string;
  dlc: string;
  supplierName: string;
};

export type DemoExpenseBillInput = {
  date: string;
  category: ExpenseBillCategory;
  provider: string;
  reference: string;
  period: string;
  amountDa: number;
  site: string;
  note?: string;
  source: "photo_ia" | "manuel";
};

type OcrLineInfo = {
  text: string;
  confidence: number;
};

type ScanDocumentMode = "fournisseur" | "contrat" | "facture_charge";

type Props = {
  mode: "demo" | "supabase";
  catalog: CatalogMatchOption[];
  sites: { id: string; label: string }[];
  defaultMode?: ScanDocumentMode | "auto";
  hidePricingAndBills?: boolean;
  onDemoReceive?: (lines: { articleId: string; siteId: string; qte: number; pu: number; numero: string; dlc: string }[]) => void;
  /** Permet d'ajouter directement au stock même si l'article n'existe pas encore (auto-création). */
  onDemoAutoStock?: (items: DemoAutoStockItem[]) => void;
  /** Permet d'enregistrer automatiquement une facture gaz / électricité / eau / loyer dans les charges. */
  onDemoRecordExpense?: (bill: DemoExpenseBillInput) => void;
};

const DOC_TYPE_LABELS: Record<AnalyzedDocumentType, { label: string; tone: string }> = {
  fournisseur: { label: "Bon / Facture fournisseur → Stock", tone: "success" },
  gaz: { label: "Facture Gaz → Charges", tone: "warning" },
  electricite: { label: "Facture Électricité (Sonelgaz) → Charges", tone: "warning" },
  eau: { label: "Facture Eau (SEAAL/ADE) → Charges", tone: "planned" },
  loyer: { label: "Quittance de Loyer → Charges", tone: "planned" },
  autre_charge: { label: "Autre facture de charge → Dépenses", tone: "planned" },
};

const PRESET_LABELS: Record<OcrEnhancementPreset, { label: string; hint: string }> = {
  auto: {
    label: "Auto (ombres + redressement)",
    hint: "Supprime les ombres, redresse l'inclinaison et teste 2 variantes locales.",
  },
  damaged: {
    label: "Document abîmé / flou / effacé",
    hint: "Restauration forte : débruitage médian, binarisation Sauvola, anti-poussière et secours 3 passes.",
  },
  original: {
    label: "Original (déjà net)",
    hint: "Idéal pour une capture d'écran ou un document déjà parfaitement net.",
  },
};

export default function InvoicePhotoIntake({
  mode,
  catalog,
  sites,
  defaultMode = "fournisseur",
  hidePricingAndBills = false,
  onDemoReceive,
  onDemoAutoStock,
  onDemoRecordExpense,
}: Props) {
  const router = useRouter();
  const cameraRef = useRef<HTMLInputElement | null>(null);
  const galleryRef = useRef<HTMLInputElement | null>(null);
  const ocrReqIdRef = useRef(0);
  const ocrAbortRef = useRef<AbortController | null>(null);

  const initialMode: ScanDocumentMode =
    defaultMode === "contrat" || (defaultMode === "facture_charge" && !hidePricingAndBills) ? defaultMode : "fournisseur";

  const [scanMode, setScanMode] = useState<ScanDocumentMode>(initialMode);
  const [preset, setPreset] = useState<OcrEnhancementPreset>("auto");
  const [rotationDeg, setRotationDeg] = useState<number>(0);
  const [dragOver, setDragOver] = useState(false);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [originalUrl, setOriginalUrl] = useState<string | null>(null);
  const [enhancedUrl, setEnhancedUrl] = useState<string | null>(null);
  const [showEnhancedPreview, setShowEnhancedPreview] = useState(true);
  const [photoName, setPhotoName] = useState<string>("");

  const [analyzing, setAnalyzing] = useState(false);
  const [diagnostics, setDiagnostics] = useState<DocumentImageDiagnostics | null>(null);
  const [appliedDeskewDeg, setAppliedDeskewDeg] = useState<number>(0);

  // Texte brut 100 % fidèle extrait par l'OCR local
  const [ocrText, setOcrText] = useState<string>("");
  const [ocrLines, setOcrLines] = useState<OcrLineInfo[]>([]);
  const [ocrConfidence, setOcrConfidence] = useState<number | null>(null);
  const [ocrPasses, setOcrPasses] = useState<number>(1);
  const [copiedText, setCopiedText] = useState(false);

  // Résultat structuré pour bons fournisseurs / charges
  const [analysis, setAnalysis] = useState<AnalyzedDocumentResult | null>(null);
  const [supplierName, setSupplierName] = useState("");
  const [invoiceRef, setInvoiceRef] = useState("");
  const [docDate, setDocDate] = useState(() => jourLocal());
  const [siteId, setSiteId] = useState(sites.find((s) => s.id === "Labo")?.id ?? sites[0]?.id ?? "Labo");
  const [dlc, setDlc] = useState("");
  const [items, setItems] = useState<AnalyzedStockItem[]>([]);

  // État éditable pour facture Gaz / Électricité / Charges
  const [billCategory, setBillCategory] = useState<ExpenseBillCategory>("electricite");
  const [billProvider, setBillProvider] = useState("Sonelgaz");
  const [billPeriod, setBillPeriod] = useState("");
  const [billAmountDa, setBillAmountDa] = useState("");
  const [billNote, setBillNote] = useState("");

  // Saisie rapide texte (alternative sans photo)
  const [quickText, setQuickText] = useState("");
  const [showQuickText, setShowQuickText] = useState(false);

  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: "success" | "error" | "info"; text: string } | null>(null);

  function applyParsedDocument(res: AnalyzedDocumentResult, confidence: number | null) {
    setAnalysis(res);
    setDocDate(res.date || jourLocal());
    setInvoiceRef(res.reference || "");
    const confStr = confidence !== null ? ` (confiance ${Math.round(confidence)} %)` : "";

    if (res.documentType === "fournisseur") {
      setSupplierName(res.supplierOrProvider || "Fournisseur");
      setItems(res.items);
      setFeedback({
        kind: "success",
        text:
          res.items.length > 0
            ? `OCR local${confStr} : ${res.items.length} produit(s) extrait(s). Vérifiez le texte et cliquez sur « Valider & ajouter automatiquement au stock ».`
            : `OCR local${confStr} : texte extrait avec succès. Corrigez le texte ou ajoutez une ligne produit ci-dessous.`,
      });
    } else {
      const cat: ExpenseBillCategory =
        res.documentType === "gaz" ||
        res.documentType === "electricite" ||
        res.documentType === "eau" ||
        res.documentType === "loyer"
          ? res.documentType
          : "autre";
      setBillCategory(cat);
      setBillProvider(res.supplierOrProvider || "Sonelgaz");
      setBillPeriod(res.period || "");
      setBillAmountDa(res.totalDa > 0 ? String(res.totalDa) : "");
      setBillNote(res.summary || "");
      setItems([]);
      setFeedback({
        kind: "success",
        text: `OCR local${confStr} : ${DOC_TYPE_LABELS[res.documentType].label} détectée (${res.totalDa > 0 ? dinars(res.totalDa, false) : "montant à vérifier"}).`,
      });
    }
  }

  async function runEnhancedLocalOcr(
    file: File,
    docMode: ScanDocumentMode,
    enhancePreset: OcrEnhancementPreset,
    manualRotDeg: number,
  ) {
    ocrAbortRef.current?.abort();
    const controller = new AbortController();
    ocrAbortRef.current = controller;
    const reqId = ++ocrReqIdRef.current;

    setAnalyzing(true);
    setCopiedText(false);
    setFeedback({
      kind: "info",
      text: "Restauration de la photo (ombres, netteté, redressement) puis lecture OCR locale…",
    });

    try {
      // 1. Restauration locale sur Canvas (fonctionne 100 % sur téléphone et PC)
      let primaryFile: File = file;
      let secondaryFile: File | null = null;
      try {
        const prepared = await prepareDocumentForLocalOcr(file, {
          preset: enhancePreset,
          manualRotationDeg: manualRotDeg,
        });
        if (reqId !== ocrReqIdRef.current) return;
        setEnhancedUrl(prepared.enhancedPreviewUrl);
        setDiagnostics(prepared.diagnostics);
        setAppliedDeskewDeg(prepared.appliedDeskewDeg);
        const primaryExt = prepared.primaryBlob.type === "image/png" ? "png" : "jpg";
        primaryFile = new File([prepared.primaryBlob], `scan-primary.${primaryExt}`, {
          type: prepared.primaryBlob.type,
        });
        if (prepared.secondaryBlob) {
          const secExt = prepared.secondaryBlob.type === "image/png" ? "png" : "jpg";
          secondaryFile = new File([prepared.secondaryBlob], `scan-variant.${secExt}`, {
            type: prepared.secondaryBlob.type,
          });
        }
      } catch {
        if (reqId !== ocrReqIdRef.current) return;
        // Si le navigateur ne peut pas pré-traiter sur Canvas, on envoie le fichier brut
        setEnhancedUrl(null);
        setDiagnostics(null);
        setAppliedDeskewDeg(0);
      }

      // 2. Lecture OCR serveur multi-passes 100 % locale (Tesseract fra+eng)
      const fd = new FormData();
      fd.set("image", primaryFile);
      if (secondaryFile) fd.set("altImage", secondaryFile);
      const profile =
        enhancePreset === "damaged"
          ? "difficile"
          : docMode === "contrat"
            ? "contrat"
            : docMode === "fournisseur"
              ? "bon"
              : "auto";
      fd.set("profile", profile);

      const res = await fetch("/api/invoice-ocr", {
        method: "POST",
        body: fd,
        signal: controller.signal,
      });
      if (reqId !== ocrReqIdRef.current) return;
      const data = (await res.json()) as {
        ok?: boolean;
        text?: string;
        confidence?: number;
        lines?: OcrLineInfo[];
        lowConfidenceLines?: number;
        passesUsed?: number;
        erreur?: string;
      };
      if (reqId !== ocrReqIdRef.current) return;

      if (!res.ok || !data.ok) {
        setFeedback({
          kind: "error",
          text: data.erreur ?? "Lecture OCR impossible. Essayez le mode « Document abîmé / flou » ou tournez la photo.",
        });
        return;
      }

      const extractedText = (data.text ?? "").trim();
      const conf = typeof data.confidence === "number" ? Math.round(data.confidence) : null;
      setOcrText(extractedText);
      setOcrLines(Array.isArray(data.lines) ? data.lines : []);
      setOcrConfidence(conf);
      setOcrPasses(typeof data.passesUsed === "number" ? data.passesUsed : 1);

      if (!extractedText) {
        setFeedback({
          kind: "error",
          text: "Aucun texte lisible détecté. Essayez le mode « Document abîmé / flou / effacé » ou faites pivoter la photo.",
        });
        return;
      }

      if (docMode === "contrat") {
        setAnalysis(null);
        setItems([]);
        const lowCount = data.lowConfidenceLines ?? 0;
        setFeedback({
          kind: "success",
          text: `OCR local terminé (${conf ?? 0} % · ${data.passesUsed ?? 1} passe(s)) : texte extrait tel qu'écrit${lowCount > 0 ? ` · ${lowCount} ligne(s) peu nette(s) signalée(s)` : ""}.`,
        });
        return;
      }

      const parsed = parseOcrTextToAnalyzedDocument(
        extractedText,
        catalog,
        jourLocal(),
        docMode === "facture_charge" ? "facture_charge" : "fournisseur",
      );
      applyParsedDocument(parsed, conf);
    } catch (err) {
      if ((err as { name?: string })?.name === "AbortError" || reqId !== ocrReqIdRef.current) return;
      setFeedback({ kind: "error", text: "Erreur réseau lors de la lecture OCR locale." });
    } finally {
      if (reqId === ocrReqIdRef.current) {
        setAnalyzing(false);
      }
    }
  }

  function handleFileSelected(file: File | null) {
    if (!file) return;
    if (originalUrl) URL.revokeObjectURL(originalUrl);
    setSelectedFile(file);
    setOriginalUrl(URL.createObjectURL(file));
    setEnhancedUrl(null);
    setDiagnostics(null);
    setAppliedDeskewDeg(0);
    setOcrText("");
    setOcrLines([]);
    setOcrConfidence(null);
    setOcrPasses(1);
    setAnalysis(null);
    setItems([]);
    setPhotoName(file.name);
    setRotationDeg(0);
    setShowEnhancedPreview(true);
    void runEnhancedLocalOcr(file, scanMode, preset, 0);
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files?.[0] ?? null;
    if (file && file.type.startsWith("image/")) {
      handleFileSelected(file);
    }
  }

  function handleRotate90() {
    if (!selectedFile) return;
    const nextRot = (rotationDeg + 90) % 360;
    setRotationDeg(nextRot);
    void runEnhancedLocalOcr(selectedFile, scanMode, preset, nextRot);
  }

  function handleSwitchPreset(nextPreset: OcrEnhancementPreset) {
    setPreset(nextPreset);
    if (selectedFile) {
      void runEnhancedLocalOcr(selectedFile, scanMode, nextPreset, rotationDeg);
    }
  }

  function handleReExtractFromEditedText() {
    if (!ocrText.trim()) return;
    const parsed = parseOcrTextToAnalyzedDocument(
      ocrText,
      catalog,
      jourLocal(),
      scanMode === "facture_charge" ? "facture_charge" : "fournisseur",
    );
    applyParsedDocument(parsed, ocrConfidence);
  }

  async function handleCopyExtractedText() {
    if (!ocrText) return;
    try {
      await navigator.clipboard.writeText(ocrText);
      setCopiedText(true);
      setTimeout(() => setCopiedText(false), 2000);
    } catch {
      setFeedback({ kind: "info", text: "Sélectionnez le texte dans la zone ci-dessus pour le copier." });
    }
  }

  function handleDownloadTxt() {
    if (!ocrText) return;
    const blob = new Blob([ocrText], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const base = photoName ? photoName.replace(/\.[^.]+$/, "") : `document-ocr-${jourLocal()}`;
    a.href = url;
    a.download = `${base}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function handleQuickTextParse() {
    if (!quickText.trim()) return;
    const parsed = parseNaturalDeliveryText(quickText, catalog);
    if (parsed.length === 0) {
      setFeedback({
        kind: "error",
        text: "Aucune quantité reconnue. Exemple : 20kg farine, 50kg miel, 30kg beurre, 100L crème liquide",
      });
      return;
    }
    setOcrText(quickText.trim());
    setAnalysis({
      documentType: "fournisseur",
      supplierOrProvider: supplierName || "Livraison fournisseur",
      reference: invoiceRef,
      date: docDate,
      period: "",
      totalDa: parsed.reduce((s, p) => s + p.lineTotalDa, 0),
      summary: `${parsed.length} article(s) détecté(s) depuis la saisie rapide`,
      items: parsed,
    });
    setItems(parsed);
    setFeedback({
      kind: "success",
      text: `${parsed.length} ligne(s) prête(s) à être ajoutée(s) automatiquement au stock.`,
    });
  }

  function updateItem(id: string, patch: Partial<AnalyzedStockItem>) {
    setItems((prev) =>
      prev.map((it) => {
        if (it.id !== id) return it;
        const next = { ...it, ...patch };
        if (patch.matchedArticleId !== undefined) {
          if (patch.matchedArticleId === "__NEW__" || !patch.matchedArticleId) {
            next.matchedArticleId = null;
            next.matchedArticleName = null;
            next.shouldCreateArticle = true;
          } else {
            const found = catalog.find((c) => c.id === patch.matchedArticleId);
            next.matchedArticleId = found?.id ?? null;
            next.matchedArticleName = found?.nom ?? null;
            next.shouldCreateArticle = false;
            if (found) {
              next.unit = (["kg", "g", "L", "ml", "pcs"].includes(found.unite)
                ? found.unite
                : next.unit) as AnalyzedStockItem["unit"];
            }
          }
        }
        next.lineTotalDa = Math.round(next.quantity * next.unitPriceDa * 100) / 100;
        return next;
      }),
    );
  }

  function addBlankItem() {
    setItems((prev) => [
      ...prev,
      {
        id: `manual-${Date.now()}`,
        designation: "",
        quantity: 1,
        unit: "kg",
        unitPriceDa: 0,
        lineTotalDa: 0,
        matchedArticleId: null,
        matchedArticleName: null,
        shouldCreateArticle: true,
      },
    ]);
  }

  function removeItem(id: string) {
    setItems((prev) => prev.filter((it) => it.id !== id));
  }

  async function validateStockEntries() {
    const valid = items.filter((it) => it.designation.trim().length > 0 && it.quantity > 0);
    if (valid.length === 0) {
      setFeedback({ kind: "error", text: "Ajoutez au moins un produit avec une quantité positive." });
      return;
    }

    const baseRef = (invoiceRef.trim() || `BL-${docDate.replace(/-/g, "").slice(2)}`).toUpperCase();
    setBusy(true);
    setFeedback(null);

    try {
      if (mode === "demo") {
        if (onDemoAutoStock) {
          onDemoAutoStock(
            valid.map((it, idx) => ({
              designation: it.designation.trim(),
              quantity: it.quantity,
              unit: it.unit,
              unitPriceDa: it.unitPriceDa,
              matchedArticleId: it.matchedArticleId,
              shouldCreateArticle: !it.matchedArticleId || it.shouldCreateArticle,
              siteId,
              numero: `${baseRef}-${idx + 1}`,
              dlc,
              supplierName: supplierName.trim() || "Fournisseur",
            })),
          );
          const createdCount = valid.filter((v) => !v.matchedArticleId || v.shouldCreateArticle).length;
          setFeedback({
            kind: "success",
            text: `${valid.length} matière(s) ajoutée(s) automatiquement au stock${createdCount > 0 ? ` (dont ${createdCount} nouvel article créé dans le catalogue)` : ""} !`,
          });
          setItems([]);
          setQuickText("");
          return;
        }
        if (onDemoReceive) {
          const matchedOnly = valid.filter((v) => v.matchedArticleId);
          onDemoReceive(
            matchedOnly.map((it, idx) => ({
              articleId: it.matchedArticleId!,
              siteId,
              qte: it.quantity,
              pu: it.unitPriceDa,
              numero: `${baseRef}-${idx + 1}`,
              dlc,
            })),
          );
          setFeedback({ kind: "success", text: `${matchedOnly.length} lot(s) ajouté(s) au stock.` });
          setItems([]);
          return;
        }
      }

      // Mode Supabase : création automatique des matières manquantes + conversion d'unités + réception RPC
      const fd = new FormData();
      fd.set(
        "items",
        JSON.stringify(
          valid.map((it) => ({
            designation: it.designation.trim(),
            quantity: it.quantity,
            unit: it.unit,
            unitPriceDa: it.unitPriceDa,
            matchedArticleId: it.matchedArticleId,
            shouldCreateArticle: !it.matchedArticleId || it.shouldCreateArticle,
          })),
        ),
      );
      fd.set("siteId", siteId);
      fd.set("baseRef", baseRef);
      fd.set("supplierName", supplierName.trim() || "Fournisseur");
      if (dlc) fd.set("dlc", dlc);
      fd.set("source", selectedFile ? "OCR local" : "Saisie rapide");

      const res = await autoStockFromDocumentAction({}, fd);
      if (res.erreur) {
        setFeedback({ kind: "error", text: res.erreur });
      } else {
        setFeedback({
          kind: "success",
          text: res.succes ?? `${valid.length} matière(s) réceptionnée(s) automatiquement dans votre stock !`,
        });
        setItems([]);
        setQuickText("");
        router.refresh();
      }
    } finally {
      setBusy(false);
    }
  }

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

  const totalItemsDa = Math.round(items.reduce((s, i) => s + i.quantity * i.unitPriceDa, 0) * 100) / 100;
  const lowConfidenceLines = ocrLines.filter((l) => l.confidence < 70);
  const wordCount = ocrText.trim() ? ocrText.trim().split(/\s+/).length : 0;
  const lineCount = ocrText.trim() ? ocrText.trim().split("\n").length : 0;
  const activePreviewUrl = showEnhancedPreview && enhancedUrl ? enhancedUrl : originalUrl;

  return (
    <section className="pg-card pg-card-pad pg-stack" aria-label="Scanner OCR local pour bons, contrats et factures">
      <div className="pg-card-head">
        <div>
          <p className="pg-kicker">OCR LOCAL HAUTE PRÉCISION · TÉLÉPHONE &amp; PC · SANS IA EXTERNE</p>
          <h2>Lire un bon fournisseur, un contrat ou une facture par photo</h2>
          <p>
            Extraction 100 % locale et fidèle au texte écrit sur le papier, avec restauration automatique des photos floues, ombragées, inclinées ou abîmées (suppression d’ombres, redressement, binarisation Sauvola multi-passes).
          </p>
        </div>
      </div>

      {/* 1. Type de document + profil de restauration */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Type de document à lire">
          {(
            [
              { id: "fournisseur", label: "Bon fournisseur → Stock auto" },
              { id: "contrat", label: "Contrat / Document → Texte exact" },
              { id: "facture_charge", label: "Gaz / Électricité / Eau / Loyer → Charges" },
            ] as const
          ).filter(m => !hidePricingAndBills || m.id !== "facture_charge").map((m) => (
            <button
              key={m.id}
              type="button"
              className={scanMode === m.id ? "pg-button" : "pg-button pg-button-secondary"}
              aria-pressed={scanMode === m.id}
              onClick={() => {
                setScanMode(m.id);
                if (ocrText.trim() && m.id !== "contrat") {
                  const parsed = parseOcrTextToAnalyzedDocument(
                    ocrText,
                    catalog,
                    jourLocal(),
                    m.id === "facture_charge" ? "facture_charge" : "fournisseur",
                  );
                  applyParsedDocument(parsed, ocrConfidence);
                }
              }}
            >
              {m.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Qualité et restauration de la photo">
          <span className="text-xs font-medium pg-muted mr-1">Restauration photo :</span>
          {(["auto", "damaged", "original"] as const).map((p) => (
            <button
              key={p}
              type="button"
              className={preset === p ? "pg-button text-xs" : "pg-button pg-button-secondary text-xs"}
              aria-pressed={preset === p}
              title={PRESET_LABELS[p].hint}
              disabled={analyzing}
              onClick={() => handleSwitchPreset(p)}
            >
              {PRESET_LABELS[p].label}
            </button>
          ))}
        </div>
      </div>

      {/* 2. Zone capture photo (caméra téléphone + fichier PC + glisser-déposer) & panneau résultat */}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.45fr)]">
        <div
          className="rounded-xl border border-dashed p-4 space-y-3 transition-colors"
          style={{
            background: dragOver ? "var(--pg-surface)" : "var(--pg-surface-soft)",
            borderColor: dragOver ? "var(--pg-accent)" : undefined,
          }}
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={handleDrop}
        >
          {/* Input Caméra (mobile) */}
          <input
            ref={cameraRef}
            type="file"
            aria-label="Prendre une photo avec la caméra"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0] ?? null;
              e.target.value = "";
              handleFileSelected(f);
            }}
          />
          {/* Input Galerie / Fichier PC (sans capture forcée) */}
          <input
            ref={galleryRef}
            type="file"
            aria-label="Importer une image depuis le téléphone ou le PC"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0] ?? null;
              e.target.value = "";
              handleFileSelected(f);
            }}
          />

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="pg-button"
              disabled={analyzing}
              onClick={() => galleryRef.current?.click()}
            >
              {analyzing ? "Lecture OCR en cours…" : originalUrl ? "Importer une autre image" : "Importer photo (PC / Galerie)"}
            </button>
            <button
              type="button"
              className="pg-button pg-button-secondary"
              disabled={analyzing}
              onClick={() => cameraRef.current?.click()}
            >
              Prendre photo (Caméra)
            </button>
            {selectedFile && (
              <>
                <button
                  type="button"
                  className="pg-button pg-button-secondary text-xs"
                  disabled={analyzing}
                  onClick={handleRotate90}
                  title="Faire pivoter la photo de 90° et relire"
                >
                  Tourner 90° ({rotationDeg}°)
                </button>
                <button
                  type="button"
                  className="pg-button pg-button-secondary text-xs"
                  disabled={analyzing}
                  onClick={() => void runEnhancedLocalOcr(selectedFile, scanMode, preset, rotationDeg)}
                >
                  Relire la photo
                </button>
              </>
            )}
            <button
              type="button"
              className="pg-button pg-button-secondary text-xs"
              onClick={() => setShowQuickText((v) => !v)}
            >
              {showQuickText ? "Fermer saisie texte" : "Coller une liste texte"}
            </button>
          </div>

          {activePreviewUrl ? (
            <div className="space-y-2">
              {enhancedUrl && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-medium">
                    {showEnhancedPreview ? "Aperçu restauré pour OCR" : "Photo originale"}
                  </span>
                  <button
                    type="button"
                    className="pg-button pg-button-secondary text-xs"
                    onClick={() => setShowEnhancedPreview((v) => !v)}
                  >
                    {showEnhancedPreview ? "Voir l’originale" : "Voir la version restaurée"}
                  </button>
                </div>
              )}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={activePreviewUrl}
                alt={`Aperçu ${photoName}`}
                className="max-h-72 w-full rounded-lg border object-contain bg-white"
              />
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] pg-muted">
                <span>{photoName}</span>
                {diagnostics?.shadowDetected && (
                  <span className="pg-badge" data-tone="success">Ombres corrigées</span>
                )}
                {diagnostics?.lowContrast && (
                  <span className="pg-badge" data-tone="success">Contraste renforcé</span>
                )}
                {Math.abs(appliedDeskewDeg) >= 0.6 && (
                  <span className="pg-badge" data-tone="success">
                    Redressé ({appliedDeskewDeg > 0 ? `+${appliedDeskewDeg}` : appliedDeskewDeg}°)
                  </span>
                )}
                {ocrConfidence !== null && (
                  <span className="pg-badge" data-tone={ocrConfidence >= 80 ? "success" : "warning"}>
                    Confiance {ocrConfidence} % · {ocrPasses} passe(s)
                  </span>
                )}
              </div>
            </div>
          ) : (
            <p className="text-xs pg-muted">
              Glissez-déposez une image ici (PC) ou utilisez la caméra / galerie sur téléphone (JPG, PNG, WebP). Les documents sombres, penchés, froissés ou effacés sont automatiquement restaurés avant lecture.
            </p>
          )}

          {showQuickText && (
            <div className="space-y-2 border-t pt-3">
              <label className="pg-field">
                Collez ou tapez une livraison (détection automatique des quantités et unités)
                <textarea
                  rows={3}
                  className="pg-input min-h-[84px]! resize-y"
                  placeholder="Ex : 20kg farine, 50kg miel, 30kg beurre, 100L crème liquide"
                  value={quickText}
                  onChange={(e) => setQuickText(e.target.value)}
                />
              </label>
              <div className="flex flex-wrap gap-2">
                <button type="button" className="pg-button" onClick={handleQuickTextParse}>
                  Extraire les produits vers le stock
                </button>
                <button
                  type="button"
                  className="pg-button pg-button-secondary"
                  onClick={() =>
                    setQuickText("20kg farine 95 DA, 50kg miel 680 DA, 30kg beurre 1200 DA, 100L crème liquide 850 DA")
                  }
                >
                  Tester un exemple fournisseur
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Panneau de droite : Texte extrait 100 % fidèle + Actions Stock / Contrat / Charges */}
        <div className="rounded-xl border p-4 space-y-4" style={{ background: "var(--pg-surface)" }}>
          {/* Bloc texte extrait 100 % fidèle (toujours accessible pour bons, contrats et factures) */}
          {(ocrText || scanMode === "contrat") && (
            <div className="space-y-2 border-b pb-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <strong className="text-sm">Texte extrait (100 % fidèle au document)</strong>
                  {ocrText && (
                    <span className="ml-2 text-xs pg-muted tabular-nums">
                      {lineCount} ligne(s) · {wordCount} mot(s)
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    className="pg-button pg-button-secondary text-xs"
                    disabled={!ocrText}
                    onClick={() => void handleCopyExtractedText()}
                  >
                    {copiedText ? "Copié ✓" : "Copier le texte"}
                  </button>
                  <button
                    type="button"
                    className="pg-button pg-button-secondary text-xs"
                    disabled={!ocrText}
                    onClick={handleDownloadTxt}
                  >
                    Télécharger .txt
                  </button>
                  {scanMode !== "contrat" && ocrText && (
                    <button
                      type="button"
                      className="pg-button pg-button-secondary text-xs"
                      onClick={handleReExtractFromEditedText}
                    >
                      Ré-extraire depuis le texte
                    </button>
                  )}
                </div>
              </div>

              <label className="pg-field">
                <span className="sr-only">Texte brut extrait par OCR local</span>
                <textarea
                  rows={scanMode === "contrat" ? 12 : 5}
                  className={`pg-input font-mono text-xs leading-relaxed resize-y ${
                    scanMode === "contrat" ? "min-h-[260px]!" : "min-h-[120px]!"
                  }`}
                  placeholder="Le texte lu exactement tel qu'écrit sur votre bon ou contrat apparaîtra ici…"
                  value={ocrText}
                  onChange={(e) => setOcrText(e.target.value)}
                />
              </label>

              {lowConfidenceLines.length > 0 && (
                <details className="rounded-lg border p-2 text-xs" style={{ background: "var(--pg-surface-soft)" }}>
                  <summary className="cursor-pointer font-medium">
                    {lowConfidenceLines.length} ligne(s) peu nette(s) à vérifier (papier flou ou abîmé)
                  </summary>
                  <ul className="mt-2 space-y-1">
                    {lowConfidenceLines.map((l, i) => (
                      <li key={i} className="flex items-center justify-between gap-2 font-mono text-[11px]">
                        <span className="truncate">{l.text}</span>
                        <span className="pg-badge shrink-0" data-tone="warning">
                          {l.confidence} %
                        </span>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
          )}

          {/* Mode Bon fournisseur -> Stock automatique */}
          {scanMode === "fournisseur" && (
            <div className="space-y-3">
              {analysis && (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="pg-badge" data-tone={DOC_TYPE_LABELS[analysis.documentType].tone}>
                    {DOC_TYPE_LABELS[analysis.documentType].label}
                  </span>
                  {analysis.summary && <span className="text-xs pg-muted">{analysis.summary}</span>}
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <label className="pg-field">
                  Fournisseur
                  <input
                    className="pg-input"
                    placeholder="Ex : Moulins d'Oran"
                    value={supplierName}
                    onChange={(e) => setSupplierName(e.target.value)}
                  />
                </label>
                <label className="pg-field">
                  N° bon / facture
                  <input
                    className="pg-input"
                    placeholder="BL-2026-01"
                    value={invoiceRef}
                    onChange={(e) => setInvoiceRef(e.target.value)}
                  />
                </label>
                <label className="pg-field">
                  Site de réception
                  <select className="pg-input" value={siteId} onChange={(e) => setSiteId(e.target.value)}>
                    {sites.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="pg-field">
                  DLC (optionnel)
                  <input className="pg-input" type="date" value={dlc} onChange={(e) => setDlc(e.target.value)} />
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong className="text-sm">Produits détectés à ajouter au stock ({items.length})</strong>
                <button type="button" className="pg-button pg-button-secondary text-xs" onClick={addBlankItem}>
                  + Ajouter une ligne
                </button>
              </div>

              {items.length > 0 ? (
                <div className="space-y-2">
                  {items.map((it) => (
                    <div
                      key={it.id}
                      className="grid gap-2 rounded-lg border p-2.5 sm:grid-cols-[1.4fr_1.4fr_0.75fr_0.65fr_0.85fr_auto] items-end"
                    >
                      <label className="pg-field">
                        Produit détecté
                        <input
                          className="pg-input"
                          value={it.designation}
                          placeholder="Ex : Miel, Farine…"
                          onChange={(e) => updateItem(it.id, { designation: e.target.value })}
                        />
                      </label>
                      <label className="pg-field">
                        Article stock cible
                        <select
                          className="pg-input"
                          value={it.matchedArticleId ?? "__NEW__"}
                          onChange={(e) => updateItem(it.id, { matchedArticleId: e.target.value })}
                        >
                          <option value="__NEW__">+ Créer automatiquement au stock</option>
                          {catalog.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.nom} ({c.unite})
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="pg-field">
                        Qté
                        <input
                          className="pg-input tabular-nums"
                          type="number"
                          min={0.01}
                          step="any"
                          value={it.quantity}
                          onChange={(e) => updateItem(it.id, { quantity: Number(e.target.value) })}
                        />
                      </label>
                      <label className="pg-field">
                        Unité
                        <select
                          className="pg-input"
                          value={it.unit}
                          onChange={(e) => updateItem(it.id, { unit: e.target.value as AnalyzedStockItem["unit"] })}
                        >
                          <option value="kg">kg</option>
                          <option value="g">g</option>
                          <option value="L">L</option>
                          <option value="ml">ml</option>
                          <option value="pcs">pcs</option>
                        </select>
                      </label>
                      {!hidePricingAndBills && <label className="pg-field">
                        Prix / u (DA)
                        <input
                          className="pg-input tabular-nums"
                          type="number"
                          min={0}
                          step="any"
                          value={it.unitPriceDa}
                          onChange={(e) => updateItem(it.id, { unitPriceDa: Number(e.target.value) })}
                        />
                      </label>}
                      <button
                        type="button"
                        className="pg-button pg-button-secondary pg-danger text-xs"
                        onClick={() => removeItem(it.id)}
                        title="Supprimer cette ligne"
                      >
                        Suppr.
                      </button>
                    </div>
                  ))}

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t">
                    {!hidePricingAndBills && <span className="text-sm">
                      Total livraison estimé : <strong className="tabular-nums">{dinars(totalItemsDa, false)}</strong>
                    </span>}
                    <button
                      type="button"
                      className="pg-button"
                      disabled={busy}
                      onClick={() => void validateStockEntries()}
                    >
                      {busy ? "Enregistrement en cours…" : `Valider & ajouter automatiquement au stock (${items.length})`}
                    </button>
                  </div>
                </div>
              ) : (
                <p className="text-sm pg-muted">
                  Importez ou photographiez un bon fournisseur : l’OCR local lit chaque ligne, rapproche vos articles et crée automatiquement ceux qui manquent avant d’ajouter le stock.
                </p>
              )}
            </div>
          )}

          {/* Mode Facture de charge (Gaz / Électricité / Eau / Loyer) */}
          {!hidePricingAndBills && scanMode === "facture_charge" && (
            <div className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <label className="pg-field">
                  Type de facture
                  <select
                    className="pg-input"
                    value={billCategory}
                    onChange={(e) => setBillCategory(e.target.value as ExpenseBillCategory)}
                  >
                    <option value="electricite">Électricité (Sonelgaz)</option>
                    <option value="gaz">Gaz (Sonelgaz / citerne)</option>
                    <option value="eau">Eau (SEAAL / ADE)</option>
                    <option value="loyer">Loyer / Local</option>
                    <option value="autre">Autre charge</option>
                  </select>
                </label>
                <label className="pg-field">
                  Organisme / Fournisseur
                  <input
                    className="pg-input"
                    placeholder="Ex : Sonelgaz, SEAAL…"
                    value={billProvider}
                    onChange={(e) => setBillProvider(e.target.value)}
                  />
                </label>
                <label className="pg-field">
                  Montant à payer (DA)
                  <input
                    className="pg-input tabular-nums"
                    type="number"
                    min={1}
                    step="any"
                    placeholder="Ex : 18500"
                    value={billAmountDa}
                    onChange={(e) => setBillAmountDa(e.target.value)}
                  />
                </label>
                <label className="pg-field">
                  Date facture
                  <input className="pg-input" type="date" value={docDate} onChange={(e) => setDocDate(e.target.value)} />
                </label>
                <label className="pg-field">
                  Période (trimestre / mois)
                  <input
                    className="pg-input"
                    placeholder="Ex : T1 2026 / Avril 2026"
                    value={billPeriod}
                    onChange={(e) => setBillPeriod(e.target.value)}
                  />
                </label>
                <label className="pg-field">
                  Référence facture
                  <input
                    className="pg-input"
                    placeholder="N° facture / compteur"
                    value={invoiceRef}
                    onChange={(e) => setInvoiceRef(e.target.value)}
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

      {feedback && (
        <div className="pg-notice" data-kind={feedback.kind}>
          {feedback.text}
        </div>
      )}
    </section>
  );
}
