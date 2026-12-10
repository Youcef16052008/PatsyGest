"use client";

import { useActionState, useId, useRef, useState, type KeyboardEvent } from "react";
import { login } from "@/lib/actions-auth";
import { creerComptePatisserie, type LicenceActionState } from "@/lib/actions-licence";
import { paiementActif } from "@/lib/licence-mode";
import { resolveNextTabId } from "@/lib/ui-tabs";
import { computeSegmentedThumb, evaluatePasswordStrength, isValidEmailFormat } from "@/lib/maison-pistache";
import { useAppearance } from "@/components/appearance";

type AuthMode = "signin" | "signup";

function CheckIcon({ size = 14 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12" /></svg>;
}
function EyeIcon({ visible }: { visible: boolean }) {
  return visible
    ? <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 3l18 18M10.6 10.6a2 2 0 0 0 2.8 2.8M9.9 5.1A11 11 0 0 1 12 4.9c5 0 9.3 3.1 11 7.1a12 12 0 0 1-4.2 5.2M6.6 6.6A11.8 11.8 0 0 0 1 12c1.7 4 6 7.1 11 7.1 1.1 0 2.1-.2 3.1-.5" /></svg>
    : <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M1 12s4.3-7.1 11-7.1S23 12 23 12s-4.3 7.1-11 7.1S1 12 1 12Z" /><circle cx="12" cy="12" r="3" /></svg>;
}

export default function LoginForm() {
  const { mode: colorMode } = useAppearance();
  const [authMode, setAuthMode] = useState<AuthMode>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [shopName, setShopName] = useState("");
  const [ownerName, setOwnerName] = useState("");
  const [phone, setPhone] = useState("");
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [loginState, loginAction, loginPending] = useActionState(login, { erreur: "" });
  const [signupState, signupAction, signupPending] = useActionState(creerComptePatisserie, {} as LicenceActionState);
  const tabs = useRef<Record<AuthMode, HTMLButtonElement | null>>({ signin: null, signup: null });
  const baseId = useId();
  const abonnement = paiementActif();
  const isSignup = authMode === "signup";
  const isRtl = typeof document !== "undefined" && document.documentElement.dir === "rtl";
  const thumb = computeSegmentedThumb(isSignup ? 1 : 0, 2, isRtl);
  const emailVerified = isValidEmailFormat(email);
  const strength = evaluatePasswordStrength(password);
  const meterColor = colorMode === "dark" ? strength.barColorDark : strength.barColorLight;
  const activeError = isSignup ? signupState.erreur : loginState.erreur;
  const pending = isSignup ? signupPending : loginPending;
  const ready = isSignup && !signupState.succes && emailVerified && strength.score >= 3 && shopName.trim().length >= 2 && ownerName.trim().length >= 2;
  const shopId = `${baseId}-shop`;
  const ownerId = `${baseId}-owner`;
  const phoneId = `${baseId}-phone`;
  const emailId = `${baseId}-email`;
  const passId = `${baseId}-password`;
  const strengthId = `${baseId}-strength`;

  function handleTabKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    const next = resolveNextTabId([{ id: "signin" }, { id: "signup" }], authMode, event.key, isRtl ? "rtl" : "ltr");
    if (next !== "signin" && next !== "signup") return;
    event.preventDefault();
    setAuthMode(next);
    tabs.current[next]?.focus();
  }

  return <div className="mp-form">
    <div role="tablist" aria-label="Sign In or Create Account" className="mp-segmented">
      <span aria-hidden="true" className="mp-segmented-thumb" style={{ width: `${thumb.widthPercent}%`, transform: `translateX(${thumb.translateXPercent}%)` }} />
      {([ ["signin", "Sign In"], ["signup", "Create Account"] ] as const).map(([id, label]) => {
        const selected = authMode === id;
        return <button key={id} ref={(node) => { tabs.current[id] = node; }} id={`${baseId}-tab-${id}`} type="button" role="tab" aria-selected={selected} aria-controls={`${baseId}-tabpanel`} tabIndex={selected ? 0 : -1} onClick={() => setAuthMode(id)} onKeyDown={handleTabKeyDown} className="mp-segmented-tab">{label}</button>;
      })}
    </div>

    <form id={`${baseId}-tabpanel`} role="tabpanel" aria-labelledby={`${baseId}-tab-${authMode}`} action={isSignup ? signupAction : loginAction} className="mp-auth-form">
      <div className="mp-accordion" data-open={isSignup} aria-hidden={!isSignup}>
        <div className="mp-accordion-inner">
          <p className="mp-signup-banner">{abonnement ? <><strong>90 jours d’essai complet</strong> inclus pour votre pâtisserie — sans carte bancaire.</> : <>Création d’espace <strong>gratuite et illimitée</strong> pour votre laboratoire et vos boutiques.</>}</p>
          <div className="mp-field-row">
            <div className="mp-field"><label htmlFor={shopId} className="mp-label">Nom de la pâtisserie</label><input id={shopId} name="nomEtablissement" value={shopName} onChange={(event) => setShopName(event.target.value)} disabled={!isSignup} required={isSignup} tabIndex={isSignup ? 0 : -1} maxLength={100} placeholder="Ex. Maison Pistache" className="mp-input" /></div>
            <div className="mp-field"><label htmlFor={ownerId} className="mp-label">Chef / Propriétaire</label><input id={ownerId} name="nomProprietaire" value={ownerName} onChange={(event) => setOwnerName(event.target.value)} disabled={!isSignup} required={isSignup} tabIndex={isSignup ? 0 : -1} maxLength={100} placeholder="Ex. Amina Benali" className="mp-input" /></div>
          </div>
          <div className="mp-field"><div className="mp-label-row"><label htmlFor={phoneId} className="mp-label">Téléphone (SMS / WhatsApp)</label><span className="mp-optional">OPTIONNEL</span></div><input id={phoneId} name="telephone" type="tel" value={phone} onChange={(event) => setPhone(event.target.value)} disabled={!isSignup} tabIndex={isSignup ? 0 : -1} maxLength={40} placeholder="0550 00 00 00" className="mp-input" /></div>
        </div>
      </div>

      <div className="mp-field">
        <div className="mp-label-row"><label htmlFor={emailId} className="mp-label">Adresse e-mail</label>{emailVerified && <span className="mp-optional mp-email-valid">FORMAT VALIDE</span>}</div>
        <div className="mp-input-wrap"><input id={emailId} name="email" type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="atelier@maisonpistache.dz" required className="mp-input mp-input-with-icon" />{emailVerified && <span className="mp-input-verified-icon" role="img" aria-label="Adresse e-mail valide"><CheckIcon size={13} /></span>}</div>
      </div>

      <div className="mp-field">
        <label htmlFor={passId} className="mp-label">Mot de passe</label>
        <div className="mp-input-wrap"><input id={passId} name="motdepasse" type={passwordVisible ? "text" : "password"} autoComplete={isSignup ? "new-password" : "current-password"} value={password} onChange={(event) => setPassword(event.target.value)} placeholder={isSignup ? "8 caractères minimum" : "Votre mot de passe"} minLength={isSignup ? 8 : undefined} aria-describedby={isSignup ? strengthId : undefined} required className="mp-input mp-input-with-icon" /><button type="button" className="mp-eye-btn" onClick={() => setPasswordVisible((visible) => !visible)} aria-label={passwordVisible ? "Masquer le mot de passe" : "Afficher le mot de passe"} aria-pressed={passwordVisible}><EyeIcon visible={passwordVisible} /></button></div>
        <div className="mp-accordion" data-open={isSignup} aria-hidden={!isSignup}><div className="mp-accordion-inner"><div id={strengthId} className="mp-strength-box" data-testid="password-strength-meter" aria-live="polite"><div className="mp-strength-head"><span className="mp-strength-caption">Sécurité du mot de passe</span><span className="mp-strength-tag" style={{ color: strength.score ? meterColor : undefined }}>{strength.label}</span></div><div className="mp-strength-bars" aria-hidden="true">{[1, 2, 3, 4].map((step) => <span key={step} className="mp-strength-bar" style={{ backgroundColor: strength.score >= step ? meterColor : undefined }} />)}</div><div className="mp-strength-checks">{[["length", "8+ car."], ["mixedCase", "A/a"], ["digit", "0–9"], ["symbol", "!@#"]].map(([key, label]) => <span key={key} className="mp-strength-check" data-met={strength.checks[key as keyof typeof strength.checks]}><CheckIcon size={11} /> {label}</span>)}</div></div></div></div>
      </div>

      {activeError && <div role="alert" className="mp-feedback mp-feedback-error"><span aria-hidden="true">!</span><span>{activeError}</span></div>}
      {isSignup && signupState.succes && <div role="status" className="mp-verified-card" data-testid="verified-confirmation"><span className="mp-verified-badge" aria-hidden="true"><CheckIcon size={15} /></span><div className="mp-verified-body"><span className="mp-verified-kicker">VERIFIED · COMPTE ACTIVÉ</span><p className="mp-verified-text">{signupState.succes}</p></div></div>}
      {ready && <div role="status" className="mp-verified-card"><span className="mp-verified-badge" aria-hidden="true"><CheckIcon size={15} /></span><div className="mp-verified-body"><span className="mp-verified-kicker">VERIFIED · PRÊT POUR L’ATELIER</span><p className="mp-verified-text">Identifiants validés et mot de passe protégé ({strength.label}). Vous pouvez créer votre espace.</p></div></div>}
      <button type="submit" disabled={pending} aria-busy={pending || undefined} className="mp-cta">{pending && <span className="mp-spinner" aria-hidden="true" />}<span>{isSignup ? pending ? "Préparation de votre espace…" : abonnement ? "Démarrer l’essai (90 jours)" : "Créer mon espace Maison Pistache" : pending ? "Connexion à l’atelier…" : "Accéder à mon atelier"}</span></button>
    </form>
  </div>;
}
