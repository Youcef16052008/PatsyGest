"use client";
import FetesPlanner from "./fetes-planner";
import { useSuiteLocal, writeSuiteLocal } from "./suite-pro-provider";
import { CAKE_CAPACITY_STORAGE_PREFIX } from "@/lib/dz-terrain-engine";
import Image from "next/image";
import {
  cakeReceiptText,
  whatsappCakeReceiptUrl,
  type CakeReceiptInput,
} from "@/lib/whatsapp";
import {
  CAKE_DZ_META_STORAGE_PREFIX,
  CAKE_DZ_META_EVENT,
  saveCakeDzMeta,
  sanitizeCakeDzMeta,
  ORDER_CHANNEL_LABELS,
  DEPOSIT_METHOD_LABELS,
  type CakeDzMeta,
} from "@/lib/dz-terrain-engine";
import { useState } from "react";
import {
  computeMorningPickupAlert,
  computeSeasonDailyCapacity,
  type CakeScheduleItem,
} from "@/lib/dz-terrain-engine";
import { jourLocal, dinars } from "@/lib/workspace-data";
export function CakeMorningAndCapacity({
  cakes,
  hideMoney = false,
  scopeKey,
}: {
  cakes: CakeScheduleItem[];
  hideMoney?: boolean;
  scopeKey: string;
}) {
  const [today] = useState(jourLocal),
    [error, setError] = useState("");
  const cap = useSuiteLocal<{ orders: number; parts: number }>(
    CAKE_CAPACITY_STORAGE_PREFIX + scopeKey,
    "patisgest-cake-capacity-updated",
    DEFAULT_CAPACITY,
  );
  const orders = Number.isFinite(cap?.orders)
      ? Math.max(1, Math.min(200, cap.orders))
      : 8,
    parts = Number.isFinite(cap?.parts)
      ? Math.max(10, Math.min(20000, cap.parts))
      : 160;
  function update(o: number, p: number) {
    try {
      writeSuiteLocal(
        CAKE_CAPACITY_STORAGE_PREFIX + scopeKey,
        "patisgest-cake-capacity-updated",
        { orders: o, parts: p },
      );
      setError("");
    } catch {
      setError("Capacité non enregistrée : stockage indisponible.");
    }
  }
  const morning = computeMorningPickupAlert(cakes, today),
    capacity = computeSeasonDailyCapacity(cakes, orders, parts, today);
  return (
    <section className="pg-card pg-card-pad">
      <h2>Retraits du matin</h2>
      <p>
        Aujourd’hui : {morning.todayCount} · Demain : {morning.tomorrowCount}
      </p>
      {!hideMoney && (
        <p>
          Soldes à encaisser : {dinars(morning.todayBalanceDa)} aujourd’hui ·{" "}
          {dinars(morning.tomorrowBalanceDa)} demain
        </p>
      )}
      <details>
        <summary>
          Capacité saisonnière — {capacity.fullDaysCount} jours complets
        </summary>
        <p>
          Capacité conservée sur cet appareil, sans blocage automatique des
          réservations.
        </p>
        <label>
          Commandes / jour
          <input
            className="pg-input"
            type="number"
            min="1"
            max="200"
            disabled={hideMoney}
            value={orders}
            onChange={(e) => update(Number(e.target.value), parts)}
          />
        </label>
        <label>
          Parts / jour
          <input
            className="pg-input"
            type="number"
            min="10"
            max="20000"
            disabled={hideMoney}
            value={parts}
            onChange={(e) => update(orders, Number(e.target.value))}
          />
        </label>
        {!hideMoney && (
          <p>
            Acomptes : {dinars(capacity.totalPaidDa)} · Soldes :{" "}
            {dinars(capacity.totalBalanceDa)}
          </p>
        )}
        <ul>
          {capacity.days.map((d) => (
            <li key={d.date}>
              {d.date} · {d.ordersCount} commandes · {d.totalPortions} parts ·{" "}
              {d.isFull ? "COMPLET" : "Places disponibles"} ({d.loadPct} %)
            </li>
          ))}
        </ul>
        {!hideMoney && (
          <details>
            <summary>Achats Fêtes & Ramadan</summary>
            <FetesPlanner scopeKey={scopeKey} />
          </details>
        )}
        <p role="status">{error}</p>
      </details>
    </section>
  );
}
const DEFAULT_CAPACITY = { orders: 8, parts: 160 };

export function CakeOrderDzTools({
  scopeKey,
  id,
  phone,
  receipt,
  hideMoney = false,
  readOnly = false,
}: {
  scopeKey: string;
  id: string;
  phone?: string | null;
  receipt: CakeReceiptInput;
  hideMoney?: boolean;
  readOnly?: boolean;
}) {
  const map = useSuiteLocal<Record<string, CakeDzMeta>>(
    CAKE_DZ_META_STORAGE_PREFIX + scopeKey,
    CAKE_DZ_META_EVENT,
    EMPTY_META,
  );
  const meta = sanitizeCakeDzMeta(map?.[id]);
  const [message, setMessage] = useState(""),
    [language, setLanguage] = useState<"fr" | "ar">("fr");
  const update = (patch: Partial<CakeDzMeta>) => {
    const next = sanitizeCakeDzMeta({ ...meta, ...patch });
    if (saveCakeDzMeta(scopeKey, id, next)) {
      setMessage("Enregistré sur cet appareil uniquement.");
    } else setMessage("Échec du stockage local : espace indisponible.");
  };
  async function photo(file: File | undefined) {
    if (!file) return;
    try {
      if (
        !["image/jpeg", "image/png", "image/webp"].includes(file.type) ||
        file.size > 12 * 1024 * 1024
      )
        throw Error("Photo JPEG, PNG ou WebP de moins de 12 Mo requise.");
      const bitmap = await createImageBitmap(file);
      const scale = Math.min(1, 900 / Math.max(bitmap.width, bitmap.height)),
        canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      canvas
        .getContext("2d")
        ?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      bitmap.close();
      let data = canvas.toDataURL("image/jpeg", 0.7);
      if (data.length >= 300000) data = canvas.toDataURL("image/jpeg", 0.4);
      if (data.length >= 300000)
        throw Error("Photo trop complexe, choisissez une image plus petite.");
      update({ modelPhotoDataUrl: data });
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Photo illisible.");
    }
  }
  const full = {
      ...receipt,
      pickupTime: meta.pickupTime,
      depositMethod:
        language === "ar"
          ? { especes: "نقدا", baridimob: "بريدي موب", cib: "البطاقة البنكية" }[
              meta.depositMethod
            ]
          : DEPOSIT_METHOD_LABELS[meta.depositMethod],
    },
    url = whatsappCakeReceiptUrl(phone, full, language);
  return (
    <details className="pg-card pg-card-pad">
      <summary>Retrait, modèle et reçu</summary>
      <p>
        Informations locales à cet appareil, non synchronisées. Le mode de
        paiement décrit le règlement ; il ne l’exécute pas.
      </p>
      <label>
        Canal
        <select
          aria-label="Canal"
          className="pg-input"
          disabled={readOnly}
          value={meta.channel}
          onChange={(e) =>
            update({ channel: e.target.value as CakeDzMeta["channel"] })
          }
        >
          {Object.entries(ORDER_CHANNEL_LABELS).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </label>
      <label>
        Heure de retrait
        <input
          className="pg-input"
          type="time"
          disabled={readOnly}
          value={meta.pickupTime}
          onChange={(e) => update({ pickupTime: e.target.value })}
        />
      </label>
      {!hideMoney && (
        <label>
          Mode de l’acompte
          <select
            aria-label="Mode de l’acompte"
            className="pg-input"
            disabled={readOnly}
            value={meta.depositMethod}
            onChange={(e) =>
              update({
                depositMethod: e.target.value as CakeDzMeta["depositMethod"],
              })
            }
          >
            {Object.entries(DEPOSIT_METHOD_LABELS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
      )}
      <label>
        Photo modèle compressée
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp"
          disabled={readOnly}
          onChange={(e) => void photo(e.target.files?.[0])}
        />
      </label>
      {meta.modelPhotoDataUrl && (
        <>
          <Image
            src={meta.modelPhotoDataUrl}
            alt="Modèle du gâteau"
            width={360}
            height={260}
            unoptimized
            style={{ objectFit: "contain" }}
          />
          {!readOnly && (
            <button
              type="button"
              className="pg-button pg-button-secondary"
              onClick={() => update({ modelPhotoDataUrl: undefined })}
            >
              Supprimer la photo
            </button>
          )}
        </>
      )}
      {!hideMoney && (
        <div>
          <label>
            Langue du reçu
            <select
              aria-label="Langue du reçu"
              value={language}
              onChange={(e) => setLanguage(e.target.value as "fr" | "ar")}
            >
              <option value="fr">Français</option>
              <option value="ar">العربية</option>
            </select>
          </label>
          <button
            type="button"
            className="pg-button pg-button-secondary"
            onClick={() =>
              void navigator.clipboard
                .writeText(cakeReceiptText(full, language))
                .then(
                  () => setMessage("Reçu copié."),
                  () => setMessage("Copie indisponible sur cet appareil."),
                )
            }
          >
            Copier le reçu
          </button>
          {url && (
            <a
              className="pg-button"
              href={url}
              target="_blank"
              rel="noopener noreferrer"
            >
              WhatsApp
            </a>
          )}
        </div>
      )}
      <p role="status">{message}</p>
    </details>
  );
}

const EMPTY_META: Record<string, CakeDzMeta> = {};
