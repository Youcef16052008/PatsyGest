"use client";

import { useState, useSyncExternalStore, useTransition } from "react";
import Link from "next/link";
import { useSuitePro } from "./suite-pro-provider";
import { computeAdvancesDeductionForSiteDay } from "@/lib/suite-pro-dz";
import { whatsappDailyClosingUrl } from "@/lib/whatsapp";
import { dinars } from "@/lib/workspace-data";
import {
  ATTENTE_SERVEUR,
  messageAttenteCloture,
  snapshotAttenteClotureNavigateur,
} from "@/lib/file-attente-cloture";
import { normalizeWhatsAppDz, writeSoftwareSettings } from "@/lib/software-settings";
import { useSoftwareSettings } from "@/lib/use-software-settings";

export default function CashClosingQuickWidget({
  today,
  shop = "Pâtisserie",
  mode = "demo",
  siteId = "",
  expectedCashDa,
  cardDa,
  transferDa,
  totalVentesDa,
  resteEncaisserDa = 0,
  tickets,
  alreadyClosed,
  scopeKey = "demo",
  canSave = true,
  ownerPhoneDefault = "",
  role,
}: {
  today: string;
  shop?: string;
  mode?: "demo" | "supabase";
  siteId?: string;
  expectedCashDa: number;
  cardDa: number;
  transferDa: number;
  totalVentesDa?: number;
  resteEncaisserDa?: number;
  tickets: number;
  alreadyClosed: boolean;
  scopeKey?: string;
  canSave?: boolean;
  ownerPhoneDefault?: string;
  /**
   * Rôle de la session. Le vendeur compte à l'aveugle : il ne doit jamais voir
   * les espèces attendues ni l'écart, sinon le comptage ne prouve plus rien.
   * Le serveur recalcule de toute façon l'attendu (migration 66), cette
   * prop ne fait que retirer l'information de l'écran.
   */
  role?: "proprietaire" | "labo" | "vendeur";
}) {
  const suite = useSuitePro();
  const settings = useSoftwareSettings(scopeKey);
  const advances = computeAdvancesDeductionForSiteDay(suite.attendance, siteId, today);
  const [savedOffline, setSavedOffline] = useState(false);
  const pendingClosing = suite.queuedOps.some(
    (op) =>
      op.kind === "cloture" &&
      op.payload.type !== "produits" &&
      op.payload.siteId === siteId &&
      op.payload.date === today,
  );
  const [fondInitial, setFondInitial] = useState<string>("0");
  const [especesComptees, setEspecesComptees] = useState<string>("");
  const [phoneDraft, setPhoneDraft] = useState<string | null>(null);
  const [closedOverride, setClosedOverride] = useState(false);
  const [savedNotice, setSavedNotice] = useState<{
    kind: "success" | "warning" | "error";
    text: string;
  } | null>(null);
  const [pending, startTransition] = useTransition();

  const localDemoClosed = useSyncExternalStore(
    (cb) => {
      window.addEventListener("storage", cb);
      window.addEventListener("patisgest-caisse-soir", cb);
      return () => {
        window.removeEventListener("storage", cb);
        window.removeEventListener("patisgest-caisse-soir", cb);
      };
    },
    () => {
      if (mode !== "demo") return false;
      try {
        return Boolean(
          window.localStorage.getItem(`patisgest.caisse_soir.${scopeKey}.${siteId}.${today}`),
        );
      } catch {
        return false;
      }
    },
    () => false,
  );
  const closedState = alreadyClosed || closedOverride || localDemoClosed;

  const fond = Math.max(0, Number(fondInitial) || 0);
  const comptageAveugle = role === "vendeur";
  const totalAttenduTiroir = Math.round((fond + expectedCashDa - advances) * 100) / 100;
  const hasCount = especesComptees.trim() !== "" && Number.isFinite(Number(especesComptees));
  const comptees = hasCount ? Number(especesComptees) : 0;
  const ecart = Math.round((comptees - totalAttenduTiroir) * 100) / 100;

  const totalDay =
    totalVentesDa ?? Math.round((expectedCashDa + cardDa + transferDa) * 100) / 100;

  // Préremplissage WhatsApp : numéro du compte, puis préférence du logiciel.
  // Le lien n'est proposé que pour un numéro valide.
  const prefilledPhone = ownerPhoneDefault.trim() || settings.whatsappOwner;
  const ownerPhone = phoneDraft ?? prefilledPhone;
  const phoneCheck = normalizeWhatsAppDz(ownerPhone);
  const phoneInvalid = !phoneCheck.valid;
  const waSummaryUrl =
    !comptageAveugle &&
    !phoneCheck.empty &&
    phoneCheck.valid
      ? whatsappDailyClosingUrl({
          phone: phoneCheck.normalized,
          shop,
          date: today,
          totalVentesDa: totalDay,
          especesAttenduesDa: totalAttenduTiroir,
          especesCompteesDa: hasCount ? comptees : totalAttenduTiroir,
          ecartDa: hasCount ? ecart : 0,
          tickets,
          resteEncaisserDa,
        })
      : null;

  function updatePhone(value: string) {
    setPhoneDraft(value);
    const parsed = normalizeWhatsAppDz(value);
    if (!parsed.empty && parsed.valid) {
      writeSoftwareSettings(scopeKey, { whatsappOwner: parsed.normalized });
    }
  }

  /**
   * Ventes en attente de synchronisation : les compter ici évite de valider un
   * comptage de tiroir qui contient de l'argent non remonté au serveur.
   */
  const attente = useSyncExternalStore(
    (cb) => {
      window.addEventListener("storage", cb);
      window.addEventListener("patisgest-sale-queue", cb);
      return () => {
        window.removeEventListener("storage", cb);
        window.removeEventListener("patisgest-sale-queue", cb);
      };
    },
    () => snapshotAttenteClotureNavigateur(suite.identity),
    () => ATTENTE_SERVEUR,
  );
  const avertissementFile = messageAttenteCloture(attente);

  function saveQuickCheck() {
    setSavedNotice(null);
    if (attente.tickets > 0 || attente.illisible) {
      setSavedNotice({ kind: "error", text: avertissementFile ?? "File de ventes à vérifier." });
      return;
    }
    if (!canSave || !siteId || !hasCount || comptees < 0) {
      setSavedNotice({ kind: "error", text: "Comptage ou données du site indisponibles." });
      return;
    }
    startTransition(async () => {
      const res = await suite.save(
        "cloture",
        {
          date: today,
          siteId,
          fondInitial: fond,
          especesComptees: comptees,
          // L'attendu n'est jamais envoyé : le serveur le recalcule depuis les
          // ventes, avoirs, sorties de tiroir et avances réels (migration 66).
          // Un montant venu du navigateur pourrait être périmé ou falsifié.
        },
        `Comptage ${shop} ${today}`,
      );
      if (!res.ok) {
        setSavedNotice({ kind: "error", text: res.erreur ?? "Comptage non enregistré." });
        return;
      }
      // La clôture cloud n'est jamais affichée comme validée tant que l'accusé manque.
      if (res.queued) {
        setSavedOffline(true);
        setSavedNotice({
          kind: "warning",
          text: "Comptage conservé sur cet appareil ; validation serveur en attente.",
        });
        return;
      }
      setClosedOverride(true);
      setSavedNotice({
        kind: "success",
        text:
          mode === "demo"
            ? "Comptage enregistré localement (démo)."
            : "Clôture du tiroir confirmée par le serveur ✓",
      });
    });
  }

  return (
    <section className="pg-card pg-card-pad pg-stack" data-tour="cash-closing">
      <div className="pg-card-head">
        <div>
          <h2>Fermeture de caisse du jour</h2>
          <p>Espèces attendues vs espèces comptées dans le tiroir</p>
        </div>
        <span className="pg-badge" data-tone={closedState ? "success" : "planned"}>
          {closedState
            ? "Clôture validée ✓"
            : `${tickets} ticket${tickets > 1 ? "s" : ""} aujourd’hui`}
        </span>
      </div>

      {pendingClosing && (
        <p role="status" className="pg-notice" data-kind="warning">
          Ce comptage est déjà conservé sur cet appareil ; confirmation serveur en attente.
        </p>
      )}
      {!canSave && (
        <p role="alert" className="pg-notice" data-kind="warning">
          Ventes du site indisponibles : comptage rapide désactivé, rechargez avant validation.
        </p>
      )}
      {comptageAveugle ? (
        <p className="pg-notice" data-kind="info">
          Comptage à l’aveugle : saisissez ce que contient réellement le tiroir. Le rapprochement avec les
          espèces attendues est fait par le propriétaire, pas affiché ici.
        </p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="rounded-xl border p-3" style={{ background: "var(--pg-subtle)" }}>
            <span className="text-xs font-bold pg-muted block">Espèces attendues (ventes)</span>
            <strong className="text-lg">{dinars(expectedCashDa, false)}</strong>
          </div>
          <div className="rounded-xl border p-3" style={{ background: "var(--pg-subtle)" }}>
            <span className="text-xs font-bold pg-muted block">Carte / CIB &amp; BaridiMob</span>
            <strong className="text-lg">{dinars(cardDa + transferDa, false)}</strong>
          </div>
          <div className="rounded-xl border p-3" style={{ background: "var(--pg-tint)" }}>
            <span className="text-xs font-bold pg-muted block">Total attendu dans le tiroir</span>
            <strong className="text-lg">{dinars(totalAttenduTiroir, false)}</strong>
            {advances > 0 && (
              <small className="block pg-muted">
                Dont −{dinars(advances, false)} d’avances de salaire (déduites une seule fois)
              </small>
            )}
          </div>
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-3 items-end">
        <label className="pg-field">
          Fond de caisse du matin (DA)
          <input
            type="number"
            min={0}
            step="any"
            className="pg-input"
            value={fondInitial}
            onChange={(e) => {
              setFondInitial(e.target.value);
              setSavedNotice(null);
            }}
          />
        </label>
        <label className="pg-field">
          Espèces comptées ce soir (DA)
          <input
            type="number"
            min={0}
            step="any"
            placeholder="Ex : 24500"
            className="pg-input"
            value={especesComptees}
            onChange={(e) => {
              setEspecesComptees(e.target.value);
              setSavedNotice(null);
            }}
          />
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={
              !canSave ||
              savedOffline ||
              pendingClosing ||
              !hasCount ||
              comptees < 0 ||
              pending ||
              attente.tickets > 0 ||
              attente.illisible
            }
            onClick={saveQuickCheck}
            className="pg-button"
          >
            {pending ? "Validation…" : "Valider le comptage"}
          </button>
          <Link href="/cloture" className="pg-text-link text-xs">
            Bilan détaillé →
          </Link>
          {avertissementFile && (
            <p role="alert" data-testid="file-attente" className="pg-notice w-full" data-kind="warning">
              {avertissementFile}
            </p>
          )}
        </div>
      </div>

      {hasCount && !comptageAveugle && (
        <div
          className="pg-notice"
          data-kind={Math.abs(ecart) < 1 ? "success" : ecart > 0 ? "warning" : "error"}
        >
          {Math.abs(ecart) < 1 ? (
            <strong>Caisse juste ✓ — Aucun écart entre les ventes et le tiroir.</strong>
          ) : (
            <strong>
              Écart constaté : {ecart > 0 ? `+${dinars(ecart, false)}` : dinars(ecart, false)} (
              {ecart > 0 ? "surplus" : "manque"} dans le tiroir).
            </strong>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-end justify-between gap-3 border-t pt-3">
        <label className="pg-field min-w-52 flex-1 max-w-xs">
          WhatsApp du patron (bilan du soir)
          <input
            type="tel"
            className="pg-input"
            placeholder="0550 00 00 00"
            value={ownerPhone}
            onChange={(e) => updatePhone(e.target.value)}
            aria-invalid={phoneInvalid || undefined}
            autoComplete="tel"
          />
          {!phoneCheck.empty && phoneCheck.valid && (
            <small className="pg-help">Prérempli · {phoneCheck.display}</small>
          )}
          {phoneInvalid && (
            <small className="pg-help" style={{ color: "var(--pg-danger-ink, #b91c1c)" }} role="alert">
              Numéro invalide : utilisez 05/06/07… ou +213…
            </small>
          )}
        </label>
        <div className="flex flex-wrap items-center gap-2">
          {waSummaryUrl && (
            <a
              href={waSummaryUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="pg-button pg-button-secondary text-xs"
            >
              Envoyer le bilan du soir sur WhatsApp →
            </a>
          )}
          <Link href="/parametres#preferences" className="pg-text-link text-xs">
            Régler le numéro
          </Link>
        </div>
      </div>

      {savedNotice && (
        <div className="pg-notice" data-kind={savedNotice.kind}>
          {savedNotice.text}
        </div>
      )}
    </section>
  );
}