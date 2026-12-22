"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import {
  defaultSoftwareSettings,
  normalizeWhatsAppDz,
  writeSoftwareSettings,
  type AllowedVatPct,
  type PrintWidthMm,
} from "@/lib/software-settings";
import { useSoftwareSettings } from "@/lib/use-software-settings";
import { useGuidePreferences } from "@/lib/use-guide-preferences";
import { writeGuideMode, type GuideMode } from "@/lib/guide-preferences";

function PhoneHint({ raw }: { raw: string }) {
  const parsed = normalizeWhatsAppDz(raw);
  if (parsed.empty) {
    return <small className="pg-help">Format accepté : 05/06/07… ou +213… (facultatif).</small>;
  }
  if (!parsed.valid) {
    return (
      <small className="pg-help" style={{ color: "var(--pg-danger-ink, #b91c1c)" }} role="alert">
        Numéro invalide : utilisez 05/06/07… ou +213…
      </small>
    );
  }
  return <small className="pg-help">WhatsApp : {parsed.display}</small>;
}

export function GuidePreferencesPanel({
  scopeKey,
  accountCreatedAtIso = null,
}: {
  scopeKey: string;
  accountCreatedAtIso?: string | null;
}) {
  const { prefs, visibility } = useGuidePreferences(scopeKey, accountCreatedAtIso);
  const [saved, setSaved] = useState<string | null>(null);

  function choose(mode: GuideMode) {
    writeGuideMode(scopeKey, mode);
    setSaved(
      mode === "auto"
        ? "Guide en mode automatique : visible jusqu’à 30 jours d’utilisation."
        : mode === "enabled"
          ? "Guide activé manuellement pour ce compte."
          : "Guide masqué pour ce compte."
    );
  }

  const status =
    prefs.mode === "disabled"
      ? "Masqué manuellement"
      : prefs.mode === "enabled"
        ? "Toujours affiché (choix manuel)"
        : visibility.visible
          ? `Affiché automatiquement · ${visibility.daysRemaining} jour${visibility.daysRemaining > 1 ? "s" : ""} restant${visibility.daysRemaining > 1 ? "s" : ""}`
          : "Masqué automatiquement · plus de 30 jours";

  return (
    <section className="pg-card pg-card-pad pg-stack" id="guide-interactif" data-tour="guide-settings" aria-labelledby="guide-prefs-title">
      <div className="pg-card-head">
        <div>
          <p className="pg-kicker">ACCOMPAGNEMENT</p>
          <h2 id="guide-prefs-title">Guide interactif &amp; premiers pas</h2>
          <p>
            Le Guide reste visible pendant les 30 premiers jours, puis se masque tout seul. Vous pouvez le
            réactiver ou le masquer à tout moment pour ce compte.
          </p>
        </div>
        <span className="pg-badge" data-tone={visibility.visible ? "success" : "planned"}>
          {visibility.visible ? "Visible" : "Masqué"}
        </span>
      </div>

      <p className="pg-help" role="status">
        {status} · {visibility.daysUsed} jour{visibility.daysUsed > 1 ? "s" : ""} d’utilisation.
      </p>

      <div className="pg-filter-row" role="group" aria-label="Visibilité du guide">
        <button
          type="button"
          className="pg-filter"
          aria-pressed={prefs.mode === "auto"}
          onClick={() => choose("auto")}
        >
          Automatique (30 jours)
        </button>
        <button
          type="button"
          className="pg-filter"
          aria-pressed={prefs.mode === "enabled"}
          onClick={() => choose("enabled")}
        >
          Toujours afficher
        </button>
        <button
          type="button"
          className="pg-filter"
          aria-pressed={prefs.mode === "disabled"}
          onClick={() => choose("disabled")}
        >
          Masquer
        </button>
      </div>

      {saved && (
        <p className="pg-notice" data-kind="success" role="status">
          {saved}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <Link href="/tableau-de-bord" className="pg-button pg-button-secondary text-xs">
          Ouvrir le tableau de bord
        </Link>
        <small className="pg-help">Le bouton « Guide » et la carte des premiers pas suivent ce réglage.</small>
      </div>
    </section>
  );
}

export default function SoftwareSettingsPanel({
  scopeKey = "demo",
  guideScopeKey,
  accountCreatedAtIso = null,
  showGuide = true,
  showSoftware = true,
}: {
  scopeKey?: string;
  /** Clé par compte pour le Guide (par défaut : même clé que les réglages). */
  guideScopeKey?: string;
  accountCreatedAtIso?: string | null;
  showGuide?: boolean;
  /** Les réglages caisse/tickets/TVA sont réservés au propriétaire. */
  showSoftware?: boolean;
}) {
  const settings = useSoftwareSettings(scopeKey);
  const [feedback, setFeedback] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [ownerPreview, setOwnerPreview] = useState(settings.whatsappOwner);
  const [ordersPreview, setOrdersPreview] = useState(settings.whatsappOrders);

  const snapshotKey = JSON.stringify(settings);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const ownerRaw = String(form.get("whatsappOwner") ?? "").trim();
    const ordersRaw = String(form.get("whatsappOrders") ?? "").trim();
    const owner = normalizeWhatsAppDz(ownerRaw);
    const orders = normalizeWhatsAppDz(ordersRaw);

    if (!owner.valid || !orders.valid) {
      setFeedback({
        kind: "error",
        text: "Un numéro WhatsApp est invalide. Corrigez les champs signalés avant d’enregistrer.",
      });
      return;
    }

    const vat = Number(form.get("defaultVatPct"));
    const width = Number(form.get("defaultPrintWidthMm"));
    const next = writeSoftwareSettings(scopeKey, {
      whatsappOwner: owner.normalized,
      whatsappOrders: orders.normalized,
      receiptHeader: String(form.get("receiptHeader") ?? ""),
      receiptFooter: String(form.get("receiptFooter") ?? ""),
      defaultVatPct: (vat === 0 || vat === 9 || vat === 19 ? vat : 19) as AllowedVatPct,
      dlcAlertDays: Number(form.get("dlcAlertDays") ?? settings.dlcAlertDays),
      eveningDigestHour: String(form.get("eveningDigestHour") ?? settings.eveningDigestHour),
      defaultPrintWidthMm: (width === 58 || width === 80 ? width : 80) as PrintWidthMm,
      cashSoundEnabled: form.get("cashSoundEnabled") === "on",
      closingReminderEnabled: form.get("closingReminderEnabled") === "on",
    });
    setOwnerPreview(next.whatsappOwner);
    setOrdersPreview(next.whatsappOrders);
    setFeedback({ kind: "success", text: "Préférences du logiciel enregistrées sur cet appareil." });
  }

  const defaults = defaultSoftwareSettings();

  return (
    <div className="pg-stack">
      {showGuide && (
        <GuidePreferencesPanel
          scopeKey={guideScopeKey ?? scopeKey}
          accountCreatedAtIso={accountCreatedAtIso}
        />
      )}

      {showSoftware && (
      <section className="pg-card pg-card-pad pg-stack" aria-labelledby="software-settings-title" data-tour="software-settings">
        <div className="pg-card-head">
          <div>
            <p className="pg-kicker">LOGICIEL</p>
            <h2 id="software-settings-title">Préférences du logiciel</h2>
            <p>
              Ces réglages préremplissent la caisse, les tickets, les alertes DLC et les bilans WhatsApp. Ils
              restent propres à cet établissement et à cet appareil.
            </p>
          </div>
        </div>

        <form key={snapshotKey} onSubmit={submit} className="pg-stack">
          <div className="pg-settings-grid">
            <label className="pg-field">
              WhatsApp du patron (bilan du soir)
              <input
                name="whatsappOwner"
                type="tel"
                className="pg-input"
                defaultValue={settings.whatsappOwner}
                onChange={(e) => setOwnerPreview(e.target.value)}
                placeholder="0550 00 00 00"
                maxLength={40}
                autoComplete="tel"
                aria-describedby="whatsapp-owner-hint"
              />
              <span id="whatsapp-owner-hint">
                <PhoneHint raw={ownerPreview} />
              </span>
            </label>

            <label className="pg-field">
              WhatsApp commandes &amp; réassort
              <input
                name="whatsappOrders"
                type="tel"
                className="pg-input"
                defaultValue={settings.whatsappOrders}
                onChange={(e) => setOrdersPreview(e.target.value)}
                placeholder="0550 00 00 00"
                maxLength={40}
                autoComplete="tel"
                aria-describedby="whatsapp-orders-hint"
              />
              <span id="whatsapp-orders-hint">
                <PhoneHint raw={ordersPreview} />
              </span>
            </label>

            <label className="pg-field">
              TVA par défaut
              <select name="defaultVatPct" className="pg-input" defaultValue={String(settings.defaultVatPct)}>
                <option value="19">19 % · taux normal</option>
                <option value="9">9 % · taux réduit</option>
                <option value="0">0 % · exonéré / sans TVA</option>
              </select>
            </label>

            <label className="pg-field">
              Alerte DLC par défaut (jours)
              <input
                name="dlcAlertDays"
                type="number"
                min={1}
                max={30}
                step={1}
                className="pg-input"
                defaultValue={String(settings.dlcAlertDays)}
              />
            </label>

            <label className="pg-field">
              Heure du bilan du soir
              <input
                name="eveningDigestHour"
                type="time"
                className="pg-input"
                defaultValue={settings.eveningDigestHour}
              />
            </label>

            <label className="pg-field">
              Largeur du ticket thermique
              <select
                name="defaultPrintWidthMm"
                className="pg-input"
                defaultValue={String(settings.defaultPrintWidthMm)}
              >
                <option value="80">80 mm · comptoir</option>
                <option value="58">58 mm · mobile</option>
              </select>
            </label>

            <label className="pg-field pg-field-wide">
              En-tête personnalisé du ticket
              <input
                name="receiptHeader"
                className="pg-input"
                defaultValue={settings.receiptHeader}
                maxLength={120}
                placeholder="Ex : Pâtisserie artisanale · Merci de votre visite"
              />
            </label>

            <label className="pg-field pg-field-wide">
              Pied de ticket
              <textarea
                name="receiptFooter"
                className="pg-input"
                rows={2}
                defaultValue={settings.receiptFooter}
                maxLength={160}
                placeholder={defaults.receiptFooter}
              />
            </label>
          </div>

          <div className="pg-settings-toggles">
            <label className="pg-setting-toggle">
              <input
                type="checkbox"
                name="cashSoundEnabled"
                defaultChecked={settings.cashSoundEnabled}
              />
              <span>
                <b>Son de caisse</b>
                <small>Confirme l’ajout d’un produit et l’encaissement.</small>
              </span>
            </label>
            <label className="pg-setting-toggle">
              <input
                type="checkbox"
                name="closingReminderEnabled"
                defaultChecked={settings.closingReminderEnabled}
              />
              <span>
                <b>Rappel de clôture</b>
                <small>Souligne le comptage du tiroir en fin de journée.</small>
              </span>
            </label>
          </div>

          {feedback && (
            <p className="pg-notice" data-kind={feedback.kind} role={feedback.kind === "error" ? "alert" : "status"}>
              {feedback.text}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <button type="submit" className="pg-button">
              Enregistrer les préférences
            </button>
            <small className="pg-help">Les tickets déjà imprimés ne sont pas modifiés.</small>
          </div>
        </form>
      </section>
      )}
    </div>
  );
}

export { SoftwareSettingsPanel };