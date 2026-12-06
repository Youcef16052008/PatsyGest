"use client";

import { useEffect, useRef, useState } from "react";
import { getPatiCockpitAction } from "@/lib/assistant/actions-assistant";
import { useLocale } from "@/components/locale-provider";
import { useOptionalDemoWorkspace } from "@/components/demo-workspace";
import { confirmDemoAction, prepareDemoAction, type DemoActionPreview } from "@/lib/assistant/demo-actions";
import { buildDemoSnapshot, demoCredits } from "@/lib/assistant/demo-adapter";
import { buildCockpitSummary, type CockpitSummary } from "@/lib/assistant/engine";
import { classifyReadIntent } from "@/lib/assistant/nlu-deterministic";
import { dinars, jourLocal } from "@/lib/workspace-data";

/** Aperçu en lecture seule : aucune action opérationnelle n'est exécutée ici. */
export default function PatiAssistantDrawer({ mode, shopName }: { mode: "demo" | "supabase"; shopName: string }) {
  const demo = useOptionalDemoWorkspace();
  const { locale } = useLocale();
  const ar = locale === "ar";
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"cockpit" | "assistant">("cockpit");
  const [summary, setSummary] = useState<CockpitSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [input, setInput] = useState("");
  const [answer, setAnswer] = useState("");
  const [preview, setPreview] = useState<DemoActionPreview | null>(null);
  const [confirming, setConfirming] = useState(false);
  const launcher = useRef<HTMLButtonElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLElement>(null);
  const load = async () => {
    setError(null);
    if (mode === "supabase") {
      setLoading(true);
      try {
        const res = await getPatiCockpitAction();
        if (res.ok) setSummary(res.cockpit);
        else { setSummary(null); setError(res.error); }
      } catch { setSummary(null); setError("Impossible de charger les données Cloud."); }
      finally { setLoading(false); }
      return;
    }
    if (!demo?.data) { setSummary(null); return; }
    const today = jourLocal();
    const credits = demoCredits(today);
    setSummary(credits ? buildCockpitSummary(buildDemoSnapshot(demo.data, credits, today, shopName)) : null);
  };
  const dismiss = () => { setOpen(false); requestAnimationFrame(() => launcher.current?.focus()); };
  useEffect(() => {
    if (!open) return;
    close.current?.focus();
    const handler = (event: KeyboardEvent) => {
      if (event.key === "Escape") { setOpen(false); requestAnimationFrame(() => launcher.current?.focus()); }
      if (event.key === "Tab" && dialog.current) {
        const nodes = [...dialog.current.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], input:not([disabled]), [tabindex="0"]')];
        if (!nodes.length) return;
        if (event.shiftKey && document.activeElement === nodes[0]) { event.preventDefault(); nodes[nodes.length - 1].focus(); }
        else if (!event.shiftKey && document.activeElement === nodes[nodes.length - 1]) { event.preventDefault(); nodes[0].focus(); }
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [open]);
  const submit = () => {
    setPreview(null);
    const proposal = mode === "demo" && demo?.data ? prepareDemoAction(input, demo.data, jourLocal()) : null;
    if (proposal) { setPreview(proposal); setAnswer(""); return; }
    const intent = classifyReadIntent(input);
    let text = "Cette demande n’est pas encore disponible. Consultez le module correspondant.";
    if (intent === "action_interdite") text = "Action non autorisée depuis l’assistant.";
    else if (summary && intent === "brief_matin") text = `CA du jour : ${dinars(summary.todayRevenueDa, false)} · Crédits ouverts : ${dinars(summary.openCreditsDa, false)} · Alertes stock : ${summary.alerts.length}.`;
    else if (summary && intent === "credits_impayes") text = `Crédits ouverts : ${dinars(summary.openCreditsDa, false)}. ${summary.debtors.map(d => `${d.name} : ${dinars(d.balanceDa, false)}`).join(" · ")}`;
    else if (summary && intent === "alertes_urgentes") text = summary.alerts.length ? summary.alerts.map(a => `${a.name} : ${a.text}`).join(" · ") : "Aucune alerte stock.";
    else if (summary && intent === "controle_ecarts") text = summary.cashVarianceDa === null ? "Aucune clôture disponible." : `Écart de la dernière clôture : ${dinars(summary.cashVarianceDa, false)}.`;
    else if (summary && intent === "commande_fournisseur") text = summary.supplierItems.length ? summary.supplierItems.map(i => `${i.name} : ${i.label}`).join(" · ") : "Aucun réapprovisionnement suggéré selon les seuils configurés.";
    setAnswer(text);
  };
  const confirm = async () => {
    if (!preview || !demo || confirming) return;
    setConfirming(true);
    try { setAnswer(await confirmDemoAction(preview, demo.save)); setPreview(null); }
    catch (err) { setAnswer(err instanceof Error ? err.message : "Échec de la validation."); }
    finally { setConfirming(false); }
  };
  return <div data-i18n-skip="" dir={ar ? "rtl" : "ltr"}>
    {!open && <button ref={launcher} type="button" data-testid="pati-assistant-launcher" className="pg-button fixed bottom-4 end-4 z-40" onClick={() => { void load(); setTab("cockpit"); setOpen(true); }}>PâtiAssistant</button>}
    {open && <>
      <div className="fixed inset-0 z-40 bg-black/35" onClick={dismiss} aria-hidden="true" />
      <aside ref={dialog} role="dialog" aria-modal="true" aria-label="PâtiAssistant" data-testid="pati-assistant-drawer" className="fixed inset-y-0 end-0 z-50 flex w-full max-w-[440px] flex-col border-s" style={{ background: "var(--pg-bg)", color: "var(--pg-ink)", borderColor: "var(--pg-line)" }}>
        <header className="flex items-center justify-between border-b p-4" style={{ borderColor: "var(--pg-line)" }}><strong>PâtiAssistant</strong><button ref={close} type="button" onClick={dismiss} aria-label={ar ? "إغلاق" : "Fermer"}>✕</button></header>
        <div className="flex gap-2 border-b p-3" role="tablist" aria-label="PâtiAssistant" style={{ borderColor: "var(--pg-line)" }}>
          <button type="button" role="tab" aria-selected={tab === "cockpit"} data-testid="pati-tab-cockpit" className="pg-button" onClick={() => { void load(); setTab("cockpit"); }}>{ar ? "قمرة الصباح" : "Cockpit matin"}</button>
          <button type="button" role="tab" aria-selected={tab === "assistant"} data-testid="pati-tab-assistant" className="pg-button" onClick={() => setTab("assistant")}>{ar ? "المساعد" : "Assistant"}</button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          {loading ? <p role="status">Chargement…</p> : error ? <p role="alert">{error}</p> : !summary ? <p role="status">{ar ? "تعذر قراءة البيانات المحلية." : (mode === "demo" ? "Données locales indisponibles ou illisibles." : "Données Cloud indisponibles.")}</p> : tab === "cockpit" ? <>
            <p className="mb-3 text-sm">{ar ? (mode === "demo" ? "معاينة للقراءة فقط · بيانات تجريبية" : "معاينة للقراءة فقط · بيانات سحابية") : (mode === "demo" ? "Aperçu en lecture seule · Démo locale" : "Aperçu en lecture seule · Cloud")}</p>
            <div className="grid grid-cols-2 gap-2">{[
              [ar ? "مبيعات اليوم" : "CA aujourd’hui", dinars(summary.todayRevenueDa, false)],
              [ar ? "الديون المفتوحة" : "Crédits ouverts", dinars(summary.openCreditsDa, false)],
              [ar ? "تنبيهات المخزون" : "Alertes stock", String(summary.alerts.length)],
              [ar ? "فارق الصندوق" : "Écart tiroir", summary.cashVarianceDa === null ? "—" : dinars(summary.cashVarianceDa, false)],
            ].map(([label, value]) => <div key={label} className="rounded-lg border p-3" style={{ borderColor: "var(--pg-line)", background: "var(--pg-surface)" }}><div className="text-sm">{label}</div><b dir="ltr" className="tabular-nums inline-block" style={{ unicodeBidi: "isolate" }}>{value}</b></div>)}</div>
            {summary.supplierWhatsappHref && <p className="mt-4"><a href={summary.supplierWhatsappHref} target="_blank" rel="noopener noreferrer" className="pg-button">{ar ? "قائمة المشتريات · واتساب" : "Liste grossiste · WhatsApp"}</a></p>}
            <section className="mt-5"><h3 className="font-bold">{ar ? "طلبيات اليوم والغد" : "Gâteaux aujourd’hui / demain"}</h3><ul>{summary.cakes.map(c => <li className="border-b py-2 text-sm" key={c.id} style={{ borderColor: "var(--pg-line)" }}>{c.name} · {c.date} · <span dir="ltr" style={{ unicodeBidi: "isolate" }}>{dinars(c.balanceDa, false)}</span> {c.whatsappHref && <a href={c.whatsappHref} target="_blank" rel="noopener noreferrer">WhatsApp</a>}</li>)}</ul></section>
            <section className="mt-5"><h3 className="font-bold">{ar ? "تنبيهات المخزون" : "Urgences stock"}</h3>{summary.alerts.length ? <ul>{summary.alerts.slice(0, 8).map((a, i) => <li className="border-b py-2 text-sm" key={`${a.articleId}-${i}`} style={{ borderColor: "var(--pg-line)" }}>{a.name} · {a.text}</li>)}</ul> : <p>Aucune alerte stock.</p>}</section>
            <section className="mt-5"><h3 className="font-bold">{ar ? "الديون المفتوحة" : "Crédits ouverts"}</h3><ul>{summary.debtors.map(d => <li className="border-b py-2 text-sm" key={d.id} style={{ borderColor: "var(--pg-line)" }}>{d.name} · <span dir="ltr" style={{ unicodeBidi: "isolate" }}>{dinars(d.balanceDa, false)}</span> {d.whatsappHref && <a href={d.whatsappHref} target="_blank" rel="noopener noreferrer">WhatsApp</a>}</li>)}</ul></section>
            <section className="mt-5"><h3 className="font-bold">{ar ? "مبيعات الأسبوع الماضي" : "Ventes J-7"}</h3><ul>{summary.suggestedProduction.map(p => <li className="border-b py-2 text-sm" key={p.articleId} style={{ borderColor: "var(--pg-line)" }}>{p.name} · {p.quantity} {p.unit}</li>)}</ul></section>
            <button type="button" className="pg-button mt-4" onClick={() => void load()}>{ar ? "تحديث" : "Actualiser"}</button>
          </> : <><p>{ar ? "بعض الأسئلة متاحة فقط، والعمليات غير متاحة بعد." : mode === "demo" ? "Planification et réception guidées disponibles en démo. Les autres actions ne sont pas encore activées." : "Certaines questions sont disponibles ; les actions guidées Cloud ne sont pas encore activées."}</p><form className="mt-4 flex gap-2" onSubmit={event => { event.preventDefault(); submit(); }}><input className="min-w-0 flex-1 border p-2" aria-label="Question" data-testid="pati-assistant-input" maxLength={400} value={input} onChange={event => setInput(event.target.value)} /><button className="pg-button" data-testid="pati-assistant-send" type="submit">Envoyer</button></form>{preview && <div data-testid="pati-action-preview" className="mt-4 rounded-lg border p-3" style={{ borderColor: "var(--pg-line)" }}><strong>Aperçu avant exécution</strong><p className="my-2">{preview.description}</p><div className="flex gap-2"><button type="button" data-testid="pati-action-confirm" className="pg-button" disabled={confirming} onClick={() => void confirm()}>Confirmer</button><button type="button" data-testid="pati-action-cancel" className="pg-button" disabled={confirming} onClick={() => { setPreview(null); setAnswer("Action annulée. Aucune écriture effectuée."); }}>Annuler</button></div></div>}{answer && <p role="status" className="mt-3">{answer}</p>}</>}
        </div>
      </aside>
    </>}
  </div>;
}
