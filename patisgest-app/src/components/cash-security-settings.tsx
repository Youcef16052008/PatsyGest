"use client";

import { useActionState, useState } from "react";
import { configurerSecuriteCaisseAction, type CashSecurityState } from "@/lib/actions-caisse";

export type CashSecuritySettings = {
  pinConfigure: boolean;
  plafondRemiseVendeurPct: number;
  plafondSortieVendeurDa: number;
  plafondSortiesJourVendeurDa: number;
  plafondCreditVendeurDa: number;
  encaisserTimbreFiscal: boolean;
};

export default function CashSecuritySettings({ initial, mode = "supabase" }: { initial: CashSecuritySettings | null; mode?: "supabase" | "demo" }) {
  const isDemo = mode === "demo";
  const [pin, setPin] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [state, action, pending] = useActionState(async (prev: CashSecurityState, fd: FormData) => {
    const result = await configurerSecuriteCaisseAction(prev, fd);
    if (result.succes) { setPin(""); setConfirmation(""); }
    return result;
  }, {} as CashSecurityState);
  const current = { ...initial, ...Object.fromEntries(Object.entries(state).filter(([, value]) => value !== undefined)) } as Partial<CashSecuritySettings>;
  const configured = current.pinConfigure ?? initial?.pinConfigure ?? false;
  return (
    <section id="securite-caisse" data-testid="cash-security-settings" className="pg-card pg-card-pad pg-stack" aria-labelledby="cash-security-title">
      <div className="pg-card-head"><div><p className="pg-kicker">ANTI-VOL · PROPRIÉTAIRE</p><h2 id="cash-security-title">Sécurité de caisse</h2><p>Les vendeurs ne peuvent pas dépasser ces plafonds sans le code du patron.</p></div><span className="pg-badge" data-tone={configured ? "success" : "warning"}>{configured ? "PIN patron configuré" : "PIN patron non défini"}</span></div>
      {isDemo && <p className="pg-notice" data-kind="info">Mode démo locale : la configuration du PIN et des plafonds s’active sur un compte connecté.</p>}
      {!initial && !isDemo && <p className="pg-notice" data-kind="warning">Les paramètres ne sont pas disponibles. Rechargez la page avant toute modification.</p>}
      <form action={action} className="pg-stack">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="pg-field">Nouveau code PIN patron (4 à 32 caractères)<input className="pg-input" disabled={isDemo || pending} name="pinPatron" type="password" minLength={4} maxLength={32} autoComplete="new-password" value={pin} onChange={(e) => setPin(e.target.value)} /><small className="pg-help">{configured ? "Un code est déjà configuré. Laissez vide pour le conserver." : "Aucun code configuré. Sans code, les dépassements restent bloqués."}</small></label>
          <label className="pg-field">Confirmation du code<input className="pg-input" disabled={isDemo || pending} name="pinPatronConfirm" type="password" minLength={4} maxLength={32} autoComplete="new-password" value={confirmation} onChange={(e) => setConfirmation(e.target.value)} /></label>
          <label className="pg-field">Remise vendeur maximale (%)<input className="pg-input" type="number" name="plafondRemiseVendeurPct" min="0" max="100" step="0.01" defaultValue={current.plafondRemiseVendeurPct ?? 0} required /></label>
          <label className="pg-field">Sortie tiroir par opération (DA)<input className="pg-input" type="number" name="plafondSortieVendeurDa" min="0" max="10000000" step="0.01" defaultValue={current.plafondSortieVendeurDa ?? 0} required /></label>
          <label className="pg-field">Sorties tiroir par jour (DA)<input className="pg-input" type="number" name="plafondSortiesJourVendeurDa" min="0" max="50000000" step="0.01" defaultValue={current.plafondSortiesJourVendeurDa ?? 0} required /></label>
          <label className="pg-field">Crédit vendeur maximal (DA)<input className="pg-input" type="number" name="plafondCreditVendeurDa" min="0" max="50000000" step="0.01" defaultValue={current.plafondCreditVendeurDa ?? 0} required /></label>
        </div>
        <label className="flex items-center gap-2"><input type="checkbox" name="encaisserTimbreFiscal" defaultChecked={current.encaisserTimbreFiscal ?? true} /> Encaisser le timbre fiscal (LF 2026)</label>
        <p className="pg-help">Le PIN est haché côté serveur et n’est jamais affiché ni stocké en clair. Le timbre fiscal LF 2026 s’applique aux espèces (barème progressif, plafonné à 10 000 DA).</p>
        {pin && pin !== confirmation && <p role="alert" className="pg-form-error">La confirmation du code ne correspond pas.</p>}
        {state.erreur && <p role="alert" className="pg-form-error">{state.erreur}</p>}
        {state.succes && <p role="status" className="pg-form-ok">{state.succes}</p>}
        <button type="submit" className="pg-button" disabled={pending || isDemo || !initial || Boolean(pin && pin !== confirmation)}>{pending ? "Enregistrement…" : "Enregistrer la sécurité caisse"}</button>
      </form>
    </section>
  );
}
