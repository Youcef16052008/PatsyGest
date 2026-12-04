"use client";

import { logIgnoredError } from "../lib/safe-error.ts";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import {
  CAKE_CAPACITY_STORAGE_PREFIX,
  CAKE_DZ_META_EVENT,
  CAKE_DZ_META_STORAGE_PREFIX,
  computeMorningPickupAlert,
  computeSeasonDailyCapacity,
  DEPOSIT_METHOD_LABELS,
  loadCakeDzMetaMap,
  ORDER_CHANNEL_LABELS,
  saveCakeDzMeta,
  saveCakeDzMetaMap,
  type CakeDzMeta,
  type CakeScheduleItem,
  type DepositPaymentMethod,
  type OrderChannel,
} from "@/lib/dz-terrain-engine";
import {
  loadDzTerrainCloudAction,
  upsertCakeDzMetaCloudAction,
} from "@/lib/actions-dz-terrain";
import { buildWhatsAppCakeReceiptMessage, whatsappCakeReceiptUrl } from "@/lib/whatsapp";
import { dinars, jourLocal } from "@/lib/workspace-data";
import FetesPlanner from "./fetes-planner";

function subscribeMeta(cb: () => void) {
  window.addEventListener("storage", cb);
  window.addEventListener(CAKE_DZ_META_EVENT, cb);
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener(CAKE_DZ_META_EVENT, cb);
  };
}

function readMetaMap(scopeKey: string): Record<string, CakeDzMeta> {
  try {
    const raw = window.localStorage.getItem(`${CAKE_DZ_META_STORAGE_PREFIX}${scopeKey}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, CakeDzMeta>) : {};
  } catch {
    return {};
  }
}

/** Compresse une photo modèle WhatsApp/Instagram côté client en JPEG <= 480px pour stockage local fluide. */
async function compressModelPhotoFile(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const maxDim = 480;
  const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas indisponible.");
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();
  return canvas.toDataURL("image/jpeg", 0.78);
}

const dateShortFr = (iso: string) => {
  const d = new Date(`${iso}T12:00:00`);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleDateString("fr-FR", { weekday: "short", day: "2-digit", month: "short" });
};

/**
 * Bandeau « Alerte du matin » + panneau « Mode Saisons Choc (Ramadan / Aïd / Mariages) »
 * intégré directement dans Commandes & Gâteaux (mode démo + mode Supabase).
 */
export function CakeDzMorningAndSeasonPanel({
  scopeKey,
  cakes,
  hideMoney = false,
}: {
  scopeKey: string;
  cakes: readonly CakeScheduleItem[];
  hideMoney?: boolean;
}) {
  const today = jourLocal();
  const [seasonOpen, setSeasonOpen] = useState(false);
  const [showWholesale, setShowWholesale] = useState(false);

  // Hydratation cloud des photos modèles, canaux WhatsApp/Instagram et modes d'acompte BaridiMob
  useEffect(() => {
    if (scopeKey === "demo") return;
    let active = true;
    void loadDzTerrainCloudAction().then((snap) => {
      if (!active || !snap.ok) return;
      const local = loadCakeDzMetaMap(scopeKey);
      saveCakeDzMetaMap(scopeKey, { ...local, ...snap.cakeMetaMap });
    });
    return () => {
      active = false;
    };
  }, [scopeKey]);
  const [capOrders, setCapOrders] = useState<number>(() => {
    if (typeof window === "undefined") return 8;
    try {
      const raw = window.localStorage.getItem(`${CAKE_CAPACITY_STORAGE_PREFIX}${scopeKey}`);
      const parsed = raw ? (JSON.parse(raw) as { orders?: number }) : null;
      return parsed?.orders && parsed.orders >= 1 ? parsed.orders : 8;
    } catch {
      return 8;
    }
  });
  const [capPortions, setCapPortions] = useState<number>(() => {
    if (typeof window === "undefined") return 200;
    try {
      const raw = window.localStorage.getItem(`${CAKE_CAPACITY_STORAGE_PREFIX}${scopeKey}`);
      const parsed = raw ? (JSON.parse(raw) as { portions?: number }) : null;
      return parsed?.portions && parsed.portions >= 10 ? parsed.portions : 200;
    } catch {
      return 200;
    }
  });

  function updateCapacity(nextOrders: number, nextPortions: number) {
    const o = Math.max(1, Math.min(200, Math.round(nextOrders) || 1));
    const p = Math.max(10, Math.min(20000, Math.round(nextPortions) || 10));
    setCapOrders(o);
    setCapPortions(p);
    try {
      window.localStorage.setItem(
        `${CAKE_CAPACITY_STORAGE_PREFIX}${scopeKey}`,
        JSON.stringify({ orders: o, portions: p }),
      );
    } catch (ignoredErr) {
      /* ignore */
      logIgnoredError("cake-dz-tools", ignoredErr);
    }
  }

  const morning = useMemo(() => computeMorningPickupAlert(cakes, today), [cakes, today]);
  const season = useMemo(
    () => computeSeasonDailyCapacity(cakes, capOrders, capPortions, today),
    [cakes, capOrders, capPortions, today],
  );

  const hasMorningAlert = morning.todayCount > 0 || morning.tomorrowCount > 0;

  return (
    <div className="pg-stack">
      {/* Alerte du matin : retraits aujourd'hui & demain + reliquats à encaisser */}
      {hasMorningAlert && (
        <section
          className="pg-card pg-card-pad flex flex-wrap items-center justify-between gap-3"
          style={{ background: "var(--pg-tint)" }}
          aria-label="Alerte retraits du matin"
        >
          <div className="space-y-1">
            <p className="text-xs font-semibold pg-muted">Alerte du matin · Retraits imminents</p>
            <p className="text-sm font-semibold tabular-nums">
              {morning.todayCount > 0 && (
                <span>
                  Aujourd’hui : {morning.todayCount} retrait{morning.todayCount > 1 ? "s" : ""}
                  {!hideMoney && morning.todayBalanceDa > 0
                    ? ` (${dinars(morning.todayBalanceDa, false)} de reliquats à encaisser)`
                    : ""}
                </span>
              )}
              {morning.todayCount > 0 && morning.tomorrowCount > 0 && " · "}
              {morning.tomorrowCount > 0 && (
                <span>
                  Demain : {morning.tomorrowCount} retrait{morning.tomorrowCount > 1 ? "s" : ""}
                  {!hideMoney && morning.tomorrowBalanceDa > 0
                    ? ` (${dinars(morning.tomorrowBalanceDa, false)} de reliquats)`
                    : ""}
                </span>
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setSeasonOpen((v) => !v)}
            className="pg-button pg-button-secondary text-xs whitespace-nowrap shrink-0"
          >
            {seasonOpen ? "Fermer Saisons Choc" : "Mode Saisons Choc (Ramadan / Aïd / Mariages)"}
          </button>
        </section>
      )}

      {/* Accès permanent Mode Saisons Choc */}
      {!hasMorningAlert && (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => setSeasonOpen((v) => !v)}
            className="pg-button pg-button-secondary text-xs whitespace-nowrap"
          >
            {seasonOpen
              ? "Fermer Mode Saisons Choc"
              : "Mode Saisons Choc · Ramadan / Aïd / Mariages & Plafond journalier"}
          </button>
        </div>
      )}

      {seasonOpen && (
        <section className="pg-card pg-card-pad pg-stack" aria-label="Mode Saisons Choc">
          <div className="pg-card-head">
            <div>
              <p className="text-xs pg-muted">Ramadan · Aïd El-Fitr / El-Adha · Saison des Mariages</p>
              <h2>Pilotage Saisons Choc &amp; Plafond de capacité</h2>
              <p className="text-sm pg-muted">
                Voyez immédiatement quels jours sont complets pour fermer les commandes à temps et préparez votre liste d’achats consolidée.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowWholesale((v) => !v)}
              className="pg-button text-xs whitespace-nowrap shrink-0"
            >
              {showWholesale
                ? "Masquer liste d’achats marché de gros"
                : "Liste d’achats consolidée (Amandes, Beurre, Miel…)"}
            </button>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border p-3.5" style={{ background: "var(--pg-subtle)" }}>
              <span className="text-xs pg-muted block">Commandes à venir</span>
              <strong className="text-xl tabular-nums block">{season.totalOrders}</strong>
              <span className="text-xs pg-muted">
                {season.fullDaysCount} jour{season.fullDaysCount > 1 ? "s" : ""} complet{season.fullDaysCount > 1 ? "s" : ""}
              </span>
            </div>
            {!hideMoney && (
              <>
                <div className="rounded-xl border p-3.5" style={{ background: "var(--pg-subtle)" }}>
                  <span className="text-xs pg-muted block">Acomptes déjà encaissés</span>
                  <strong className="text-xl tabular-nums block">{dinars(season.totalPaidDa, false)}</strong>
                  <span className="text-xs pg-muted">Espèces / BaridiMob / CIB</span>
                </div>
                <div className="rounded-xl border p-3.5" style={{ background: "var(--pg-subtle)" }}>
                  <span className="text-xs pg-muted block">Reliquats à rentrer</span>
                  <strong className="text-xl tabular-nums block">{dinars(season.totalBalanceDa, false)}</strong>
                  <span className="text-xs pg-muted">Soldés au retrait client</span>
                </div>
              </>
            )}
            <div className="rounded-xl border p-3.5 space-y-2" style={{ background: "var(--pg-subtle)" }}>
              <span className="text-xs font-semibold block">Plafond max / jour</span>
              <div className="grid grid-cols-2 gap-2">
                <label className="text-[11px] pg-muted">
                  Cmd / j
                  <input
                    type="number"
                    min={1}
                    max={200}
                    className="pg-input py-1 text-xs tabular-nums"
                    value={capOrders}
                    onChange={(e) => updateCapacity(Number(e.target.value), capPortions)}
                  />
                </label>
                <label className="text-[11px] pg-muted">
                  Parts / j
                  <input
                    type="number"
                    min={10}
                    max={20000}
                    step={10}
                    className="pg-input py-1 text-xs tabular-nums"
                    value={capPortions}
                    onChange={(e) => updateCapacity(capOrders, Number(e.target.value))}
                  />
                </label>
              </div>
            </div>
          </div>

          {season.days.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b text-xs pg-muted">
                    <th className="p-2">Date retrait</th>
                    <th className="p-2 text-right">Commandes</th>
                    <th className="p-2 text-right">Parts</th>
                    {!hideMoney && <th className="p-2 text-right">Acomptes</th>}
                    {!hideMoney && <th className="p-2 text-right">Reliquats</th>}
                    <th className="p-2 text-right">Charge labo</th>
                  </tr>
                </thead>
                <tbody className="divide-y tabular-nums">
                  {season.days.slice(0, 14).map((d) => (
                    <tr key={d.date}>
                      <td className="p-2 font-semibold">{dateShortFr(d.date)}</td>
                      <td className="p-2 text-right">
                        {d.ordersCount} / {capOrders}
                      </td>
                      <td className="p-2 text-right">
                        {d.totalPortions} / {capPortions}
                      </td>
                      {!hideMoney && <td className="p-2 text-right">{dinars(d.totalPaidDa, false)}</td>}
                      {!hideMoney && <td className="p-2 text-right">{dinars(d.totalBalanceDa, false)}</td>}
                      <td className="p-2 text-right font-semibold">
                        <span
                          style={{
                            color: d.isFull
                              ? "var(--pg-danger)"
                              : d.loadPct >= 75
                                ? "var(--pg-warn)"
                                : "var(--pg-ok)",
                          }}
                        >
                          {d.isFull
                            ? `COMPLET (${d.loadPct} %)`
                            : `${d.loadPct} % · ${d.remainingOrders} place${d.remainingOrders > 1 ? "s" : ""}`}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-sm pg-muted">
              Aucune commande à venir planifiée. Dès que vos commandes Aïd ou mariages arrivent, la charge journalière s’affiche ici automatiquement.
            </p>
          )}

          {showWholesale && (
            <div className="border-t pt-4">
              <FetesPlanner scopeKey={scopeKey} />
            </div>
          )}
        </section>
      )}
    </div>
  );
}

/**
 * Barre d'enrichissement par commande :
 * - Canal (WhatsApp / Instagram / Comptoir) + Mode acompte (BaridiMob / Espèces / CIB) + Heure
 * - Photo du modèle client (capture WhatsApp/Instagram)
 * - Reçu WhatsApp 1 clic en Français OU en Arabe + Copier
 */
export function CakeDzMetaBar({
  scopeKey,
  cakeId,
  client,
  phone,
  numero,
  eventDate,
  parts,
  totalDa,
  paidDa,
  resteDa,
  notes,
  shopName = "Notre pâtisserie",
  hideMoney = false,
  readOnly = false,
}: {
  scopeKey: string;
  cakeId: string;
  client: string;
  phone: string | null | undefined;
  numero: string;
  eventDate: string;
  parts: number;
  totalDa: number;
  paidDa: number;
  resteDa: number;
  notes?: string | null;
  shopName?: string;
  hideMoney?: boolean;
  /** Chef Labo : consultation seule (photo + heure), aucune écriture serveur autorisée. */
  readOnly?: boolean;
}) {
  const rawMap = useSyncExternalStore(
    subscribeMeta,
    () => {
      try {
        return window.localStorage.getItem(`${CAKE_DZ_META_STORAGE_PREFIX}${scopeKey}`) ?? "{}";
      } catch {
        return "{}";
      }
    },
    () => "{}",
  );

  const meta: CakeDzMeta = useMemo(() => {
    try {
      const all = JSON.parse(rawMap) as Record<string, CakeDzMeta>;
      return (
        all[cakeId] ?? {
          channel: "whatsapp",
          depositMethod: "especes",
          pickupTime: "",
        }
      );
    } catch {
      return { channel: "whatsapp", depositMethod: "especes", pickupTime: "" };
    }
  }, [rawMap, cakeId]);

  const [editing, setEditing] = useState(false);
  const [channel, setChannel] = useState<OrderChannel>(meta.channel);
  const [depositMethod, setDepositMethod] = useState<DepositPaymentMethod>(meta.depositMethod);
  const [pickupTime, setPickupTime] = useState(meta.pickupTime);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [copyNote, setCopyNote] = useState<string | null>(null);

  const waFr = whatsappCakeReceiptUrl({
    phone,
    lang: "fr",
    shop: shopName,
    client,
    numero,
    eventDate,
    pickupTime: meta.pickupTime,
    parts,
    totalDa,
    paidDa,
    resteDa,
    depositMethodLabel: DEPOSIT_METHOD_LABELS[meta.depositMethod],
    notes,
  });

  const waAr = whatsappCakeReceiptUrl({
    phone,
    lang: "ar",
    shop: shopName,
    client,
    numero,
    eventDate,
    pickupTime: meta.pickupTime,
    parts,
    totalDa,
    paidDa,
    resteDa,
    depositMethodLabel: DEPOSIT_METHOD_LABELS[meta.depositMethod],
    notes,
  });

  function persist(patch: Partial<CakeDzMeta>) {
    if (readOnly) return;
    const current = readMetaMap(scopeKey)[cakeId] ?? meta;
    const nextMeta: CakeDzMeta = { ...current, ...patch };
    saveCakeDzMeta(scopeKey, cakeId, nextMeta);
    if (scopeKey !== "demo") {
      void upsertCakeDzMetaCloudAction(cakeId, nextMeta);
    }
  }

  async function onPhotoChange(file: File | null) {
    if (!file || readOnly) return;
    setPhotoBusy(true);
    try {
      const dataUrl = await compressModelPhotoFile(file);
      persist({ modelPhotoDataUrl: dataUrl });
    } catch {
      setCopyNote("Photo illisible.");
    } finally {
      setPhotoBusy(false);
    }
  }

  async function copyReceipt(lang: "fr" | "ar") {
    const text = buildWhatsAppCakeReceiptMessage({
      lang,
      shop: shopName,
      client,
      numero,
      eventDate,
      pickupTime: meta.pickupTime,
      parts,
      totalDa,
      paidDa,
      resteDa,
      depositMethodLabel: DEPOSIT_METHOD_LABELS[meta.depositMethod],
      notes,
    });
    try {
      await navigator.clipboard.writeText(text);
      setCopyNote(lang === "ar" ? "تم نسخ الوصل بالعربية" : "Reçu copié (prêt à coller dans WhatsApp/Instagram)");
      window.setTimeout(() => setCopyNote(null), 2500);
    } catch {
      setCopyNote("Copie non supportée sur ce navigateur.");
    }
  }

  return (
    <div className="mt-2 border-t pt-2 space-y-2 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 pg-muted">
          <span>
            Canal : <strong className="text-[var(--pg-ink)]">{ORDER_CHANNEL_LABELS[meta.channel]}</strong>
          </span>
          {!hideMoney && (
            <>
              <span aria-hidden="true">·</span>
              <span>
                Acompte : <strong className="text-[var(--pg-ink)]">{DEPOSIT_METHOD_LABELS[meta.depositMethod]}</strong>
              </span>
            </>
          )}
          {meta.pickupTime && (
            <>
              <span aria-hidden="true">·</span>
              <span>
                Heure : <strong className="text-[var(--pg-ink)]">{meta.pickupTime}</strong>
              </span>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {!hideMoney && (
            <>
              <a
                href={waFr}
                target="_blank"
                rel="noopener noreferrer"
                className="pg-button pg-button-secondary text-[11px] py-1 px-2.5 whitespace-nowrap"
              >
                Reçu WhatsApp FR
              </a>
              <a
                href={waAr}
                target="_blank"
                rel="noopener noreferrer"
                className="pg-button pg-button-secondary text-[11px] py-1 px-2.5 whitespace-nowrap"
              >
                وصل واتساب عربي
              </a>
              <button
                type="button"
                onClick={() => void copyReceipt("fr")}
                className="pg-button pg-button-secondary text-[11px] py-1 px-2.5 whitespace-nowrap"
              >
                Copier
              </button>
            </>
          )}
          {!readOnly && (
            <button
              type="button"
              onClick={() => {
                setChannel(meta.channel);
                setDepositMethod(meta.depositMethod);
                setPickupTime(meta.pickupTime);
                setEditing((v) => !v);
              }}
              className="pg-button pg-button-secondary text-[11px] py-1 px-2.5 whitespace-nowrap"
            >
              {editing ? "Fermer" : meta.modelPhotoDataUrl ? "Modèle & Canal" : "+ Photo modèle / BaridiMob"}
            </button>
          )}
        </div>
      </div>

      {meta.modelPhotoDataUrl && (
        <div className="flex items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={meta.modelPhotoDataUrl}
            alt={`Modèle gâteau ${client}`}
            referrerPolicy="no-referrer"
            className="h-16 w-16 rounded-lg object-cover border"
          />
          <span className="pg-muted">
            Photo modèle client attachée (WhatsApp / Instagram) — visible pour le laboratoire.
          </span>
        </div>
      )}

      {copyNote && (
        <p role="status" className="font-semibold" style={{ color: "var(--pg-ok)" }}>
          {copyNote}
        </p>
      )}

      {editing && !readOnly && (
        <div
          className="grid gap-2.5 rounded-xl border p-3 sm:grid-cols-4 items-end"
          style={{ background: "var(--pg-subtle)" }}
        >
          <label className="pg-field text-xs">
            Origine commande
            <select
              className="pg-input py-1.5 text-xs"
              value={channel}
              onChange={(e) => {
                const v = e.target.value as OrderChannel;
                setChannel(v);
                persist({ channel: v });
              }}
            >
              <option value="whatsapp">WhatsApp</option>
              <option value="instagram">Instagram</option>
              <option value="comptoir">Comptoir</option>
              <option value="vitrine">Vitrine en ligne</option>
            </select>
          </label>
          {!hideMoney && (
            <label className="pg-field text-xs">
              Mode d’acompte
              <select
                className="pg-input py-1.5 text-xs"
                value={depositMethod}
                onChange={(e) => {
                  const v = e.target.value as DepositPaymentMethod;
                  setDepositMethod(v);
                  persist({ depositMethod: v });
                }}
              >
                <option value="especes">Espèces</option>
                <option value="baridimob">BaridiMob</option>
                <option value="cib">Carte CIB / Edahabia</option>
              </select>
            </label>
          )}
          <label className="pg-field text-xs">
            Heure retrait
            <input
              type="text"
              maxLength={20}
              className="pg-input py-1.5 text-xs"
              placeholder="Ex : 16h30"
              value={pickupTime}
              onChange={(e) => {
                setPickupTime(e.target.value);
                persist({ pickupTime: e.target.value });
              }}
            />
          </label>
          <label className="pg-field text-xs">
            {photoBusy ? "Compression…" : "Photo modèle client"}
            <input
              type="file"
              accept="image/*"
              className="pg-input py-1 text-xs"
              onChange={(e) => void onPhotoChange(e.target.files?.[0] ?? null)}
            />
          </label>
        </div>
      )}
    </div>
  );
}
