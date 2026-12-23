"use client";

import { logIgnoredError } from "@/lib/safe-error";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  useTransition,
} from "react";
import { useLocale } from "@/components/locale-provider";
import { useOptionalDemoWorkspace } from "@/components/demo-workspace";
import {
  askPatiAssistantAction,
  confirmPatiAssistantAction,
  getPatiCockpitRichAction,
} from "@/lib/assistant/actions-assistant";
import {
  buildDemoAssistantSnapshot,
  executeDemoAssistantConfirm,
} from "@/lib/assistant/demo-adapter";
import { buildRichCockpitSummary, runAssistantEngine } from "@/lib/assistant/engine";
import { parsePendingCredit, type PendingCredit } from "@/lib/assistant/credit-confirm";
import { parseCreditPreview, type CreditPreview } from "@/lib/assistant/credit-preview-v68";
import { parsePendingLoss, type PendingLoss } from "@/lib/assistant/loss-confirm";
import { parsePendingStock, type PendingStock } from "@/lib/assistant/stock-confirm";
import { normalizeText } from "@/lib/assistant/nlu-deterministic";
import type {
  AssistantActionPreview,
  AssistantExecutionResult,
  AssistantLocale,
  AssistantResponse,
  CockpitSummary,
} from "@/lib/assistant/types";
import { jourLocal } from "@/lib/workspace-data";
import { PendingPreviewCard } from "@/components/assistant/pending-preview-card";
import {
  buildConfirmPayload,
  CloseIcon,
  MicIcon,
  QUICK_CHIPS_AR,
  QUICK_CHIPS_EN,
  QUICK_CHIPS_FR,
  RefreshIcon,
  SendIcon,
  SparkleCompassIcon,
  type FeedbackCounters,
  type StoredMessage,
} from "./assistant/pati-ui";
import { PatiCockpitTab } from "./assistant/pati-cockpit-tab";
import { PatiMessageCard } from "./assistant/pati-message-card";
import { scopedStorageKey } from "@/lib/client-storage-isolation";

interface PatiAssistantDrawerProps {
  mode: "supabase" | "demo";
  scopeKey: string;
  authUserId?: string;
  role?: string;
  shopName: string;
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}
interface SpeechRecognitionResultLike {
  0?: SpeechRecognitionAlternativeLike;
}
interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechRecognitionResultLike>;
}
interface SpeechRecognitionInstanceLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}
type SpeechRecognitionCtor = new () => SpeechRecognitionInstanceLike;

/** Aperçu déjà soumis au service mais dont la confirmation reste obligatoire. */
type PendingPreview =
  | { kind: "credit"; credit: PendingCredit }
  | { kind: "stock"; stock: PendingStock }
  | { kind: "loss"; loss: PendingLoss }
  | { kind: "reglement"; reglement: CreditPreview };
interface WindowWithSpeech extends Window {
  SpeechRecognition?: SpeechRecognitionCtor;
  webkitSpeechRecognition?: SpeechRecognitionCtor;
}

const LEGACY_HISTORY_STORAGE_PREFIX = "patisgest.assistant.history.v1.";
const HISTORY_STORAGE_PREFIX = LEGACY_HISTORY_STORAGE_PREFIX;
const FEEDBACK_STORAGE_PREFIX = "patisgest_pati_history_feedback_v1";
const MAX_STORED_MESSAGES = 30;
/** Suffixe de cloisonnement partagé par toutes les clés de l'assistant (historique
 *  persistant, aperçus en attente) : il reste visible pour les diagnostics E2E. */
function loadPendingPreview(scopeKey: string, authUserId: string | undefined, role: string): PendingPreview | null {
  if (typeof window === "undefined") return null;
  const suffix = storageSuffix(scopeKey, authUserId, role);
  const read = (prefix: string) => {
    try {
      return window.localStorage.getItem(`${prefix}${suffix}`);
    } catch {
      return null;
    }
  };
  const credit = parsePendingCredit(read("patisgest.assistant.pending-credit.v1."));
  const stock = parsePendingStock(read("patisgest.assistant.pending-stock.v1."));
  const loss = parsePendingLoss(read("patisgest.assistant.pending-loss.v1."));
  const reglement = parseCreditPreview(read("patisgest.assistant.reglement.v1."));
  if (credit) return { kind: "credit", credit };
  if (stock) return { kind: "stock", stock };
  if (loss) return { kind: "loss", loss };
  if (reglement) return { kind: "reglement", reglement };
  return null;
}

function storageSuffix(scopeKey: string, authUserId: string | undefined, role: string): string {
  return [scopeKey, authUserId ?? "anon-user", role]
    .map((value) => String(value).replace(/[^A-Za-z0-9._-]/g, "_"))
    .join(":");
}

function subscribeOnline(callback: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener("online", callback);
  window.addEventListener("offline", callback);
  return () => {
    window.removeEventListener("online", callback);
    window.removeEventListener("offline", callback);
  };
}
const getOnlineSnapshot = () => (typeof window === "undefined" ? true : window.navigator.onLine);
const getOnlineServerSnapshot = () => true;
const subscribeNoop = () => () => {};
function getSpeechSnapshot(): boolean {
  if (typeof window === "undefined") return false;
  const w = window as unknown as WindowWithSpeech;
  return Boolean(w.SpeechRecognition || w.webkitSpeechRecognition);
}
const getSpeechServerSnapshot = () => false;

function readStoredMessages(historyKey: string, legacyScopeKey: string, scopedLocalKey: string): StoredMessage[] {
  if (typeof window === "undefined") return [];
  try {
    // RT-06 : nettoie l'ancienne clé non scopée (jamais de chat partagé entre profils).
    window.localStorage.removeItem(`${LEGACY_HISTORY_STORAGE_PREFIX}${legacyScopeKey}`);
  } catch (err) {
    logIgnoredError("pati-assistant-drawer:legacy-cleanup", err);
  }
  for (const key of [historyKey, scopedLocalKey]) {
    try {
      const raw = key === historyKey ? window.sessionStorage.getItem(key) : window.localStorage.getItem(key);
      if (!raw) continue;
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) return (parsed as StoredMessage[]).slice(-MAX_STORED_MESSAGES);
    } catch {
      // Stockage navigateur indisponible : on garde la session en mémoire et on tente la clé suivante.
      continue;
    }
  }
  return [];
}

export default function PatiAssistantDrawer({
  mode,
  scopeKey,
  authUserId,
  role = "proprietaire",
  shopName,
}: PatiAssistantDrawerProps) {
  const historyStorageKey = useMemo(
    () => scopedStorageKey("patisgest_pati_history_v1", { clientId: scopeKey, authUserId, role }),
    [scopeKey, authUserId, role],
  );
  const scopedHistoryLocalKey = useMemo(
    () => `${HISTORY_STORAGE_PREFIX}${storageSuffix(scopeKey, authUserId, role)}`,
    [scopeKey, authUserId, role],
  );
  const feedbackStorageKey = useMemo(
    () => scopedStorageKey(FEEDBACK_STORAGE_PREFIX, { clientId: scopeKey, authUserId, role }),
    [scopeKey, authUserId, role],
  );
  const { locale } = useLocale();
  const assistantLocale: AssistantLocale = locale === "ar" ? "ar" : locale === "en" ? "en" : "fr";
  const isAr = assistantLocale === "ar";
  const isEn = assistantLocale === "en";
  const pick = useCallback(
    (fr: string, ar: string, en: string) => (isAr ? ar : isEn ? en : fr),
    [isAr, isEn],
  );
  const demoCtx = useOptionalDemoWorkspace();

  const [open, setOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<"cockpit" | "assistant">(() =>
    loadPendingPreview(scopeKey, authUserId, role) ? "assistant" : "cockpit",
  );
  const [input, setInput] = useState("");
  const [messages, setMessages] = useState<StoredMessage[]>([]);
  const [cloudCockpit, setCloudCockpit] = useState<CockpitSummary | null>(null);
  const [cockpitError, setCockpitError] = useState<string | null>(null);
  const [isLoadingCockpit, setIsLoadingCockpit] = useState(false);
  const isOnline = useSyncExternalStore(subscribeOnline, getOnlineSnapshot, getOnlineServerSnapshot);
  const speechSupported = useSyncExternalStore(subscribeNoop, getSpeechSnapshot, getSpeechServerSnapshot);
  const [confirmingMsgId, setConfirmingMsgId] = useState<string | null>(null);
  const [creditsVersion, setCreditsVersion] = useState(0);
  const [listening, setListening] = useState(false);
  const [isPending, startTransition] = useTransition();

  const speechRef = useRef<SpeechRecognitionInstanceLike | null>(null);
  const feedEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const loadedScopeRef = useRef<string | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleCredits = () => setCreditsVersion((v) => v + 1);
    window.addEventListener("patisgest-credits-updated", handleCredits);
    return () => window.removeEventListener("patisgest-credits-updated", handleCredits);
  }, []);

  const persistMessages = useCallback(
    (next: StoredMessage[]) => {
      const capped = next.slice(-MAX_STORED_MESSAGES);
      setMessages(capped);
      if (typeof window !== "undefined") {
        try {
          // sessionStorage pour le parcours courant + miroir local cloisonné (client/user/role)
          // : l'aperçu en attente d'un rechargement doit rester joignable sans partage de profil.
          window.sessionStorage.setItem(historyStorageKey, JSON.stringify(capped));
          window.localStorage.setItem(scopedHistoryLocalKey, JSON.stringify(capped));
        } catch (ignoredErr) {
          logIgnoredError("pati-assistant-drawer:history-persist", ignoredErr);
        }
      }
    },
    [historyStorageKey, scopedHistoryLocalKey],
  );

  const demoSnapshot = useMemo(() => {
    if (mode !== "demo" || !demoCtx?.data) return null;
    void creditsVersion;
    return buildDemoAssistantSnapshot(demoCtx.data, shopName, scopeKey, jourLocal());
  }, [mode, demoCtx?.data, shopName, scopeKey, creditsVersion]);

  const demoCockpit = useMemo(() => {
    if (!demoSnapshot) return null;
    return buildRichCockpitSummary(demoSnapshot, assistantLocale);
  }, [demoSnapshot, assistantLocale]);

  const loadCloudCockpit = useCallback(async () => {
    if (mode !== "supabase") return;
    setIsLoadingCockpit(true);
    setCockpitError(null);
    const res = await getPatiCockpitRichAction(assistantLocale);
    if (res.ok) setCloudCockpit(res.cockpit);
    else setCockpitError(res.error);
    setIsLoadingCockpit(false);
  }, [mode, assistantLocale]);

  const handleOpenDrawer = useCallback(() => {
    if (loadedScopeRef.current !== historyStorageKey) {
      loadedScopeRef.current = historyStorageKey;
      setMessages(readStoredMessages(historyStorageKey, scopeKey, scopedHistoryLocalKey));
    }
    if (mode === "supabase" && isOnline && !cloudCockpit) {
      setIsLoadingCockpit(true);
    }
    setOpen(true);
  }, [historyStorageKey, scopedHistoryLocalKey, scopeKey, mode, isOnline, cloudCockpit]);

  const pendingPreview = useMemo<PendingPreview | null>(
    () => loadPendingPreview(scopeKey, authUserId, role),
    [scopeKey, authUserId, role],
  );

  const pendingCard = useMemo(() => {
    if (!pendingPreview) return null;
    const note = pick(
      "Référence conservée : vérifiez le montant puis validez depuis l'onglet correspondant.",
      "المرجع محفوظ : تحقق من المبلغ ثم أكمل من الشاشة المخصصة.",
      "Reference kept: check the amount, then confirm from the matching tab.",
    );
    const rows =
      pendingPreview.kind === "credit"
        ? [
            { label: "Client", value: pendingPreview.credit.customer },
            { label: "Montant", value: pendingPreview.credit.amountDa, isCurrency: true },
            { label: "Solde restant", value: pendingPreview.credit.balanceDa, isCurrency: true },
            { label: "Référence", value: pendingPreview.credit.idempotencyKey },
          ]
        : pendingPreview.kind === "stock"
          ? [
              { label: "Article", value: pendingPreview.stock.articleName },
              { label: "Quantité", value: `${pendingPreview.stock.quantity} ${pendingPreview.stock.unit}` },
              { label: "Prix unitaire", value: pendingPreview.stock.unitPriceDa, isCurrency: true },
              { label: "Lieu", value: pendingPreview.stock.siteName },
              { label: "Référence", value: pendingPreview.stock.idempotencyKey },
            ]
          : pendingPreview.kind === "loss"
            ? [
                { label: "Article", value: pendingPreview.loss.articleName },
                { label: "Lot", value: pendingPreview.loss.lotNumber },
                { label: "Quantité", value: `${pendingPreview.loss.quantity} ${pendingPreview.loss.unit}` },
                { label: "Motif", value: pendingPreview.loss.reason },
                { label: "Référence", value: pendingPreview.loss.idempotencyKey },
              ]
            : [
                { label: "Client", value: pendingPreview.reglement.nom },
                { label: "Montant", value: pendingPreview.reglement.montantDa, isCurrency: true },
                { label: "Crédit", value: pendingPreview.reglement.creditId },
                { label: "Référence", value: pendingPreview.reglement.cle },
              ];
    const testid =
      pendingPreview.kind === "credit"
        ? "pati-credit-pending"
        : pendingPreview.kind === "stock"
          ? "pati-stock-preview"
          : pendingPreview.kind === "loss"
            ? "pati-loss-preview"
            : "pati-credit-v68-pending";
    return (
      <PendingPreviewCard
        testid={testid}
        title={pick("Écriture en attente", "عملية بانتظار التحقق", "Write operation awaiting review")}
        rows={rows}
        note={note}
      />
    );
  }, [pendingPreview, pick]);

  useEffect(() => {
    if (!open || mode !== "supabase" || !isOnline) return;
    let cancelled = false;
    void getPatiCockpitRichAction(assistantLocale).then((res) => {
      if (cancelled) return;
      if (res.ok) {
        setCloudCockpit(res.cockpit);
        setCockpitError(null);
      } else {
        setCockpitError(res.error);
      }
      setIsLoadingCockpit(false);
    });
    return () => {
      cancelled = true;
    };
  }, [open, mode, isOnline, assistantLocale]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  useEffect(() => {
    if (open && activeTab === "assistant") {
      feedEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
    }
  }, [messages.length, open, activeTab]);

  const autocompleteItems = useMemo(() => {
    const trimmed = input.trim();
    if (trimmed.length < 2) return [];
    const tokens = trimmed.split(/\s+/);
    const lastWord = normalizeText(tokens[tokens.length - 1] ?? "");
    if (lastWord.length < 2) return [];

    const pool: { label: string; kind: "article" | "client" }[] = [];
    if (demoSnapshot) {
      for (const a of demoSnapshot.articles) pool.push({ label: a.nom, kind: "article" });
      for (const c of demoSnapshot.credits) {
        if (c.statut === "ouvert" && c.montantTotalDa > c.montantRegleDa) {
          pool.push({ label: c.nomDebiteur, kind: "client" });
        }
      }
    } else if (cloudCockpit) {
      for (const d of cloudCockpit.topDebtors) pool.push({ label: d.title, kind: "client" });
      for (const p of cloudCockpit.suggestedProduction) pool.push({ label: p.title, kind: "article" });
    }

    const seen = new Set<string>();
    const matches: { label: string; kind: "article" | "client" }[] = [];
    for (const item of pool) {
      const norm = normalizeText(item.label);
      if (seen.has(norm)) continue;
      if (norm.includes(lastWord) && norm !== lastWord) {
        seen.add(norm);
        matches.push(item);
        if (matches.length >= 4) break;
      }
    }
    return matches;
  }, [input, demoSnapshot, cloudCockpit]);

  const applyAutocomplete = useCallback((label: string) => {
    setInput((prev) => {
      const parts = prev.trimEnd().split(/\s+/);
      parts[parts.length - 1] = label;
      return `${parts.join(" ")} `;
    });
    inputRef.current?.focus();
  }, []);

  const submitQuery = useCallback(
    (rawQuery: string) => {
      const text = rawQuery.trim();
      if (!text) return;

      setActiveTab("assistant");
      setInput("");

      const userMsg: StoredMessage = {
        id: crypto.randomUUID(),
        role: "user",
        text,
        at: new Date().toISOString(),
      };
      const baseMessages = [...messages, userMsg];
      persistMessages(baseMessages);

      if (mode === "demo") {
        if (!demoSnapshot) return;
        const response = runAssistantEngine(text, demoSnapshot, assistantLocale);
        const assistantMsg: StoredMessage = {
          id: response.id,
          role: "assistant",
          response,
          at: new Date().toISOString(),
          actionState: response.pendingAction ? "pending" : undefined,
          feedback: null,
        };
        persistMessages([...baseMessages, assistantMsg]);
        return;
      }

      if (!isOnline) {
        const offlineResponse: AssistantResponse = {
          id: crypto.randomUUID(),
          intent: "inconnu",
          confidence: 0,
          title: pick("Connexion requise (mode Cloud)", "غير متصل بالإنترنت", "Connection required (Cloud mode)"),
          summary: pick(
            "L'assistant a besoin d'une connexion pour lire les chiffres réels en base Cloud. Réessayez dès le retour du réseau.",
            "يتطلب المساعد الاتصال بالخادم لقراءة بيانات المحل المحدّثة. أعد المحاولة عند عودة الشبكة.",
            "The assistant needs an internet connection to read live Cloud bakery data. Try again when online.",
          ),
          sourceLabel: pick("Hors ligne", "وضع غير متصل", "Offline"),
          periodLabel: jourLocal(),
          kpis: [],
          rows: [],
          links: [],
          quickSuggestions: [],
          pendingAction: null,
          isUnknown: true,
        };
        persistMessages([...baseMessages, { id: offlineResponse.id, role: "assistant", response: offlineResponse, at: new Date().toISOString() }]);
        return;
      }

      startTransition(async () => {
        const res = await askPatiAssistantAction({ text, locale: assistantLocale });
        if (res.ok) {
          setCloudCockpit(res.cockpit);
          persistMessages([
            ...baseMessages,
            {
              id: res.response.id,
              role: "assistant",
              response: res.response,
              at: new Date().toISOString(),
              actionState: res.response.pendingAction ? "pending" : undefined,
              feedback: null,
            },
          ]);
        } else {
          const errResp: AssistantResponse = {
            id: crypto.randomUUID(),
            intent: "inconnu",
            confidence: 0,
            title: pick("Requête indisponible", "تعذر تنفيذ الطلب", "Request unavailable"),
            summary: res.error,
            sourceLabel: "Cloud",
            periodLabel: jourLocal(),
            kpis: [],
            rows: [],
            links: [],
            quickSuggestions: [],
            pendingAction: null,
            isUnknown: true,
          };
          persistMessages([...baseMessages, { id: errResp.id, role: "assistant", response: errResp, at: new Date().toISOString() }]);
        }
      });
    },
    [messages, persistMessages, mode, demoSnapshot, assistantLocale, isOnline, pick],
  );

  const handleConfirmAction = useCallback(
    async (msgId: string, preview: AssistantActionPreview) => {
      if (confirmingMsgId) return;
      setConfirmingMsgId(msgId);

      const payload = buildConfirmPayload(preview);
      let result: AssistantExecutionResult;

      if (mode === "demo") {
        result = !demoCtx?.data
          ? { ok: false, message: pick("Espace démo non initialisé.", "فضاء التجربة غير مهيأ.", "Demo workspace not initialized.") }
          : executeDemoAssistantConfirm(demoCtx.data, demoCtx.save, payload, scopeKey, shopName);
      } else if (!isOnline) {
        result = {
          ok: false,
          message: pick(
            "Connexion requise pour confirmer cette écriture en base Cloud.",
            "الاتصال مطلوب لتأكيد هذه العملية.",
            "Internet connection required to confirm this Cloud update.",
          ),
        };
      } else {
        result = await confirmPatiAssistantAction(payload);
        if (result.ok) void loadCloudCockpit();
      }

      persistMessages(
        messages.map((m) =>
          m.id === msgId && m.role === "assistant"
            ? { ...m, actionState: result.ok ? "confirmed" : "error", actionResult: result }
            : m,
        ),
      );
      setConfirmingMsgId(null);
    },
    [confirmingMsgId, mode, demoCtx, scopeKey, shopName, isOnline, pick, loadCloudCockpit, messages, persistMessages],
  );

  const handleCancelAction = useCallback(
    (msgId: string) => {
      persistMessages(
        messages.map((m) =>
          m.id === msgId && m.role === "assistant"
            ? {
                ...m,
                actionState: "cancelled",
                actionResult: {
                  ok: false,
                  message: pick(
                    "Action annulée. Aucune écriture effectuée.",
                    "تم إلغاء العملية.",
                    "Action cancelled. No changes were saved.",
                  ),
                },
              }
            : m,
        ),
      );
    },
    [messages, persistMessages, pick],
  );

  const handleFeedback = useCallback(
    (msgId: string, value: "up" | "down") => {
      persistMessages(
        messages.map((m) => (m.id === msgId && m.role === "assistant" ? { ...m, feedback: value } : m)),
      );
      if (typeof window !== "undefined") {
        try {
          const raw = window.sessionStorage.getItem(feedbackStorageKey);
          const cur: FeedbackCounters = raw ? (JSON.parse(raw) as FeedbackCounters) : { up: 0, down: 0 };
          window.sessionStorage.setItem(
            feedbackStorageKey,
            JSON.stringify({
              up: (cur.up ?? 0) + (value === "up" ? 1 : 0),
              down: (cur.down ?? 0) + (value === "down" ? 1 : 0),
            }),
          );
        } catch (ignoredErr) {
          logIgnoredError("pati-assistant-drawer:feedback-persist", ignoredErr);
        }
      }
    },
    [messages, persistMessages, feedbackStorageKey],
  );

  const toggleVoice = useCallback(() => {
    if (typeof window === "undefined") return;
    if (listening && speechRef.current) {
      speechRef.current.stop();
      setListening(false);
      return;
    }
    const w = window as unknown as WindowWithSpeech;
    const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!Ctor) return;
    try {
      const rec = new Ctor();
      rec.lang = isAr ? "ar-DZ" : isEn ? "en-US" : "fr-FR";
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      rec.onresult = (event) => {
        const transcript = event.results?.[0]?.[0]?.transcript?.trim();
        if (transcript) {
          setInput(transcript);
          inputRef.current?.focus();
        }
      };
      rec.onerror = () => setListening(false);
      rec.onend = () => setListening(false);
      speechRef.current = rec;
      setListening(true);
      rec.start();
    } catch {
      setListening(false);
    }
  }, [listening, isAr, isEn]);

  const cockpit = mode === "demo" ? demoCockpit : cloudCockpit;
  const urgentCount = cockpit?.kpis.urgentAlertsCount ?? 0;
  const quickChips = isAr ? QUICK_CHIPS_AR : isEn ? QUICK_CHIPS_EN : QUICK_CHIPS_FR;

  return (
    <div data-i18n-skip="" dir={isAr ? "rtl" : "ltr"}>
      {!open && (
        <button
          type="button"
          onClick={handleOpenDrawer}
          aria-label={pick("Ouvrir PâtiAssistant", "فتح مساعد باتي", "Open PâtiAssistant")}
          data-testid="pati-assistant-launcher"
          className="pg-pati-launcher fixed bottom-4 end-4 z-40 inline-flex h-10 items-center gap-2 rounded-lg border px-3.5 text-[13px] font-semibold transition-colors active:scale-[0.985]"
          style={{
            background: "var(--pg-accent)",
            borderColor: "var(--pg-accent-hover)",
            color: "var(--pg-on-accent)",
            boxShadow: "var(--ds-shadow-md)",
          }}
        >
          <SparkleCompassIcon size={17} />
          <span>{pick("PâtiAssistant", "مساعد باتي", "PâtiAssistant")}</span>
          {urgentCount > 0 && (
            <span
              className="tabular-nums inline-flex h-5 min-w-5 items-center justify-center rounded-md px-1 text-[11px] font-extrabold"
              style={{ background: "var(--pg-bad-bg)", color: "var(--pg-bad-ink)" }}
              aria-label={pick(`${urgentCount} alertes urgentes`, `${urgentCount} تنبيهات عاجلة`, `${urgentCount} urgent alerts`)}
            >
              {urgentCount}
            </span>
          )}
        </button>
      )}

      {open && (
        <>
          <div aria-hidden="true" onClick={() => setOpen(false)} className="fixed inset-0 z-40 bg-black/35" />
          <aside
            role="dialog"
            aria-modal="true"
            aria-label={pick("PâtiAssistant Propriétaire", "مساعد باتي للمالك", "Owner PâtiAssistant")}
            data-testid="pati-assistant-drawer"
            className="fixed inset-y-0 end-0 z-50 flex w-full max-w-[440px] flex-col border-s"
            style={{
              background: "var(--pg-bg)",
              borderColor: "var(--pg-line)",
              color: "var(--pg-ink)",
              boxShadow: "var(--pg-shadow)",
            }}
          >
            <header
              className="flex items-center justify-between gap-2 border-b px-4 py-3"
              style={{ background: "var(--pg-surface)", borderColor: "var(--pg-line)" }}
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <span
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg"
                  style={{ background: "var(--pg-tint)", color: "var(--pg-accent)" }}
                >
                  <SparkleCompassIcon size={18} />
                </span>
                <div className="min-w-0">
                  <h2 className="truncate text-[15px] font-extrabold leading-tight">
                    {pick("PâtiAssistant", "مساعد باتي · قمرة المالك", "PâtiAssistant")}
                  </h2>
                  <p className="truncate text-[11px] font-medium" style={{ color: "var(--pg-muted)" }}>
                    {shopName} ·{" "}
                    {mode === "demo"
                      ? pick("Démo locale", "بيانات تجريبية محلية", "Local demo")
                      : pick("Données réelles · Cloud", "بيانات حقيقية · Cloud", "Live data · Cloud")}
                  </p>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1">
                {activeTab === "cockpit" && mode === "supabase" && (
                  <button
                    type="button"
                    onClick={() => void loadCloudCockpit()}
                    disabled={isLoadingCockpit}
                    aria-label={pick("Actualiser le cockpit", "تحديث", "Refresh cockpit")}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border transition-opacity hover:opacity-80 disabled:opacity-40"
                    style={{ background: "var(--pg-subtle)", borderColor: "var(--pg-line)", color: "var(--pg-ink)" }}
                  >
                    <RefreshIcon size={14} />
                  </button>
                )}
                {activeTab === "assistant" && messages.length > 0 && (
                  <button
                    type="button"
                    onClick={() => persistMessages([])}
                    className="inline-flex h-8 items-center rounded-lg border px-2 text-[11px] font-semibold transition-opacity hover:opacity-80"
                    style={{ background: "var(--pg-subtle)", borderColor: "var(--pg-line)", color: "var(--pg-muted)" }}
                  >
                    {pick("Effacer", "مسح", "Clear")}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  aria-label={pick("Fermer PâtiAssistant", "إغلاق", "Close PâtiAssistant")}
                  data-testid="pati-assistant-close"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border transition-opacity hover:opacity-80"
                  style={{ background: "var(--pg-subtle)", borderColor: "var(--pg-line)", color: "var(--pg-ink)" }}
                >
                  <CloseIcon size={16} />
                </button>
              </div>
            </header>

            <div
              role="tablist"
              aria-label={pick("Vues PâtiAssistant", "أوضاع المساعد", "PâtiAssistant views")}
              className="grid grid-cols-2 gap-1.5 border-b px-4 py-2"
              style={{ background: "var(--pg-surface)", borderColor: "var(--pg-line)" }}
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "cockpit"}
                data-testid="pati-tab-cockpit"
                onClick={() => setActiveTab("cockpit")}
                className="rounded-lg py-1.5 text-[12.5px] font-bold transition-colors"
                style={
                  activeTab === "cockpit"
                    ? { background: "var(--pg-accent)", color: "var(--pg-on-accent)" }
                    : { background: "var(--pg-subtle)", color: "var(--pg-muted)" }
                }
              >
                {pick("Cockpit matin", "قمرة الصباح", "Morning cockpit")}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "assistant"}
                data-testid="pati-tab-assistant"
                onClick={() => setActiveTab("assistant")}
                className="rounded-lg py-1.5 text-[12.5px] font-bold transition-colors"
                style={
                  activeTab === "assistant"
                    ? { background: "var(--pg-accent)", color: "var(--pg-on-accent)" }
                    : { background: "var(--pg-subtle)", color: "var(--pg-muted)" }
                }
              >
                {pick("Assistant", "المساعد الفوري", "Assistant")}
              </button>
            </div>

            {pendingCard}

            {mode === "supabase" && !isOnline && (
              <div
                role="status"
                className="border-b px-4 py-2 text-[12px] font-medium"
                style={{ background: "var(--pg-warn-bg)", borderColor: "var(--pg-warn-line)", color: "var(--pg-warn-ink)" }}
              >
                {pick(
                  "Mode hors ligne détecté : la lecture Cloud et les validations nécessitent le retour de la connexion.",
                  "أنت غير متصل بالشبكة. البيانات السحابية والأوامر تتطلب اتصالاً بالإنترنت.",
                  "Offline mode detected: Cloud data reads and action confirmations require an active connection.",
                )}
              </div>
            )}

            {activeTab === "cockpit" && (
              <PatiCockpitTab
                cockpit={cockpit}
                isLoading={isLoadingCockpit}
                error={cockpitError}
                isAr={isAr}
                isEn={isEn}
                onClose={() => setOpen(false)}
                onSubmitQuery={submitQuery}
              />
            )}

            {activeTab === "assistant" && (
              <>
                <div
                  className="flex flex-nowrap gap-1.5 overflow-x-auto border-b px-4 py-2"
                  style={{ background: "var(--pg-surface)", borderColor: "var(--pg-line)" }}
                >
                  {quickChips.map((chip) => (
                    <button
                      key={chip.label}
                      type="button"
                      onClick={() => submitQuery(chip.query)}
                      className="shrink-0 whitespace-nowrap rounded-lg border px-2.5 py-1 text-[11.5px] font-semibold transition-opacity hover:opacity-85"
                      style={{ background: "var(--pg-subtle)", borderColor: "var(--pg-line)", color: "var(--pg-ink)" }}
                    >
                      {chip.label}
                    </button>
                  ))}
                </div>

                <div className="flex-1 space-y-3 overflow-y-auto px-4 py-3.5">
                  {messages.length === 0 && (
                    <div
                      className="rounded-xl border p-4"
                      style={{ background: "var(--pg-surface)", borderColor: "var(--pg-line)" }}
                    >
                      <h3 className="text-[14px] font-extrabold">
                        {pick(
                          "Posez une question ou lancez une action guidée",
                          "اسأل عن محلك بالعربية أو الدارجة أو الفرنسية",
                          "Ask a question or run a guided action",
                        )}
                      </h3>
                      <p className="mt-1 text-[12.5px] leading-relaxed" style={{ color: "var(--pg-muted)" }}>
                        {pick(
                          "Chaque chiffre provient directement des données réelles de votre boutique. Aucune écriture n'est effectuée sans votre confirmation.",
                          "كل الأرقام مستخرجة مباشرة من بيانات محلك الحقيقية. كل عملية كتابة تمر عبر معاينة وتأكيد يدوي.",
                          "Every figure comes directly from your shop’s live data. No change is ever saved without your explicit confirmation.",
                        )}
                      </p>
                      <div className="mt-3 flex flex-wrap gap-1.5">
                        {(isAr
                          ? ["شحال بعنا البارح؟", "وشحال بقالنا زبدة؟", "إلى طلعت الزبدة لـ 1200 دج", "غدوة حضر 20 إكلير"]
                          : isEn
                            ? [
                                { label: "Yesterday’s sales?", query: "C'était comment hier ?" },
                                { label: "Butter left in stock?", query: "Il reste du beurre ?" },
                                { label: "If butter rises to 1200 DA", query: "Si le beurre passe à 1200 DA" },
                                { label: "Tomorrow 20 éclairs", query: "Demain 20 éclairs" },
                              ]
                            : ["C'était comment hier ?", "Il reste du beurre ?", "Si le beurre passe à 1200 DA", "Demain 20 éclairs"]
                        ).map((item) => {
                          const label = typeof item === "string" ? item : item.label;
                          const query = typeof item === "string" ? item : item.query;
                          return (
                            <button
                              key={label}
                              type="button"
                              onClick={() => submitQuery(query)}
                              className="rounded-lg border px-2.5 py-1 text-[11.5px] font-semibold transition-opacity hover:opacity-85"
                              style={{ background: "var(--pg-tint)", borderColor: "var(--pg-tint-border)", color: "var(--pg-accent)" }}
                            >
                              {label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {messages.map((msg) => {
                    if (msg.role === "user") {
                      return (
                        <div key={msg.id} className="flex justify-end">
                          <div
                            className="max-w-[85%] rounded-2xl rounded-ee-sm px-3.5 py-2 text-[13px] font-medium"
                            style={{ background: "var(--pg-accent)", color: "var(--pg-on-accent)" }}
                          >
                            {msg.text}
                          </div>
                        </div>
                      );
                    }
                    return (
                      <PatiMessageCard
                        key={msg.id}
                        msg={msg}
                        isAr={isAr}
                        isEn={isEn}
                        isConfirming={confirmingMsgId === msg.id}
                        onClose={() => setOpen(false)}
                        onSubmitQuery={submitQuery}
                        onConfirmAction={(id, preview) => void handleConfirmAction(id, preview)}
                        onCancelAction={handleCancelAction}
                        onFeedback={handleFeedback}
                      />
                    );
                  })}

                  {isPending && (
                    <div
                      className="rounded-xl border px-3.5 py-2.5 text-[12.5px]"
                      style={{ background: "var(--pg-surface)", borderColor: "var(--pg-line)", color: "var(--pg-muted)" }}
                    >
                      {pick("Lecture des données réelles...", "جاري الحساب من بيانات المحل...", "Reading live shop data...")}
                    </div>
                  )}

                  <div ref={feedEndRef} />
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    submitQuery(input);
                  }}
                  className="border-t px-3.5 py-3"
                  style={{ background: "var(--pg-surface)", borderColor: "var(--pg-line)" }}
                >
                  {autocompleteItems.length > 0 && (
                    <div className="mb-2 flex flex-wrap gap-1.5">
                      {autocompleteItems.map((item) => (
                        <button
                          key={`${item.kind}-${item.label}`}
                          type="button"
                          onClick={() => applyAutocomplete(item.label)}
                          className="rounded-md border px-2 py-0.5 text-[11px] font-semibold"
                          style={{ background: "var(--pg-tint)", borderColor: "var(--pg-tint-border)", color: "var(--pg-accent)" }}
                        >
                          {item.label}
                        </button>
                      ))}
                    </div>
                  )}

                  <div className="flex items-center gap-1.5">
                    <input
                      ref={inputRef}
                      type="text"
                      value={input}
                      onChange={(e) => setInput(e.target.value)}
                      placeholder={pick(
                        "Ex : Bilan d'hier, Il reste du beurre ?, Demain 20 éclairs...",
                        "مثال: شحال بعنا البارح؟ أو 20 إكلير غدوة",
                        "e.g. Yesterday’s sales, Butter stock, Tomorrow 20 éclairs...",
                      )}
                      aria-label={pick("Commande ou question pour PâtiAssistant", "سؤال أو أمر للمساعد", "Command or question for PâtiAssistant")}
                      data-testid="pati-assistant-input"
                      maxLength={400}
                      className="min-w-0 flex-1 rounded-xl border px-3 py-2 text-[13px] outline-none"
                      style={{ background: "var(--pg-bg)", borderColor: "var(--pg-line)", color: "var(--pg-ink)" }}
                    />

                    {speechSupported && (
                      <button
                        type="button"
                        onClick={toggleVoice}
                        aria-label={
                          listening
                            ? pick("Arrêter la dictée vocale", "إيقاف التسجيل الصوتي", "Stop voice dictation")
                            : pick("Dicter une question", "إملاء صوتي", "Dictate a question")
                        }
                        className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border transition-colors"
                        style={
                          listening
                            ? { background: "var(--pg-bad-bg)", borderColor: "var(--pg-bad-line)", color: "var(--pg-bad-ink)" }
                            : { background: "var(--pg-subtle)", borderColor: "var(--pg-line)", color: "var(--pg-ink)" }
                        }
                      >
                        <MicIcon size={16} />
                      </button>
                    )}

                    <button
                      type="submit"
                      disabled={!input.trim() || isPending || Boolean(pendingPreview)}
                      aria-label={pick("Envoyer", "إرسال", "Send")}
                      data-testid="pati-assistant-send"
                      className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition-opacity hover:opacity-90 disabled:opacity-40"
                      style={{ background: "var(--pg-accent)", color: "var(--pg-on-accent)" }}
                    >
                      <SendIcon size={15} />
                    </button>
                  </div>
                </form>
              </>
            )}
          </aside>
        </>
      )}
    </div>
  );
}
