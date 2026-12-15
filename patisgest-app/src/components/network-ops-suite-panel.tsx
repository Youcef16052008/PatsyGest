"use client";

import { useState, useSyncExternalStore, type FormEvent } from "react";
import Link from "next/link";
import ConfirmDialog from "./confirm-dialog";
import {
  buildOwnerEveningDigest,
  buildProductionForecast,
  computeAdvancesDeductionForSiteDay,
  computeShiftPerformance,
  findUpcomingAnniversaryReminders,
  normalizeDzPhone,
  type SeasonalEventDz,
  type WeatherCondition,
} from "@/lib/suite-pro-dz";
import type { MultiShopClosing, MultiShopSale } from "@/lib/multi-boutique-analytics";
import {
  EMPTY_OFFLINE_OPS_SNAPSHOT,
  dismissOfflineOp,
  retryOfflineOp,
  resumeAuthPausedOps,
  scopedOfflineOps,
  snapshotOfflineOpsNavigateur,
  subscribeOfflineOps,
} from "@/lib/offline-ops-queue";
import {
  MONTHLY_FINANCE_BRIDGE_EVENT,
  MONTHLY_FINANCE_BRIDGE_PREFIX,
  type SigOverheadBridge,
} from "@/lib/monthly-finance";
import { dinars, plusJours, type StockArticle, type WorkspaceSite } from "@/lib/workspace-data";
import { useSuiteLocal, useSuitePro } from "./suite-pro-provider";
import { normalizeWhatsAppDz, writeSoftwareSettings } from "@/lib/software-settings";
import { useSoftwareSettings } from "@/lib/use-software-settings";

export function OfflineOperationsPanel() {
  const suite = useSuitePro();
  const queue = useSyncExternalStore(
    subscribeOfflineOps,
    snapshotOfflineOpsNavigateur,
    () => EMPTY_OFFLINE_OPS_SNAPSHOT,
  );
  const rows = scopedOfflineOps(queue, suite.identity);
  const [queueError, setQueueError] = useState("");
  const [dismissId, setDismissId] = useState<string | null>(null);
  const paused = rows.some(op => op.status === "paused_auth");
  async function manage(opId: string, action: "retry" | "dismiss") {
    setQueueError("");
    try {
      const changed = action === "retry" ? await retryOfflineOp(suite.identity, opId) : await dismissOfflineOp(suite.identity, opId);
      if (!changed) { setQueueError("L’opération n’est plus disponible ou ne peut pas être modifiée."); return; }
      if (action === "retry") await suite.sync();
      else await suite.refresh();
    } catch (e) { setQueueError(e instanceof Error ? e.message : "Modification impossible. File conservée."); }
  }
  async function resume() {
    setQueueError("");
    try { await resumeAuthPausedOps(suite.identity); await suite.sync(); }
    catch (e) { setQueueError(e instanceof Error ? e.message : "Impossible de reprendre la synchronisation."); }
  }
  return (
    <details
      id="operations-hors-ligne"
      className="pg-card pg-card-pad mt-4"
      open={Boolean(rows.length || suite.storageError) || undefined}
    >
      <summary className="cursor-pointer font-bold">
        Réseau &amp; file d’opérations · {rows.length} en attente
      </summary>
      <div className="my-3 flex flex-wrap items-center justify-between gap-3">
        <p role="status" className="text-sm">
          {suite.status}
        </p>
        <button
          type="button"
          className="pg-button pg-button-secondary"
          disabled={suite.syncing || suite.mode === "demo"}
          onClick={() => void suite.sync()}
        >
          {suite.syncing ? "Synchronisation…" : "Synchroniser sans effacer"}
        </button>
      </div>
      {paused && <div role="alert" className="pg-notice" data-kind="warning"><p>Session expirée : les opérations sont conservées et la synchronisation est en pause.</p><div className="mt-2 flex flex-wrap gap-2"><Link href="/connexion" className="pg-button pg-button-secondary">Se reconnecter</Link><button type="button" className="pg-button" disabled={suite.syncing} onClick={() => void resume()}>Reprendre la synchronisation</button></div></div>}
      {queueError && <p role="alert" className="pg-notice" data-kind="warning">{queueError}</p>}
      {suite.storageError && (
        <p role="alert" className="pg-notice" data-kind="warning">
          {suite.storageError}
        </p>
      )}
      <p className="pg-help">
        Clôtures, départs, réceptions, alertes et réglages sont conservés avec leur UUID jusqu’à l’accusé
        serveur. Une erreur ne vide jamais la file. Les ventes gardent leur file dédiée, visible en caisse.
      </p>
      <ul className="mt-2 divide-y">
        {rows.slice(0, 20).map((op) => (
          <li className="py-2 text-sm" key={op.id}>
            <b>{op.label}</b> · {op.kind} · {op.attempts} tentative(s)
            {op.status === "paused_auth" && <span className="ms-2 pg-badge" data-tone="warning">En pause · reconnexion requise</span>}
            {op.status === "failed" && <span className="ms-2 pg-badge" data-tone="danger">Refus isolé</span>}
            {op.lastError && <p className="text-xs text-red-700">{op.lastError}</p>}
            {op.status === "failed" && suite.mode === "supabase" && <div className="mt-2 flex gap-2">
              <button type="button" className="pg-button pg-button-secondary" disabled={suite.syncing} onClick={() => void manage(op.id, "retry")}>Réessayer</button>
              <button type="button" className="pg-button pg-button-secondary" disabled={suite.syncing} onClick={() => setDismissId(op.id)}>Retirer</button>
            </div>}
          </li>
        ))}
      </ul>
      {rows.length > 20 && <p className="pg-help">Et {rows.length - 20} autres opérations conservées.</p>}
      <ConfirmDialog open={dismissId !== null} titre="Retirer l’opération refusée ?"
        message="Cette opération sera retirée définitivement de cet appareil. Le serveur ne sera pas modifié."
        libelleConfirmer="Retirer" destructif
        onCancel={() => setDismissId(null)}
        onConfirm={() => { const id = dismissId; setDismissId(null); if (id) void manage(id, "dismiss"); }} />
    </details>
  );
}

export function LabRestockAlerts() {
  const suite = useSuitePro();
  const [busy, setBusy] = useState("");
  const alerts = suite.alerts
    .filter((a) => a.statut !== "envoye")
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return (
    <section className="pg-card pg-card-pad pg-stack">
      <div className="pg-card-head">
        <div>
          <p className="pg-eyebrow">Boutiques → laboratoire</p>
          <h3>Réassort vitrine</h3>
        </div>
        <span className="pg-badge" data-tone={alerts.length ? "warning" : "success"}>
          {alerts.length} demande(s)
        </span>
      </div>
      {!alerts.length ? (
        <p className="pg-help">
          Aucune demande en attente. En caisse, le bouton « +20 au labo » transmet le produit et la
          boutique sans double saisie.
        </p>
      ) : (
        <ul className="divide-y">
          {alerts.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center gap-3 py-3">
              <div className="flex-1">
                <b>
                  {a.articleNom} · +{a.qtyRequested}
                </b>
                <p className="text-xs pg-muted">
                  {a.siteLabel} · stock signalé {a.currentStock} ·{" "}
                  {a.statut === "en_preparation" ? "En préparation" : "En attente"}
                </p>
              </div>
              {suite.role !== "vendeur" && (
                <button
                  className="pg-button pg-button-secondary min-h-12"
                  type="button"
                  disabled={Boolean(busy)}
                  onClick={async () => {
                    setBusy(a.id);
                    await suite.save(
                      "alerte_vitrine",
                      {
                        id: a.id,
                        action: "statut",
                        statut: a.statut === "en_attente" ? "en_preparation" : "envoye",
                      },
                      `Réassort ${a.articleNom}`,
                    );
                    setBusy("");
                  }}
                >
                  {busy === a.id
                    ? "…"
                    : a.statut === "en_attente"
                      ? "Prendre en préparation"
                      : "Marquer envoyé"}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <p className="pg-help">
        Le statut ne crée aucun stock. Enregistrez le départ signé pour déplacer les lots réels.
      </p>
    </section>
  );
}

export function EveningWhatsAppDigestCard({
  sites,
  selectedSiteIds,
  sales,
  closings,
  articles,
  today,
  shopName,
  ownerPhoneDefault = "",
  scopeKey,
}: {
  sites: readonly WorkspaceSite[];
  selectedSiteIds: readonly string[];
  sales: readonly MultiShopSale[];
  closings: readonly MultiShopClosing[];
  articles: readonly (StockArticle & { prixTTC?: number })[];
  today: string;
  shopName: string;
  ownerPhoneDefault?: string;
  scopeKey?: string;
}) {
  const suite = useSuitePro();
  const settings = useSoftwareSettings(scopeKey ?? suite.scopeKey);
  const [phoneDraft, setPhoneDraft] = useState<string | null>(null);
  const bridge = useSuiteLocal<SigOverheadBridge | null>(
    `${MONTHLY_FINANCE_BRIDGE_PREFIX}${suite.scopeKey}`,
    MONTHLY_FINANCE_BRIDGE_EVENT,
    null,
  );
  const selectedSales = sales.filter((s) => selectedSiteIds.includes(s.siteId));
  const selectedClosings = closings.filter((c) => selectedSiteIds.includes(c.siteId));
  const todaySales = selectedSales.filter((s) => s.date.slice(0, 10) === today);
  const latest = new Map<string, MultiShopClosing>();
  for (const c of selectedClosings) {
    if (
      c.date.slice(0, 10) === today &&
      (!latest.has(c.siteId) || latest.get(c.siteId)!.revision < c.revision)
    ) {
      latest.set(c.siteId, c);
    }
  }
  const sum = (rows: readonly MultiShopSale[]) =>
    rows.reduce((s, r) => s + Math.round(r.totalTTC * 100), 0) / 100;
  const waste = [...latest.values()].reduce(
    (s, c) =>
      s +
      (c.lignes ?? []).reduce(
        (n, l) =>
          n +
          ((l.jete ?? 0) + (l.casse ?? 0)) *
            (articles.find((a) => a.id === l.articleId)?.prixTTC ?? l.priceHT ?? 0),
        0,
      ),
    0,
  );

  const phone = phoneDraft ?? (ownerPhoneDefault.trim() || settings.whatsappOwner);
  const phoneCheck = normalizeWhatsAppDz(phone);
  const phoneInvalid = !phoneCheck.valid;
  const digest = buildOwnerEveningDigest({
    shopName,
    today,
    boutiques: sites
      .filter((s) => selectedSiteIds.includes(s.id))
      .map((s) => ({
        label: s.label,
        revenueTodayDa: sum(todaySales.filter((v) => v.siteId === s.id)),
        closedToday: latest.has(s.id),
      })),
    totalTodayDa: sum(todaySales),
    cashDa: sum(
      todaySales.filter((s) => s.modePaiement === "especes" || s.modePaiement == null),
    ),
    cardDa: sum(todaySales.filter((s) => s.modePaiement === "carte")),
    transferDa: sum(todaySales.filter((s) => s.modePaiement === "cheque_virement")),
    cashVarianceDa: [...latest.values()].reduce((s, c) => s + (c.caisseBilan?.ecart ?? 0), 0),
    wasteValueDa: waste,
    breakEvenDailyDa:
      bridge?.siteIds?.slice().sort().join() === [...selectedSiteIds].sort().join()
        ? bridge.breakEvenDailyDa ?? null
        : null,
    advancesTodayDa: selectedSiteIds.reduce(
      (s, id) => s + computeAdvancesDeductionForSiteDay(suite.attendance, id, today),
      0,
    ),
    phone: !phoneCheck.empty && phoneCheck.valid ? phoneCheck.normalized : "",
  });

  function updatePhone(value: string) {
    setPhoneDraft(value);
    const parsed = normalizeWhatsAppDz(value);
    if (!parsed.empty && parsed.valid) {
      writeSoftwareSettings(scopeKey ?? suite.scopeKey, { whatsappOwner: parsed.normalized });
    }
  }

  if (suite.role !== "proprietaire") return null;
  return (
    <details className="pg-card pg-card-pad">
      <summary className="cursor-pointer font-bold">21h · bilan du soir WhatsApp</summary>
      <p className="pg-help my-2">
        Envoi à votre initiative, sans tâche automatique. Chiffres du {today} uniquement, pour la
        sélection de boutiques actuelle. Le point mort dépend du SIG publié pour ce même périmètre.
      </p>
      <label className="pg-field max-w-xs">
        WhatsApp du propriétaire
        <input
          className="pg-input"
          type="tel"
          value={phone}
          onChange={(e) => updatePhone(e.target.value)}
          placeholder="0550…"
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
      <pre className="my-3 whitespace-pre-wrap rounded-xl border p-3 text-sm font-sans">
        {digest.text}
      </pre>
      <div className="flex flex-wrap items-center gap-3">
        {!phoneCheck.empty && phoneCheck.valid ? (
          <a
            href={digest.whatsappUrl}
            className="pg-button"
            target="_blank"
            rel="noopener noreferrer"
          >
            Partager le bilan du jour
          </a>
        ) : (
          <span className="pg-help">Renseignez un WhatsApp valide pour partager le bilan.</span>
        )}
        <Link href="/parametres#preferences" className="pg-text-link text-xs">
          Régler le numéro
        </Link>
      </div>
    </details>
  );
}

export default function NetworkOpsSuitePanel({
  sites,
  selectedSiteIds,
  sales,
  closings,
  articles,
  today,
  shopName,
  ownerPhoneDefault = "",
  hideBottomTools = false,
  scopeKey,
}: {
  sites: readonly WorkspaceSite[];
  selectedSiteIds: readonly string[];
  sales: readonly MultiShopSale[];
  closings: readonly MultiShopClosing[];
  articles: readonly (StockArticle & { prixTTC?: number })[];
  today: string;
  shopName: string;
  ownerPhoneDefault?: string;
  hideBottomTools?: boolean;
  scopeKey?: string;
}) {
  const suite = useSuitePro();
  const [weather, setWeather] = useState<WeatherCondition>("normal");
  const [eventDz, setEventDz] = useState<SeasonalEventDz>("aucun");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const selectedSales = sales.filter((s) => selectedSiteIds.includes(s.siteId));
  const selectedClosings = closings.filter((c) => selectedSiteIds.includes(c.siteId));
  const forecast = buildProductionForecast({
    today,
    sales: selectedSales,
    closings: selectedClosings,
    articles,
    weather,
    eventDz,
  });
  const shifts = computeShiftPerformance({ sales: selectedSales, closings: selectedClosings });
  const reminders = findUpcomingAnniversaryReminders(suite.crm, today, shopName);

  async function saveClient(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fd = new FormData(event.currentTarget);
    const telephone = normalizeDzPhone(String(fd.get("telephone")));
    if (!telephone) {
      setMessage("Mobile algérien invalide : 05/06/07… ou +213…");
      return;
    }
    const existing = suite.crm.find((c) => normalizeDzPhone(c.telephone) === telephone);
    setBusy(true);
    const res = await suite.save(
      "crm",
      {
        id: existing?.id ?? crypto.randomUUID(),
        nom: String(fd.get("nom")).trim(),
        telephone,
        evenementLabel: String(fd.get("label") ?? "Anniversaire"),
        evenementDate: String(fd.get("date")) || null,
      },
      "Fiche fidélité",
    );
    setMessage(
      res.ok
        ? res.queued
          ? "Fiche conservée, à synchroniser."
          : "Fiche enregistrée ✓"
        : res.erreur ?? "Enregistrement refusé",
    );
    setBusy(false);
  }

  if (suite.role !== "proprietaire") return null;
  return (
    <section className="pg-stack mt-4" aria-label="Suite opérationnelle DZ">
      <details className="pg-card pg-card-pad">
        <summary className="cursor-pointer text-base font-bold">
          Préparer demain (météo &amp; calendrier DZ) · {plusJours(today, 1)}
        </summary>
        <p className="pg-help my-2">
          Moyennes du même jour de semaine, météo et événement sélectionnés manuellement. Hypothèse
          d’aide à la décision, pas une prévision météo automatique ni un calendrier religieux certifié.
        </p>
        <div className="flex flex-wrap gap-3 my-3">
          <label className="pg-field">
            Météo
            <select
              className="pg-input"
              style={{ width: "auto", minWidth: 160 }}
              value={weather}
              onChange={(e) => setWeather(e.target.value as WeatherCondition)}
            >
              <option value="normal">Normale</option>
              <option value="frais_pluie">Frais / pluie (+12 %)</option>
              <option value="chaud">Forte chaleur (−8 %)</option>
            </select>
          </label>
          <label className="pg-field">
            Calendrier DZ / Hijri
            <select
              className="pg-input"
              style={{ width: "auto", minWidth: 160 }}
              value={eventDz}
              onChange={(e) => setEventDz(e.target.value as SeasonalEventDz)}
            >
              <option value="aucun">Aucun événement</option>
              <option value="vendredi_famille">Vendredi en famille</option>
              <option value="ramadan">Ramadan (+35 %)</option>
              <option value="aid">Aïd (+55 %)</option>
              <option value="mawlid">Mawlid (+25 %)</option>
            </select>
          </label>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {forecast.map((f) => (
            <div className="rounded-xl border p-3" key={f.articleId}>
              <b>{f.articleNom}</b>
              <strong className="block text-2xl">
                {f.recommendedQty} <small className="text-sm">{f.unite}</small>
              </strong>
              <p className="pg-help">{f.explanation}</p>
            </div>
          ))}
        </div>
        {!forecast.length && (
          <p className="pg-help">Historique de ventes insuffisant : aucune quantité inventée.</p>
        )}
      </details>
      <LabRestockAlerts />
      <details className="pg-card pg-card-pad">
        <summary className="cursor-pointer text-base font-bold">Équipes matin / soir</summary>
        <p className="pg-help my-2">
          Heures d’Alger. Une vente connue seulement par sa date n’est attribuée à aucun shift. La
          fiabilité nécessite des clôtures explicitement identifiées par shift.
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          {shifts.map((s) => (
            <div className="rounded-xl border p-4" key={s.shift}>
              <h3 className="font-bold">{s.label}</h3>
              <p>
                {dinars(s.revenueDa, false)} · {s.tickets} tickets · panier{" "}
                {dinars(s.avgBasketDa, false)}
              </p>
              <p className="pg-help">
                {s.revenueSharePct} % du CA connu ·{" "}
                {s.reliabilityScore === null ? "Fiabilité non mesurable" : `${s.reliabilityScore} / 100`}{" "}
                · {s.statusLabel}
              </p>
            </div>
          ))}
        </div>
      </details>
      <details className="pg-card pg-card-pad">
        <summary className="cursor-pointer text-base font-bold">
          Fidélité téléphone &amp; rappels J−10
        </summary>
        <p className="pg-help my-2">
          1 point par tranche cumulée de 200 DA. Les achats sont crédités par la transaction caisse
          confirmée, jamais au simple clic. Les rappels WhatsApp restent manuels, avec l’accord du client.
        </p>
        <form className="grid gap-3 my-3 sm:grid-cols-3" onSubmit={saveClient}>
          <label className="pg-field">
            Nom
            <input name="nom" className="pg-input" required maxLength={100} />
          </label>
          <label className="pg-field">
            Téléphone
            <input
              name="telephone"
              type="tel"
              className="pg-input"
              required
              placeholder="0550 00 00 00"
            />
          </label>
          <label className="pg-field">
            Événement
            <input name="label" className="pg-input" defaultValue="Anniversaire" maxLength={120} />
          </label>
          <label className="pg-field">
            Date (mois et jour utilisés)
            <input name="date" type="date" className="pg-input" />
          </label>
          <button className="pg-button" disabled={busy}>
            Enregistrer / mettre à jour
          </button>
        </form>
        <div className="grid gap-3 sm:grid-cols-2">
          {reminders.map((r) => (
            <a
              className="rounded-xl border p-3"
              key={r.client.id}
              href={r.whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              <b>
                {r.client.nom} · J−{r.daysUntil}
              </b>
              <p className="pg-help">
                {r.client.evenementLabel} · {r.nextEventIso}
              </p>
              <span className="pg-text-link">Préparer le rappel WhatsApp →</span>
            </a>
          ))}
        </div>
        {!reminders.length && (
          <p className="pg-help">Aucun rappel dans les dix prochains jours.</p>)
        }
        <ul className="mt-3 divide-y">
          {suite.crm.slice(0, 30).map((c) => (
            <li className="py-2 text-sm flex flex-wrap justify-between gap-3" key={c.id}>
              <span>
                {c.nom} · {c.telephone}
              </span>
              <b>
                {c.visites} visites · {c.points} points · {dinars(c.totalDepenseDa, false)}
              </b>
            </li>
          ))}
        </ul>
        {message && (
          <p role="status" className="pg-notice">
            {message}
          </p>
        )}
      </details>
      {!hideBottomTools && (
        <>
          <EveningWhatsAppDigestCard
            sites={sites}
            selectedSiteIds={selectedSiteIds}
            sales={sales}
            closings={closings}
            articles={articles}
            today={today}
            shopName={shopName}
            ownerPhoneDefault={ownerPhoneDefault}
            scopeKey={scopeKey}
          />
          <OfflineOperationsPanel />
        </>
      )}
    </section>
  );
}