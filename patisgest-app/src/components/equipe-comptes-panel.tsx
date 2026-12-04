"use client";

import { logIgnoredError } from "../lib/safe-error.ts";
import { useActionState, useState } from "react";
import {
  creerCompteEquipe,
  modifierSitesCompteEquipe,
  reinitialiserMotDePasseEquipe,
  revoquerCompteEquipe,
  type StaffAccountSummary,
  type StaffActionState,
} from "@/lib/actions-equipe-comptes";
import type { SiteCompte } from "./sites-settings";

function generateStrongPassword(): string {
  const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const lower = "abcdefghijkmnopqrstuvwxyz";
  const digits = "23456789";
  const symbols = "!@#%&*";
  const all = upper + lower + digits + symbols;
  const pick = (pool: string) => {
    const arr = new Uint32Array(1);
    crypto.getRandomValues(arr);
    return pool[arr[0] % pool.length];
  };
  const chars = [
    pick(upper),
    pick(upper),
    pick(lower),
    pick(lower),
    pick(lower),
    pick(digits),
    pick(digits),
    pick(symbols),
    pick(all),
    pick(all),
    pick(all),
    pick(all),
  ];
  for (let i = chars.length - 1; i > 0; i--) {
    const arr = new Uint32Array(1);
    crypto.getRandomValues(arr);
    const j = arr[0] % (i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join("");
}

function roleLabel(role: "labo" | "vendeur"): string {
  return role === "labo" ? "Laboratoire" : "Vendeur";
}

function StaffRow({
  account,
  sites,
  disabled,
}: {
  account: StaffAccountSummary;
  sites: SiteCompte[];
  disabled: boolean;
}) {
  const [siteState, siteAction, sitePending] = useActionState<StaffActionState, FormData>(
    modifierSitesCompteEquipe,
    {},
  );
  const [pwdState, pwdAction, pwdPending] = useActionState<StaffActionState, FormData>(
    reinitialiserMotDePasseEquipe,
    {},
  );
  const [revState, revAction, revPending] = useActionState<StaffActionState, FormData>(
    revoquerCompteEquipe,
    {},
  );

  const [newPassword, setNewPassword] = useState("");
  const [showNewPwd, setShowNewPwd] = useState(false);

  const eligibleSites =
    account.role === "vendeur" ? sites.filter((s) => s.type === "boutique") : sites;
  const siteNames = account.siteIds
    .map((id) => sites.find((s) => s.id === id)?.nom ?? id)
    .join(", ");

  return (
    <li
      className="rounded-xl border p-4"
      style={{ borderColor: "var(--pg-line)", background: "var(--pg-surface)" }}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-baseline gap-2">
            <strong className="text-base">{account.nom}</strong>
            <span
              className="text-xs font-semibold uppercase tracking-wider"
              style={{
                color: account.role === "labo" ? "var(--pg-link)" : "var(--pg-ok-ink)",
              }}
            >
              · {roleLabel(account.role)}
            </span>
          </div>
          <p className="mt-0.5 text-sm pg-muted font-mono">{account.email}</p>
          <p className="mt-1 text-xs pg-muted">
            Sites attribués : <strong style={{ color: "var(--pg-ink)" }}>{siteNames || "Aucun site"}</strong>
            {account.telephone ? ` · Tél. ${account.telephone}` : ""}
          </p>
        </div>
        <span className="text-xs font-semibold" style={{ color: "var(--pg-ok-ink)" }}>
          Accès actif
        </span>
      </div>

      <div className="mt-3 flex flex-wrap gap-3 border-t pt-3 text-sm" style={{ borderColor: "var(--pg-line)" }}>
        <details className="w-full sm:w-auto sm:flex-1">
          <summary className="cursor-pointer font-semibold" style={{ color: "var(--pg-link)" }}>
            Modifier les sites
          </summary>
          <form action={siteAction} className="mt-3 space-y-2.5">
            <input type="hidden" name="id" value={account.id} />
            <input type="hidden" name="role" value={account.role} />
            <div className="flex flex-wrap gap-3">
              {eligibleSites.map((s) => (
                <label key={s.id} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    name="sites"
                    value={s.id}
                    defaultChecked={account.siteIds.includes(s.id)}
                  />
                  <span>
                    {s.nom} <span className="pg-muted text-xs">({s.type})</span>
                  </span>
                </label>
              ))}
            </div>
            <button type="submit" disabled={disabled || sitePending} className="pg-button pg-button-secondary">
              {sitePending ? "Enregistrement…" : "Enregistrer les sites"}
            </button>
            {siteState.erreur && (
              <p role="alert" className="text-xs font-semibold" style={{ color: "var(--pg-bad-ink)" }}>
                {siteState.erreur}
              </p>
            )}
            {siteState.succes && (
              <p role="status" className="text-xs font-semibold" style={{ color: "var(--pg-ok-ink)" }}>
                {siteState.succes}
              </p>
            )}
          </form>
        </details>

        <details className="w-full sm:w-auto sm:flex-1">
          <summary className="cursor-pointer font-semibold" style={{ color: "var(--pg-link)" }}>
            Réinitialiser le mot de passe
          </summary>
          <form action={pwdAction} className="mt-3 space-y-2.5">
            <input type="hidden" name="id" value={account.id} />
            <div className="flex flex-wrap gap-2">
              <input
                name="motdepasse"
                type={showNewPwd ? "text" : "password"}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                minLength={8}
                maxLength={128}
                required
                placeholder="Nouveau mot de passe (8 car. min)"
                className="pg-input flex-1 min-w-[200px]"
              />
              <button
                type="button"
                onClick={() => setShowNewPwd((v) => !v)}
                className="pg-button pg-button-secondary"
              >
                {showNewPwd ? "Masquer" : "Afficher"}
              </button>
              <button
                type="button"
                onClick={() => {
                  setNewPassword(generateStrongPassword());
                  setShowNewPwd(true);
                }}
                className="pg-button pg-button-secondary"
              >
                Générer
              </button>
            </div>
            <button type="submit" disabled={disabled || pwdPending} className="pg-button pg-button-secondary">
              {pwdPending ? "Mise à jour…" : "Mettre à jour le mot de passe"}
            </button>
            {pwdState.erreur && (
              <p role="alert" className="text-xs font-semibold" style={{ color: "var(--pg-bad-ink)" }}>
                {pwdState.erreur}
              </p>
            )}
            {pwdState.succes && (
              <p role="status" className="text-xs font-semibold" style={{ color: "var(--pg-ok-ink)" }}>
                {pwdState.succes}
              </p>
            )}
          </form>
        </details>

        <details className="w-full sm:w-auto">
          <summary className="cursor-pointer font-semibold" style={{ color: "var(--pg-bad-ink)" }}>
            Révoquer l’accès
          </summary>
          <form action={revAction} className="mt-3 space-y-2.5">
            <input type="hidden" name="id" value={account.id} />
            <label className="flex items-center gap-2 text-xs">
              <input type="checkbox" name="confirmer" value="oui" required />
              <span>Confirmer la suppression définitive de ce compte employé</span>
            </label>
            <button
              type="submit"
              disabled={disabled || revPending}
              className="pg-button"
              style={{ background: "var(--pg-bad-ink)", color: "#fff" }}
            >
              {revPending ? "Révocation…" : "Supprimer ce compte"}
            </button>
            {revState.erreur && (
              <p role="alert" className="text-xs font-semibold" style={{ color: "var(--pg-bad-ink)" }}>
                {revState.erreur}
              </p>
            )}
            {revState.succes && (
              <p role="status" className="text-xs font-semibold" style={{ color: "var(--pg-ok-ink)" }}>
                {revState.succes}
              </p>
            )}
          </form>
        </details>
      </div>
    </li>
  );
}

export default function EquipeComptesPanel({
  accounts,
  sites,
  mode,
  serviceRoleConfigured,
}: {
  accounts: StaffAccountSummary[];
  sites: SiteCompte[];
  mode: "demo" | "supabase";
  serviceRoleConfigured: boolean;
}) {
  const [role, setRole] = useState<"labo" | "vendeur">("vendeur");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(true);
  const [copied, setCopied] = useState(false);

  const [state, action, pending] = useActionState<StaffActionState, FormData>(
    async (prev, formData) => {
      const res = await creerCompteEquipe(prev, formData);
      if (res.created) setPassword("");
      return res;
    },
    {},
  );

  const blockedByConfig = mode === "supabase" && !serviceRoleConfigured;
  const selectableSites =
    role === "vendeur" ? sites.filter((s) => s.type === "boutique") : sites;

  async function copyCredentials() {
    if (!state.created) return;
    const text = `Accès PâtisGest (${roleLabel(state.created.role)})\nNom : ${state.created.nom}\nE-mail : ${state.created.email}\nMot de passe : ${state.created.motdepasse}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch (ignoredErr) {
      /* ignore clipboard error in restricted frames */
      logIgnoredError("equipe-comptes-panel", ignoredErr);
    }
  }

  return (
    <section
      id="comptes-equipe"
      className="pg-card pg-card-pad mt-6 space-y-6"
      aria-labelledby="equipe-comptes-heading"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="equipe-comptes-heading">Comptes employés (Laboratoire &amp; Vendeurs)</h2>
          <p className="mt-1 text-sm pg-muted">
            Créez directement un compte avec son mot de passe et ses boutiques autorisées. L’employé
            peut se connecter immédiatement sur la page de connexion.
          </p>
        </div>
        <div className="text-right text-xs tabular-nums pg-muted">
          <strong className="text-sm" style={{ color: "var(--pg-ink)" }}>
            {accounts.length}
          </strong>{" "}
          compte{accounts.length > 1 ? "s" : ""} actif{accounts.length > 1 ? "s" : ""}
        </div>
      </div>

      {blockedByConfig && (
        <div
          role="alert"
          className="rounded-xl border p-4 text-sm"
          style={{
            borderColor: "var(--pg-warn-ink)",
            background: "var(--pg-warn-bg)",
            color: "var(--pg-warn-ink)",
          }}
        >
          <strong>Configuration Supabase requise :</strong> ajoutez la variable serveur{" "}
          <code className="font-mono font-bold">SUPABASE_SERVICE_ROLE_KEY</code> dans votre
          environnement pour activer la création immédiate des comptes employés dans Supabase Auth.
        </div>
      )}

      {state.created && (
        <div
          role="status"
          className="rounded-xl border p-4 space-y-2"
          style={{
            borderColor: "var(--pg-ok-ink)",
            background: "var(--pg-ok-bg)",
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <strong className="text-sm" style={{ color: "var(--pg-ok-ink)" }}>
              Compte {roleLabel(state.created.role)} prêt — identifiants de connexion
            </strong>
            <button
              type="button"
              onClick={copyCredentials}
              className="pg-button pg-button-secondary"
            >
              {copied ? "Copié ✓" : "Copier les identifiants"}
            </button>
          </div>
          <p className="text-xs pg-muted">
            Transmettez ces identifiants à {state.created.nom}. Le compte est confirmé et actif dès
            maintenant sur <span className="font-mono">/connexion</span>.
          </p>
          <div
            className="grid gap-2 sm:grid-cols-3 rounded-lg border p-3 text-xs font-mono"
            style={{ borderColor: "var(--pg-line)", background: "var(--pg-surface)" }}
          >
            <div>
              <span className="block text-[11px] pg-muted font-sans">Rôle</span>
              <strong>{roleLabel(state.created.role)}</strong>
            </div>
            <div>
              <span className="block text-[11px] pg-muted font-sans">E-mail de connexion</span>
              <strong>{state.created.email}</strong>
            </div>
            <div>
              <span className="block text-[11px] pg-muted font-sans">Mot de passe</span>
              <strong>{state.created.motdepasse}</strong>
            </div>
          </div>
        </div>
      )}

      <form
        action={action}
        className="rounded-xl border p-4 space-y-4"
        style={{ borderColor: "var(--pg-line)", background: "var(--pg-subtle)" }}
      >
        <h3 className="text-sm font-bold">Créer un nouveau compte employé</h3>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="pg-field">
            Rôle du compte
            <select
              name="role"
              value={role}
              onChange={(e) => setRole(e.target.value as "labo" | "vendeur")}
              className="pg-input"
              required
            >
              <option value="vendeur">Vendeur (Caisse &amp; vitrine boutique)</option>
              <option value="labo">Laboratoire (Production, recettes &amp; stocks)</option>
            </select>
          </label>

          <label className="pg-field">
            Nom complet
            <input
              name="nom"
              type="text"
              required
              minLength={2}
              maxLength={80}
              placeholder={role === "labo" ? "Ex. Karim Benali (Chef labo)" : "Ex. Nadia Mansouri"}
              className="pg-input"
            />
          </label>

          <label className="pg-field">
            Adresse e-mail de connexion
            <input
              name="email"
              type="email"
              required
              maxLength={120}
              placeholder={role === "labo" ? "karim.labo@patisserie.dz" : "nadia.vente@patisserie.dz"}
              className="pg-input"
            />
          </label>

          <label className="pg-field">
            <span>
              Téléphone <span className="font-normal pg-muted">(facultatif)</span>
            </span>
            <input
              name="telephone"
              type="tel"
              maxLength={40}
              placeholder="0550 12 34 56"
              className="pg-input"
            />
          </label>

          <div className="pg-field sm:col-span-2">
            <label htmlFor="staff-create-password" className="block text-sm font-semibold">
              Mot de passe initial <span className="font-normal pg-muted">(8 caractères minimum)</span>
            </label>
            <div className="mt-1 flex flex-wrap gap-2">
              <input
                id="staff-create-password"
                name="motdepasse"
                type={showPassword ? "text" : "password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={8}
                maxLength={128}
                placeholder="Saisissez ou générez un mot de passe solide"
                className="pg-input flex-1 min-w-[220px] font-mono"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                className="pg-button pg-button-secondary"
              >
                {showPassword ? "Masquer" : "Afficher"}
              </button>
              <button
                type="button"
                onClick={() => {
                  setPassword(generateStrongPassword());
                  setShowPassword(true);
                }}
                className="pg-button pg-button-secondary"
              >
                Générer un mot de passe
              </button>
            </div>
          </div>
        </div>

        <fieldset className="space-y-2">
          <legend className="text-sm font-semibold">
            {role === "vendeur"
              ? "Boutique(s) autorisée(s) pour ce vendeur"
              : "Site(s) autorisé(s) pour ce compte laboratoire"}
          </legend>
          <p className="text-xs pg-muted">
            {role === "vendeur"
              ? "Un vendeur ne peut encaisser et consulter que les boutiques cochées ci-dessous."
              : "Sélectionnez le laboratoire (et les boutiques si le chef prépare les transferts)."}
          </p>
          {selectableSites.length === 0 ? (
            <p role="alert" className="text-xs font-semibold" style={{ color: "var(--pg-warn-ink)" }}>
              Aucun site compatible configuré. Ajoutez d’abord une boutique ou un laboratoire ci-dessus.
            </p>
          ) : (
            <div className="flex flex-wrap gap-3 pt-1">
              {selectableSites.map((s, idx) => (
                <label
                  key={`${role}-${s.id}`}
                  className="flex items-center gap-2 rounded-lg border px-3 py-2 text-sm cursor-pointer"
                  style={{ borderColor: "var(--pg-line)", background: "var(--pg-surface)" }}
                >
                  <input
                    type="checkbox"
                    name="sites"
                    value={s.id}
                    defaultChecked={
                      role === "labo" ? s.type === "laboratoire" || idx === 0 : idx === 0
                    }
                  />
                  <span className="font-medium">{s.nom}</span>
                  <span className="text-xs pg-muted">({s.type})</span>
                </label>
              ))}
            </div>
          )}
        </fieldset>

        <div className="flex flex-wrap items-center gap-3 pt-1">
          <button
            type="submit"
            disabled={blockedByConfig || pending || selectableSites.length === 0}
            className="pg-button"
          >
            {pending
              ? "Création du compte…"
              : `Créer le compte ${roleLabel(role)}`}
          </button>
          {state.erreur && (
            <p role="alert" className="text-sm font-semibold" style={{ color: "var(--pg-bad-ink)" }}>
              {state.erreur}
            </p>
          )}
          {state.succes && !state.created && (
            <p role="status" className="text-sm font-semibold" style={{ color: "var(--pg-ok-ink)" }}>
              {state.succes}
            </p>
          )}
        </div>
      </form>

      <div className="space-y-3">
        <h3 className="text-sm font-bold">Comptes actifs de l’équipe</h3>
        {accounts.length === 0 ? (
          <p className="text-sm pg-muted">
            Aucun compte employé créé pour l’instant. Utilisez le formulaire ci-dessus pour créer
            vos accès Laboratoire et Vendeurs.
          </p>
        ) : (
          <ul className="space-y-3">
            {accounts.map((acc) => (
              <StaffRow
                key={acc.id}
                account={acc}
                sites={sites}
                disabled={blockedByConfig}
              />
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
