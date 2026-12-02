"use client";

import { useActionState, useState, type FormEvent } from "react";
import { definirMonTelephone, type LicenceActionState } from "@/lib/actions-licence";
import { normalizeWhatsAppDz, writeSoftwareSettings } from "@/lib/software-settings";
import { useSoftwareSettings } from "@/lib/use-software-settings";

export default function TelephoneAlerteForm({
  initialPhone,
  roleLabel,
  scopeKey = "demo",
}: {
  initialPhone: string | null;
  roleLabel: string;
  scopeKey?: string;
}) {
  const [state, action, pending] = useActionState(definirMonTelephone, {} as LicenceActionState);
  const settings = useSoftwareSettings(scopeKey);
  const [draft, setDraft] = useState<string | null>(null);
  const [localError, setLocalError] = useState("");

  // Préremplissage : numéro du compte, sinon WhatsApp enregistré dans les
  // préférences du logiciel. Tant que l'utilisateur ne touche pas au champ,
  // une préférence enregistrée ailleurs est reprise automatiquement.
  const phone = draft ?? initialPhone ?? settings.whatsappOwner ?? "";
  const parsed = normalizeWhatsAppDz(phone);
  const showError = !parsed.valid && !parsed.empty;

  function submit(event: FormEvent<HTMLFormElement>) {
    if (!parsed.valid) {
      event.preventDefault();
      setLocalError("Numéro invalide : utilisez 05/06/07… ou +213…");
      return;
    }
    setLocalError("");
    if (!parsed.empty) {
      writeSoftwareSettings(scopeKey, { whatsappOwner: parsed.normalized });
    }
  }

  return (
    <section className="pg-card pg-card-pad" data-tour="settings-phone">
      <h2 className="mb-1 font-bold">{`Alertes coupure Internet (> 1 heure) · ${roleLabel}`}</h2>
      <p className="mb-3 text-xs pg-muted">
        Recevez une alerte par SMS ou WhatsApp si la boutique perd sa connexion plus d’une heure. Le même
        numéro préremplit les bilans WhatsApp.
      </p>
      <form action={action} onSubmit={submit} className="flex flex-wrap items-end gap-3">
        <label className="pg-field min-w-[240px] flex-1">
          Votre numéro SMS / WhatsApp
          <input
            name="telephone"
            type="tel"
            maxLength={40}
            value={phone}
            onChange={(event) => {
              setDraft(event.target.value);
              setLocalError("");
            }}
            placeholder="+213 550 00 00 00"
            className="pg-input"
            aria-invalid={showError || undefined}
            autoComplete="tel"
          />
          {!parsed.empty && parsed.valid && (
            <small className="pg-help">WhatsApp : {parsed.display}</small>
          )}
          {showError && (
            <small className="pg-help" style={{ color: "var(--pg-danger-ink, #b91c1c)" }} role="alert">
              Numéro invalide : utilisez 05/06/07… ou +213…
            </small>
          )}
        </label>
        <button type="submit" disabled={pending || showError} className="pg-button">
          {pending ? "Enregistrement…" : "Enregistrer mon numéro"}
        </button>
        {!parsed.empty && parsed.valid && (
          <a
            href={`https://wa.me/${parsed.waDigits}`}
            target="_blank"
            rel="noopener noreferrer"
            className="pg-button pg-button-secondary"
          >
            Ouvrir WhatsApp
          </a>
        )}
      </form>
      {localError && (
        <p role="alert" className="mt-2 text-sm" style={{ color: "var(--pg-danger-ink, #b91c1c)" }}>
          {localError}
        </p>
      )}
      {state.erreur && (
        <p role="alert" className="mt-2 text-sm" style={{ color: "var(--pg-danger-ink, #b91c1c)" }}>
          {state.erreur}
        </p>
      )}
      {state.succes && (
        <p role="status" className="mt-2 text-sm" style={{ color: "var(--pg-ok-ink, #047857)" }}>
          {state.succes}
        </p>
      )}
    </section>
  );
}