"use client";

import { logIgnoredError } from "@/lib/safe-error";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { confirmerReglementPati, confirmPatiCreditAction, confirmPatiStockAction, confirmPatiLossAction, getPatiCockpitAction, getPatiCockpitRichAction, askPatiAssistantAction, confirmPatiAssistantAction, preparePatiStockAction, preparePatiLossAction } from "@/lib/assistant/actions-assistant";
import { useLocale } from "@/components/locale-provider";
import { useOptionalDemoWorkspace } from "@/components/demo-workspace";
import { prepareDemoAction, type DemoActionPreview } from "@/lib/assistant/demo-actions";
import { buildDemoSnapshot, demoCredits, runDemoClientReminder } from "@/lib/assistant/demo-adapter";
import { buildCockpitSummary, type CockpitSummary } from "@/lib/assistant/engine";
import { parseIntent } from "@/lib/assistant/nlu-deterministic";
import { LOSS_PENDING_PREFIX, parsePendingLoss, type PendingLoss } from "@/lib/assistant/loss-confirm";
import type { LossPreview } from "@/lib/assistant/loss-preview";
import type { StockPreview } from "@/lib/assistant/stock-preview";
import { STOCK_PENDING_PREFIX, parsePendingStock, type PendingStock } from "@/lib/assistant/stock-confirm";
import { prepareCreditPreview, type CreditPreview } from "@/lib/assistant/credit-preview";
import { CREDIT_PENDING_PREFIX, parsePendingCredit, type PendingCredit } from "@/lib/assistant/credit-confirm";
import { CREDIT_PENDING_PREFIX as V68_PENDING_PREFIX, parseCreditPreview, type CreditPreview as V68Credit } from "@/lib/assistant/credit-preview-v68";
import { uniqueCatalogMatch } from "@/lib/assistant/catalog-match";
import { answerReadQuestion } from "@/lib/assistant/read-response";
import { assistantWhatsappDetails, CLOUD_PENDING_PREFIX, HISTORY_PREFIX, MAX_HISTORY, parseCloudPending, parseHistory, safeAssistantWhatsappHref, safeAssistantWhatsappLabel, type HistoryMessage } from "@/lib/assistant/history";
import { scopedStorageKey } from "@/lib/client-storage-isolation";
import type { AssistantActionPreview, AssistantConfirmPayload, CockpitSummary as RichCockpitSummary } from "@/lib/assistant/types";
import { dinars, jourLocal } from "@/lib/workspace-data";

const subscribeOnline = (notify: () => void) => { window.addEventListener("online", notify); window.addEventListener("offline", notify); return () => { window.removeEventListener("online", notify); window.removeEventListener("offline", notify); }; };
const onlineSnapshot = () => navigator.onLine;
const serverOnlineSnapshot = () => true;
interface SpeechRecognitionAlternative { transcript: string }
interface SpeechRecognitionEvent { results: ArrayLike<ArrayLike<SpeechRecognitionAlternative>> }
interface SpeechRecognitionInstance { lang: string; interimResults: boolean; maxAlternatives: number; onresult: ((event: SpeechRecognitionEvent) => void) | null; onerror: (() => void) | null; onend: (() => void) | null; start: () => void; stop: () => void }
interface SpeechWindow extends Window { SpeechRecognition?: new () => SpeechRecognitionInstance; webkitSpeechRecognition?: new () => SpeechRecognitionInstance }
const speechSnapshot = () => { const w = window as SpeechWindow; return Boolean(w.SpeechRecognition || w.webkitSpeechRecognition); };
const noSpeechSnapshot = () => false;
const subscribeSpeech = () => () => {};
type CockpitView = { todayRevenueDa: number; openCreditsDa: number; cashVarianceDa: number | null; alerts: { articleId: string; name: string; text: string }[]; cakes: { id: string; name: string; date: string; balanceDa: number; value?: string; whatsappHref?: string }[]; debtors: { id: string; name: string; balanceDa: number; value?: string; whatsappHref?: string }[]; suggestedProduction: { articleId: string; name: string; quantity: number; unit: string; value?: string }[]; supplierWhatsappHref: string | null };

/** Les écritures Cloud ne sont actives que derrière leur indicateur de déploiement. */
export default function PatiAssistantDrawer({ mode, shopName, scopeKey, clientId, authUserId, creditWritesEnabled, v68WritesEnabled, stockWritesEnabled, lossWritesEnabled }: { clientId: string; authUserId: string; mode: "demo" | "supabase"; shopName: string; scopeKey: string; creditWritesEnabled: boolean; v68WritesEnabled: boolean; stockWritesEnabled: boolean; lossWritesEnabled: boolean }) {
  const demo = useOptionalDemoWorkspace();
  const { locale } = useLocale();
  const ar = locale === "ar";
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"cockpit" | "assistant">("cockpit");
  const [summary, setSummary] = useState<CockpitSummary | null>(null);
  const [rich, setRich] = useState<RichCockpitSummary | null>(null);
  const [cloudPreview, setCloudPreview] = useState<AssistantActionPreview | null>(null);
  const [cloudPending, setCloudPending] = useState<AssistantActionPreview | null>(null);
  const [closingCloud, setClosingCloud] = useState(false);
  const [listening, setListening] = useState(false);
  const speech = useRef<SpeechRecognitionInstance | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const cloudBusy = useRef(false);
  const speechSupported = useSyncExternalStore(subscribeSpeech, speechSnapshot, noSpeechSnapshot);
  const historyKey = mode === "supabase" ? scopedStorageKey("patisgest_pati_history_v1", {clientId,authUserId,role:"proprietaire"}) : `${HISTORY_PREFIX}${scopeKey}`;
  const cloudPendingKey = scopedStorageKey(CLOUD_PENDING_PREFIX, { clientId, authUserId, role: "proprietaire" });
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [input, setInput] = useState("");
  const [messages, setMessages] = useState<HistoryMessage[]>([]);
  const busy = useRef(false);
  const messagesRef = useRef<HistoryMessage[]>([]);
  const isOnline = useSyncExternalStore(subscribeOnline, onlineSnapshot, serverOnlineSnapshot);
  const [preview, setPreview] = useState<DemoActionPreview | null>(null);
  const [lossPreview, setLossPreview] = useState<LossPreview | null>(null);
  const [stockPreview, setStockPreview] = useState<StockPreview | null>(null);
  const [creditPreview, setCreditPreview] = useState<CreditPreview | null>(null);
  const [v68Pending, setV68Pending] = useState<V68Credit | null>(null);
  const [closingV68, setClosingV68] = useState(false);
  const [pendingCredit, setPendingCredit] = useState<PendingCredit | null>(null);
  const [pendingLoss, setPendingLoss] = useState<PendingLoss | null>(null);
  const [pendingStock, setPendingStock] = useState<PendingStock | null>(null);
  const [creditError, setCreditError] = useState<string | null>(null);
  const [creditBusy, setCreditBusy] = useState(false);
  const launcher = useRef<HTMLButtonElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLElement>(null);
  const saveMessages = (next: HistoryMessage[]) => {
    const limited = next.slice(-MAX_HISTORY);
    messagesRef.current = limited;
    setMessages(limited);
    try { if (mode === "supabase") { sessionStorage.setItem(historyKey, JSON.stringify(limited)); localStorage.removeItem(`${HISTORY_PREFIX}${scopeKey}`); } else localStorage.setItem(historyKey, JSON.stringify(limited)); } catch (error) { logIgnoredError("pati-assistant-history-save", error); }
  };
  const openDrawer = () => {
    try { if (mode === "supabase") localStorage.removeItem(`${HISTORY_PREFIX}${scopeKey}`); const stored = parseHistory((mode === "supabase" ? sessionStorage : localStorage).getItem(historyKey)); messagesRef.current = stored; setMessages(stored); } catch { messagesRef.current = []; setMessages([]); }
    try {
      const rawCloud = mode === "supabase" ? sessionStorage.getItem(cloudPendingKey) : null;
      const savedCloud = parseCloudPending(rawCloud);
      if (rawCloud && !savedCloud) setCreditError("Aperçu Cloud illisible : vérifiez le module concerné avant toute nouvelle opération.");
      setCloudPending(savedCloud); if (savedCloud) setCloudPreview(savedCloud);
      const raw = localStorage.getItem(`${CREDIT_PENDING_PREFIX}${scopeKey}`);
      const saved = parsePendingCredit(raw);
      const rawV68 = localStorage.getItem(`${V68_PENDING_PREFIX}${scopeKey}`);
      const savedV68 = parseCreditPreview(rawV68);
      setV68Pending(savedV68);
      const rawStock = localStorage.getItem(`${STOCK_PENDING_PREFIX}${scopeKey}`);
      const savedStock = parsePendingStock(rawStock);
      const rawLoss = localStorage.getItem(`${LOSS_PENDING_PREFIX}${scopeKey}`);
      const savedLoss = parsePendingLoss(rawLoss);
      setPendingCredit(saved); setPendingStock(savedStock); setPendingLoss(savedLoss);
      setCreditError((raw && !saved) || (rawV68 && !savedV68) || (rawStock && !savedStock) || (rawLoss && !savedLoss) ? "Opération en attente illisible : vérifiez les données avant toute nouvelle opération." : rawCloud && !savedCloud ? "Aperçu Cloud illisible : vérifiez le module concerné avant toute nouvelle opération." : null);
      setTab(saved || savedV68 || savedStock || savedLoss || savedCloud ? "assistant" : "cockpit");
    } catch { setCreditError("Stockage indisponible : aucune écriture ne peut être lancée."); setTab("cockpit"); }
    setOpen(true); void load();
  };
  const load = async () => {
    setError(null);
    if (mode === "supabase") {
      setLoading(true);
      try {
        const [legacyResult, richResult] = await Promise.allSettled([getPatiCockpitAction(), getPatiCockpitRichAction(ar ? "ar" : locale === "en" ? "en" : "fr")]);
        const legacy = legacyResult.status === "fulfilled" ? legacyResult.value : null;
        const enhanced = richResult.status === "fulfilled" ? richResult.value : null;
        if (legacy?.ok) setSummary(legacy.cockpit); else setSummary(null);
        if (enhanced?.ok) setRich(enhanced.cockpit); else setRich(null);
        if (!legacy?.ok && !enhanced?.ok) setError((legacy && !legacy.ok ? legacy.error : null) ?? (enhanced && !enhanced.ok ? enhanced.error : null) ?? "Impossible de charger les données Cloud.");
        else if (!legacy?.ok && legacy && !legacy.ok && !legacy.error.includes("Modules requis")) setError(legacy.error);
        else setError(null);
        return legacy?.ok ? legacy.cockpit : null;
      } catch { setSummary(null); setRich(null); setError("Impossible de charger les données Cloud."); return null; }
      finally { setLoading(false); }
    }
    if (!demo?.data) { setSummary(null); return null; }
    const today = jourLocal();
    const credits = demoCredits(today);
    const next = credits ? buildCockpitSummary(buildDemoSnapshot(demo.data, credits, today, shopName)) : null;
    setSummary(next);
    return next;
  };
  const dismiss = () => { speech.current?.stop(); setListening(false); setOpen(false); requestAnimationFrame(() => launcher.current?.focus()); };
  useEffect(() => {
    if (!open) return;
    close.current?.focus();
    const handler = (event: KeyboardEvent) => {
      if (event.key === "Escape") { speech.current?.stop(); setListening(false); setOpen(false); requestAnimationFrame(() => launcher.current?.focus()); }
      if (event.key === "Tab" && dialog.current) {
        const nodes = [...dialog.current.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], input:not([disabled]), [tabindex="0"]')];
        if (!nodes.length) return;
        if (event.shiftKey && document.activeElement === nodes[0]) { event.preventDefault(); nodes[nodes.length - 1].focus(); }
        else if (!event.shiftKey && document.activeElement === nodes[nodes.length - 1]) { event.preventDefault(); nodes[0].focus(); }
      }
    };
    window.addEventListener("keydown", handler);
    return () => { window.removeEventListener("keydown", handler); speech.current?.stop(); };
  }, [open]);
  const submit = async (query: string) => {
    const text = query.trim().slice(0, 400);
    if (!text || busy.current || pendingCredit || v68Pending || pendingStock || pendingLoss || cloudPending || creditBusy) return;
    try { if (localStorage.getItem(`${CREDIT_PENDING_PREFIX}${scopeKey}`) || localStorage.getItem(`${V68_PENDING_PREFIX}${scopeKey}`) || localStorage.getItem(`${STOCK_PENDING_PREFIX}${scopeKey}`) || localStorage.getItem(`${LOSS_PENDING_PREFIX}${scopeKey}`) || (mode === "supabase" && sessionStorage.getItem(cloudPendingKey))) { setCreditError("Une opération doit d’abord être vérifiée."); return; } } catch { setCreditError("Stockage indisponible."); return; }
    busy.current = true;
    setTab("assistant"); setInput(""); setCloudPreview(null); setPreview(null); setCreditPreview(null); setStockPreview(null); setLossPreview(null);
    saveMessages([...messagesRef.current, { id: crypto.randomUUID(), role: "user", text }]);
    try {
      const parsed = parseIntent(text);
      const proposal = mode === "demo" && demo?.data && ["action_production_plan", "action_entree_stock"].includes(parsed.intent) ? prepareDemoAction(text, demo.data, jourLocal()) : null;
      if (proposal) { setPreview(proposal); return; }
      if (mode === "supabase" && isOnline && parsed.intent === "action_entree_stock") {
        const prepared = await preparePatiStockAction(text);
        if (prepared.ok) setStockPreview(prepared.preview);
        else saveMessages([...messagesRef.current, { id: crypto.randomUUID(), role: "assistant", text: prepared.error }]);
        return;
      }
      if (mode === "supabase" && isOnline && parsed.intent === "action_declarer_pertes") {
        const prepared = await preparePatiLossAction(text);
        if (prepared.ok) setLossPreview(prepared.preview);
        else saveMessages([...messagesRef.current, { id: crypto.randomUUID(), role: "assistant", text: prepared.error }]);
        return;
      }
      const current = mode === "supabase" && !isOnline ? null : await load();
      if (mode === "demo" && parsed.intent === "action_relance_client") {
        const credits = demoCredits(jourLocal());
        if (credits) {
          const rich = runDemoClientReminder(text, credits, jourLocal(), shopName, ar ? "ar" : locale === "en" ? "en" : "fr");
          saveMessages([...messagesRef.current, { id: crypto.randomUUID(), role: "assistant", text: rich.summary, ...(assistantWhatsappDetails(rich) ?? {}) }]);
          return;
        }
      }
      if (mode === "supabase" && parsed.intent === "action_encaisser_credit" && current) {
        const proposed = prepareCreditPreview(text, current.allDebtors, crypto.randomUUID());
        if (proposed) { setCreditPreview(proposed); return; }
      }
      if (mode === "supabase" && isOnline && (!(["action_entree_stock","action_declarer_pertes","action_encaisser_credit"].includes(parsed.intent)) || (parsed.intent === "action_encaisser_credit" && !current))) {
        const richResult = await askPatiAssistantAction({text,locale:ar ? "ar" : locale === "en" ? "en" : "fr"});
        if (richResult.ok) {
          setRich(richResult.cockpit);
          if (richResult.response.pendingAction) setCloudPreview(richResult.response.pendingAction);
          saveMessages([...messagesRef.current,{id:crypto.randomUUID(),role:"assistant",text:richResult.response.summary,...(assistantWhatsappDetails(richResult.response) ?? {})}]);
          return;
        }
        if (!current) { saveMessages([...messagesRef.current,{id:crypto.randomUUID(),role:"assistant",text:richResult.error}]); return; }
      }
      const href = parsed.intent === "action_relance_client" && current ? uniqueCatalogMatch(text, current.allDebtors)?.whatsappHref : undefined;
      const response = mode === "supabase" && !isOnline ? "Connexion requise pour accéder aux données Cloud. Réessayez en ligne." : answerReadQuestion(text, current, ar ? "ar" : "fr");
      saveMessages([...messagesRef.current, { id: crypto.randomUUID(), role: "assistant", text: response, ...(href ? { href } : {}) }]);
    } catch { saveMessages([...messagesRef.current,{id:crypto.randomUUID(),role:"assistant",text:ar ? "تعذر تنفيذ الطلب. أعد المحاولة." : "Requête indisponible. Réessayez."}]); }
    finally { busy.current = false; }
  };
  const toggleVoice = () => {
    if (listening && speech.current) { speech.current.stop(); setListening(false); return; }
    const w = window as SpeechWindow;
    const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!Ctor) { setCreditError(ar ? "التعرّف الصوتي غير متاح في هذا المتصفح." : "Reconnaissance vocale indisponible dans ce navigateur."); return; }
    try {
      const rec = new Ctor(); rec.lang = ar ? "ar-DZ" : locale === "en" ? "en-US" : "fr-FR"; rec.interimResults = false; rec.maxAlternatives = 1;
      rec.onresult = event => { const text = event.results?.[0]?.[0]?.transcript?.trim(); if (text) { setInput(text.slice(0, 400)); inputRef.current?.focus(); } };
      rec.onerror = () => { setListening(false); setCreditError(ar ? "تعذر التقاط الصوت. تحقق من الإذن والميكروفون." : "Impossible d’écouter. Vérifiez l’autorisation microphone."); };
      rec.onend = () => setListening(false); speech.current = rec; setListening(true); rec.start();
    } catch { setListening(false); setCreditError(ar ? "تعذر بدء الميكروفون." : "Impossible de démarrer le microphone."); }
  };
  const closeCloudPending = async () => {
    if (!cloudPending || creditBusy || !navigator.locks) { setCreditError("Verrouillage navigateur requis pour fermer cet aperçu."); return; }
    try { await navigator.locks.request(`${CREDIT_PENDING_PREFIX}${scopeKey}`, async () => { const saved = parseCloudPending(sessionStorage.getItem(cloudPendingKey)); if (!saved || saved.idempotencyKey !== cloudPending.idempotencyKey) { setCreditError("L’aperçu a changé. Rouvrez l’assistant et vérifiez le module."); return; } sessionStorage.removeItem(cloudPendingKey); setCloudPending(null); setCloudPreview(null); setClosingCloud(false); setCreditError(null); }); } catch { setCreditError("Impossible de fermer l’aperçu en sécurité."); }
  };
  const confirmCloudPreview = async () => {
    if (!cloudPreview || cloudBusy.current || creditBusy) return;
    if (!isOnline || !navigator.locks) { setCreditError("Connexion et verrouillage navigateur requis pour confirmer cette opération."); return; }
    const preview = cloudPending ?? cloudPreview;
    const payload: AssistantConfirmPayload = { kind:preview.kind,idempotencyKey:preview.idempotencyKey,date:preview.date,articleId:preview.articleId,recipeId:preview.recipeId,recipeVersionId:preview.recipeVersionId,siteId:preview.siteId,qty:preview.qty,unitPriceDa:preview.unitPriceDa,creditId:preview.creditId,amountDa:preview.amountDa };
    cloudBusy.current = true; setCreditBusy(true); setCreditError(null);
    try {
      await navigator.locks.request(`${CREDIT_PENDING_PREFIX}${scopeKey}`, async()=>{
        if (localStorage.getItem(`${CREDIT_PENDING_PREFIX}${scopeKey}`) || localStorage.getItem(`${V68_PENDING_PREFIX}${scopeKey}`) || localStorage.getItem(`${STOCK_PENDING_PREFIX}${scopeKey}`) || localStorage.getItem(`${LOSS_PENDING_PREFIX}${scopeKey}`)) { setCreditError("Une autre opération doit d’abord être vérifiée."); return; }
        const raw = sessionStorage.getItem(cloudPendingKey);
        const saved = parseCloudPending(raw);
        if (raw && (!saved || saved.idempotencyKey !== preview.idempotencyKey)) { setCreditError("Un autre aperçu doit d’abord être vérifié. Rouvrez l’assistant."); if (saved) { setCloudPending(saved); setCloudPreview(saved); } return; }
        const record = saved ?? preview;
        const serialized = JSON.stringify(record);
        if (!parseCloudPending(serialized)) { setCreditError("Aperçu invalide : aucune opération envoyée."); return; }
        sessionStorage.setItem(cloudPendingKey, serialized); setCloudPending(record); setCloudPreview(record);
        const result = await confirmPatiAssistantAction(payload);
        if (!result.ok) { setCreditError(`${result.message} Référence : ${record.idempotencyKey}. Vérifiez le module avant de réessayer.`); return; }
        sessionStorage.removeItem(cloudPendingKey); setCloudPending(null); setCloudPreview(null); setClosingCloud(false);
        const href = safeAssistantWhatsappHref(result.whatsappHref);
        const hrefLabel = safeAssistantWhatsappLabel(result.whatsappLabel);
        saveMessages([...messagesRef.current,{id:crypto.randomUUID(),role:"assistant",text:result.message,...(href ? {href,...(hrefLabel ? {hrefLabel} : {})} : {})}]); void load();
      });
    } catch {setCreditError(`Résultat incertain : vérifiez le module concerné avant de réessayer avec la référence ${preview.idempotencyKey}.`);}
    finally {cloudBusy.current = false; setCreditBusy(false);}
  };
  const confirmCredit = async (candidate: CreditPreview | V68Credit, legacy: boolean) => {
    if (!(legacy ? creditWritesEnabled : v68WritesEnabled) || !isOnline || creditBusy || !navigator.locks) { setCreditError("Fonction activée, connexion, stockage et verrouillage navigateur sont requis."); return; }
    setCreditBusy(true); setCreditError(null);
    try {
      await navigator.locks.request(`${CREDIT_PENDING_PREFIX}${scopeKey}`, async () => {
        const oldKey = `${CREDIT_PENDING_PREFIX}${scopeKey}`;
        const newKey = `${V68_PENDING_PREFIX}${scopeKey}`;
        const oldRaw = localStorage.getItem(oldKey), newRaw = localStorage.getItem(newKey);
        if (localStorage.getItem(`${STOCK_PENDING_PREFIX}${scopeKey}`) || localStorage.getItem(`${LOSS_PENDING_PREFIX}${scopeKey}`)) { setCreditError("Une autre opération doit d’abord être vérifiée."); return; }
        const oldRecord = parsePendingCredit(oldRaw), newRecord = parseCreditPreview(newRaw);
        if ((oldRaw && !oldRecord) || (newRaw && !newRecord) || (oldRaw && newRaw)) { setCreditError("Opération en attente illisible ou multiple : vérifiez le carnet."); return; }
        if (legacy) {
          if (!oldRecord || newRaw || !("idempotencyKey" in candidate) || oldRecord.idempotencyKey !== candidate.idempotencyKey) { setCreditError("Règlement antérieur à vérifier dans le carnet."); return; }
          const result = await confirmPatiCreditAction({ clientId, authUserId, creditId: oldRecord.creditId, amountDa: oldRecord.amountDa, idempotencyKey: oldRecord.idempotencyKey });
          if (!result.ok) { setCreditError(`${result.error} Conservez la référence et vérifiez le carnet.`); return; }
          localStorage.removeItem(oldKey); setPendingCredit(null);
          saveMessages([...messagesRef.current, { id: crypto.randomUUID(), role: "assistant", text: result.duplicate ? "Règlement déjà enregistré : aucun doublon créé." : "Règlement enregistré." }]);
        } else {
          if (oldRaw) { setPendingCredit(oldRecord); setCreditError("Un ancien règlement doit d’abord être vérifié."); return; }
          const proposed: V68Credit = "cle" in candidate ? candidate : { cle: candidate.idempotencyKey, creditId: candidate.creditId, nom: candidate.customer, montantDa: candidate.amountDa, attempted: false };
          if (newRecord && newRecord.cle !== proposed.cle) { setV68Pending(newRecord); setCreditError("Un autre règlement doit d’abord être vérifié."); return; }
          const record = { ...(newRecord ?? proposed), attempted: true };
          const serialized = JSON.stringify(record);
          if (!parseCreditPreview(serialized)) { setCreditError("Aperçu invalide : aucun règlement envoyé."); return; }
          localStorage.setItem(newKey, serialized); setV68Pending(record); setCreditPreview(null);
          const result = await confirmerReglementPati({ clientId, authUserId, cle: record.cle, creditId: record.creditId, montantDa: record.montantDa });
          if (!result.ok) { setCreditError(`${result.error} Conservez la référence et vérifiez le carnet.`); return; }
          localStorage.removeItem(newKey); setV68Pending(null);
          saveMessages([...messagesRef.current, { id: crypto.randomUUID(), role: "assistant", text: result.duplicate ? "Règlement déjà enregistré : aucun doublon créé." : "Règlement enregistré." }]);
        }
        void load();
      });
    } catch { setCreditError("Résultat ou stockage incertain : vérifiez le carnet et réessayez avec la même référence."); }
    finally { setCreditBusy(false); }
  };
  const confirmStock = async (candidate: StockPreview) => {
    if (!stockWritesEnabled || !isOnline || creditBusy || !navigator.locks) { setCreditError("Connexion, stockage et verrouillage navigateur sont requis."); return; }
    setCreditBusy(true); setCreditError(null);
    try {
      // Même verrou que le crédit : deux onglets ne peuvent pas lancer simultanément les deux types d'opération.
      await navigator.locks.request(`${CREDIT_PENDING_PREFIX}${scopeKey}`, async () => {
        const key = `${STOCK_PENDING_PREFIX}${scopeKey}`;
        const raw = localStorage.getItem(key);
        if (localStorage.getItem(`${CREDIT_PENDING_PREFIX}${scopeKey}`) || localStorage.getItem(`${V68_PENDING_PREFIX}${scopeKey}`)) { setCreditError("Un règlement doit d’abord être vérifié."); return; }
        if (localStorage.getItem(`${LOSS_PENDING_PREFIX}${scopeKey}`)) { setCreditError("Une perte doit d’abord être vérifiée."); return; }
        const existing = parsePendingStock(raw);
        if (raw && !existing) { setCreditError("Réception en attente illisible ; vérifiez les stocks."); return; }
        if (existing && existing.idempotencyKey !== candidate.idempotencyKey) { setPendingStock(existing); setCreditError("Une autre réception doit d’abord être vérifiée."); return; }
        const record: PendingStock = existing ?? { ...candidate, state: "submitted" };
        localStorage.setItem(key, JSON.stringify(record));
        setPendingStock(record); setStockPreview(null);
        const result = await confirmPatiStockAction({ clientId, authUserId, articleId: record.articleId, siteId: record.siteId, quantity: record.quantity, unitPriceDa: record.unitPriceDa, idempotencyKey: record.idempotencyKey });
        if (!result.ok) { setCreditError(`${result.error} Conservez la référence et vérifiez les stocks avant toute nouvelle saisie.`); return; }
        localStorage.removeItem(key); setPendingStock(null);
        saveMessages([...messagesRef.current, { id: crypto.randomUUID(), role: "assistant", text: result.duplicate ? "Réception déjà enregistrée : aucun doublon créé." : "Réception enregistrée." }]);
        void load();
      });
    } catch { setCreditError("Résultat ou stockage incertain : vérifiez les stocks et réessayez avec la même référence."); }
    finally { setCreditBusy(false); }
  };
  const confirmLoss = async (candidate: LossPreview) => {
    if (!lossWritesEnabled || !isOnline || creditBusy || !navigator.locks) { setCreditError("Connexion, stockage et verrouillage navigateur sont requis."); return; }
    setCreditBusy(true); setCreditError(null);
    try {
      // Même verrou que les autres confirmations Cloud, partagé entre onglets.
      await navigator.locks.request(`${CREDIT_PENDING_PREFIX}${scopeKey}`, async () => {
        const key = `${LOSS_PENDING_PREFIX}${scopeKey}`;
        if (localStorage.getItem(`${CREDIT_PENDING_PREFIX}${scopeKey}`) || localStorage.getItem(`${V68_PENDING_PREFIX}${scopeKey}`) || localStorage.getItem(`${STOCK_PENDING_PREFIX}${scopeKey}`)) { setCreditError("Une autre opération doit d’abord être vérifiée."); return; }
        const raw = localStorage.getItem(key);
        const existing = parsePendingLoss(raw);
        if (raw && !existing) { setCreditError("Perte en attente illisible ; vérifiez les stocks."); return; }
        if (existing && existing.idempotencyKey !== candidate.idempotencyKey) { setPendingLoss(existing); setCreditError("Une autre perte doit d’abord être vérifiée."); return; }
        const record: PendingLoss = existing ?? { ...candidate, state: "submitted" };
        const serialized = JSON.stringify(record);
        if (!parsePendingLoss(serialized)) { setCreditError("Aperçu invalide : aucune perte enregistrée."); return; }
        localStorage.setItem(key, serialized);
        setPendingLoss(record); setLossPreview(null);
        const result = await confirmPatiLossAction({ clientId, authUserId, lotId: record.lotId, quantity: record.quantity, reason: record.reason, idempotencyKey: record.idempotencyKey });
        if (!result.ok) { setCreditError(`${result.error} Conservez la référence et vérifiez les stocks avant toute nouvelle saisie.`); return; }
        localStorage.removeItem(key); setPendingLoss(null);
        saveMessages([...messagesRef.current, { id: crypto.randomUUID(), role: "assistant", text: result.duplicate ? "Perte déjà enregistrée : aucun doublon créé." : "Perte enregistrée." }]);
        void load();
      });
    } catch { setCreditError("Résultat ou stockage incertain : vérifiez les stocks et réessayez avec la même référence."); }
    finally { setCreditBusy(false); }
  };
  const view: CockpitView | null = summary ?? (rich ? {
    todayRevenueDa: rich.kpis.todayRevenueDa, openCreditsDa: rich.kpis.openCreditsDa, cashVarianceDa: rich.kpis.cashVarianceDa,
    alerts: rich.urgencies.map((u, i) => ({ articleId: String(i), name: u.title, text: u.subtitle ?? "" })),
    cakes: rich.upcomingCakes.map((u, i) => ({ id: String(i), name: u.title, date: u.subtitle ?? "", balanceDa: 0, value: u.value, whatsappHref: u.whatsappHref })),
    debtors: rich.topDebtors.map((u, i) => ({ id: String(i), name: u.title, balanceDa: 0, value: u.value, whatsappHref: u.whatsappHref })),
    suggestedProduction: rich.suggestedProduction.map((u, i) => ({ articleId: String(i), name: u.title, quantity: 0, unit: "", value: u.value })), supplierWhatsappHref: rich.supplierWhatsappHref,
  } : null);
  const today = jourLocal();
  const tickets = rich?.kpis.todayTickets ?? (mode === "demo" && demo?.data ? demo.data.sales.filter(s => s.date.slice(0, 10) === today).length : null);
  const overdue = rich?.kpis.overdueCreditsCount ?? (mode === "demo" && demo?.data ? (demoCredits(today) ?? []).filter(c => c.statut === "ouvert" && c.dateEcheance && c.dateEcheance < today && c.montantTotalDa > c.montantRegleDa).length : null);
  return <div data-i18n-skip="" dir={ar ? "rtl" : "ltr"}>
    {!open && <button ref={launcher} type="button" data-testid="pati-assistant-launcher" className="pg-button fixed bottom-20 end-4 z-40" onClick={openDrawer}>PâtiAssistant{view && view.alerts.length > 0 && <span aria-label={`${view.alerts.length} alertes urgentes`} className="pg-badge" data-tone="warning">{view.alerts.length}</span>}</button>}
    {open && <>
      <div className="fixed inset-0 z-40 bg-black/35" onClick={dismiss} aria-hidden="true" />
      <aside ref={dialog} role="dialog" aria-modal="true" aria-label="PâtiAssistant" data-testid="pati-assistant-drawer" className="fixed inset-y-0 end-0 z-50 flex w-full max-w-[440px] flex-col border-s" style={{ background: "var(--pg-bg)", color: "var(--pg-ink)", borderColor: "var(--pg-line)" }}>
        <header className="flex items-center justify-between border-b p-4" style={{ borderColor: "var(--pg-line)" }}><strong>PâtiAssistant</strong><button ref={close} type="button" onClick={dismiss} aria-label={ar ? "إغلاق" : "Fermer"}>✕</button></header>
        <div className="flex gap-2 border-b p-3" role="tablist" aria-label="PâtiAssistant" style={{ borderColor: "var(--pg-line)" }}>
          <button type="button" role="tab" aria-selected={tab === "cockpit"} data-testid="pati-tab-cockpit" className="pg-button" onClick={() => { void load(); setTab("cockpit"); }}>{ar ? "قمرة الصباح" : "Cockpit matin"}</button>
          <button type="button" role="tab" aria-selected={tab === "assistant"} data-testid="pati-tab-assistant" className="pg-button" onClick={() => setTab("assistant")}>{ar ? "المساعد" : "Assistant"}</button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          {mode === "supabase" && !isOnline && <p role="status" className="mb-3 rounded border p-2" style={{ background: "var(--pg-warn-bg)", color: "var(--pg-warn-ink)", borderColor: "var(--pg-line)" }}>{ar ? "الاتصال مطلوب للوصول إلى البيانات السحابية." : "Hors ligne : les données Cloud nécessitent une connexion."}</p>}
          {tab === "cockpit" ? (loading ? <p role="status">Chargement…</p> : !view ? <p role={error ? "alert" : "status"}>{error ?? (ar ? "تعذر قراءة البيانات المحلية." : (mode === "demo" ? "Données locales indisponibles ou illisibles." : "Données Cloud indisponibles."))}</p> : <>
            <p className="mb-3 text-sm">{ar ? (mode === "demo" ? "معاينة للقراءة فقط · بيانات تجريبية" : "معاينة للقراءة فقط · بيانات سحابية") : (mode === "demo" ? "Aperçu en lecture seule · Démo locale" : "Aperçu en lecture seule · Cloud")}</p>
            {error && <p role="status" className="mb-3 text-sm">{error}</p>}
            <div className="grid grid-cols-2 gap-2">{[
              [ar ? "مبيعات اليوم" : "CA aujourd’hui", dinars(view.todayRevenueDa, false)],
              [ar ? "الديون المفتوحة" : "Crédits ouverts", dinars(view.openCreditsDa, false)],
              [ar ? "تنبيهات المخزون" : "Alertes stock", String(view.alerts.length)],
              ...(tickets !== null ? [[ar ? "تذاكر اليوم" : "Tickets aujourd’hui", String(tickets)]] : []),
              ...(overdue !== null ? [[ar ? "ديون متأخرة" : "Crédits en retard", String(overdue)]] : []),
              [ar ? "فارق الصندوق" : "Écart tiroir", view.cashVarianceDa === null ? "—" : dinars(view.cashVarianceDa, false)],
            ].map(([label, value]) => <div key={label} className="rounded-lg border p-3" style={{ borderColor: "var(--pg-line)", background: "var(--pg-surface)" }}><div className="text-sm">{label}</div><b dir="ltr" className="tabular-nums inline-block" style={{ unicodeBidi: "isolate" }}>{value}</b></div>)}</div>
            {view.supplierWhatsappHref && <p className="mt-4"><a href={view.supplierWhatsappHref} target="_blank" rel="noopener noreferrer" className="pg-button">{ar ? "قائمة المشتريات · واتساب" : "Liste grossiste · WhatsApp"}</a></p>}
            <section className="mt-5"><h3 className="font-bold">{ar ? "طلبيات اليوم والغد" : "Gâteaux aujourd’hui / demain"}</h3><ul>{view.cakes.map(c => <li className="border-b py-2 text-sm" key={c.id} style={{ borderColor: "var(--pg-line)" }}>{c.name} · {c.date} · <span dir="ltr" style={{ unicodeBidi: "isolate" }}>{c.value ?? dinars(c.balanceDa, false)}</span> {c.whatsappHref && <a href={c.whatsappHref} target="_blank" rel="noopener noreferrer">WhatsApp</a>}</li>)}</ul></section>
            <section className="mt-5"><h3 className="font-bold">{ar ? "تنبيهات المخزون" : "Urgences stock"}</h3>{view.alerts.length ? <ul>{view.alerts.slice(0, 8).map((a, i) => <li className="border-b py-2 text-sm" key={`${a.articleId}-${i}`} style={{ borderColor: "var(--pg-line)" }}>{a.name} · {a.text}</li>)}</ul> : <p>Aucune alerte stock.</p>}</section>
            <section className="mt-5"><h3 className="font-bold">{ar ? "الديون المفتوحة" : "Crédits ouverts"}</h3><ul>{view.debtors.map(d => <li className="border-b py-2 text-sm" key={d.id} style={{ borderColor: "var(--pg-line)" }}>{d.name} · <span dir="ltr" style={{ unicodeBidi: "isolate" }}>{d.value ?? dinars(d.balanceDa, false)}</span> {d.whatsappHref && <a href={d.whatsappHref} target="_blank" rel="noopener noreferrer">WhatsApp</a>}</li>)}</ul></section>
            <section className="mt-5"><h3 className="font-bold">{ar ? "مبيعات الأسبوع الماضي" : "Ventes J-7"}</h3><ul>{view.suggestedProduction.map(p => <li className="border-b py-2 text-sm" key={p.articleId} style={{ borderColor: "var(--pg-line)" }}>{p.name} · {p.value ?? `${p.quantity} ${p.unit}`}</li>)}</ul></section>
            <button type="button" className="pg-button mt-4" onClick={() => void load()}>{ar ? "تحديث" : "Actualiser"}</button>
          </>) : <>
            <p className="text-sm">{ar ? (creditWritesEnabled || v68WritesEnabled || stockWritesEnabled || lossWritesEnabled ? "بعض العمليات متاحة بعد تأكيدك." : "الأسئلة متاحة؛ الكتابة غير متاحة بعد.") : (creditWritesEnabled || v68WritesEnabled || stockWritesEnabled || lossWritesEnabled ? "Certaines opérations Cloud sont disponibles après confirmation ; les autres restent désactivées." : "Lectures et aperçus disponibles ; les écritures ne sont pas activées.")}</p>
            <div className="mt-3 flex flex-nowrap gap-2 overflow-x-auto" aria-label={ar ? "أسئلة سريعة" : "Questions rapides"}>
              {(ar ? [["ملخص الصباح", "ملخص الصباح"], ["مبيعات البارح", "مبيعات البارح"], ["تنبيهات", "تنبيهات المخزون"], ["فوارق الصندوق", "فوارق الصندوق"]] : [["Brief matin", "Brief du matin"], ["Bilan hier", "ventes hier"], ["Alertes", "alertes urgentes"], ["Marges", "rentabilité et marges"], ["Écarts", "contrôle écarts"]]).map(([label, query]) => <button key={label} type="button" className="pg-button shrink-0 whitespace-nowrap" onClick={() => void submit(query)}>{label}</button>)}
            </div>
            <div className="mt-4 space-y-3" aria-live="polite">{messages.map(m => <article key={m.id} className="break-words rounded-lg border p-3 text-sm" style={{ borderColor: "var(--pg-line)", background: "var(--pg-surface)" }}><strong>{m.role === "user" ? (ar ? "أنت" : "Vous") : "PâtiAssistant"}</strong><p dir="auto" className="mt-1">{m.text}</p>{m.href && <a href={m.href} target="_blank" rel="noopener noreferrer" className="pg-button mt-2">{m.hrefLabel ?? (ar ? "فتح مسودة واتساب" : "Ouvrir le brouillon WhatsApp")}</a>}{m.role === "assistant" && <div className="mt-2 flex gap-2"><button type="button" aria-pressed={m.feedback === "up"} onClick={() => saveMessages(messagesRef.current.map(x => x.id === m.id ? { ...x, feedback: "up" } : x))}>{ar ? "مفيد" : "Utile"}</button><button type="button" aria-pressed={m.feedback === "down"} onClick={() => saveMessages(messagesRef.current.map(x => x.id === m.id ? { ...x, feedback: "down" } : x))}>{ar ? "غير مفيد" : "Pas utile"}</button></div>}</article>)}</div>
            {(pendingLoss || lossPreview) && <div data-testid="pati-loss-preview" className="mt-4 rounded-lg border p-3" style={{ borderColor: "var(--pg-line)" }}>
              <strong>{pendingLoss ? "Perte à vérifier" : (ar ? "معاينة الخسارة" : "Aperçu de la perte")}</strong>
              <p className="my-2" dir="auto">{(pendingLoss ?? lossPreview)?.quantity} {(pendingLoss ?? lossPreview)?.unit} · {(pendingLoss ?? lossPreview)?.articleName} · {(pendingLoss ?? lossPreview)?.siteName} · lot {(pendingLoss ?? lossPreview)?.lotNumber} · {ar ? "المتبقي قبل العملية" : "Reste avant opération"} : {(pendingLoss ?? lossPreview)?.available} {(pendingLoss ?? lossPreview)?.unit}</p>
              <p>{ar ? "السبب" : "Motif"} : {(pendingLoss ?? lossPreview)?.reason}</p>
              {pendingLoss && <p>Référence : {pendingLoss.idempotencyKey}. Une interruption ne prouve pas l’échec ; réessayez uniquement avec cette référence.</p>}
              {!lossWritesEnabled && <p>{ar ? "التسجيل غير مفعّل بعد." : "Enregistrement non activé."}</p>}
              {lossWritesEnabled && <button type="button" data-testid="pati-loss-confirm" disabled={creditBusy || !isOnline} className="pg-button mt-2" onClick={() => { const target = pendingLoss ?? lossPreview; if (target) void confirmLoss(target); }}>{pendingLoss ? "Vérifier / réessayer" : "Confirmer la perte"}</button>}
              {!pendingLoss && <button type="button" className="pg-button mt-2" onClick={() => setLossPreview(null)}>{ar ? "إغلاق" : "Annuler"}</button>}
            </div>}
            {(pendingStock || stockPreview) && <div data-testid="pati-stock-preview" className="mt-4 rounded-lg border p-3" style={{ borderColor: "var(--pg-line)" }}>
              <strong>{pendingStock ? "Réception à vérifier" : "Aperçu de réception"}</strong>
              <p className="my-2">{(pendingStock ?? stockPreview)?.quantity} {(pendingStock ?? stockPreview)?.unit} de {(pendingStock ?? stockPreview)?.articleName} · {(pendingStock ?? stockPreview)?.siteName} · {dinars((pendingStock ?? stockPreview)?.unitPriceDa ?? 0)} / {(pendingStock ?? stockPreview)?.unit}</p>
              <p className="my-2">Interprétation : {dinars((pendingStock ?? stockPreview)?.inputPriceDa ?? 0)} {(pendingStock ?? stockPreview)?.inputUnit === "total" ? "au total" : `par ${(pendingStock ?? stockPreview)?.inputUnit}`}. {(pendingStock ?? stockPreview)?.assumption ? `Conditionnement à vérifier : ${(pendingStock ?? stockPreview)?.assumption}.` : ""} Aucune DLC n’a été renseignée.</p>
              {pendingStock && <p className="text-sm">Référence : {pendingStock.idempotencyKey}. Une réponse interrompue ne prouve pas que la réception a échoué. Réessayez uniquement avec cette référence.</p>}
              {!stockWritesEnabled && <p>Enregistrement non activé.</p>}
              {stockWritesEnabled && <button type="button" data-testid="pati-stock-confirm" disabled={creditBusy || !isOnline} className="pg-button mt-2" onClick={() => { const target = pendingStock ?? stockPreview; if (target) void confirmStock(target); }}>{pendingStock ? "Vérifier / réessayer" : "Confirmer la réception"}</button>}
              {!pendingStock && <button type="button" className="pg-button mt-2" onClick={() => setStockPreview(null)}>Annuler</button>}
            </div>}
            {creditError && <p role="alert" className="mt-3">{creditError}</p>}
            {(pendingCredit || creditPreview) && <div data-testid="pati-credit-preview" className="mt-4 rounded-lg border p-3" style={{ borderColor: "var(--pg-line)" }}>
              <strong>{pendingCredit ? "Règlement à vérifier" : (ar ? "معاينة التسجيل" : "Aperçu du règlement")}</strong>
              <p className="my-2">{(pendingCredit ?? creditPreview)?.customer} · {dinars((pendingCredit ?? creditPreview)?.amountDa ?? 0)} · {ar ? "الرصيد قبل العملية" : "Solde avant opération"} : {dinars((pendingCredit ?? creditPreview)?.balanceDa ?? 0)}</p>
              {pendingCredit && <p className="text-sm">Référence : {pendingCredit.idempotencyKey}. Une réponse interrompue ne prouve pas que l’opération a échoué. Réessayez uniquement avec cette référence.</p>}
              {!(pendingCredit ? creditWritesEnabled : v68WritesEnabled) && <p>{ar ? "التسجيل غير مفعّل بعد." : "L’enregistrement n’est pas encore activé."}</p>}
              {(pendingCredit ? creditWritesEnabled : v68WritesEnabled) && <button type="button" data-testid="pati-credit-confirm" disabled={creditBusy || !isOnline} className="pg-button mt-2" onClick={() => { const target = pendingCredit ?? creditPreview; if (target) void confirmCredit(target, !!pendingCredit); }}>{pendingCredit ? "Vérifier / réessayer" : "Confirmer le règlement"}</button>}
              {!pendingCredit && <button type="button" className="pg-button mt-2" onClick={() => { setCreditPreview(null); saveMessages([...messagesRef.current, { id: crypto.randomUUID(), role: "assistant", text: ar ? "تم إغلاق المعاينة دون تسجيل." : "Aperçu fermé sans enregistrement." }]); }}>{ar ? "إغلاق" : "Annuler"}</button>}
            </div>}
            {v68Pending && <div data-testid="pati-credit-v68-pending" className="mt-4 rounded-lg border p-3" style={{ borderColor: "var(--pg-line)" }}>
              <strong>Règlement à vérifier</strong><p>{v68Pending.nom} · {dinars(v68Pending.montantDa)} · Référence : {v68Pending.cle}</p>
              <p>Une réponse interrompue ne prouve pas que le règlement a échoué. Vérifiez le carnet et réessayez uniquement avec cette référence.</p>
              {v68WritesEnabled && <button type="button" className="pg-button mt-2" disabled={creditBusy || !isOnline} onClick={() => void confirmCredit(v68Pending, false)}>Vérifier / réessayer</button>}
              <button type="button" className="pg-button mt-2" disabled={creditBusy} onClick={() => setClosingV68(true)}>Fermer cet aperçu</button>
              {closingV68 && <div role="alert"><p>{v68Pending.attempted ? "Vérifiez d’abord le carnet : le règlement a peut-être déjà été effectué. Fermer cet aperçu ?" : "Fermer cet aperçu sans effectuer de règlement ?"}</p>
                <button type="button" className="pg-button" disabled={creditBusy} onClick={() => { if (!navigator.locks) { setCreditError("Verrouillage navigateur indisponible."); return; } void navigator.locks.request(`${CREDIT_PENDING_PREFIX}${scopeKey}`, async () => {
                  const key = `${V68_PENDING_PREFIX}${scopeKey}`;
                  const saved = parseCreditPreview(localStorage.getItem(key));
                  if (!saved || saved.cle !== v68Pending.cle || saved.attempted !== v68Pending.attempted) { setCreditError("L’aperçu a changé. Rouvrez l’assistant et vérifiez le carnet."); return; }
                  localStorage.removeItem(key); setV68Pending(null); setClosingV68(false); setCreditError(null);
                }).catch(() => setCreditError("Impossible de fermer cet aperçu en sécurité.")); }}>Oui, fermer</button>{" "}
                <button type="button" className="pg-button" onClick={() => setClosingV68(false)}>Conserver l’aperçu</button>
              </div>}
            </div>}
            {cloudPreview && <div data-testid="pati-action-preview" className="mt-4 rounded-lg border p-3"><strong>{cloudPreview.title}</strong><p className="my-2">{cloudPreview.summary}</p>{cloudPreview.details.map(d=><p key={d.label} className="text-sm"><b>{d.label}</b> : {d.value}</p>)}{cloudPreview.warnings.map(w=><p key={w} role="status">{w}</p>)}{cloudPending && <p className="mt-2 text-sm">Référence : {cloudPending.idempotencyKey}. Vérifiez le module avant de réessayer.</p>}<button type="button" data-testid="pati-action-confirm" className="pg-button" disabled={creditBusy || !isOnline} onClick={()=>void confirmCloudPreview()}>{creditBusy ? "Confirmation…" : cloudPending ? "Vérifier / réessayer" : "Confirmer l’opération"}</button>{" "}<button type="button" data-testid="pati-action-cancel" className="pg-button" disabled={creditBusy} onClick={()=>{if(cloudPending)setClosingCloud(true);else setCloudPreview(null);}}>{cloudPending ? "Fermer cet aperçu" : "Annuler"}</button>{closingCloud && cloudPending && <div role="alert" className="mt-2"><p>Vérifiez d’abord le module : l’opération a peut-être déjà été effectuée. Fermer cet aperçu ?</p><button type="button" className="pg-button" disabled={creditBusy} onClick={()=>void closeCloudPending()}>Oui, fermer</button>{" "}<button type="button" className="pg-button" onClick={()=>setClosingCloud(false)}>Conserver l’aperçu</button></div>}</div>}
            {preview && <div data-testid="pati-action-preview" className="mt-4 rounded-lg border p-3" style={{ borderColor: "var(--pg-line)" }}><strong>Aperçu avant exécution</strong><p className="my-2">{preview.description}</p><p className="my-2">Exécution indisponible : la protection contre les modifications concurrentes reste à compléter.</p><button type="button" data-testid="pati-action-cancel" className="pg-button" onClick={() => { setPreview(null); saveMessages([...messagesRef.current, { id: crypto.randomUUID(), role: "assistant", text: "Aperçu fermé. Aucune écriture effectuée." }]); }}>Fermer</button></div>}
            <form className="mt-4 flex gap-2" onSubmit={event => { event.preventDefault(); void submit(input); }}><input ref={inputRef} className="min-w-0 flex-1 border p-2" aria-label={ar ? "سؤال" : "Question"} data-testid="pati-assistant-input" maxLength={400} value={input} onChange={event => setInput(event.target.value)} />{speechSupported && <button type="button" className="pg-button" data-testid="pati-assistant-mic" aria-label={ar ? "تسجيل صوتي" : "Reconnaissance vocale"} aria-pressed={listening} onClick={toggleVoice}>{listening ? "■" : "🎙"}</button>}<button className="pg-button" data-testid="pati-assistant-send" type="submit" disabled={loading || creditBusy || !!pendingCredit || !!v68Pending || !!pendingStock || !!pendingLoss || !!cloudPending || !input.trim()}>{ar ? "إرسال" : "Envoyer"}</button></form>
            {messages.length > 0 && <button type="button" className="pg-button mt-3" onClick={() => saveMessages([])}>{ar ? "مسح المحادثة" : "Effacer la conversation"}</button>}
          </>}
        </div>
      </aside>
    </>}
  </div>;
}
