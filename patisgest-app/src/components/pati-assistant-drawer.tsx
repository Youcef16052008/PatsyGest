"use client";

import { useEffect, useRef, useState } from "react";
import { useLocale } from "@/components/locale-provider";
import { useOptionalDemoWorkspace } from "@/components/demo-workspace";
import { buildDemoSnapshot, demoCredits } from "@/lib/assistant/demo-adapter";
import { buildCockpitSummary, type CockpitSummary } from "@/lib/assistant/engine";
import { classifyReadIntent } from "@/lib/assistant/nlu-deterministic";
import { dinars, jourLocal } from "@/lib/workspace-data";

/** Aperçu en lecture seule : aucune action opérationnelle n'est exécutée ici. */
export default function PatiAssistantDrawer({ mode }: { mode: "demo" | "supabase" }) {
  const demo = useOptionalDemoWorkspace();
  const { locale } = useLocale();
  const ar = locale === "ar";
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"cockpit" | "assistant">("cockpit");
  const [summary, setSummary] = useState<CockpitSummary | null>(null);
  const [input, setInput] = useState("");
  const [answer, setAnswer] = useState("");
  const launcher = useRef<HTMLButtonElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const load = () => {
    if (mode !== "demo" || !demo?.data) { setSummary(null); return; }
    const today = jourLocal();
    const credits = demoCredits(today);
    setSummary(credits ? buildCockpitSummary(buildDemoSnapshot(demo.data, credits, today)) : null);
  };
  const dismiss = () => { setOpen(false); requestAnimationFrame(() => launcher.current?.focus()); };
  useEffect(() => {
    if (!open) return;
    close.current?.focus();
    const handler = (event: KeyboardEvent) => {
      if (event.key === "Escape") { setOpen(false); requestAnimationFrame(() => launcher.current?.focus()); }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [open]);
  const submit = () => {
    const intent = classifyReadIntent(input);
    const text = intent === "action_interdite" ? "Action non autorisée depuis l’assistant." : "Cette demande n’est pas encore disponible dans cet aperçu. Consultez le module correspondant.";
    setAnswer(text);
  };
  return <div data-i18n-skip="" dir={ar ? "rtl" : "ltr"}>
    {!open && <button ref={launcher} type="button" data-testid="pati-assistant-launcher" className="pg-button fixed bottom-4 end-4 z-40" onClick={() => { load(); setTab("cockpit"); setOpen(true); }}>PâtiAssistant</button>}
    {open && <>
      <div className="fixed inset-0 z-40 bg-black/35" onClick={dismiss} aria-hidden="true" />
      <aside role="dialog" aria-modal="true" aria-label="PâtiAssistant" data-testid="pati-assistant-drawer" className="fixed inset-y-0 end-0 z-50 flex w-full max-w-[440px] flex-col border-s" style={{ background: "var(--pg-bg)", color: "var(--pg-ink)", borderColor: "var(--pg-line)" }}>
        <header className="flex items-center justify-between border-b p-4" style={{ borderColor: "var(--pg-line)" }}><strong>PâtiAssistant</strong><button ref={close} type="button" onClick={dismiss} aria-label={ar ? "إغلاق" : "Fermer"}>✕</button></header>
        <div className="flex gap-2 border-b p-3" role="tablist" aria-label="PâtiAssistant" style={{ borderColor: "var(--pg-line)" }}>
          <button type="button" role="tab" aria-selected={tab === "cockpit"} data-testid="pati-tab-cockpit" className="pg-button" onClick={() => { load(); setTab("cockpit"); }}>{ar ? "قمرة الصباح" : "Cockpit matin"}</button>
          <button type="button" role="tab" aria-selected={tab === "assistant"} data-testid="pati-tab-assistant" className="pg-button" onClick={() => setTab("assistant")}>{ar ? "المساعد" : "Assistant"}</button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          {mode === "supabase" ? <p role="status">{ar ? "المساعد السحابي غير متاح بعد." : "Le cockpit Cloud n’est pas encore disponible."}</p> : !summary ? <p role="status">{ar ? "تعذر قراءة البيانات المحلية." : "Données locales indisponibles ou illisibles."}</p> : tab === "cockpit" ? <>
            <p className="mb-3 text-sm">{ar ? "معاينة للقراءة فقط · بيانات تجريبية" : "Aperçu en lecture seule · Démo locale"}</p>
            <div className="grid grid-cols-2 gap-2">{[
              ["CA aujourd’hui", dinars(summary.todayRevenueDa, false)],
              ["Crédits ouverts", dinars(summary.openCreditsDa, false)],
              ["Alertes stock", String(summary.alerts.length)],
              ["Écart tiroir", summary.cashVarianceDa === null ? "—" : dinars(summary.cashVarianceDa, false)],
            ].map(([label, value]) => <div key={label} className="rounded-lg border p-3" style={{ borderColor: "var(--pg-line)", background: "var(--pg-surface)" }}><div className="text-sm">{label}</div><b dir="ltr" className="tabular-nums inline-block" style={{ unicodeBidi: "isolate" }}>{value}</b></div>)}</div>
            <section className="mt-5"><h3 className="font-bold">Urgences stock</h3>{summary.alerts.length ? <ul>{summary.alerts.slice(0, 8).map((a, i) => <li className="border-b py-2 text-sm" key={`${a.articleId}-${i}`} style={{ borderColor: "var(--pg-line)" }}>{a.name} · {a.text}</li>)}</ul> : <p>Aucune alerte stock.</p>}</section>
            <section className="mt-5"><h3 className="font-bold">Crédits ouverts</h3><ul>{summary.debtors.map(d => <li className="border-b py-2 text-sm" key={d.id} style={{ borderColor: "var(--pg-line)" }}>{d.name} · <span dir="ltr" style={{ unicodeBidi: "isolate" }}>{dinars(d.balanceDa, false)}</span></li>)}</ul></section>
            <section className="mt-5"><h3 className="font-bold">Ventes J-7</h3><ul>{summary.suggestedProduction.map(p => <li className="border-b py-2 text-sm" key={p.articleId} style={{ borderColor: "var(--pg-line)" }}>{p.name} · {p.quantity} {p.unit}</li>)}</ul></section>
            <button type="button" className="pg-button mt-4" onClick={load}>Actualiser</button>
          </> : <><p>La conversation et les actions guidées ne sont pas encore disponibles.</p><form className="mt-4 flex gap-2" onSubmit={event => { event.preventDefault(); submit(); }}><input className="min-w-0 flex-1 border p-2" aria-label="Question" maxLength={400} value={input} onChange={event => setInput(event.target.value)} /><button className="pg-button" type="submit">Envoyer</button></form>{answer && <p role="status" className="mt-3">{answer}</p>}</>}
        </div>
      </aside>
    </>}
  </div>;
}
